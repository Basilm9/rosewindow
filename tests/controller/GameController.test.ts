/**
 * Tests of `GameController` (prompt 51).
 *
 * Test-design criterion: **transition coverage** of the game statechart (MVC_RoseWindow.md §6):
 * every transition, including the eventless `always` boots and the fallback branches, is taken at
 * least once through the controller API (T1–T27); plus **one test per error kind** the controller
 * can surface (E1–E7), the paused-run refusal table (NFR-6.5, FR-17.2), the golden run, and the
 * 14 blocks of `tests/machine/gameMachine.test.ts` ported through the controller (`ported:`).
 * Rules: no `if` or loops inside a test (tables use `it.each`, auto-play lives in fixtures),
 * expected values are literal constants, exceptions propagate.
 */
import { describe, expect, it, vi } from 'vitest'
import { Game, GameError, createGameConfig } from '@model'
import type { DieData } from '@model'
import { GameController } from '@controller/GameController'
import { bestPair } from '../helpers/autoPlayer'
import {
  PATTERN,
  SEED,
  driveToGameOver,
  driveToLastIlluminate,
  finishedGame,
  makeController,
  placeBest,
  reach,
  recordKinds,
  wrap,
} from './fixtures'
import type { PauseFrom } from './fixtures'
import { coverage, untaken } from './transitionCoverage'
import { gameStatechart } from '@controller/gameStatechart'

// Transition coverage (docs/statechart-test-criteria.md): every actor this file creates reports its
// microsteps; the last test checks that every transition of the game statechart was taken.
vi.mock('xstate', async (importOriginal) => {
  const { withCoverage } = await import('./transitionCoverage')
  return withCoverage(await importOriginal<typeof import('xstate')>())
})

/** A die that is never in the seed-3 opening pool (blue 2, yellow 5, red 5, red 2, blue 6). */
const PURPLE_6: DieData = { color: 'purple', value: 6 }
/** The AT-07 deadlock placement: blue 1 in the bottom-right corner of seed 7 / Clerestory. */
const BLUE_1: DieData = { color: 'blue', value: 1 }
const CORNER = { row: 3, col: 3 }

/** Model double whose `selectDie` throws a `GameError` (E3). */
class ThrowingGame extends Game {
  override selectDie(): void {
    throw new GameError({ kind: 'invalidPhase' })
  }
}

/** Model double whose `selectDie` throws a non-`GameError` (E4). */
class BrokenGame extends Game {
  override selectDie(): void {
    throw new RangeError('broken')
  }
}

/** Seed 7 / Clerestory with the AT-07 corner placement made on the model and a die held. */
function holdingInDeadlock() {
  const game = new Game(createGameConfig(7))
  game.choosePattern('clerestory')
  game.selectDie(BLUE_1)
  game.placeDie(CORNER)
  game.selectDie(game.draftPool.dice[0]!)
  const kinds = recordKinds(game)
  return { ...wrap(game, true), kinds }
}

describe('GameController — setup', () => {
  it('T1 setup → round.draft on an offered pattern', () => {
    const { controller } = makeController()
    expect(controller.choosePattern(PATTERN)).toBe(true)
    expect(controller.statePath).toBe('round.draft')
  })

  it('T2 setup fallback: an unknown pattern is refused with one feedback', () => {
    const { controller, view } = makeController()
    expect(controller.choosePattern('no-such')).toBe(false)
    expect(controller.statePath).toBe('setup')
    expect(view.feedback).toEqual([{ kind: 'rejected', message: 'pattern not offered or wrong phase' }])
  })

  it('T3 setup boot: a finished model boots through finalScoring to gameOver', () => {
    const { controller } = wrap(finishedGame())
    expect(controller.statePath).toBe('gameOver')
    expect(controller.getSnapshot().context.report?.total).toBe(186)
  })

  it('T4 setup boot: a model holding a die boots into round.place', () => {
    const game = new Game(createGameConfig(SEED))
    game.choosePattern(PATTERN)
    game.selectDie(bestPair(game)!.die)
    const { controller } = wrap(game)
    expect(controller.statePath).toBe('round.place')
  })

  it('T5 setup boot: a model already in a round boots into round.draft', () => {
    const game = new Game(createGameConfig(SEED))
    game.choosePattern(PATTERN)
    const { controller } = wrap(game)
    expect(controller.statePath).toBe('round.draft')
  })
})

