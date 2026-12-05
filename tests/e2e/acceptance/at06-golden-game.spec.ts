import { expect, test } from '@playwright/test'
import type { Browser } from '@playwright/test'
import {
  ShotLog,
  freshPage,
  logFailure,
  logResult,
  playMoves,
  reportRevealed,
  startSeeded,
} from './harness'
import { autoPlayed, replicaFor } from './model'

const GOLDEN_ROUNDS = [5, 5, 31, 16, 2, 7, 53, 37] as const
const GOLDEN_BEAM_TOTAL = 156

/** What one browser's run ended with. */
interface RunResult {
  readonly rounds: number[]
  readonly beamTotal: number
  readonly beamLine: number
  readonly dice: number
  readonly finalTotal: string
  readonly tier: string
  readonly urls: string[]
}

/** Plays seed 3, Novice Rose, with the max-flex auto-player in a fresh context of `browser`. */
async function goldenRun(
  browser: Browser,
  label: 'run1' | 'run2',
  shots: ShotLog,
): Promise<RunResult> {
  const { page, urls } = await freshPage(browser)
  await startSeeded(page, 3, 'novice-rose')
  const replica = replicaFor(3, 'novice-rose')
  await playMoves(page, replica, 'end')
  await expect(page.getByTestId('game-over')).toBeVisible({ timeout: 15_000 })
  const rounds = await page
    .getByTestId('round-scores')
    .locator('[aria-label^="round "]')
    .evaluateAll((all) =>
      all.map((pip) => Number(pip.getAttribute('aria-label')!.split(' scored ')[1])),
    )
  const beamLabel = await page
    .getByTestId('score-lines')
    .getByLabel(/^Beam scored /)
    .getAttribute('aria-label')
  const result: RunResult = {
    rounds,
    beamTotal: Number(await page.getByTestId('beam-total').textContent()),
    beamLine: Number(beamLabel!.replace('Beam scored ', '')),
    dice: await page.locator('[data-testid^="die-r"]').count(),
    finalTotal: (await page.getByTestId('final-total').getAttribute('aria-label'))!,
    tier: (await page.getByTestId('final-tier').textContent())!,
    urls,
  }
  await reportRevealed(page)
  await shots.take(page, `${label}-report`, 'report')
  await page.context().close()
  return result
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-06', () => ({ urls, shots })))

/** AT-06: FR-1.4, 4.14, 5.11, 8.1; NFR-1.1. */
test('AT-06 golden game (reproducibility)', async ({ browser }) => {
  test.setTimeout(240_000)
  shots = new ShotLog('AT06')
  expect(autoPlayed(3, 'novice-rose').roundScores).toEqual(GOLDEN_ROUNDS)

  const run1 = await test.step('run 1', () => goldenRun(browser, 'run1', shots))
  urls = [...run1.urls]
  const second = await browser.browserType().launch()
  let run2: RunResult
  try {
    run2 = await test.step('run 2 in a new browser', () => goldenRun(second, 'run2', shots))
  } finally {
    await second.close()
  }
  urls = [...run1.urls, ...run2.urls.map((url) => `${url} (second browser)`)]

  expect(run1.rounds).toEqual(GOLDEN_ROUNDS)
  expect(run2.rounds).toEqual(GOLDEN_ROUNDS)
  expect(run1.beamTotal).toBe(GOLDEN_BEAM_TOTAL)
  expect(run2.beamTotal).toBe(GOLDEN_BEAM_TOTAL)
  expect(run1.beamLine).toBe(GOLDEN_BEAM_TOTAL)
  expect(run2.beamLine).toBe(GOLDEN_BEAM_TOTAL)
  expect(run1.dice).toBe(16)
  expect(run2.dice).toBe(16)
  expect(run1.finalTotal).toBe(run2.finalTotal)
  expect(run1.tier).toBe(run2.tier)

  logResult({
    at: 'AT-06',
    urls,
    shots,
    notes:
      `Both runs: rounds ${run1.rounds.join(', ')}; beam ${run1.beamTotal}; ${run1.dice} dice; ` +
      `${run1.finalTotal} (second: ${run2.finalTotal}); tier ${run1.tier} (second: ${run2.tier}). ` +
      'Screenshots to be compared with 09-final-report.png by a person under the policy above.',
  })
})
