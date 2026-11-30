import { Game, GameError, createGameConfig } from '@model'
import type { DieColor } from '@model'
import type { StorageLike } from './profile'

/** A player action as stored in a run record: exactly the events a recorded run replays. */
export type RecordedAction =
  | {
      /** Choose one of the offered patterns. */
      readonly type: 'CHOOSE_PATTERN'
      /** The pattern id. */
      readonly id: string
    }
  | {
      /** Take a die from the draft pool into hand. */
      readonly type: 'SELECT_DIE'
      /** The die, as plain data. */
      readonly die: {
        /** Its color. */
        readonly color: DieColor
        /** Its value, 1 to 6. */
        readonly value: number
      }
    }
  | {
      /** Place the held die. */
      readonly type: 'PLACE_DIE'
      /** The target cell. */
      readonly position: {
        /** Row, 0 to 3. */
        readonly row: number
        /** Column, 0 to 3. */
        readonly col: number
      }
    }
  | {
      /** Return the held die to the pool. */
      readonly type: 'CANCEL_SELECTION'
    }
  | {
      /** Recast the draft (once per run). */
      readonly type: 'REFRESH_DRAFT'
    }

/** A run in progress, as stored on the device (FR-12.1). Unchanged JSON shape. */
export interface RunSession {
  /** Unique id of the run. */
  readonly id: string
  /** The run's seed. */
  readonly seed: number
  /** How the run was started. */
  readonly mode: 'free' | 'daily' | 'challenge'
  /** The pattern a challenge fixes, if any. */
  readonly patternId?: string
  /** The score a challenge asks to beat, if any. */
  readonly targetScore?: number
  /** The dev fast-forward round; only round 1 is ever stored. */
  readonly targetRound: number
  /** Whether the tutorial runs. */
  readonly tutorial: boolean
  /** The admitted player actions, in order. */
  readonly actions: readonly RecordedAction[]
}

/** The storage a recorder uses: `localStorage` or an in-memory double. */
export type RunStorage = Pick<StorageLike, 'getItem' | 'setItem'> & {
  /**
   * Removes a key.
   *
   * @param key - The key.
   */
  removeItem(key: string): void
}

/** Any statechart-style event: what `GameController`'s `onAction` and stored lists carry. */
export interface TypedEvent {
  /** The event type. */
  readonly type: string
}

/** What {@link RunRecorder.restore} replays: a seed and an untrusted action list. */
export interface ReplayableRun {
  /** The run's seed. */
  readonly seed: number
  /** The recorded actions; non-user events are skipped. */
  readonly actions: readonly unknown[]
}

/** The event types a record may contain. */
const USER_ACTIONS: ReadonlySet<string> = new Set([
  'CHOOSE_PATTERN',
  'SELECT_DIE',
  'PLACE_DIE',
  'REFRESH_DRAFT',
  'CANCEL_SELECTION',
])

/** The die colors a stored `SELECT_DIE` may name. */
const COLORS: ReadonlySet<unknown> = new Set(['red', 'blue', 'green', 'yellow', 'purple'])

/** The modes a stored run may have. */
const MODES: ReadonlySet<unknown> = new Set(['free', 'daily', 'challenge'])

/**
 * Records a run's admitted actions and restores a run by replaying them (MVC_RoseWindow.md §4,
 * class 27). A stored record is untrusted data: it is validated field by field, and a run is
 * restored only by replaying its actions through `Game`, never from a stored board or score
 * (FR-12.2, NFR-2.6). A record the rules refuse is discarded and the caller starts a new run
 * (FR-12.4). Storage failures (private browsing, quota) never throw (FR-12.6). Imports only the
 * model: no XState, no controller (§5).
 */
export class RunRecorder {
  /** The storage key of the run in progress (unchanged from the reference). */
  static readonly STORAGE_KEY = 'rosewindow-active-v1'

  /** The longest action list a record may hold. */
  static readonly MAX_ACTIONS = 1000

  /** The injected storage, or `undefined` to use `localStorage`. */
  readonly #storage: RunStorage | undefined

