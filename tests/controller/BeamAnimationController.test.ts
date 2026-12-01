/**
 * Tests of the beam statechart and `BeamAnimationController` (prompt 54).
 *
 * Test-design criterion: **transition coverage** of the beam statechart (MVC_RoseWindow.md §6:
 * every transition, eventless reduced-motion completion included, B1–B9) and **branch coverage**
 * of the controller's `play` / `advance` / `pause` / `resume` / `dispose` / `recover` (P1–P9),
 * with time driven only by a `FakeScheduler`. The 4 blocks of `tests/machine/beamMachine.test.ts`
 * are ported on `beamStatechart` (`ported:`). Rules: no `if` or loops inside a test (stepping and
 * tracing live in helpers outside the tests), expected values are literal constants.
 */
import { describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { BeamTracer, Direction, EntryPoint, Game, createGameConfig } from '@model'
import type { BeamPath, DieGrid } from '@model'
import { beamStatechart } from '@controller/beamStatechart'
import { BeamAnimationController } from '@controller/BeamAnimationController'
import type { BeamRun, BeamStep } from '@controller/BeamAnimationController'
import { bestPair } from '../helpers/autoPlayer'
import { parseGrid } from '../helpers/board'
import { FakeScheduler } from './FakeScheduler'
import { coverage, untaken } from './transitionCoverage'

// Transition coverage (docs/statechart-test-criteria.md): every actor this file creates reports its
// microsteps; the last test checks that every transition of the beam statechart was taken.
vi.mock('xstate', async (importOriginal) => {
  const { withCoverage } = await import('./transitionCoverage')
  return withCoverage(await importOriginal<typeof import('xstate')>())
})

/**
 * Traces a grid with the model's tracer, cap 5.
 *
 * @param rows - The grid in `parseGrid` notation.
 * @param position - The entry cell.
 * @param direction - The entry direction.
 * @returns The traced path.
 */
function trace(rows: readonly string[], position: { row: number; col: number }, direction: Direction): BeamPath {
  return new BeamTracer(5).trace(parseGrid(rows) as unknown as DieGrid, new EntryPoint(position, direction))
}

/** Refracts once on R1: 5 segments, total 1. */
const BEND = trace(['.. R1 .. ..', '.. .. .. ..', '.. .. .. ..', '.. .. .. ..'], { row: 0, col: 0 }, Direction.EAST)
/** R6 bends, Y3 is struck under the V − 1 lockout: 5 segments, total 12. */
const LOCK = trace(['.. R6 .. ..', '.. Y3 .. ..', '.. .. .. ..', '.. .. .. ..'], { row: 0, col: 0 }, Direction.EAST)
/** Five bends in a 2×2 window: the multiplier reaches the cap of 5; total 15. */
const CYCLE = trace(['R1 R1', 'B1 R1'], { row: 1, col: 0 }, Direction.EAST)
/** An empty column: 4 straight segments, total 0. */
const EXIT = trace(['.. .. .. ..', '.. .. .. ..', '.. .. .. ..', '.. .. .. ..'], { row: 0, col: 0 }, Direction.SOUTH)

/**
 * Starts a beam actor on `path`.
 *
 * @param path - The path.
 * @param reducedMotion - Whether to complete at once.
 * @returns The started actor and the list of states it visits.
 */
function startActor(path: BeamPath, reducedMotion = false) {
  const actor = createActor(beamStatechart, { input: { path, reducedMotion } })
  const visited: string[] = []
  actor.subscribe((snap) => visited.push(String(snap.value)))
  actor.start()
  return { actor, visited }
}

/**
 * Sends `ADVANCE` `count` times, or until done when `count` is omitted.
 *
 * @param actor - The beam actor.
 * @param count - How many ADVANCEs; omitted = to the end.
 */
function advance(actor: ReturnType<typeof startActor>['actor'], count = 200): void {
  for (let i = 0; i < count && actor.getSnapshot().status !== 'done'; i++) actor.send({ type: 'ADVANCE' })
}

/** A controller, its fake scheduler and recordings of everything it reports. */
function makeBeam(reducedMotion = false, game = new Game(createGameConfig(3))) {
  const scheduler = new FakeScheduler()
  const record = {
    started: [] as BeamPath[],
    steps: [] as BeamStep[],
    runs: [] as BeamRun[],
    settled: 0,
    finished: 0,
  }
  const controller = new BeamAnimationController(game, () => record.finished++, { scheduler, reducedMotion })
  controller.addPlaybackListener({
    onStart: (path) => record.started.push(path),
    onStep: (step, run) => {
      record.steps.push(step)
      record.runs.push(run)
    },
    onSettled: () => record.settled++,
  })
  return { game, scheduler, controller, record }
}

/** Seed 7 / Clerestory after the AT-07 corner placement and the forfeit of the blocked draft. */
function forfeitedGame(): Game {
  const game = new Game(createGameConfig(7))
  game.choosePattern('clerestory')
  game.selectDie({ color: 'blue', value: 1 })
  game.placeDie({ row: 3, col: 3 })
  game.forfeitRound()
  return game
}

/**
 * Plays two best placements on the model directly (completes round 1).
 *
 * @param game - A game in round 1 with a pattern chosen.
 */
function completeRound(game: Game): void {
  for (let i = 0; i < 2; i++) {
    const pair = bestPair(game)!
    game.selectDie(pair.die)
    game.placeDie(pair.target)
  }
}

describe('beam statechart — transitions', () => {
  it('B1 traveling → terminated (pathExhausted) on EXIT after its 4 steps', () => {
    const { actor } = startActor(EXIT)
    advance(actor)
    expect(actor.getSnapshot().status).toBe('done')
    expect(actor.getSnapshot().context.index).toBe(4)
  })

  it('B2 traveling → refracting (nextBends) on BEND', () => {
    const { actor, visited } = startActor(BEND)
    advance(actor)
    expect(visited).toContain('refracting')
    expect(actor.getSnapshot().context.multiplier).toBe(2)
  })

  it('B3 traveling → lockedStraight (nextLocked) on LOCK', () => {
    const { actor, visited } = startActor(LOCK)
    advance(actor)
    expect(visited).toContain('lockedStraight')
    expect(actor.getSnapshot().context.lockout).toBe(2)
    expect(actor.getSnapshot().context.multiplier).toBe(2)
  })

  it('B4 traveling → traveling (advanceStraight) on an empty cell', () => {
    const { actor } = startActor(EXIT)
    advance(actor, 1)
    expect(actor.getSnapshot().value).toBe('traveling')
    expect(actor.getSnapshot().context.index).toBe(1)
  })

  it('B5 refracting → traveling on ADVANCE without consuming a segment', () => {
    const { actor } = startActor(BEND)
    advance(actor, 2)
    expect(actor.getSnapshot().value).toBe('refracting')
    advance(actor, 1)
    expect(actor.getSnapshot().value).toBe('traveling')
    expect(actor.getSnapshot().context.index).toBe(2)
  })

  it('B6 lockedStraight → traveling on ADVANCE without consuming a segment', () => {
    const { actor } = startActor(LOCK)
    advance(actor, 4)
    expect(actor.getSnapshot().value).toBe('lockedStraight')
    advance(actor, 1)
    expect(actor.getSnapshot().value).toBe('traveling')
    expect(actor.getSnapshot().context.index).toBe(3)
  })

  it.each([
    ['traveling', 0],
    ['refracting', 2],
    ['lockedStraight', 4],
  ])('B7 SKIP from %s gives the stepped final context on LOCK', (state, advances) => {
    const { actor } = startActor(LOCK)
    advance(actor, advances)
    expect(actor.getSnapshot().value).toBe(state)
    actor.send({ type: 'SKIP' })
    expect(actor.getSnapshot().status).toBe('done')
    expect(actor.getSnapshot().context).toEqual(expect.objectContaining({ index: 5, multiplier: 2, lockout: 2 }))
  })

  it('B8 traveling → terminated eventless under reducedMotion', () => {
    const { actor } = startActor(CYCLE, true)
    expect(actor.getSnapshot().status).toBe('done')
    expect(actor.getSnapshot().context).toEqual(expect.objectContaining({ index: 5, multiplier: 5, lockout: 0 }))
  })

  it('B9 CYCLE: five refractions, the multiplier stops at the cap of 5, and the replay terminates', () => {
    const { actor, visited } = startActor(CYCLE)
    advance(actor)
    expect(visited.filter((s) => s === 'refracting')).toHaveLength(5)
    expect(actor.getSnapshot().context.multiplier).toBe(5)
    expect(actor.getSnapshot().status).toBe('done')
  })
})

describe('BeamAnimationController — pacing', () => {
  it('P1 play: onStart once, no step at t=0, the first step at t=400', () => {
    const { scheduler, controller, record } = makeBeam()
    controller.play(BEND)
    expect(record.started).toEqual([BEND])
    expect(record.steps).toHaveLength(0)
    scheduler.tick(399)
    expect(record.steps).toHaveLength(0)
    scheduler.tick(1)
    expect(record.steps).toHaveLength(1)
  })

  it('P2 completion: onSettled once when done, onFinished exactly 450 ms later', () => {
    const { scheduler, controller, record } = makeBeam()
    controller.play(EXIT)
    // 4 steps (t=400..1600), the terminating ADVANCE (t=2000), then the tick that sees done (t=2400).
    scheduler.tick(2399)
    expect(record.settled).toBe(0)
    scheduler.tick(1)
    expect(record.settled).toBe(1)
    scheduler.tick(449)
    expect(record.finished).toBe(0)
    scheduler.tick(1)
    expect(record.finished).toBe(1)
    expect(scheduler.pending).toBe(0)
    expect(controller.isPlaying).toBe(false)
  })

  it('P3 step payload: the R1 strike scores at ×1 and bends; the run totals the path', () => {
    const { scheduler, controller, record } = makeBeam()
    controller.play(BEND)
    scheduler.tick(10_000)
    expect(record.steps[1]).toEqual(expect.objectContaining({ index: 1, multiplier: 1, bent: true, state: 'refracting' }))
    expect(record.steps[0]).toEqual(expect.objectContaining({ index: 0, multiplier: 1, bent: false, state: 'traveling' }))
    expect(record.runs.at(-1)).toEqual({ points: 1, multiplier: 1, strikes: 1 })
  })

  it('P4 reduced motion: every step and onSettled inside play; onFinished only after tick(0)', () => {
    const { scheduler, controller, record } = makeBeam(true)
    controller.play(EXIT)
    expect(record.steps.map((s) => s.index)).toEqual([0, 1, 2, 3])
    expect(record.settled).toBe(1)
    expect(record.finished).toBe(0)
    scheduler.tick(0)
    expect(record.finished).toBe(1)
    expect(scheduler.pending).toBe(0)
  })

  it('P4 reduced motion emits the same steps as paced playback (prompt 53 temporary check)', () => {
    const paced = makeBeam()
    paced.controller.play(LOCK)
    paced.scheduler.tick(10_000)
    const instant = makeBeam(true)
    instant.controller.play(LOCK)
    expect(instant.record.steps.map((s) => [s.index, s.multiplier, s.bent, s.state])).toEqual([
      [0, 1, false, 'traveling'],
      [1, 1, true, 'refracting'],
      [2, 2, false, 'lockedStraight'],
      [3, 1, false, 'traveling'],
      [4, 1, false, 'traveling'],
    ])
    expect(paced.record.steps.map((s) => [s.index, s.multiplier, s.bent, s.state])).toEqual(
      instant.record.steps.map((s) => [s.index, s.multiplier, s.bent, s.state]),
    )
  })

  it('P5 pause mid-path: no step while paused; resume continues with no step lost or repeated', () => {
    const { scheduler, controller, record } = makeBeam()
    controller.play(LOCK)
    scheduler.tick(800)
    expect(record.steps).toHaveLength(2)
    controller.pause()
    scheduler.tick(5000)
    expect(record.steps).toHaveLength(2)
    controller.resume()
    scheduler.tick(399)
    expect(record.steps).toHaveLength(2)
    scheduler.tick(10_000)
    expect(record.steps.map((s) => s.index)).toEqual([0, 1, 2, 3, 4])
    expect(record.finished).toBe(1)
  })

  it('P6 a second play before done: the first path stops and onFinished runs once, for the second', () => {
    const { scheduler, controller, record } = makeBeam()
    controller.play(LOCK)
    scheduler.tick(400)
    controller.play(EXIT)
    scheduler.tick(10_000)
    expect(record.started).toEqual([LOCK, EXIT])
    expect(record.steps.map((s) => s.segment.die)).toEqual([null, null, null, null, null])
    expect(record.finished).toBe(1)
  })

  it('P7 dispose: no timer left, not playing, advance() returns null, beamTraced ignored', () => {
    const { game, scheduler, controller, record } = makeBeam()
    controller.attach()
    controller.play(LOCK)
    scheduler.tick(400)
    controller.dispose()
    expect(scheduler.pending).toBe(0)
    expect(controller.isPlaying).toBe(false)
    expect(controller.advance()).toBeNull()
    game.choosePattern('novice-rose')
    completeRound(game)
    expect(record.started).toEqual([LOCK])
  })

  it('P8 attach: the beamTraced event of a completed round starts playback with that path', () => {
    const { game, controller, record } = makeBeam()
    const traced: BeamPath[] = []
    game.addModelListener({
      modelChanged: (e) => {
        if (e.kind === 'beamTraced') traced.push(e.path)
      },
    })
    controller.attach()
    game.choosePattern('novice-rose')
    completeRound(game)
    expect(record.started).toHaveLength(1)
    expect(record.started[0]).toBe(traced[0])
  })

  it('P9 recover replays the forfeited round beam once; false while playing or with no scored round', () => {
    const game = forfeitedGame()
    const { controller, record } = makeBeam(false, game)
    controller.attach()
    expect(controller.recover()).toBe(true)
    expect(record.started[0]!.segments[0]!.position).toEqual(game.entrySequence[0]!.position)
    expect(record.started[0]!.totalScore).toBe(game.roundScores[0])
    expect(controller.recover()).toBe(false)
    expect(makeBeam().controller.recover()).toBe(false)
  })
})

describe('beam statechart — ported from tests/machine/beamMachine.test.ts', () => {
  it('ported: walks a bending path through traveling and refracting and terminates', () => {
    const { actor, visited } = startActor(BEND)
    advance(actor)
    expect(actor.getSnapshot().status).toBe('done')
    expect(visited).toContain('refracting')
    expect(visited).not.toContain('lockedStraight')
    expect(actor.getSnapshot().context.multiplier).toBe(2)
    expect(actor.getSnapshot().context.index).toBe(5)
  })

  it('ported: moves through lockedStraight while the value-6 lockout holds', () => {
    const { actor, visited } = startActor(LOCK)
    advance(actor)
    expect(actor.getSnapshot().status).toBe('done')
    expect(visited).toContain('lockedStraight')
    expect(actor.getSnapshot().context.multiplier).toBe(2)
    // R6 sets lockout 5; three cells are entered before exit (Y3, two empties).
    expect(actor.getSnapshot().context.lockout).toBe(2)
  })

  it('ported: climbs the multiplier around the golden cycle and terminates with it', () => {
    const { actor, visited } = startActor(CYCLE)
    advance(actor)
    expect(actor.getSnapshot().status).toBe('done')
    expect(actor.getSnapshot().context.multiplier).toBe(5)
    expect(visited.filter((v) => v === 'refracting')).toHaveLength(5)
  })

  it('ported: terminates on an exhausted path (EXIT: (0,0) south crosses 4 cells, not 1)', () => {
    const { actor } = startActor(EXIT)
    advance(actor)
    expect(actor.getSnapshot().status).toBe('done')
    expect(actor.getSnapshot().context.index).toBe(4)
  })
})

describe('beam statechart — transition coverage (all transitions, guard branches and eventless included)', () => {
  it('C1 every transition of the beam statechart was taken by a test in this file', () => {
    expect(untaken(beamStatechart)).toEqual([])
    expect(coverage(beamStatechart)).toEqual({ taken: coverage(beamStatechart).total, total: coverage(beamStatechart).total })
  })
})
