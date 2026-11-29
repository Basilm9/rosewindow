import { assign, enqueueActions, setup } from 'xstate'
import { PlacementValidator } from '@model'
import type { Die, DieData, Game, PlacementViolation, Position, ScoreReport } from '@model'

/**
 * The game-flow statechart (MVC_RoseWindow.md §6) as an XState v5 machine driving the `Game`
 * model. It is owned by `GameController` (prompt 50).
 *
 * Layering: the **model stays authoritative**. The machine never implements a rule; it sequences
 * model calls and gates flow on view animations (NFR-2.3). Guards are pure pre-checks that only
 * call `Game` queries and the {@link PlacementValidator}, so an illegal event is routed to a
 * fallback that records `lastError` instead of throwing; actions mutate only after a guard has
 * passed.
 *
 * `round.illuminate` is the animation gate: it holds until the view sends `BEAM_ANIMATION_DONE`,
 * unless the input sets `skipAnimations` (tests, headless runs). `paused` is reached from any
 * state inside `round` and resumes through the deep-history state `round.hist` (FR-17.1); while
 * paused no other event is handled, so no game action can take effect (FR-17.2, NFR-6.5).
 */

/** Input of {@link gameStatechart}: the model to drive and whether to skip the beam gate. */
export interface GameStatechartInput {
  /** The model the machine drives. */
  readonly game: Game
  /** When true, `round.illuminate` passes straight through (tests, headless runs). */
  readonly skipAnimations?: boolean
}

/** A refused placement: where it was tried and which law it broke. */
export interface PlacementRejection {
  /** The cell the held die was aimed at. */
  readonly position: Position
  /** The first law the placement broke. */
  readonly violation: PlacementViolation
}

/** Context of {@link gameStatechart}. */
export interface GameStatechartContext {
  /** The model the machine drives. */
  readonly game: Game
  /** Whether `round.illuminate` skips the beam animation gate. */
  readonly skipAnimations: boolean
  /** Human-readable reason for the last refused event, or `null` after an accepted one. */
  readonly lastError: string | null
  /** Structured rejection from the last illegal `PLACE_DIE`, or `null` after any other event. */
  readonly lastRejection: PlacementRejection | null
  /** Mirrors `game.hand` so selection changes update the snapshot (and React). */
  readonly heldDie: Die | null
  /** The final score report, stored on entry to `finalScoring`. */
  readonly report: ScoreReport | null
}

/** Events of {@link gameStatechart}; `DIE_PLACED` and `ROUND_COMPLETED` are raised internally. */
export type GameStatechartEvent =
  | {
      /** Choose one of the offered patterns. */
      readonly type: 'CHOOSE_PATTERN'
      /** Id of the chosen pattern. */
      readonly id: string
    }
  | {
      /** Take a die from the draft pool into hand. */
      readonly type: 'SELECT_DIE'
      /** Plain die data: the old tests and stored runs send it. */
      readonly die: DieData
    }
  | {
      /** Place the held die. */
      readonly type: 'PLACE_DIE'
      /** Target cell. */
      readonly position: Position
    }
  | {
      /** Return the held die to the pool. */
      readonly type: 'CANCEL_SELECTION'
    }
  | {
      /** Recast the draft (once per run). */
      readonly type: 'REFRESH_DRAFT'
    }
  | {
      /** The view's beam animation finished. */
      readonly type: 'BEAM_ANIMATION_DONE'
    }
  | {
      /** Suspend the run (FR-17.1). */
      readonly type: 'PAUSE'
    }
  | {
      /** Resume the run where it was suspended (FR-17.1). */
      readonly type: 'RESUME'
    }
  | {
      /** Internal: a die was placed and the round goes on. */
      readonly type: 'DIE_PLACED'
    }
  | {
      /** Internal: the second placement completed the round. */
      readonly type: 'ROUND_COMPLETED'
    }

/** Shared stateless validator behind the placement guard and the rejection helpers. */
const validator = new PlacementValidator()

/** The structured rejection for placing the held die at `position`, or `null` when it is legal. */
function rejectionAt(game: Game, position: Position): PlacementRejection | null {
  if (game.phase !== 'place') return null
  if (!PlacementValidator.isInsideGrid(position, game.window!.gridSize)) return null
  const hand = game.hand
  if (hand === null) return null
  const violation = validator.findViolation({
    grid: game.window!.dice,
    constraints: game.window!.constraints,
    pool: [hand],
    die: hand,
    target: position,
  })
  return violation === null ? null : { position, violation }
}

