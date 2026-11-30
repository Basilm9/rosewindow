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

/**
 * A live run on the seed's first offered pattern, as the old runSession tests played it.
 *
 * @param seed - The seed.
 * @returns The live run.
 */
function liveRunFirstPattern(seed: number) {
  return liveRun(seed, new Game(createGameConfig(seed)).offeredPatterns[0].id)
}

/** A full comparable state, the report included (the old runSession `expectSameGame`). */
function fullStateOf(game: Game) {
  return { ...stateOf(game), phase: game.phase, report: game.report }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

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

  it.each([0, 1, 3, 17, 91, 4294967295])(
    'R3 replays the full run for seed %s, auto-forfeited rounds included (ported)',
    (seed) => {
      const run = liveRunFirstPattern(seed)
      playUntilRound(run, 9)
      const restored = RunRecorder.restore({ seed, actions: run.actions })!
      expect(fullStateOf(restored)).toEqual(fullStateOf(run.game))
      expect(restored.roundScores).toHaveLength(8)
      expect(restored.report!.total).toBeGreaterThan(0)
    },
  )

  it('R13 select, cancel, place and recast in one round restore exactly; a second recast is refused (ported)', () => {
    const run = liveRunFirstPattern(3)
    run.controller.selectDie(run.game.draftPool.dice[0]!)
    run.controller.cancelSelection()
    const pair = bestPair(run.game)!
    run.controller.selectDie(pair.die)
    run.controller.placeDie(pair.target)
    run.controller.recast()
    const restored = RunRecorder.restore({ seed: 3, actions: run.actions })!
    expect(fullStateOf(restored)).toEqual(fullStateOf(run.game))
    expect(restored.refreshesRemaining).toBe(0)
    expect(restored.placementsRemaining).toBe(1)
    expect(() => restored.refreshDraft()).toThrow(/refresh/)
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
    ['a blank id', { id: '' }],
    ['a non-boolean tutorial flag', { tutorial: 'yes' }],
    ['a negative seed', { seed: -1 }],
    ['a seed past 0xffffffff', { seed: 4294967296 }],
    ['a fractional seed', { seed: 2.5 }],
    ['an unknown mode', { mode: 'ranked' }],
    ['a fast-forward round', { targetRound: 9 }],
    ['a negative target score', { targetScore: -1 }],
    ['a target score over 1 000 000', { targetScore: 1000001 }],
    ['an internal event', { actions: [{ type: 'ROUND_COMPLETED' }] }],
    ['a die value of 7', { actions: [{ type: 'SELECT_DIE', die: { color: 'red', value: 7 } }] }],
    ['a fractional position', { actions: [{ type: 'PLACE_DIE', position: { row: 0.5, col: 0 } }] }],
    ['a null action', { actions: [null] }],
  ])('R6 validate refuses %s, and load clears it (ported)', (_case, invalid) => {
    const record = { ...session({ actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }] }), ...invalid }
    expect(RunRecorder.validate(record)).toBeNull()
    const storage = memoryStorage()
    storage.setItem(RunRecorder.STORAGE_KEY, JSON.stringify(record))
    expect(new RunRecorder(storage).load()).toBeNull()
    expect(storage.entries.has(RunRecorder.STORAGE_KEY)).toBe(false)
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

  it('R14 save returns true, load returns the run, and after clear load returns null (ported)', () => {
    const storage = memoryStorage()
    const original = session({ actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }] })
    const recorder = new RunRecorder(storage)
    recorder.begin(original)
    expect(recorder.save()).toBe(true)
    expect(new RunRecorder(storage).load()).toEqual(original)
    recorder.clear()
    expect(new RunRecorder(storage).load()).toBeNull()
  })

  it('R14 a challenge session with the maximum target score round-trips (ported)', () => {
    const storage = memoryStorage()
    const challenge = session({
      mode: 'challenge',
      patternId: 'novice-rose',
      targetScore: 1_000_000,
      actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }],
    })
    const recorder = new RunRecorder(storage)
    recorder.begin(challenge)
    expect(recorder.save()).toBe(true)
    expect(new RunRecorder(storage).load()).toEqual(challenge)
  })

  it('R15 malformed JSON loads as null and clears the record (ported)', () => {
    const storage = memoryStorage()
    storage.setItem(RunRecorder.STORAGE_KEY, '{')
    expect(new RunRecorder(storage).load()).toBeNull()
    expect(storage.entries.has(RunRecorder.STORAGE_KEY)).toBe(false)
  })

  it('R16 stored score fields are never trusted: the restored game starts from zero (ported)', () => {
    const storage = memoryStorage()
    const record = {
      ...session({ actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }] }),
      totalScore: 99999,
      report: { total: 99999 },
    }
    storage.setItem(RunRecorder.STORAGE_KEY, JSON.stringify(record))
    const loaded = new RunRecorder(storage).load()!
    const restored = RunRecorder.restore(loaded)!
    expect(restored.totalScore).toBe(0)
    expect(restored.report).toBeNull()
  })

  it('R17 with no storage injected the recorder uses localStorage, and survives it being blocked (ported)', () => {
    const entries = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    })
    const recorder = new RunRecorder()
    recorder.begin(session())
    expect(recorder.record({ type: 'CHOOSE_PATTERN', id: 'novice-rose' })).toBe(true)
    expect(entries.has('rosewindow-active-v1')).toBe(true)
    vi.stubGlobal('localStorage', BLOCKED)
    const blocked = new RunRecorder()
    blocked.begin(session())
    expect(blocked.save()).toBe(false)
    expect(new RunRecorder().load()).toBeNull()
    expect(() => new RunRecorder().clear()).not.toThrow()
  })

  it('R7 load returns a stored, valid and restorable run unchanged', () => {
    const storage = memoryStorage()
    const recorder = new RunRecorder(storage)
    recorder.begin(session())
    recorder.record({ type: 'CHOOSE_PATTERN', id: 'novice-rose' })
    expect(new RunRecorder(storage).load()).toEqual(session({ actions: [{ type: 'CHOOSE_PATTERN', id: 'novice-rose' }] }))
  })
})