describe('GameController — draft', () => {
  it('T6 draft → place on a die from the pool', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    const die = game.draftPool.dice[0]!
    expect(controller.selectDie(die)).toBe(true)
    expect(controller.statePath).toBe('round.place')
    expect(controller.getSnapshot().context.heldDie).toEqual(die)
  })

  it('T7 draft fallback: a die outside the pool is refused', () => {
    const { controller, view } = makeController()
    controller.choosePattern(PATTERN)
    expect(controller.selectDie(PURPLE_6)).toBe(false)
    expect(controller.statePath).toBe('round.draft')
    expect(view.feedback.at(-1)).toEqual({ kind: 'rejected', message: 'die not in pool or wrong phase' })
  })

  it('T8 draft recast (REFRESH_DRAFT reenters draft)', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    expect(controller.recast()).toBe(true)
    expect(controller.statePath).toBe('round.draft')
    expect(game.refreshesRemaining).toBe(0)
  })

  it('T9 place → forfeit → illuminate: seed 7 Clerestory deadlocks right after the AT-07 corner placement', () => {
    const { game, controller } = makeController(7, true)
    const kinds = recordKinds(game)
    controller.choosePattern('clerestory')
    controller.selectDie(BLUE_1)
    controller.placeDie(CORNER)
    expect(kinds).toContain('roundForfeited')
    expect(game.round).toBe(2)
    expect(controller.statePath).toBe('round.draft')
  })

  it('T9b draft → forfeit → illuminate: booting on a deadlocked model with nothing in hand', () => {
    const game = new Game(createGameConfig(7))
    game.choosePattern('clerestory')
    game.selectDie(BLUE_1)
    game.placeDie(CORNER)
    const kinds = recordKinds(game)
    const { controller } = wrap(game, true)
    expect(kinds).toEqual(['roundForfeited', 'beamTraced', 'roundScored', 'draftPoolRefreshed'])
    expect(game.round).toBe(2)
    expect(controller.statePath).toBe('round.draft')
  })
})

describe('GameController — place', () => {
  it('T10 place → draft (DIE_PLACED) after a legal ring placement', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    placeBest(controller, game)
    expect(controller.statePath).toBe('round.draft')
    expect(game.placementsRemaining).toBe(1)
  })

  it('T11 place → illuminate (ROUND_COMPLETED) on the second legal placement', () => {
    const { game, controller } = makeController(SEED, false)
    controller.choosePattern(PATTERN)
    placeBest(controller, game)
    placeBest(controller, game)
    expect(controller.statePath).toBe('round.illuminate')
  })

  it('T12 place fallback: an interior first placement is refused with its law and cell (E1)', () => {
    const { game, controller, view } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie(game.draftPool.dice[0]!)
    expect(controller.placeDie({ row: 1, col: 1 })).toBe(false)
    expect(view.feedback.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'illegalFirstPlacement',
        position: { row: 1, col: 1 },
        violation: expect.objectContaining({ kind: 'illegalFirstPlacement' }),
      }),
    )
    expect(game.window!.placedCount).toBe(0)
    expect(controller.statePath).toBe('round.place')
  })

  it('T13 place reselect: selecting another pool die swaps the hand', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie({ color: 'blue', value: 2 })
    expect(controller.selectDie({ color: 'yellow', value: 5 })).toBe(true)
    expect(game.hand).toEqual(expect.objectContaining({ color: 'yellow', value: 5 }))
    expect(controller.statePath).toBe('round.place')
  })

  it('T14 place reselect fallback: a die outside the pool is refused and the hand kept', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie({ color: 'blue', value: 2 })
    expect(controller.selectDie(PURPLE_6)).toBe(false)
    expect(game.hand).toEqual(expect.objectContaining({ color: 'blue', value: 2 }))
  })

  it('T15 place → draft on cancelSelection', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie(game.draftPool.dice[0]!)
    expect(controller.cancelSelection()).toBe(true)
    expect(controller.statePath).toBe('round.draft')
    expect(game.hand).toBeNull()
  })

  it('T16 place → draft on recast while holding a die', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie(game.draftPool.dice[0]!)
    expect(controller.recast()).toBe(true)
    expect(controller.statePath).toBe('round.draft')
    expect(game.draftPool.size).toBe(5)
    expect(game.hand).toBeNull()
  })

  it('T17 place → forfeit: booting on a model that holds a die in a deadlocked round', () => {
    const { game, controller, kinds } = holdingInDeadlock()
    expect(kinds).toContain('roundForfeited')
    expect(game.round).toBe(2)
    expect(controller.statePath).toBe('round.draft')
  })
})