  /** The run being recorded, or `null` before `begin`. */
  #session: RunSession | null = null

  /**
   * Creates a recorder.
   *
   * @param storage - The storage to use; defaults to `globalThis.localStorage`, read inside `try`.
   */
  constructor(storage?: RunStorage) {
    this.#storage = storage
  }

  /**
   * Starts recording `session`. Writes nothing: the first successful
   * {@link RunRecorder.record} (or an explicit {@link RunRecorder.save}) stores it, so opening a
   * friend's link does not overwrite a run in progress before the player acts.
   *
   * @param session - The run to record.
   */
  begin(session: RunSession): void {
    this.#session = session
  }

  /**
   * Appends an admitted action and saves the run. Non-user events are ignored; nothing is written
   * when the run is a dev fast-forward (`targetRound !== 1`).
   *
   * @param action - The action that took effect.
   * @returns False when the action was not stored (no run, not a user action, fast-forward, or
   *   storage refused, FR-12.6); otherwise true.
   */
  record(action: RecordedAction | TypedEvent): boolean {
    const session = this.#session
    if (session === null || !RunRecorder.isUserAction(action) || session.targetRound !== 1) return false
    this.#session = { ...session, actions: [...session.actions, action] }
    return this.save()
  }

  /** The run being recorded, or `null`. */
  get session(): RunSession | null {
    return this.#session
  }

  /**
   * Stores the run being recorded.
   *
   * @returns True when stored; false when there is no run or storage refused (FR-12.6).
   */
  save(): boolean {
    if (this.#session === null) return false
    try {
      this.#store().setItem(RunRecorder.STORAGE_KEY, JSON.stringify(this.#session))
      return true
    } catch {
      return false
    }
  }

  /**
   * Loads the stored run. It is returned only when {@link RunRecorder.validate} accepts it and
   * {@link RunRecorder.restore} can replay it; otherwise the record is cleared, so the caller starts
   * a new run and the bad record is never appended to (FR-12.4).
   *
   * @returns The stored run, or `null`.
   * @throws rethrows a non-`GameError` exception from `Game` during the replay check.
   */
  load(): RunSession | null {
    let raw: string | null
    try {
      raw = this.#store().getItem(RunRecorder.STORAGE_KEY)
    } catch {
      return null
    }
    if (raw === null) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      this.clear()
      return null
    }
    const session = RunRecorder.validate(parsed)
    if (session === null || RunRecorder.restore(session) === null) {
      this.clear()
      return null
    }
    return session
  }

  /** Removes the stored run (FR-12.5: completed or abandoned). Never throws. */
  clear(): void {
    try {
      this.#store().removeItem(RunRecorder.STORAGE_KEY)
    } catch {
      /* Storage may be unavailable in private browsing. */
    }
  }

