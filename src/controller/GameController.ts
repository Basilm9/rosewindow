import { createActor } from 'xstate'
import type { Actor, SnapshotFrom, Snapshot, Subscription } from 'xstate'
import { AbstractController } from '@mvc'
import type { Feedback } from '@mvc'
import { GameError, PlacementValidator, REFRACTION_BY_COLOR, ScoreCalculator } from '@model'
import type {
  DieColor,
  DieData,
  Game,
  GameViolation,
  PlacementViolation,
  Position,
  Refraction,
  ScoreLine,
} from '@model'
import { gameStatechart, statePath } from './gameStatechart'
import type { GameStatechartEvent } from './gameStatechart'

/** A player action: the statechart events a gesture may send (and a recorded run replays). */
export type GameAction = Extract<
  GameStatechartEvent,
  Readonly<Record<'type', 'CHOOSE_PATTERN' | 'SELECT_DIE' | 'PLACE_DIE' | 'CANCEL_SELECTION' | 'REFRESH_DRAFT'>>
>

/** A snapshot of the game statechart actor. */
export type GameSnapshot = SnapshotFrom<typeof gameStatechart>

/** Read-only face of the model handed to views: queries and listener registration, no mutators. */
export type GameReadModel = Pick<
  Game,
  | 'phase'
  | 'round'
  | 'window'
  | 'draftPool'
  | 'hand'
  | 'refreshesRemaining'
  | 'placementsRemaining'
  | 'currentEntry'
  | 'entrySequence'
  | 'roundScores'
  | 'totalScore'
  | 'report'
  | 'config'
  | 'offeredPatterns'
  | 'objectives'
  | 'legalPlacementsFor'
  | 'addModelListener'
  | 'removeModelListener'
>

/**
 * What a placement or selection refusal tells the view; `violation` carries the detail (FR-4.11:
 * which demand; FR-4.12: which neighbours).
 */
export interface GameFeedback extends Feedback {
  /** The structured violation, when the refusal came from a placement law or a `GameError`. */
  readonly violation?: GameViolation
}

/** Options of a {@link GameController}. */
export interface GameControllerOptions {
  /** When true, the statechart's beam gate passes straight through (tests, headless runs). */
  readonly skipAnimations?: boolean
  /** Called once per player action that took effect (used to record the run, prompt 55). */
  readonly onAction?: (action: GameAction) => void
}

/** The event types that are player actions (see {@link GameAction}). */
const ACTION_TYPES: ReadonlySet<GameStatechartEvent['type']> = new Set([
  'CHOOSE_PATTERN',
  'SELECT_DIE',
  'PLACE_DIE',
  'CANCEL_SELECTION',
  'REFRESH_DRAFT',
])

/**
 * What a die's color does to the beam, for drawing only (views may not import the table's value
 * from `@model`).
 *
 * @param color - The die color.
 * @returns The refraction the color applies.
 */
export function refractionOf(color: DieColor): Refraction {
  return REFRACTION_BY_COLOR[color]
}

/**
 * The game controller (MVC_RoseWindow.md §4, class 25): the single gateway from user gestures to
 * the game statechart. It owns the statechart actor; each gesture becomes one statechart event,
 * sent only when `snapshot.can(event)` allows it (NFR-2.3, NFR-6.5). Every refusal and every
 * `GameError` is reported to the attached {@link mvc!View} as non-blocking feedback; the model is
 * never touched by a refused gesture. No React: views reach it through `useGameController` and
 * `useGameSnapshot` (`src/view/gameControllerHooks.ts`) and read state through
 * {@link GameController.getSnapshot} and {@link GameController.game}.
 */
export class GameController extends AbstractController<Game> {
  /** The running statechart actor. */
  #actor: Actor<typeof gameStatechart>

  /** The actor subscription that forwards snapshots to the listeners. */
  #subscription: Subscription | null = null

  /** The snapshot persisted by {@link GameController.stop}, restored by the next start. */
  #persisted: Snapshot<unknown> | null = null

  /** Whether the actor is currently running. */
  #running = false

  /** Whether the beam animation gate is skipped. */
  readonly #skipAnimations: boolean

  /** Called once per player action that took effect. */
  readonly #onAction: ((action: GameAction) => void) | undefined

  /** Snapshot listeners (for `useSyncExternalStore`). */
  readonly #listeners = new Set<(snapshot: GameSnapshot) => void>()

  /** The last state path that was not `paused`: where RESUME returns. */
  #lastActivePath = 'setup'

  /**
   * Creates the statechart actor for `model` and starts it; its `setup` boot transitions put it
   * in step with a pre-advanced or restored model.
   *
   * @param model - The game to drive.
   * @param options - Animation skipping and the action callback.
   */
  constructor(model: Game, options: GameControllerOptions = {}) {
    super(model)
    this.#skipAnimations = options.skipAnimations ?? false
    this.#onAction = options.onAction
    this.#actor = this.#createActor(null)
    this.start()
  }

