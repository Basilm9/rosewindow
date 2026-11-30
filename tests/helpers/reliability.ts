/**
 * Test helpers for NFR-1.8 (reliability over 1,000 seeded runs).
 *
 * Every loop, branch and `try/catch` the reliability suite needs lives here, so the test file has
 * none. Pure test code: nothing here is imported by production. The per-seed checks reuse the
 * prompt-48 helpers in `./safety` (game start on `offeredPatterns[0]`, the max-flex auto-player,
 * the beam audit and the running-total drift); nothing is re-implemented here.
 */
import type { Game } from '../../src/model/Game'
import { GameError, PlacementError } from '../../src/model/GameError'
import type { ConfigOverrides } from './safety'
import { beamStopAuditForSeed, catchError, playUntil, runningTotalDrift, startGame } from './safety'

/** The ways one seeded run can fail NFR-1.8. */
export type FailureType =
  /** Any thrown error other than an expected rejected placement ({@link PlacementError}). */
  | 'thrown'
  /** The run did not reach `gameOver` after the last round with one score per round (crash or stall). */
  | 'notGameOver'
  /** A beam path entered the same (cell, direction) twice (NFR-6.2, cycle guard). */
  | 'beamRepeats'
  /** A beam path ended other than by leaving the window or at the cycle guard (NFR-6.2). */
  | 'beamBadEndings'
  /** `totalScore − Σ roundScores` was non-zero at some `roundScored` (NFR-6.3). */
  | 'driftNonZero'
  /** Fewer/more `roundScored` drift checks than rounds played, so a round went unchecked (NFR-6.3). */
  | 'driftMissing'

/** Every failure type, in report order. */
export const FAILURE_TYPES: readonly FailureType[] = [
  'thrown',
  'notGameOver',
  'beamRepeats',
  'beamBadEndings',
  'driftNonZero',
  'driftMissing',
]

/** The outcome of one seed. */
export interface SeedRun {
  /** The seed played. */
  readonly seed: number
  /** True when the completion run reached `gameOver` after the last round. */
  readonly completed: boolean
  /** Rounds scored in the completion run. */
  readonly roundsPlayed: number
  /** Rounds forfeited in the completion run (FR-6.2). */
  readonly roundsForfeited: number
  /** Longest beam path (segments) over the beam-audit run. */
  readonly longestBeam: number
  /** Rejected placements thrown during the runs (expected, not failures on their own). */
  readonly rejectedPlacements: number
  /** The failure types this seed exhibited (empty when the run is clean). */
  readonly failures: ReadonlySet<FailureType>
  /** `seed N: <ErrorName> <kind|message>` for each unexpected throw. */
  readonly errors: readonly string[]
}

/** The aggregate over all seeds. */
export interface ReliabilityReport {
  /** Number of seeds played. */
  readonly runs: number
  /** Seeds whose completion run reached `gameOver` after the last round. */
  readonly gamesCompleted: number
  /** Seeds with at least one failure of any type. */
  readonly failedRuns: number
  /** Per failure type, the seeds that exhibited it. */
  readonly failedSeeds: Readonly<Record<FailureType, readonly number[]>>
  /** Longest beam path over every run. */
  readonly longestBeam: number
  /** Sum of rounds scored over every completion run. */
  readonly totalRoundsPlayed: number
  /** Sum of forfeited rounds over every completion run. */
  readonly totalRoundsForfeited: number
  /** Rejected placements seen (expected; reported, not failed). */
  readonly rejectedPlacements: number
  /** Up to the first 10 unexpected errors, for diagnosis. */
  readonly errorSamples: readonly string[]
}

/** One-line description of a thrown value. */
function describeError(seed: number, error: unknown): string {
  if (error instanceof GameError) return `seed ${seed}: ${error.name} ${error.violation.kind}`
  if (error instanceof Error) return `seed ${seed}: ${error.name} ${error.message}`
  return `seed ${seed}: non-Error ${String(error)}`
}

/**
 * Plays one seed and classifies every failure (NFR-1.8).
 *
 * 1. Completion run: `startGame(seed)` (offeredPatterns[0]) then {@link playUntil} with a step
 *    budget of `rounds × (placementsPerRound + 1)` auto-player steps — enough for every round to
 *    place all its dice or forfeit after a partial round — so a stall stops instead of hanging.
 * 2. Only when the completion run finished: {@link beamStopAuditForSeed} and
 *    {@link runningTotalDrift} on fresh games of the same seed (skipped otherwise, because their
 *    unbounded loops would hang on a stalling seed; the seed has already failed).
 *
 * A thrown {@link PlacementError} is an expected rejected placement and is only counted; any other
 * throw is a `thrown` failure. Either way an aborted completion run is also `notGameOver`.
 */