  /**
   * Validates an untrusted stored value with the reference rules: id non-blank, `tutorial`
   * boolean, seed a safe integer 0…4294967295, mode free/daily/challenge, at most
   * {@link RunRecorder.MAX_ACTIONS} actions that are all user actions with well-formed payloads
   * (die color and value 1…6, position 0…3), `targetRound === 1`, optional `patternId` string,
   * optional `targetScore` 0…1 000 000.
   *
   * @param value - The parsed stored value.
   * @returns The value as a session, or `null` when any rule fails.
   */
  static validate(value: unknown): RunSession | null {
    if (typeof value !== 'object' || value === null) return null
    const v = value as Record<string, unknown>
    if (
      typeof v['id'] !== 'string' ||
      v['id'].trim().length === 0 ||
      typeof v['tutorial'] !== 'boolean' ||
      !Number.isSafeInteger(v['seed']) ||
      (v['seed'] as number) < 0 ||
      (v['seed'] as number) > 4294967295 ||
      !MODES.has(v['mode']) ||
      !Array.isArray(v['actions']) ||
      v['actions'].length > RunRecorder.MAX_ACTIONS ||
      v['targetRound'] !== 1
    ) {
      return null
    }
    for (const action of v['actions'] as unknown[]) {
      if (!RunRecorder.#isWellFormedAction(action)) return null
    }
    if (v['patternId'] !== undefined && typeof v['patternId'] !== 'string') return null
    if (
      v['targetScore'] !== undefined &&
      (!Number.isSafeInteger(v['targetScore']) ||
        (v['targetScore'] as number) < 0 ||
        (v['targetScore'] as number) > 1000000)
    ) {
      return null
    }
    return value as RunSession
  }

  /**
   * Restores a run by replaying its user actions through a new `Game` (non-user events are
   * skipped), reproducing the statechart's automatic deadlock escape after each action: while the
   * game is drafting or placing and no legal move exists, the round is forfeited (FR-6.2).
   *
   * @param run - The seed and the recorded actions (untrusted).
   * @returns The restored game, or `null` when the rules refuse any action (a `GameError`).
   * @throws rethrows any non-`GameError` exception from `Game`.
   */
  static restore(run: ReplayableRun): Game | null {
    const game = new Game(createGameConfig(run.seed))
    try {
      for (const action of run.actions) {
        if (!RunRecorder.isUserAction(action)) continue
        RunRecorder.#apply(game, action)
        while ((game.phase === 'draft' || game.phase === 'place') && !game.hasLegalMove()) {
          game.forfeitRound()
        }
      }
    } catch (error) {
      if (error instanceof GameError) return null
      throw error
    }
    return game
  }

  /**
   * Whether a value is one of the five user actions (by its `type` only).
   *
   * @param value - Any value.
   * @returns True for a `CHOOSE_PATTERN`, `SELECT_DIE`, `PLACE_DIE`, `CANCEL_SELECTION` or
   *   `REFRESH_DRAFT` event.
   */
  static isUserAction(value: unknown): value is RecordedAction {
    return (
      typeof value === 'object' &&
      value !== null &&
      USER_ACTIONS.has((value as Record<string, unknown>)['type'] as string)
    )
  }

  /**
   * Whether a stored action is a user action with a well-formed payload.
   *
   * @param action - The stored action.
   * @returns True when it may be replayed.
   */
  static #isWellFormedAction(action: unknown): boolean {
    if (!RunRecorder.isUserAction(action)) return false
    const a = action as Record<string, unknown>
    if (a['type'] === 'CHOOSE_PATTERN') return typeof a['id'] === 'string'
    if (a['type'] === 'SELECT_DIE') {
      const die = a['die'] as Record<string, unknown> | null | undefined
      return (
        typeof die === 'object' &&
        die !== null &&
        COLORS.has(die['color']) &&
        Number.isInteger(die['value']) &&
        (die['value'] as number) >= 1 &&
        (die['value'] as number) <= 6
      )
    }
    if (a['type'] === 'PLACE_DIE') {
      const position = a['position'] as Record<string, unknown> | null | undefined
      return (
        typeof position === 'object' &&
        position !== null &&
        Number.isInteger(position['row']) &&
        Number.isInteger(position['col']) &&
        (position['row'] as number) >= 0 &&
        (position['row'] as number) <= 3 &&
        (position['col'] as number) >= 0 &&
        (position['col'] as number) <= 3
      )
    }
    return true
  }

  /**
   * Applies one user action to the game.
   *
   * @param game - The game.
   * @param action - The action.
   * @throws GameError when the rules refuse it.
   */
  static #apply(game: Game, action: RecordedAction): void {
    switch (action.type) {
      case 'CHOOSE_PATTERN':
        game.choosePattern(action.id)
        break
      case 'SELECT_DIE':
        game.selectDie(action.die)
        break
      case 'PLACE_DIE':
        game.placeDie(action.position)
        break
      case 'CANCEL_SELECTION':
        game.cancelSelection()
        break
      case 'REFRESH_DRAFT':
        game.refreshDraft()
        break
    }
  }

  /**
   * The storage to use.
   *
   * @returns The injected storage, or `globalThis.localStorage` (may throw when unavailable).
   */
  #store(): RunStorage {
    return this.#storage ?? globalThis.localStorage
  }
}
