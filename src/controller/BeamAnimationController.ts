import { createActor } from 'xstate'
import type { Actor } from 'xstate'
import { AbstractController } from '@mvc'
import { BeamTracer } from '@model'
import type { BeamPath, BeamSegment, Game, GameEvent } from '@model'
import { applyStep, beamStatechart, classifyStep } from './beamStatechart'
import type { BeamStatechartContext } from './beamStatechart'

/** The timer functions the controller uses; injectable so tests can drive time by hand. */
export interface Scheduler {
  /**
   * Starts a repeating timer.
   *
   * @param fn - Called on every tick.
   * @param ms - Interval in milliseconds.
   * @returns A handle for {@link Scheduler.clearInterval}.
   */
  setInterval(fn: () => void, ms: number): unknown
  /**
   * Stops a repeating timer.
   *
   * @param handle - A handle from {@link Scheduler.setInterval}.
   */
  clearInterval(handle: unknown): void
  /**
   * Starts a one-shot timer.
   *
   * @param fn - Called once.
   * @param ms - Delay in milliseconds.
   * @returns A handle for {@link Scheduler.clearTimeout}.
   */
  setTimeout(fn: () => void, ms: number): unknown
  /**
   * Cancels a one-shot timer.
   *
   * @param handle - A handle from {@link Scheduler.setTimeout}.
   */
  clearTimeout(handle: unknown): void
}

/** One consumed beam segment, with the presentation numbers the view draws. */
export interface BeamStep {
  /** The consumed segment (from the `BeamTracer`). */
  readonly segment: BeamSegment
  /** Its index in the path. */
  readonly index: number
  /** Scoring multiplier of this strike; 1 for empty cells. */
  readonly multiplier: number
  /** True when the next segment changes direction (the die turned the light). */
  readonly bent: boolean
  /** The beam statechart state this step belongs to. */
  readonly state: 'traveling' | 'refracting' | 'lockedStraight'
}

/** Running tally of the beam being played. */
export interface BeamRun {
  /** Points scored so far. */
  readonly points: number
  /** Multiplier of the last strike. */
  readonly multiplier: number
  /** Dice struck so far. */
  readonly strikes: number
}

/** Receives beam playback, step by step, for drawing. */
export interface BeamPlaybackListener {
  /**
   * A new path starts playing.
   *
   * @param path - The path.
   */
  onStart(path: BeamPath): void
  /**
   * One segment was consumed.
   *
   * @param step - The step.
   * @param run - The running tally after the step.
   */
  onStep(step: BeamStep, run: BeamRun): void
  /** The path is fully drawn (the view sets `data-settled`). */
  onSettled(): void
}

/** Read-only view of the playback so far, for a listener that attaches late. */
export interface BeamPlaybackState {
  /** The path being played, or `null` when none was played yet. */
  readonly path: BeamPath | null
  /** Every step emitted so far for that path. */
  readonly steps: readonly BeamStep[]
  /** The running tally. */
  readonly run: BeamRun
  /** Whether the path is fully drawn. */
  readonly settled: boolean
}

/** Options of a {@link BeamAnimationController}. */
export interface BeamAnimationControllerOptions {
  /** The timers to use; defaults to the global ones. */
  readonly scheduler?: Scheduler
  /** True when the viewer prefers reduced motion (NFR-5.6): every beam completes at once. */
  readonly reducedMotion?: boolean
}

