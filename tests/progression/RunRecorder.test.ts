/**
 * Tests of `RunRecorder` (prompt 55).
 *
 * Test-design criterion: **input-domain partitioning** of stored records (restorable, refused by
 * the rules, malformed, oversized) plus **branch coverage** of `record` and `load` (no run,
 * fast-forward, storage refusing, bad record cleared). Fresh recorder and in-memory storage per
 * test; auto-play lives in helpers outside the tests; expected values are literal constants or
 * the uninterrupted run being compared with (NFR-1.7).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Game, createGameConfig } from '@model'
import { GameController } from '@controller/GameController'
import type { GameAction } from '@controller/GameController'
import { RunRecorder } from '@progression/RunRecorder'
import type { RunSession, RunStorage } from '@progression/RunRecorder'
import { bestPair } from '../helpers/autoPlayer'

/** In-memory storage that records its contents. */
function memoryStorage(): RunStorage & { readonly entries: Map<string, string> } {
  const entries = new Map<string, string>()
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value)
    },
    removeItem: (key) => {
      entries.delete(key)
    },
  }
}

/** Storage that throws on every call (private browsing, quota). */
const BLOCKED: RunStorage = {
  getItem: () => {
    throw new Error('blocked')
  },
  setItem: () => {
    throw new Error('blocked')
  },
  removeItem: () => {
    throw new Error('blocked')
  },
}

/**
 * A run session for seed 3.
 *
 * @param overrides - Fields to change.
 * @returns The session.
 */
function session(overrides: Partial<RunSession> = {}): RunSession {
  return { id: 'run-3', seed: 3, mode: 'free', targetRound: 1, tutorial: false, actions: [], ...overrides }
}

/**
 * A live game driven through a `GameController` whose every admitted action is recorded.
 *
 * @param seed - The seed.
 * @param pattern - The pattern to choose.
 * @returns The live game, its controller and the recorded actions.
 */
function liveRun(seed: number, pattern: string) {
  const actions: GameAction[] = []
  const game = new Game(createGameConfig(seed))
  const controller = new GameController(game, { skipAnimations: true, onAction: (a) => actions.push(a) })
  controller.choosePattern(pattern)
  return { game, controller, actions }
}

/**
 * Plays best placements through the controller until `round` is reached or the game ends.
 *
 * @param run - A live run.
 * @param round - The round to stop at.
 */
function playUntilRound(run: ReturnType<typeof liveRun>, round: number): void {
  let guard = 0
  while (run.game.phase !== 'gameOver' && run.game.round < round && guard++ < 100) {
    const pair = bestPair(run.game)!
    run.controller.selectDie(pair.die)
    run.controller.placeDie(pair.target)
  }
}

/**
 * The comparable state of a game.
 *
 * @param game - The game.
 * @returns Its scores, board, hand, draft and counters.
 */
function stateOf(game: Game) {
  return {
    round: game.round,
    roundScores: game.roundScores,
    totalScore: game.totalScore,
    dice: game.window?.dice,
    hand: game.hand,
    draft: game.draftPool.dice,
    refreshesRemaining: game.refreshesRemaining,
    placementsRemaining: game.placementsRemaining,
  }
}

afterEach(() => vi.restoreAllMocks())