describe('GameController — forfeit, illuminate and announceNext', () => {
  it('T18 forfeit → illuminate holds at the beam gate when animations are on', () => {
    const { game, controller } = makeController(7, false)
    controller.choosePattern('clerestory')
    controller.selectDie(BLUE_1)
    controller.placeDie(CORNER)
    expect(controller.statePath).toBe('round.illuminate')
    expect(game.round).toBe(2)
  })

  it('T19 illuminate → announceNext → draft on beamAnimationDone (T22)', () => {
    const { game, controller } = reach('round.illuminate')
    expect(game.round).toBe(2)
    expect(controller.beamAnimationDone()).toBe(true)
    expect(controller.statePath).toBe('round.draft')
    expect(controller.beamAnimationDone()).toBe(false)
  })

  it('T20 illuminate passes straight through when skipAnimations is set', () => {
    const { game, controller } = makeController(SEED, true)
    controller.choosePattern(PATTERN)
    placeBest(controller, game)
    placeBest(controller, game)
    expect(controller.statePath).toBe('round.draft')
    expect(game.round).toBe(2)
  })

  it('T21 announceNext → finalScoring after the last beam stores the report', () => {
    const { game, controller } = makeController(SEED, false)
    controller.choosePattern(PATTERN)
    driveToLastIlluminate(controller, game)
    expect(controller.getSnapshot().context.report).toBeNull()
    controller.beamAnimationDone()
    expect(controller.getSnapshot().context.report?.total).toBe(186)
  })

  it('T22 announceNext → draft in any other round', () => {
    const { game, controller } = reach('round.illuminate')
    controller.beamAnimationDone()
    expect(controller.statePath).toBe('round.draft')
    expect(game.phase).toBe('draft')
  })
})

describe('GameController — pause and resume', () => {
  it.each<PauseFrom>(['round.draft', 'round.place', 'round.illuminate'])(
    'T23 round → paused from %s',
    (from) => {
      const { controller } = reach(from)
      expect(controller.pause()).toBe(true)
      expect(controller.statePath).toBe('paused')
    },
  )

  it.each<PauseFrom>(['round.draft', 'round.place', 'round.illuminate'])(
    'T24 paused → round.hist returns to %s',
    (from) => {
      const { controller } = reach(from)
      controller.pause()
      expect(controller.resume()).toBe(true)
      expect(controller.statePath).toBe(from)
    },
  )

  it('T25 finalScoring → gameOver: the golden run ends in a done snapshot', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    driveToGameOver(controller, game)
    expect(controller.getSnapshot().status).toBe('done')
  })

  it('T26 PAUSE is refused in setup', () => {
    const { controller } = makeController()
    expect(controller.pause()).toBe(false)
    expect(controller.statePath).toBe('setup')
  })

  it('T26 PAUSE is refused after game over', () => {
    const { controller } = wrap(finishedGame())
    expect(controller.pause()).toBe(false)
    expect(controller.statePath).toBe('gameOver')
  })

  it.each<PauseFrom>(['round.draft', 'round.place', 'round.illuminate'])(
    'T27 viewPath while paused from %s is the pre-pause path',
    (from) => {
      const { controller } = reach(from)
      controller.pause()
      expect(controller.statePath).toBe('paused')
      expect(controller.viewPath).toBe(from)
    },
  )
})

