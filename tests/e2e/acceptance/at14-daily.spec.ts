import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { MOCKUP, ShotLog, freshPage, logFailure, logResult, playMoves, settledBoard, startSeeded } from './harness'
import { PROFILE_STORAGE_KEY, dailyChallenge, dailyKey, replicaFor } from './model'

/** The fixed UTC instant both browsers' clocks are set to. */
const DAY = new Date('2026-11-19T12:00:00.000Z')
/** One UTC day later, for the "another date gives another window" check. */
const NEXT_DAY = new Date(DAY.getTime() + 86_400_000)

/**
 * Two time zones on opposite sides of the date line: at DAY one reads 19 November (01:00), the
 * other 20 November (02:00). The daily window must follow the UTC date, not the local one (FR-15.3).
 */
const ZONE = { b1: 'Pacific/Pago_Pago', b2: 'Pacific/Kiritimati' } as const

/** What one browser saw of the daily window. */
interface DailySeen {
  seed: number
  patternId: string
  patternName: string
  menuLine: string
  /** The browser's own local date and time, to show the two zones disagree on the date. */
  localTime: string
  /** Wall-clock ms from the `menu-daily` click to the "Your window" heading. */
  menuToSetupMs: number
  /** Wall-clock ms from the card click to a settled round-1 board. */
  cardToBoardMs: number
}

/**
 * From a free run of seed 3 (Novice Rose) in progress, opens today's daily window through the
 * pause menu only. Screenshots are skipped when `shots` is null (the next-day check).
 */