  /**
   * Starts the actor. Idempotent. After {@link GameController.stop} it recreates the actor from the
   * persisted snapshot, because a stopped XState v5 actor cannot restart (React 19 StrictMode runs
   * effect cleanups twice).
   */
  start(): void {
    if (this.#running) return
    if (this.#persisted !== null) {
      this.#actor = this.#createActor(this.#persisted)
      this.#persisted = null
    }
    this.#subscribe()
    this.#actor.start()
    this.#running = true
    this.#track(this.#actor.getSnapshot())
  }

  /** Persists the actor's snapshot and stops it; the next {@link GameController.start} resumes it. */
  stop(): void {
    if (!this.#running) return
    this.#persisted = this.#actor.getPersistedSnapshot()
    this.#subscription?.unsubscribe()
    this.#subscription = null
    this.#actor.stop()
    this.#running = false
  }

  /**
   * The current statechart snapshot.
   *
   * @returns The actor's snapshot.
   */
  getSnapshot(): GameSnapshot {
    return this.#actor.getSnapshot()
  }

  /**
   * Registers a snapshot listener, notified on every actor snapshot change, refused actions
   * included (for `useSyncExternalStore`).
   *
   * @param listener - Called with each new snapshot.
   * @returns A function that removes the listener.
   */
  subscribe(listener: (snapshot: GameSnapshot) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** The current state path (`'setup'`, `'round.draft'`, …); `'paused'` while paused. */
  get statePath(): string {
    return statePath(this.getSnapshot())
  }

  /**
   * The path the board should show: {@link GameController.statePath}, or while paused the path
   * RESUME returns to (what the board behind the pause menu shows).
   */
  get viewPath(): string {
    const path = this.statePath
    return path === 'paused' ? this.#lastActivePath : path
  }

  /** The read-only face of the model for views. */
  get game(): GameReadModel {
    return this.model
  }

  /**
   * Whether the statechart would accept `event` now.
   *
   * @param event - The event to test.
   * @returns True when the current snapshot can take the event.
   */
  can(event: GameStatechartEvent): boolean {
    return this.getSnapshot().can(event)
  }

  /**
   * Sends a player action.
   *
   * @param action - The action to send.
   * @returns True when the action took effect.
   * @throws rethrows any non-`GameError` exception.
   */
  dispatch(action: GameAction): boolean {
    return this.#send(action)
  }

  /**
   * Chooses one of the offered patterns.
   *
   * @param id - The pattern id.
   * @returns True when the pattern was chosen.
   * @throws rethrows any non-`GameError` exception.
   */
  choosePattern(id: string): boolean {
    return this.#send({ type: 'CHOOSE_PATTERN', id })
  }

  /**
   * Takes a die from the draft pool into hand.
   *
   * @param die - The die to select (plain data is enough).
   * @returns True when the die was selected.
   * @throws rethrows any non-`GameError` exception.
   */
  selectDie(die: DieData): boolean {
    return this.#send({ type: 'SELECT_DIE', die })
  }

  /**
   * Places the held die.
   *
   * @param position - The target cell.
   * @returns True when the die was placed.
   * @throws rethrows any non-`GameError` exception.
   */
  placeDie(position: Position): boolean {
    return this.#send({ type: 'PLACE_DIE', position })
  }

  /**
   * Returns the held die to the pool.
   *
   * @returns True when a die was returned.
   * @throws rethrows any non-`GameError` exception.
   */
  cancelSelection(): boolean {
    return this.#send({ type: 'CANCEL_SELECTION' })
  }

  /**
   * Recasts the draft once per run (FR-11); sends `REFRESH_DRAFT`.
   *
   * @returns True when the draft was recast.
   * @throws rethrows any non-`GameError` exception.
   */
  recast(): boolean {
    return this.#send({ type: 'REFRESH_DRAFT' })
  }

  /**
   * Suspends the run (FR-17.1).
   *
   * @returns True when the run was paused.
   * @throws rethrows any non-`GameError` exception.
   */
  pause(): boolean {
    return this.#send({ type: 'PAUSE' })
  }

  /**
   * Resumes the run where it was suspended (FR-17.1).
   *
   * @returns True when the run was resumed.
   * @throws rethrows any non-`GameError` exception.
   */
  resume(): boolean {
    return this.#send({ type: 'RESUME' })
  }

  /**
   * Reports that the beam animation finished (`BEAM_ANIMATION_DONE`).
   *
   * @returns True when the statechart left the beam gate.
   * @throws rethrows any non-`GameError` exception.
   */
  beamAnimationDone(): boolean {
    return this.#send({ type: 'BEAM_ANIMATION_DONE' })
  }

  /**
   * Hover-preview legality of the held die for every cell, from the pure validator (NFR-3.2);
   * presentation only, enforcement stays in the statechart guards.
   *
   * @returns Violation per cell keyed `"row,col"` (`null` = legal); empty when no die is held.
   */
  legalPreview(): ReadonlyMap<string, PlacementViolation | null> {
    const preview = new Map<string, PlacementViolation | null>()
    const hand = this.model.hand
    const gameWindow = this.model.window
    if (hand !== null && gameWindow !== null) {
      const validator = new PlacementValidator()
      for (let row = 0; row < gameWindow.gridSize; row++) {
        for (let col = 0; col < gameWindow.gridSize; col++) {
          const target: Position = { row, col }
          preview.set(
            `${row},${col}`,
            validator.findViolation({
              grid: gameWindow.dice,
              constraints: gameWindow.constraints,
              pool: [hand],
              die: hand,
              target,
            }),
          )
        }
      }
    }
    return preview
  }

  /**
   * Objective points the window would earn right now (scorer with `beamTotal: 0`), presentation
   * only.
   *
   * @returns One line per objective, or none before a pattern is chosen.
   */
  objectiveLines(): readonly ScoreLine[] {
    const gameWindow = this.model.window
    if (gameWindow === null) return []
    return new ScoreCalculator(this.model.config.tiers).calculate({
      grid: gameWindow.dice,
      objectives: this.model.objectives,
      beamTotal: 0,
    }).lines
  }

  /**
   * Sends one event through the statechart.
   *
   * 1. If the current snapshot cannot take the event, returns `false`; the model is untouched
   *    (NFR-2.3, NFR-6.5).
   * 2. Sends it. XState v5 does not rethrow an exception thrown inside an action: the actor stops
   *    with `status === 'error'`. In that case the actor is rebuilt from the model (its `setup`
   *    boot transitions resync it) and started, the listeners are notified, and a `GameError` is
   *    reported to the view as feedback (`false`); any other exception is rethrown.
   * 3. Otherwise a stored `lastRejection` or `lastError` is reported as feedback (`false`); else the
   *    `onAction` callback runs for a player action and the result is `true`.
   *
   * @param event - The event to send.
   * @returns True when the event took effect.
   * @throws rethrows any non-`GameError` exception.
   */
  #send(event: GameStatechartEvent): boolean {
    if (!this.#actor.getSnapshot().can(event)) return false
    this.#actor.send(event)
    const snapshot = this.#actor.getSnapshot()
    if (snapshot.status === 'error') {
      const error = snapshot.error
      this.#subscription?.unsubscribe()
      this.#subscription = null
      this.#actor = this.#createActor(null)
      this.#subscribe()
      this.#actor.start()
      this.#running = true
      this.#notify(this.#actor.getSnapshot())
      if (error instanceof GameError) {
        const feedback: GameFeedback = {
          kind: error.violation.kind,
          message: error.message,
          violation: error.violation,
        }
        this.view?.showFeedback(feedback)
        return false
      }
      throw error
    }
    const { lastError, lastRejection } = snapshot.context
    if (lastRejection !== null) {
      const feedback: GameFeedback = {
        kind: lastRejection.violation.kind,
        message: lastError ?? lastRejection.violation.kind,
        position: lastRejection.position,
        violation: lastRejection.violation,
      }
      this.view?.showFeedback(feedback)
      return false
    }
    if (lastError !== null) {
      const feedback: GameFeedback = { kind: 'rejected', message: lastError }
      this.view?.showFeedback(feedback)
      return false
    }
    if (ACTION_TYPES.has(event.type)) this.#onAction?.(event as GameAction)
    return true
  }

  /**
   * Creates (not starts) a statechart actor for the model.
   *
   * @param snapshot - A persisted snapshot to restore, or `null` to boot from the model.
   * @returns The new actor.
   */
  #createActor(snapshot: Snapshot<unknown> | null): Actor<typeof gameStatechart> {
    const input = { game: this.model, skipAnimations: this.#skipAnimations }
    return snapshot === null
      ? createActor(gameStatechart, { input })
      : createActor(gameStatechart, { input, snapshot })
  }

  /** Subscribes to the current actor; the `error` observer only keeps the error from going unhandled. */
  #subscribe(): void {
    this.#subscription = this.#actor.subscribe({
      next: (snapshot) => this.#notify(snapshot),
      error: () => {},
    })
  }

  /**
   * Records the active path and forwards a snapshot to every listener.
   *
   * @param snapshot - The new snapshot.
   */
  #notify(snapshot: GameSnapshot): void {
    this.#track(snapshot)
    for (const listener of [...this.#listeners]) listener(snapshot)
  }

  /**
   * Updates the last active path unless the snapshot is paused.
   *
   * @param snapshot - The snapshot to record.
   */
  #track(snapshot: GameSnapshot): void {
    const path = statePath(snapshot)
    if (path !== 'paused') this.#lastActivePath = path
  }
}