describe('GameController — no game action while paused (NFR-6.5, FR-17.2, AT-11)', () => {
  it.each<[string, (c: GameController) => boolean]>([
    ['selectDie', (c) => c.selectDie({ color: 'yellow', value: 5 })],
    ['placeDie', (c) => c.placeDie({ row: 0, col: 0 })],
    ['cancelSelection', (c) => c.cancelSelection()],
    ['recast', (c) => c.recast()],
    ['choosePattern', (c) => c.choosePattern(PATTERN)],
  ])('paused: %s is refused silently and leaves the model unchanged', (_name, act) => {
    const { game, controller, view } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie({ color: 'blue', value: 2 })
    controller.pause()
    expect(act(controller)).toBe(false)
    expect(game.window!.placedCount).toBe(0)
    expect(game.hand).toEqual(expect.objectContaining({ color: 'blue', value: 2 }))
    expect(game.draftPool.size).toBe(4)
    expect(game.refreshesRemaining).toBe(1)
    expect(view.feedback).toEqual([])
    expect(controller.statePath).toBe('paused')
  })
})

describe('GameController — error kinds', () => {
  it('E1 a demand mismatch carries the expected demand (FR-4.11)', () => {
    const { game, controller, view } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie({ color: 'blue', value: 2 })
    expect(controller.placeDie({ row: 0, col: 2 })).toBe(false)
    expect(view.feedback.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'constraintMismatch',
        violation: expect.objectContaining({
          kind: 'constraintMismatch',
          expected: expect.objectContaining({ kind: 'value', value: 5 }),
        }),
      }),
    )
    expect(game.window!.placedCount).toBe(0)
  })

  it('E2 a second recast is refused and changes nothing (FR-11.7)', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.recast()
    const pool = [...game.draftPool.dice]
    expect(controller.recast()).toBe(false)
    expect(game.refreshesRemaining).toBe(0)
    expect([...game.draftPool.dice]).toEqual(pool)
  })

  it('E3 a GameError thrown by the model becomes feedback and the controller keeps working', () => {
    const game = new ThrowingGame(createGameConfig(SEED))
    const { controller, view } = wrap(game)
    controller.choosePattern(PATTERN)
    expect(controller.selectDie({ color: 'blue', value: 2 })).toBe(false)
    expect(view.feedback.at(-1)).toEqual(
      expect.objectContaining({ kind: 'invalidPhase', violation: expect.objectContaining({ kind: 'invalidPhase' }) }),
    )
    expect(controller.statePath).toBe('round.draft')
    expect(controller.recast()).toBe(true)
  })

  it('E4 a non-GameError thrown by the model propagates', () => {
    const game = new BrokenGame(createGameConfig(SEED))
    const { controller } = wrap(game)
    controller.choosePattern(PATTERN)
    expect(() => controller.selectDie({ color: 'blue', value: 2 })).toThrow(RangeError)
  })

  it('E5 a refused selection after an illegal placement reports itself, not the stale rejection', () => {
    const { game, controller, view } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie(game.draftPool.dice[0]!)
    controller.placeDie({ row: 1, col: 1 })
    controller.selectDie(PURPLE_6)
    expect(view.feedback.map((f) => f.kind)).toEqual(['illegalFirstPlacement', 'rejected'])
    expect(controller.getSnapshot().context.lastRejection).toBeNull()
  })

  it('E6 snapshot listeners are notified after a refused placement', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie(game.draftPool.dice[0]!)
    const seen: unknown[] = []
    controller.subscribe((s) => seen.push(s.context.lastRejection))
    controller.placeDie({ row: 1, col: 1 })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual(expect.objectContaining({ position: { row: 1, col: 1 } }))
  })

  it('E7 onAction runs once for an action that took effect and never for a refusal', () => {
    const actions: string[] = []
    const { controller } = makeController(SEED, true, (a) => actions.push(a.type))
    controller.choosePattern('no-such')
    controller.choosePattern(PATTERN)
    controller.selectDie(PURPLE_6)
    expect(actions).toEqual(['CHOOSE_PATTERN'])
  })
})