/** The `lastError` text for a refused `PLACE_DIE` at `position`. */
function rejectionText(game: Game, position: Position): string {
  if (game.phase !== 'place') return `cannot place during phase "${game.phase}"`
  if (game.hand === null) return 'no die is in hand'
  if (!PlacementValidator.isInsideGrid(position, game.window!.gridSize)) return 'target is outside the grid'
  return rejectionAt(game, position)?.violation.kind ?? 'unknown rejection'
}

/** Anything with an XState state value, such as a snapshot. */
export interface StateValueHolder {
  /** The XState state value. */
  readonly value: unknown
}

/**
 * Dot path of a snapshot's state: `'setup' | 'paused' | 'finalScoring' | 'gameOver'` or
 * `'round.<child>'` (moved from `src/hooks/useGame.ts`).
 */
export function statePath(snapshot: StateValueHolder): string {
  const value = snapshot.value as string | Readonly<Record<'round', string>>
  return typeof value === 'string' ? value : `round.${value.round}`
}

/** The game-flow statechart (MVC_RoseWindow.md §6). */
export const gameStatechart = setup({
  types: {
    context: {} as GameStatechartContext,
    events: {} as GameStatechartEvent,
    input: {} as GameStatechartInput,
  },
  guards: {
    /** The chosen pattern is one of the offered ones and the game is choosing (FR-1). */
    patternOffered: ({ context, event }) =>
      context.game.phase === 'patternSelection' &&
      event.type === 'CHOOSE_PATTERN' &&
      context.game.offeredPatterns.some((p) => p.id === event.id),
    /** The selected die is in the draft pool and the game is drafting or placing (NFR-2.3). */
    selectLegal: ({ context, event }) =>
      (context.game.phase === 'draft' || context.game.phase === 'place') &&
      event.type === 'SELECT_DIE' &&
      context.game.draftPool.dice.some(
        (d) => d.color === event.die.color && d.value === event.die.value,
      ),
    /** The held die may be placed at the target, judged by the `PlacementValidator` (NFR-2.3). */
    placementLegal: ({ context, event }) => {
      if (context.game.phase !== 'place' || event.type !== 'PLACE_DIE') return false
      if (!PlacementValidator.isInsideGrid(event.position, context.game.window!.gridSize)) return false
      const hand = context.game.hand
      if (hand === null) return false
      return (
        validator.findViolation({
          grid: context.game.window!.dice,
          constraints: context.game.window!.constraints,
          pool: [hand],
          die: hand,
          target: event.position,
        }) === null
      )
    },
    /** The model has reached game over. */
    isGameOver: ({ context }) => context.game.phase === 'gameOver',
    /** The model is placing and a die is in hand. */
    isHoldingDie: ({ context }) => context.game.phase === 'place' && context.game.hand !== null,
    /** A recast is still available this run (FR-11.6). */
    refreshAvailable: ({ context }) =>
      (context.game.phase === 'draft' || context.game.phase === 'place') &&
      context.game.refreshesRemaining > 0,
    /** The input asked to skip the beam animation gate. */
    skipAnimations: ({ context }) => context.skipAnimations,
    /** A pre-advanced game (dev demo mode) boots past the setup screen. */
    gameAlreadyInRound: ({ context }) => context.game.phase !== 'patternSelection',
    /** Deadlock escape: no visible die fits anywhere, so the round is forfeited (FR-6.2). */
    noLegalMoves: ({ context }) =>
      (context.game.phase === 'draft' || context.game.phase === 'place') &&
      !context.game.hasLegalMove(),
  },
  actions: {
    /** Forfeits the round without placements; the beam still illuminates it (FR-6.2, FR-6.4). */
    forfeitRound: assign(({ context }) => {
      context.game.forfeitRound()
      return { heldDie: null, lastError: null, lastRejection: null }
    }),
    /** Recasts the draft once per run (FR-11.6). */
    refreshDraft: assign(({ context }) => {
      context.game.refreshDraft()
      return { heldDie: null, lastError: null, lastRejection: null }
    }),
    /** Returns the held die to the pool. */
    cancelSelection: assign(({ context }) => {
      context.game.cancelSelection()
      return { heldDie: null, lastError: null, lastRejection: null }
    }),
    /** Chooses the offered pattern and clears the feedback fields. */
    choosePattern: assign(({ context, event }) => {
      if (event.type === 'CHOOSE_PATTERN') context.game.choosePattern(event.id)
      return { lastError: null, lastRejection: null }
    }),
    /** Mutates the model and mirrors the held die into context so React sees it. */
    selectDie: assign(({ context, event }) => {
      if (event.type === 'SELECT_DIE') context.game.selectDie(event.die)
      return { heldDie: context.game.hand, lastError: null, lastRejection: null }
    }),
    /** Mutates only after `placementLegal`; routes via raised events. */
    performPlacement: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'PLACE_DIE') return
      const roundBefore = context.game.round
      context.game.placeDie(event.position)
      const roundCompleted =
        context.game.phase === 'gameOver' || context.game.round !== roundBefore
      enqueue.assign({ heldDie: null, lastError: null, lastRejection: null })
      enqueue.raise({ type: roundCompleted ? 'ROUND_COMPLETED' : 'DIE_PLACED' })
    }),
    /** Clears the feedback fields after an accepted event that changes no model state. */
    clearFeedback: assign({ lastError: null, lastRejection: null }),
    /** Stores the model's final score report. */
    storeReport: assign({
      report: ({ context }) => context.game.report,
    }),
  },
}).createMachine({
  id: 'game',
  context: ({ input }) => ({
    game: input.game,
    skipAnimations: input.skipAnimations ?? false,
    lastError: null,
    lastRejection: null,
    heldDie: input.game.hand,
    report: null,
  }),
  initial: 'setup',
  states: {
    setup: {
      /** Boots in sync with the model: a pre-advanced game (dev demo mode) skips setup. */
      always: [
        { guard: 'isGameOver', target: '#game.finalScoring' },
        { guard: 'isHoldingDie', target: '#game.round.place' },
        { guard: 'gameAlreadyInRound', target: 'round' },
      ],
      on: {
        CHOOSE_PATTERN: [
          { guard: 'patternOffered', target: 'round', actions: 'choosePattern' },
          { actions: assign({ lastError: 'pattern not offered or wrong phase', lastRejection: null }) },
        ],
      },
    },
    round: {
      initial: 'draft',
      /** Any in-run state may be paused (FR-17.1). */
      on: {
        PAUSE: { target: '#game.paused', actions: 'clearFeedback' },
      },
      states: {
        draft: {
          always: [{ guard: 'noLegalMoves', target: 'forfeit' }],
          on: {
            REFRESH_DRAFT: { guard: 'refreshAvailable', target: 'draft', reenter: true, actions: 'refreshDraft' },
            SELECT_DIE: [
              { guard: 'selectLegal', target: 'place', actions: 'selectDie' },
              { actions: assign({ lastError: 'die not in pool or wrong phase', lastRejection: null }) },
            ],
          },
        },
        place: {
          always: [{ guard: 'noLegalMoves', target: 'forfeit' }],
          on: {
            REFRESH_DRAFT: { guard: 'refreshAvailable', target: 'draft', actions: 'refreshDraft' },
            CANCEL_SELECTION: { guard: 'isHoldingDie', target: 'draft', actions: 'cancelSelection' },
            PLACE_DIE: [
              { guard: 'placementLegal', actions: 'performPlacement' },
              {
                actions: assign({
                  lastError: ({ context, event }) =>
                    event.type === 'PLACE_DIE' ? rejectionText(context.game, event.position) : 'invalid event',
                  lastRejection: ({ context, event }) =>
                    event.type === 'PLACE_DIE' ? rejectionAt(context.game, event.position) : null,
                }),
              },
            ],
            /** Re-selection while holding a die: the held die returns to the pool. */
            SELECT_DIE: [
              { guard: 'selectLegal', actions: 'selectDie' },
              { actions: assign({ lastError: 'die not in pool or wrong phase', lastRejection: null }) },
            ],
            DIE_PLACED: { target: 'draft' },
            ROUND_COMPLETED: { target: 'illuminate' },
          },
        },
        /** Deadlock escape (FR-6.2): forfeits the round, which then illuminates (FR-6.4). */
        forfeit: {
          entry: 'forfeitRound',
          always: { target: 'illuminate' },
        },
        /** Animation gate: holds the flow until the beam animation reports done. */
        illuminate: {
          always: [{ guard: 'skipAnimations', target: 'announceNext' }],
          on: { BEAM_ANIMATION_DONE: { target: 'announceNext', actions: 'clearFeedback' } },
        },
        /** Transient: the model already announced the next entry and drew the pool. */
        announceNext: {
          always: [
            { guard: 'isGameOver', target: '#game.finalScoring' },
            { target: 'draft' },
          ],
        },
        /**
         * Deep history: RESUME returns to the exact child that was active at PAUSE (`draft`,
         * `place` or `illuminate`). Only `round` has children, so deep and shallow history differ
         * only if a child gains substates later; deep is chosen so that stays correct (FR-17.1).
         */
        hist: { type: 'history', history: 'deep' },
      },
    },
    /** Suspended run: only RESUME is handled, so no game action takes effect (FR-17.2, NFR-6.5). */
    paused: {
      on: {
        RESUME: { target: '#game.round.hist', actions: 'clearFeedback' },
      },
    },
    finalScoring: {
      entry: 'storeReport',
      always: { target: 'gameOver' },
    },
    gameOver: { type: 'final' },
  },
})