/** The global timers, wrapped so the handle type stays opaque. */
const GLOBAL_SCHEDULER: Scheduler = {
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** An empty running tally. */
const EMPTY_RUN: BeamRun = Object.freeze({ points: 0, multiplier: 1, strikes: 0 })

/**
 * The beam animation controller (MVC_RoseWindow.md §4, class 26). It listens for the model's
 * `BeamTracedEvent`, owns one beam statechart actor per path, and paces playback: one step every
 * {@link BeamAnimationController.STEP_MS}, then a {@link BeamAnimationController.TAIL_MS} tail
 * before it reports completion through `onFinished` (wired to `GameController.beamAnimationDone()`,
 * which releases the `illuminate` gate). It supports pause and resume (FR-17.1) and completes at
 * once under reduced motion (NFR-5.6). The presentation arithmetic (scoring multiplier, bend flag,
 * running tally) lives here; the view only draws what it is told. No timer runs while no beam is
 * playing (NFR-3.4).
 */
export class BeamAnimationController extends AbstractController<Game> {
  /** Milliseconds per beam step: the pacing of the reference `BeamLayer`. */
  static readonly STEP_MS = 400

  /** Milliseconds the settled beam stays before completion is reported (reference `BeamLayer`). */
  static readonly TAIL_MS = 450

  /** The actor replaying the current path, or `null` when none was played. */
  #actor: Actor<typeof beamStatechart> | null = null

  /** The path being played. */
  #path: BeamPath | null = null

  /** Steps emitted for the current path. */
  #steps: BeamStep[] = []

  /** Running tally of the current path. */
  #run: BeamRun = EMPTY_RUN

  /** Whether the current path is fully drawn. */
  #settled = false

  /** Whether `onFinished` was called for the current path. */
  #finished = true

  /** The step interval handle, or `null`. */
  #interval: unknown = null

  /** The completion timeout handle, or `null`. */
  #tail: unknown = null

  /** Whether playback is paused. */
  #paused = false

  /** Removes the model listener, or `null` when not attached. */
  #detach: (() => void) | null = null

  /** The timers. */
  readonly #scheduler: Scheduler

  /** Whether beams complete at once. */
  readonly #reducedMotion: boolean

  /** Called once per path when its playback is complete. */
  readonly #onFinished: () => void

  /** Playback listeners. */
  readonly #playback = new Set<BeamPlaybackListener>()

  /**
   * Creates the controller. Call {@link BeamAnimationController.attach} to start listening.
   *
   * @param model - The game whose beams are played.
   * @param onFinished - Called once per path when its playback (tail included) is complete.
   * @param options - Scheduler and reduced motion.
   */
  constructor(model: Game, onFinished: () => void, options: BeamAnimationControllerOptions = {}) {
    super(model)
    this.#onFinished = onFinished
    this.#scheduler = options.scheduler ?? GLOBAL_SCHEDULER
    this.#reducedMotion = options.reducedMotion ?? false
  }

  /**
   * Starts listening for `beamTraced` events. Idempotent.
   *
   * @returns A function that stops listening.
   */
  attach(): () => void {
    if (this.#detach === null) {
      this.#detach = this.model.addModelListener({
        modelChanged: (event: GameEvent) => {
          if (event.kind === 'beamTraced') this.play(event.path)
        },
      })
    }
    return () => {
      this.#detach?.()
      this.#detach = null
    }
  }

  /**
   * Plays the last scored round's beam when its event was published before
   * {@link BeamAnimationController.attach}: a run restored onto a blocked draft is forfeited while
   * the `GameController` is being created, before anything listens, and the game would otherwise
   * wait in `round.illuminate` for ever. Traces the current window from the last used entry with
   * the `BeamTracer`.
   *
   * @returns True when a beam was started; false when one is playing or no round is scored.
   */
  recover(): boolean {
    if (this.isPlaying) return false
    const gameWindow = this.model.window
    const entry = this.model.entrySequence[this.model.roundScores.length - 1]
    if (gameWindow === null || entry === undefined) return false
    this.play(new BeamTracer(this.model.config.multiplierCap).trace(gameWindow.dice, entry))
    return true
  }

  /**
   * Registers a playback listener.
   *
   * @param listener - The listener.
   * @returns A function that removes it.
   */
  addPlaybackListener(listener: BeamPlaybackListener): () => void {
    this.#playback.add(listener)
    return () => {
      this.#playback.delete(listener)
    }
  }

  /** The playback so far, for a listener that attaches after it started. */
  get playbackState(): BeamPlaybackState {
    return { path: this.#path, steps: [...this.#steps], run: this.#run, settled: this.#settled }
  }

  /**
   * Plays a path, stopping any running playback first (without reporting it finished). Under
   * reduced motion (NFR-5.6) every step is emitted at once with no interval, then `onSettled`, and
   * `onFinished` follows through a 0 ms timeout: never synchronously, because `beamTraced` is
   * published while the game statechart is still handling `PLACE_DIE`, and a synchronous
   * completion would be refused and leave the game in `illuminate`.
   *
   * @param path - The traced path.
   */
  play(path: BeamPath): void {
    this.#stopPlayback()
    this.#path = path
    this.#steps = []
    this.#run = EMPTY_RUN
    this.#settled = false
    this.#finished = false
    this.#actor = createActor(beamStatechart, {
      input: { path, multiplierCap: this.model.config.multiplierCap, reducedMotion: this.#reducedMotion },
    }).start()
    for (const listener of [...this.#playback]) listener.onStart(path)
    if (this.#reducedMotion) {
      this.#emitAll(path)
      this.#settle(0)
    } else if (!this.#paused) {
      this.#startInterval()
    }
  }

  /**
   * Sends one `ADVANCE`. When it consumed a segment, builds and emits that step.
   *
   * @returns The step, or `null` when no segment was consumed (leaving a dwell state, terminating,
   *   or nothing playing).
   */
  advance(): BeamStep | null {
    const actor = this.#actor
    if (actor === null || actor.getSnapshot().status === 'done') return null
    const before = actor.getSnapshot().context
    actor.send({ type: 'ADVANCE' })
    const after = actor.getSnapshot()
    if (after.context.index <= before.index) return null
    const state = after.value as BeamStep['state'] | 'terminated'
    return this.#emit(before.index, state === 'terminated' ? 'traveling' : state)
  }

  /** Pauses playback (FR-17.1): clears the interval and any completion timeout; nothing is lost. */
  pause(): void {
    this.#paused = true
    this.#clearTimers()
  }

  /** Resumes playback from the current actor state; no step is lost or repeated. */
  resume(): void {
    if (!this.#paused) return
    this.#paused = false
    if (this.#path === null || this.#finished) return
    if (this.#settled) this.#settle(this.#reducedMotion ? 0 : BeamAnimationController.TAIL_MS)
    else this.#startInterval()
  }

  /** Clears the timers, stops the actor and stops listening. */
  dispose(): void {
    this.#stopPlayback()
    this.#detach?.()
    this.#detach = null
  }

  /** The beam statechart state, or `null` when no beam was played. */
  get stateValue(): string | null {
    return this.#actor === null ? null : String(this.#actor.getSnapshot().value)
  }

  /** True from `play` until `onFinished` was called. */
  get isPlaying(): boolean {
    return this.#path !== null && !this.#finished
  }

  /** Starts the step interval. */
  #startInterval(): void {
    this.#interval = this.#scheduler.setInterval(() => this.#tick(), BeamAnimationController.STEP_MS)
  }

  /** One interval tick: settle when the replay is done, otherwise advance one step. */
  #tick(): void {
    if (this.#actor?.getSnapshot().status === 'done') this.#settle(BeamAnimationController.TAIL_MS)
    else this.advance()
  }

  /**
   * Marks the path settled (once), stops the interval and schedules completion.
   *
   * @param delay - Milliseconds before `onFinished`.
   */
  #settle(delay: number): void {
    this.#clearTimers()
    if (!this.#settled) {
      this.#settled = true
      for (const listener of [...this.#playback]) listener.onSettled()
    }
    if (this.#paused) return
    this.#tail = this.#scheduler.setTimeout(() => {
      this.#tail = null
      this.#finished = true
      this.#onFinished()
    }, delay)
  }

  /**
   * Emits one step per segment at once (reduced motion); the actor is already done. Each step's
   * state comes from {@link classifyStep} and the context advances by {@link applyStep}, the same
   * pure step the statechart uses.
   *
   * @param path - The path.
   */
  #emitAll(path: BeamPath): void {
    let context: BeamStatechartContext = {
      path,
      multiplierCap: this.model.config.multiplierCap,
      reducedMotion: false,
      index: 0,
      multiplier: 1,
      lockout: 0,
    }
    for (let index = 0; index < path.segments.length; index++) {
      const kind = classifyStep(context)
      this.#emit(index, kind === 'bend' ? 'refracting' : kind === 'locked' ? 'lockedStraight' : 'traveling')
      context = applyStep(context)
    }
  }

  /**
   * Builds the step for segment `index`, updates the tally and notifies the listeners.
   *
   * @param index - The consumed segment's index.
   * @param state - The statechart state of the step.
   * @returns The step.
   */
  #emit(index: number, state: BeamStep['state']): BeamStep {
    const segments = this.#path!.segments
    const segment = segments[index]!
    let multiplier = 1
    let bent = false
    if (segment.die !== null) {
      multiplier = segment.die.value > 0 ? Math.round(segment.points / segment.die.value) : 1
      const next = segments[index + 1]
      bent = next !== undefined && next.direction.name !== segment.direction.name
      this.#run = {
        points: this.#run.points + segment.points,
        multiplier,
        strikes: this.#run.strikes + 1,
      }
    }
    const step: BeamStep = { segment, index, multiplier, bent, state }
    this.#steps.push(step)
    for (const listener of [...this.#playback]) listener.onStep(step, this.#run)
    return step
  }

  /** Clears the interval and the completion timeout. */
  #clearTimers(): void {
    if (this.#interval !== null) this.#scheduler.clearInterval(this.#interval)
    if (this.#tail !== null) this.#scheduler.clearTimeout(this.#tail)
    this.#interval = null
    this.#tail = null
  }

  /** Stops the running playback (timers and actor) without reporting it finished. */
  #stopPlayback(): void {
    this.#clearTimers()
    this.#actor?.stop()
    this.#finished = true
  }
}