describe('GameController — lifecycle and presentation queries (prompt 49/50 temporary checks)', () => {
  it('L1 start/stop/start keeps statePath and the held die (React StrictMode cycle)', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie({ color: 'blue', value: 2 })
    controller.stop()
    controller.start()
    controller.stop()
    controller.start()
    expect(controller.statePath).toBe('round.place')
    expect(controller.getSnapshot().context.heldDie).toEqual(expect.objectContaining({ color: 'blue', value: 2 }))
    expect(controller.cancelSelection()).toBe(true)
    expect(game.hand).toBeNull()
  })

  it('L2 legalPreview gives one entry per cell with the validator verdict, and none without a held die', () => {
    const { controller } = makeController()
    controller.choosePattern(PATTERN)
    expect(controller.legalPreview().size).toBe(0)
    controller.selectDie({ color: 'blue', value: 2 })
    const preview = controller.legalPreview()
    expect(preview.size).toBe(16)
    expect(preview.get('1,1')).toEqual(expect.objectContaining({ kind: 'illegalFirstPlacement' }))
    expect(preview.get('0,2')).toEqual(expect.objectContaining({ kind: 'constraintMismatch' }))
    expect(preview.get('0,0')).toBeNull()
  })

  it('L3 objectiveLines lists the four objectives at zero on an empty window', () => {
    const { controller } = makeController()
    expect(controller.objectiveLines()).toEqual([])
    controller.choosePattern(PATTERN)
    expect(controller.objectiveLines().map((l) => l.points)).toEqual([0, 0, 0, 0])
  })
})

describe('GameController — golden master', () => {
  it('golden: the max-flex player through the controller scores 5,5,31,16,2,7,53,37 / 156', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    driveToGameOver(controller, game)
    expect(game.roundScores).toEqual([5, 5, 31, 16, 2, 7, 53, 37])
    expect(game.totalScore).toBe(156)
    expect(controller.getSnapshot().context.report?.tier).toBe('gold')
  })
})