async function openDaily(page: Page, shots: ShotLog | null, tag: string): Promise<DailySeen> {
  await startSeeded(page, 3, 'novice-rose')
  const menu = page.getByTestId('pause-menu')
  const seedLine = menu.locator('.menu__seed')

  await page.getByTestId('game-menu').click()
  await expect(menu).toBeVisible()
  await expect(seedLine).toHaveText(/^Free play · .+ · window #3$/)
  await expect(page.getByTestId('menu-daily')).toHaveText(/Today’s daily window/)
  if (shots) await shots.take(page, `${tag}-pause`, 'pause')

  let t0 = Date.now()
  await page.getByTestId('menu-daily').click()
  await expect(page.getByRole('heading', { name: 'Your window' })).toBeVisible()
  const menuToSetupMs = Date.now() - t0
  const cards = page.locator('button[data-testid^="pattern-"]')
  await expect(cards).toHaveCount(1)
  await expect(page.locator('.chip').filter({ hasText: 'Daily window' })).toBeVisible()
  const patternId = (await cards.first().getAttribute('data-testid'))!.replace(/^pattern-/, '')
  const patternName = (await cards.first().getAttribute('aria-label'))!.replace(/^choose pattern /, '')
  const seedText = (await page.locator('.pick__seed').textContent())!
  expect(seedText).toMatch(/^Window #\d+$/)
  const seed = Number(seedText.replace('Window #', ''))
  if (shots) await shots.take(page, `${tag}-daily-setup`, 'setup')

  t0 = Date.now()
  await cards.first().click()
  await expect(settledBoard(page)).toBeVisible({ timeout: 60_000 })
  const cardToBoardMs = Date.now() - t0
  await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 1/8')

  await page.getByTestId('game-menu').click()
  await expect(menu).toBeVisible()
  const menuLine = (await seedLine.textContent())!
  expect(menuLine).toBe(`Daily window · ${patternName} · window #${seed}`)
  await expect(page.getByTestId('menu-daily')).toHaveCount(0)
  await page.getByTestId('menu-resume').click()
  await expect(menu).toHaveCount(0)
  await expect(settledBoard(page)).toBeVisible()
  if (shots) await shots.take(page, `${tag}-daily-board`, 'board')

  const localTime = await page.evaluate(() => new Date().toString())
  return { seed, patternId, patternName, menuLine, localTime, menuToSetupMs, cardToBoardMs }
}

/** A fresh context of `browser` in `timezoneId` whose clock is fixed at `at`. */
async function clockedPage(browser: Browser, at: Date, timezoneId: string) {
  const opened = await freshPage(browser, { timezoneId })
  await opened.page.clock.setFixedTime(at)
  return opened
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-14', () => ({ urls, shots })))

/** AT-14: FR-15.1 to 15.5. */
test('AT-14 daily challenge', async ({ browser }) => {
  test.setTimeout(240_000)
  shots = new ShotLog('AT14')
  const expected = dailyChallenge(DAY)
  const expectedNext = dailyChallenge(NEXT_DAY)
  expect(expected.date).toBe(dailyKey(DAY))
  const one = await clockedPage(browser, DAY, ZONE.b1)
  const page = one.page

  const b1 = await test.step('1-2 browser 1: daily window from the pause menu', async () => {
    const seen = await openDaily(page, shots, 'b1')
    expect(seen.seed).toBe(expected.seed)
    expect(seen.patternId).toBe(expected.patternId)
    expect(seen.seed).not.toBe(3)
    return seen
  })

  const second = await browser.browserType().launch()
  let b2: DailySeen
  let next: DailySeen
  let urls2: string[] = []
  let urlsNext: string[] = []
  try {
    b2 = await test.step('3 browser 2, same UTC instant, other side of the date line', async () => {
      const two = await clockedPage(second, DAY, ZONE.b2)
      urls2 = two.urls
      const seen = await openDaily(two.page, shots, 'b2')
      expect(seen.seed).toBe(b1.seed)
      expect(seen.patternId).toBe(b1.patternId)
      expect(seen.menuLine).toBe(b1.menuLine)
      // The two local dates differ; only the UTC date is shared.
      expect(seen.localTime.slice(0, 15)).not.toBe(b1.localTime.slice(0, 15))
      await two.page.context().close()
      return seen
    })
    next = await test.step('3b browser 2, one UTC day later: another window', async () => {
      const later = await clockedPage(second, NEXT_DAY, ZONE.b2)
      urlsNext = later.urls
      const seen = await openDaily(later.page, null, 'next')
      expect(seen.seed).toBe(expectedNext.seed)
      expect(seen.patternId).toBe(expectedNext.patternId)
      expect(seen.seed).not.toBe(b1.seed)
      await later.page.context().close()
      return seen
    })
  } finally {
    await second.close()
  }

  const finished = await test.step('4 finish the daily run in browser 1', async () => {
    const replica = replicaFor(b1.seed, b1.patternId)
    const t0 = Date.now()
    await playMoves(page, replica, 'end')
    await expect(page.getByTestId('game-over')).toBeVisible({ timeout: 60_000 })
    const playMs = Date.now() - t0
    // Skip the staged reveal (as AT-08 does) so the shot shows the whole report.
    await page.getByTestId('game-over').click({ position: { x: 5, y: 5 } })
    await expect(page.getByTestId('final-total')).toHaveText(String(replica.report!.total))
    await expect(page.getByTestId('earned-rewards')).toBeVisible()
    await expect(page.getByTestId('earned-rewards')).toContainText(/\+[1-9]\d* XP/)
    await expect(page.getByTestId('play-again')).toBeVisible()
    // A daily run's report does not offer the daily window again.
    await expect(page.getByTestId('results-daily')).toHaveCount(0)

    const stored = await page.evaluate((key) => localStorage.getItem(key), PROFILE_STORAGE_KEY)
    const profile = JSON.parse(stored!) as {
      totalRuns: number
      history: { mode: string; seed: number; patternId: string; score: number; beamTotal: number; completedAt: string }[]
      daily: Record<string, { runs: number; bestScore: number }>
    }
    const newest = profile.history[0]!
    expect(newest).toEqual(
      expect.objectContaining({ mode: 'daily', seed: b1.seed, patternId: b1.patternId }),
    )
    expect(newest.completedAt).toBe(DAY.toISOString())
    expect(newest.beamTotal).toBe(replica.totalScore)
    expect(newest.score).toBe(replica.report!.total)
    // Only the daily run finished; the abandoned free run of seed 3 is not recorded.
    expect(profile.totalRuns).toBe(1)
    expect(profile.history).toHaveLength(1)
    expect(profile.daily[expected.date]?.runs).toBeGreaterThanOrEqual(1)
    await shots.take(page, 'b1-daily-report', 'report')
    return { newest, day: profile.daily[expected.date]!, rounds: replica.roundScores, playMs }
  })

  urls = [
    ...one.urls,
    ...urls2.map((url) => `${url} (second browser)`),
    ...urlsNext.map((url) => `${url} (second browser, next day)`),
  ]
  logResult({
    at: 'AT-14',
    urls,
    shots,
    notes:
      `DAY ${DAY.toISOString()} (UTC date ${expected.date}); browser 1 in ${ZONE.b1} (local ${b1.localTime}), ` +
      `browser 2 (separate launch) in ${ZONE.b2} (local ${b2!.localTime}). ` +
      `Daily window reached from a free run of /?seed=3 (Novice Rose) only via game-menu → menu-daily. ` +
      `Both: seed ${b1.seed}, pattern ${b1.patternId} (${b1.patternName}), equal to the model's dailyChallenge(DAY); ` +
      `pause line "${b1.menuLine}" with no menu-daily. ` +
      `Next UTC day ${expectedNext.date} in browser 2: seed ${next!.seed}, pattern ${next!.patternId} (differs). ` +
      `Daily run finished in browser 1: rounds ${finished.rounds.join(', ')}, beam ${finished.newest.beamTotal}, ` +
      `score ${finished.newest.score}; profile history[0] mode daily, completedAt ${finished.newest.completedAt}, ` +
      `daily[${expected.date}].runs ${finished.day.runs}, totalRuns 1. ` +
      `Timings (test wall clock): menu-daily → setup ${b1.menuToSetupMs} / ${b2!.menuToSetupMs} / ${next!.menuToSetupMs} ms, ` +
      `card → settled board ${b1.cardToBoardMs} / ${b2!.cardToBoardMs} / ${next!.cardToBoardMs} ms (b1 / b2 / next day); ` +
      `daily run play-through ${finished.playMs} ms. ` +
      `Screenshots to be compared with ${MOCKUP.pause}, ${MOCKUP.setup}, ${MOCKUP.board} and ${MOCKUP.report} ` +
      'by a person under the policy above.',
  })
  await page.context().close()
})
