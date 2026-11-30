/**
 * Test-design criterion: INPUT-DOMAIN SAMPLING of seeds 1–1000 (NFR-1.8). Acceptance by the RULE
 * OF THREE: zero failures in 1,000 independent runs bounds the per-run failure rate below
 * 3/1000 = 0.3 % at 95 % confidence (Hanley & Lippman-Hand 1983, SRS §6).
 *
 * Each seed: a fresh Game on offeredPatterns[0], played to the end by the max-flex auto-player
 * (forfeiting when it finds no move), then the NFR-6.2 beam audit and the NFR-6.3 running-total
 * drift on the same seed (tests/helpers/reliability.ts, built on tests/helpers/safety.ts).
 * A failure is any of:
 *  thrown          an error other than an expected rejected placement (PlacementError)
 *  notGameOver     no gameOver after round 8 with 8 round scores (crash or stall; step budget 24)
 *  beamRepeats     a beam path re-entered a (cell, direction) pair (NFR-6.2)
 *  beamBadEndings  a beam path ended other than exitedGrid / cycle (NFR-6.2)
 *  driftNonZero    totalScore − Σ roundScores ≠ 0 at a roundScored (NFR-6.3)
 *  driftMissing    a round produced no roundScored drift check (NFR-6.3)
 * The 1,000 runs are aggregated once in beforeAll; each property is asserted once over the
 * aggregate (the seeds that failed it must be []), so the log shows the counts, not 1,000 rows.
 * Error kinds: none expected; unexpected errors appear in errorSamples.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import type { ReliabilityReport } from '../helpers/reliability'
import { formatReport, reliabilityReport } from '../helpers/reliability'

/** Seeds 1–1000, the NFR-1.8 input domain sample. */
const SEEDS = Array.from({ length: 1000 }, (_, i) => i + 1)

/** Maximum distinct (cell, direction) entries in a 4×4 window: the cycle-guard bound. */
const MAX_BEAM_SEGMENTS = 4 * 4 * 4

describe('NFR-1.8 1,000 consecutive seeded games complete with zero failures', () => {
  let report: ReliabilityReport

  beforeAll(() => {
    const start = performance.now()
    report = reliabilityReport(SEEDS)
    console.info(formatReport(report, performance.now() - start))
  }, 300_000)

  it('NFR-1.8 every seed reaches gameOver after round 8 (8,000 rounds scored)', () => {
    expect(report.failedSeeds.notGameOver).toEqual([])
    expect(report.gamesCompleted).toBe(1000)
    expect(report.totalRoundsPlayed).toBe(8000)
  })

  it('NFR-1.8 no seed throws anything but an expected rejected placement', () => {
    expect(report.errorSamples).toEqual([])
    expect(report.failedSeeds.thrown).toEqual([])
  })

  it('NFR-1.8 / NFR-6.2 every beam stops: no repeated (cell, direction), known endings', () => {
    expect(report.failedSeeds.beamRepeats).toEqual([])
    expect(report.failedSeeds.beamBadEndings).toEqual([])
    expect(report.longestBeam).toBeLessThanOrEqual(MAX_BEAM_SEGMENTS)
  })

  it('NFR-1.8 / NFR-6.3 zero running-total drift, checked at every round', () => {
    expect(report.failedSeeds.driftNonZero).toEqual([])
    expect(report.failedSeeds.driftMissing).toEqual([])
  })

  it('NFR-1.8 rule of three: zero failed runs out of 1,000', () => {
    expect(report.runs).toBe(1000)
    expect(report.failedRuns).toBe(0)
  })
})