describe('GameController — ported from tests/machine/gameMachine.test.ts', () => {
  it('ported: starts in setup and permits only pattern choice', () => {
    const { controller } = makeController()
    expect(controller.statePath).toBe('setup')
    expect(controller.can({ type: 'CHOOSE_PATTERN', id: PATTERN })).toBe(true)
    expect(controller.can({ type: 'SELECT_DIE', die: { color: 'red', value: 3 } })).toBe(false)
    expect(controller.can({ type: 'PLACE_DIE', position: { row: 0, col: 0 } })).toBe(false)
  })

  it('ported: stores an error and stays in setup on an unknown pattern id', () => {
    const { controller } = makeController()
    controller.choosePattern('nope')
    expect(controller.statePath).toBe('setup')
    expect(controller.getSnapshot().context.lastError).toBe('pattern not offered or wrong phase')
  })

  it('ported: enters round.draft after a valid pattern choice', () => {
    const { controller } = makeController()
    controller.choosePattern(PATTERN)
    expect(controller.statePath).toBe('round.draft')
  })

  it('ported: does not forfeit after selecting the only remaining playable die', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    const pair = bestPair(game)!
    game.draftPool.clear()
    game.draftPool.putBack([pair.die])
    controller.selectDie(pair.die)
    expect(controller.statePath).toBe('round.place')
    expect(game.round).toBe(1)
    expect(game.hand).toEqual(pair.die)
  })

  it('ported: resumes a model that already has a selected die in the place state', () => {
    const game = new Game(createGameConfig(SEED))
    game.choosePattern(PATTERN)
    const pair = bestPair(game)!
    game.selectDie(pair.die)
    const { controller } = wrap(game, false)
    expect(controller.statePath).toBe('round.place')
    controller.placeDie(pair.target)
    expect(game.window!.placedCount).toBe(1)
    expect(controller.getSnapshot().context.heldDie).toBeNull()
  })

  it.each([
    { row: -1, col: 0 },
    { row: 4, col: 0 },
    { row: 0.5, col: 0 },
    { row: Number.NaN, col: 0 },
  ])('ported: rejects malformed coordinates %j without stopping the actor', (position) => {
    const { game, controller, view } = makeController()
    controller.choosePattern(PATTERN)
    const pair = bestPair(game)!
    controller.selectDie(pair.die)
    expect(controller.placeDie(position)).toBe(false)
    expect(controller.getSnapshot().status).toBe('active')
    expect(view.feedback.at(-1)).toEqual({ kind: 'rejected', message: 'target is outside the grid' })
    expect(game.hand).toEqual(pair.die)
    expect(controller.placeDie(pair.target)).toBe(true)
    expect(game.window!.placedCount).toBe(1)
    expect(controller.getSnapshot().context.heldDie).toBeNull()
  })

  it('ported: allows one refresh and cancellation using phase-gated controls', () => {
    const { game, controller } = makeController()
    expect(controller.can({ type: 'REFRESH_DRAFT' })).toBe(false)
    controller.choosePattern(PATTERN)
    expect(controller.can({ type: 'REFRESH_DRAFT' })).toBe(true)
    controller.selectDie(game.draftPool.dice[0]!)
    expect(controller.can({ type: 'CANCEL_SELECTION' })).toBe(true)
    controller.cancelSelection()
    expect(controller.statePath).toBe('round.draft')
    expect(controller.getSnapshot().context.heldDie).toBeNull()
    expect(controller.can({ type: 'CANCEL_SELECTION' })).toBe(false)
    controller.recast()
    expect(game.refreshesRemaining).toBe(0)
    expect(controller.can({ type: 'REFRESH_DRAFT' })).toBe(false)
  })

  it('ported: moves draft -> place on SELECT_DIE and back to draft after a legal placement', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    const pair = bestPair(game)!
    controller.selectDie(pair.die)
    expect(controller.statePath).toBe('round.place')
    controller.placeDie(pair.target)
    expect(controller.statePath).toBe('round.draft')
    expect(game.window!.placedCount).toBe(1)
  })

  it('ported: stores the rejection reason and keeps state on an illegal placement', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    const die = game.draftPool.dice[0]!
    controller.selectDie(die)
    controller.placeDie({ row: 1, col: 1 })
    expect(controller.statePath).toBe('round.place')
    expect(controller.getSnapshot().context.lastError).toBe('illegalFirstPlacement')
    expect(game.hand).toEqual(die)
    expect(game.window!.placedCount).toBe(0)
  })

  it('ported: stores an error on a selection of a die outside the pool', () => {
    const { controller } = makeController()
    controller.choosePattern(PATTERN)
    controller.selectDie(PURPLE_6)
    expect(controller.statePath).toBe('round.draft')
    expect(controller.getSnapshot().context.lastError).toBe('die not in pool or wrong phase')
  })

  it('ported: holds in illuminate until BEAM_ANIMATION_DONE, then advances the round', () => {
    const { game, controller } = makeController(SEED, false)
    const kinds = recordKinds(game)
    controller.choosePattern(PATTERN)
    placeBest(controller, game)
    expect(controller.statePath).toBe('round.draft')
    placeBest(controller, game)
    expect(controller.statePath).toBe('round.illuminate')
    controller.beamAnimationDone()
    expect(controller.statePath).toBe('round.draft')
    expect(game.round).toBe(2)
    expect(kinds.filter((k) => k === 'beamTraced')).toHaveLength(1)
  })

  it('ported: passes through illuminate immediately when skipAnimations is set', () => {
    const { game, controller } = makeController(SEED, true)
    controller.choosePattern(PATTERN)
    placeBest(controller, game)
    expect(controller.statePath).toBe('round.draft')
    expect(game.round).toBe(1)
    expect(game.window!.placedCount).toBe(1)
  })

  it('ported: drives the golden run to game over with the report in context', () => {
    const { game, controller } = makeController()
    controller.choosePattern(PATTERN)
    driveToGameOver(controller, game)
    expect(controller.getSnapshot().status).toBe('done')
    expect(game.phase).toBe('gameOver')
    expect(controller.getSnapshot().context.report?.total).toBe(186)
    expect(controller.getSnapshot().context.report?.tier).toBe('gold')
    expect(game.totalScore).toBe(156)
  })

  it('ported: drives the golden run with animation gating enabled', () => {
    const { game, controller } = makeController(SEED, false)
    controller.choosePattern(PATTERN)
    driveToGameOver(controller, game)
    expect(controller.getSnapshot().status).toBe('done')
    expect(game.report?.total).toBe(186)
  })

  it('ported: ignores out-of-phase events without crashing', () => {
    const { controller } = makeController()
    expect(controller.placeDie({ row: 0, col: 0 })).toBe(false)
    expect(controller.beamAnimationDone()).toBe(false)
    expect(controller.statePath).toBe('setup')
  })
})

describe('game statechart — transition coverage (all transitions, guard branches and eventless included)', () => {
  it('C1 every transition of the game statechart was taken by a test in this file', () => {
    expect(untaken(gameStatechart)).toEqual([])
    expect(coverage(gameStatechart)).toEqual({ taken: coverage(gameStatechart).total, total: coverage(gameStatechart).total })
  })
})