export function reliabilityRun(seed: number, overrides: ConfigOverrides = {}): SeedRun {
  const failures = new Set<FailureType>()
  const errors: string[] = []
  let rejectedPlacements = 0

  /** Runs `fn`, sorting what it throws into rejected placements and unexpected errors. */
  const attempt = <T>(fn: () => T): T | undefined => {
    const box: { value?: T } = {}
    const error = catchError(() => {
      box.value = fn()
    })
    if (error instanceof PlacementError) rejectedPlacements++
    else if (error !== undefined) {
      failures.add('thrown')
      errors.push(describeError(seed, error))
    }
    return box.value
  }

  let roundsForfeited = 0
  const game: Game | undefined = attempt(() => {
    const started = startGame(seed, overrides)
    started.addModelListener({
      modelChanged: (event) => {
        if (event.kind === 'roundForfeited') roundsForfeited++
      },
    })
    return started
  })
  const config = game?.config
  const budget = config === undefined ? 0 : config.rounds * (config.placementsPerRound + 1)
  let steps = 0
  if (game !== undefined) attempt(() => playUntil(game, () => steps++ >= budget))

  const roundsPlayed = game === undefined ? 0 : game.roundScores.length
  const completed =
    game !== undefined &&
    game.phase === 'gameOver' &&
    game.round === game.config.rounds &&
    roundsPlayed === game.config.rounds
  if (!completed) failures.add('notGameOver')

  let longestBeam = 0
  if (completed) {
    const audit = attempt(() => beamStopAuditForSeed(seed, overrides))
    if (audit !== undefined) {
      longestBeam = audit.longest
      if (audit.repeats > 0) failures.add('beamRepeats')
      if (audit.badEndings > 0) failures.add('beamBadEndings')
    }
    const drift = attempt(() => runningTotalDrift(seed, overrides))
    if (drift !== undefined) {
      if (drift.some((value) => value !== 0)) failures.add('driftNonZero')
      if (drift.length !== roundsPlayed) failures.add('driftMissing')
    }
  }

  return {
    seed,
    completed,
    roundsPlayed,
    roundsForfeited,
    longestBeam,
    rejectedPlacements,
    failures,
    errors,
  }
}

/** Plays every seed with {@link reliabilityRun} and aggregates the results. */
export function reliabilityReport(
  seeds: readonly number[],
  overrides: ConfigOverrides = {},
): ReliabilityReport {
  const runs = seeds.map((seed) => reliabilityRun(seed, overrides))
  const failedSeeds = Object.fromEntries(
    FAILURE_TYPES.map((type) => [type, runs.filter((r) => r.failures.has(type)).map((r) => r.seed)]),
  ) as Record<FailureType, number[]>
  return {
    runs: runs.length,
    gamesCompleted: runs.filter((r) => r.completed).length,
    failedRuns: runs.filter((r) => r.failures.size > 0).length,
    failedSeeds,
    longestBeam: Math.max(0, ...runs.map((r) => r.longestBeam)),
    totalRoundsPlayed: runs.reduce((sum, r) => sum + r.roundsPlayed, 0),
    totalRoundsForfeited: runs.reduce((sum, r) => sum + r.roundsForfeited, 0),
    rejectedPlacements: runs.reduce((sum, r) => sum + r.rejectedPlacements, 0),
    errorSamples: runs.flatMap((r) => r.errors).slice(0, 10),
  }
}

/** Multi-line summary of a report, for the test log. */
export function formatReport(report: ReliabilityReport, elapsedMs: number): string {
  const byType = FAILURE_TYPES.map(
    (type) => `    ${type.padEnd(15)} ${report.failedSeeds[type].length}`,
  ).join('\n')
  return [
    `NFR-1.8 reliability: ${report.runs} seeded runs in ${(elapsedMs / 1000).toFixed(1)} s`,
    `  games completed        ${report.gamesCompleted}`,
    `  failed runs            ${report.failedRuns}`,
    `  failures by type:`,
    byType,
    `  longest beam           ${report.longestBeam} segments`,
    `  total rounds played    ${report.totalRoundsPlayed}`,
    `  rounds forfeited       ${report.totalRoundsForfeited}`,
    `  rejected placements    ${report.rejectedPlacements}`,
    ...report.errorSamples.map((e) => `  error: ${e}`),
  ].join('\n')
}
