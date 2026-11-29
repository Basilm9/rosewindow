import { assign, setup } from 'xstate'
import { DEFAULT_MULTIPLIER_CAP, REFRACTION_BY_COLOR } from '@model'
import type { DieData } from '@model'

/**
 * The beam statechart (MVC_RoseWindow.md §6), owned by `BeamAnimationController` (prompt 53):
 * `traveling → refracting / lockedStraight (dwell states) → … → terminated`. It replays a finished
 * beam path segment by segment so the view can pace the animation; the `BeamTracer` already decided
 * the beam law, and this machine never re-decides it.
 *
 * `ADVANCE` consumes the next segment. A bending die moves the machine through `refracting` (flare
 * the die, multiplier climbs); a die under lockout moves through `lockedStraight`; empty and
 * straight-colour cells keep it `traveling`. Running out of segments terminates. `SKIP`, or the
 * `reducedMotion` input (NFR-5.6), completes at once with the same final context.
 */

/** One step of a playable path: the die struck there, if any. */
export interface PlayableSegment {
  /** The die in the cell, or `null` for an empty pane. */
  readonly die: DieData | null
}

/**
 * The only part of a path this machine reads. The model's `BeamPath` satisfies it, and so does the
 * legacy plain path the old test and `BeamLayer` still pass.
 */
export interface PlayablePath {
  /** The traversed cells, in beam order. */
  readonly segments: readonly PlayableSegment[]
}

/** Input of {@link beamStatechart}. */
export interface BeamStatechartInput {
  /** The finished beam path to replay. */
  readonly path: PlayablePath
  /** The multiplier cap; defaults to the game's 5. */
  readonly multiplierCap?: number
  /** True when the viewer prefers reduced motion (NFR-5.6): finish at once. */
  readonly reducedMotion?: boolean
}

/** Context of {@link beamStatechart}. */
export interface BeamStatechartContext {
  /** The path being replayed. */
  readonly path: PlayablePath
  /** The multiplier cap. */
  readonly multiplierCap: number
  /** Whether the replay completes at once. */
  readonly reducedMotion: boolean
  /** Index of the NEXT segment to consume. */
  readonly index: number
  /** The current multiplier. */
  readonly multiplier: number
  /** Cells left in the straight lockout after the last bend. */
  readonly lockout: number
}

/** Events of {@link beamStatechart}. */
export type BeamStatechartEvent =
  | {
      /** Consume the next beam step (or leave a dwell state). */
      readonly type: 'ADVANCE'
    }
  | {
      /** Finish the replay at once. */
      readonly type: 'SKIP'
    }

/** What the next step of the replay is. */
export type BeamStepKind = 'bend' | 'locked' | 'straight' | 'exhausted'

/**
 * Classifies the next step of the replay; shared by the guards, the actions and `completeAll`.
 *
 * @param context - The current context.
 * @returns `'exhausted'` past the last segment; `'bend'` for a die that turns the beam with no
 *   lockout; `'locked'` for a die under lockout; otherwise `'straight'`.
 */
export function classifyStep(context: BeamStatechartContext): BeamStepKind {
  if (context.index >= context.path.segments.length) return 'exhausted'
  const segment = context.path.segments[context.index]!
  if (segment.die === null) return 'straight'
  if (context.lockout > 0) return 'locked'
  return REFRACTION_BY_COLOR[segment.die.color] === 'straight' ? 'straight' : 'bend'
}

/**
 * Applies the next step of the replay. The `BeamTracer` is the authority on the beam law; this
 * copies the reference machine's resolutions of the SRS ambiguities (NFR-4.6): a struck die scores
 * before its own bend, so the multiplier rises on the bend itself; after a bend on a die of value V
 * the beam is locked straight for V − 1 cells; the multiplier never exceeds the cap.
 *
 * @param context - The current context.
 * @returns The context after the step (unchanged when the path is exhausted).
 */
export function applyStep(context: BeamStatechartContext): BeamStatechartContext {
  const kind = classifyStep(context)
  if (kind === 'exhausted') return context
  if (kind === 'bend') {
    const die = context.path.segments[context.index]!.die!
    return {
      ...context,
      index: context.index + 1,
      multiplier: Math.min(context.multiplier + 1, context.multiplierCap),
      lockout: die.value - 1,
    }
  }
  return { ...context, index: context.index + 1, lockout: Math.max(0, context.lockout - 1) }
}

/**
 * Applies every remaining step. Bounded by the path length, so it terminates (NFR-1.4).
 *
 * @param context - The current context.
 * @returns The context at the end of the path.
 */
function completeAllSteps(context: BeamStatechartContext): BeamStatechartContext {
  let next = context
  for (let i = 0; i <= context.path.segments.length && classifyStep(next) !== 'exhausted'; i++) {
    next = applyStep(next)
  }
  return next
}

/** The beam statechart (MVC_RoseWindow.md §6). */
export const beamStatechart = setup({
  types: {
    context: {} as BeamStatechartContext,
    events: {} as BeamStatechartEvent,
    input: {} as BeamStatechartInput,
  },
  guards: {
    /** No segment is left to consume. */
    pathExhausted: ({ context }) => classifyStep(context) === 'exhausted',
    /** The next segment bends the beam (FR-5.6). */
    nextBends: ({ context }) => classifyStep(context) === 'bend',
    /** The next segment is a die under lockout (FR-5.7). */
    nextLocked: ({ context }) => classifyStep(context) === 'locked',
    /** The viewer prefers reduced motion (NFR-5.6). */
    reducedMotion: ({ context }) => context.reducedMotion,
  },
  actions: {
    /** Consumes an empty or straight-colour cell. */
    advanceStraight: assign(({ context }) => applyStep(context)),
    /** Consumes a bending die: multiplier up to the cap, lockout V − 1. */
    applyBend: assign(({ context }) => applyStep(context)),
    /** Consumes a die under lockout. */
    applyLocked: assign(({ context }) => applyStep(context)),
    /** Consumes every remaining step at once (SKIP, reduced motion). */
    completeAll: assign(({ context }) => completeAllSteps(context)),
  },
}).createMachine({
  id: 'beam',
  context: ({ input }) => ({
    path: input.path,
    multiplierCap: input.multiplierCap ?? DEFAULT_MULTIPLIER_CAP,
    reducedMotion: input.reducedMotion ?? false,
    index: 0,
    multiplier: 1,
    lockout: 0,
  }),
  initial: 'traveling',
  states: {
    traveling: {
      always: [{ guard: 'reducedMotion', target: 'terminated', actions: 'completeAll' }],
      on: {
        ADVANCE: [
          { guard: 'pathExhausted', target: 'terminated' },
          { guard: 'nextBends', target: 'refracting', actions: 'applyBend' },
          { guard: 'nextLocked', target: 'lockedStraight', actions: 'applyLocked' },
          { actions: 'advanceStraight' },
        ],
        SKIP: { target: 'terminated', actions: 'completeAll' },
      },
    },
    /**
     * Dwell state: the struck die flares here. The next `ADVANCE` acknowledges the bend and
     * resumes travel; no segment is consumed by the exit, so the view paces each step with one
     * `ADVANCE`.
     */
    refracting: {
      on: {
        ADVANCE: { target: 'traveling' },
        SKIP: { target: 'terminated', actions: 'completeAll' },
      },
    },
    /** Dwell state: the struck die lights without bending (under lockout). */
    lockedStraight: {
      on: {
        ADVANCE: { target: 'traveling' },
        SKIP: { target: 'terminated', actions: 'completeAll' },
      },
    },
    terminated: { type: 'final' },
  },
})