describe('RunRecorder — restore (replay through Game)', () => {
  it('R1 NFR-1.7: a seed-3 run into round 3 with one recast restores exactly', () => {
    const run = liveRun(3, 'novice-rose')
    run.controller.recast()
    playUntilRound(run, 3)
    run.controller.selectDie(run.game.draftPool.dice[0]!)
    const restored = RunRecorder.restore({ seed: 3, actions: run.actions })!
    expect(run.game.round).toBe(3)
    expect(stateOf(restored)).toEqual(stateOf(run.game))
  })

  it('R2 seed 7 Clerestory: the deadlocked round is forfeited on replay too', () => {
    const run = liveRun(7, 'clerestory')
    run.controller.selectDie({ color: 'blue', value: 1 })
    run.controller.placeDie({ row: 3, col: 3 })
    const restored = RunRecorder.restore({ seed: 7, actions: run.actions })!
    expect(restored.round).toBe(2)
    expect(restored.roundScores).toEqual(run.game.roundScores)
    expect(run.game.round).toBe(2)
  })

  it('R3 the full golden action list restores to 156', () => {
    const run = liveRun(3, 'novice-rose')
    playUntilRound(run, 9)
    const restored = RunRecorder.restore({ seed: 3, actions: run.actions })!
    expect(restored.roundScores).toEqual([5, 5, 31, 16, 2, 7, 53, 37])
    expect(restored.totalScore).toBe(156)
  })

  it('R4 a record the rules refuse (a die placed on an occupied cell) restores to null and load clears it', () => {
    const run = liveRun(3, 'novice-rose')
    playUntilRound(run, 2)
    const occupied = run.actions.find((a) => a.type === 'PLACE_DIE')!
    const bad = [...run.actions, { type: 'SELECT_DIE', die: run.game.draftPool.dice[0]! }, occupied]
    expect(RunRecorder.restore({ seed: 3, actions: bad })).toBeNull()
    const storage = memoryStorage()
    storage.setItem(RunRecorder.STORAGE_KEY, JSON.stringify(session({ actions: bad as RunSession['actions'] })))
    expect(new RunRecorder(storage).load()).toBeNull()
    expect(storage.entries.has(RunRecorder.STORAGE_KEY)).toBe(false)
  })

  it('R5 an unknown pattern id restores to null', () => {
    expect(RunRecorder.restore({ seed: 3, actions: [{ type: 'CHOOSE_PATTERN', id: 'no-such' }] })).toBeNull()
  })

  it('R11 non-user events in the list are skipped: the same game as without them', () => {
    const run = liveRun(3, 'novice-rose')
    playUntilRound(run, 2)
    const noisy = [
      ...run.actions.slice(0, 2),
      { type: 'BEAM_ANIMATION_DONE' },
      { type: 'PAUSE' },
      ...run.actions.slice(2),
      { type: 'RESUME' },
    ]
    expect(stateOf(RunRecorder.restore({ seed: 3, actions: noisy })!)).toEqual(stateOf(run.game))
  })

  it('R12 a non-GameError thrown by the model during restore propagates', () => {
    vi.spyOn(Game.prototype, 'choosePattern').mockImplementation(() => {
      throw new RangeError('broken')
    })
    expect(() => RunRecorder.restore({ seed: 3, actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }] })).toThrow(
      RangeError,
    )
  })
})

describe('RunRecorder — validate (untrusted stored records)', () => {
  it.each([
    ['1001 actions', { actions: Array.from({ length: 1001 }, () => ({ type: 'REFRESH_DRAFT' })) }],
    ['an out-of-range position', { actions: [{ type: 'PLACE_DIE', position: { row: 4, col: 0 } }] }],
    ['an unknown die color', { actions: [{ type: 'SELECT_DIE', die: { color: 'orange', value: 2 } }] }],
  ])('R6 validate refuses %s', (_case, invalid) => {
    expect(RunRecorder.validate({ ...session(), ...invalid })).toBeNull()
  })
})

describe('RunRecorder — record, save, load and clear', () => {
  it('R7 begin writes nothing; the first record stores one action', () => {
    const storage = memoryStorage()
    const recorder = new RunRecorder(storage)
    recorder.begin(session())
    expect(storage.entries.size).toBe(0)
    expect(recorder.record({ type: 'CHOOSE_PATTERN', id: 'novice-rose' })).toBe(true)
    expect(JSON.parse(storage.entries.get(RunRecorder.STORAGE_KEY)!).actions).toEqual([
      { type: 'CHOOSE_PATTERN', id: 'novice-rose' },
    ])
  })

  it('R8 begin over a stored run with nothing recorded leaves the stored run unchanged', () => {
    const storage = memoryStorage()
    const stored = JSON.stringify(session({ id: 'stored', actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }] }))
    storage.setItem(RunRecorder.STORAGE_KEY, stored)
    new RunRecorder(storage).begin(session({ id: 'friend-link' }))
    expect(storage.entries.get(RunRecorder.STORAGE_KEY)).toBe(stored)
  })

  it('R9 a dev fast-forward run (targetRound 5) is never stored', () => {
    const storage = memoryStorage()
    const recorder = new RunRecorder(storage)
    recorder.begin(session({ targetRound: 5 }))
    expect(recorder.record({ type: 'CHOOSE_PATTERN', id: 'novice-rose' })).toBe(false)
    expect(storage.entries.size).toBe(0)
  })

  it('R10 storage that throws on every call: record and save false, load null, clear silent', () => {
    const recorder = new RunRecorder(BLOCKED)
    recorder.begin(session())
    expect(recorder.record({ type: 'CHOOSE_PATTERN', id: 'novice-rose' })).toBe(false)
    expect(recorder.save()).toBe(false)
    expect(recorder.load()).toBeNull()
    expect(() => recorder.clear()).not.toThrow()
  })

  it('R11 record ignores non-user events', () => {
    const storage = memoryStorage()
    const recorder = new RunRecorder(storage)
    recorder.begin(session())
    expect(recorder.record({ type: 'BEAM_ANIMATION_DONE' })).toBe(false)
    expect(recorder.session?.actions).toEqual([])
  })

  it('R7 load returns a stored, valid and restorable run unchanged', () => {
    const storage = memoryStorage()
    const recorder = new RunRecorder(storage)
    recorder.begin(session())
    recorder.record({ type: 'CHOOSE_PATTERN', id: 'novice-rose' })
    expect(new RunRecorder(storage).load()).toEqual(session({ actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }] }))
  })
})
