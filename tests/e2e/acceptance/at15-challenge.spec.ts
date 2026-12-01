import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  MOCKUP,
  ShotLog,
  freshPage,
  logFailure,
  logResult,
  playMoves,
  runningAnimations,
  settledBoard,
  startSeeded,
} from './harness'
import { PROFILE_STORAGE_KEY, decodeChallenge, replicaFor } from './model'

/** The toast `App.share` shows after copying the link (clipboard path, no share sheet). */
const COPIED = 'Challenge link copied. Send it to a friend.'
/** How long `App` keeps a toast up before clearing it. */
const TOAST_MS = 3200
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz'

/** The first HTTP(S) URL in the copied text. */
const linkFrom = (text: string) => new URL(text.match(/https?:\/\/\S+/)![0])

/** The code with one character of its check segment replaced by another base-36 character. */
function alterCheck(code: string): string {
  const parts = code.split('.')
  const check = parts[4]!
  const last = check.at(-1)!
  const other = BASE36[(BASE36.indexOf(last) + 1) % BASE36.length]!
  parts[4] = check.slice(0, -1) + other
  return parts.join('.')
}

/** The stored profile, or null when this browser has none. */
async function storedProfile(page: Page): Promise<{ totalRuns: number } | null> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), PROFILE_STORAGE_KEY)
  return raw === null ? null : (JSON.parse(raw) as { totalRuns: number })
}

/** The draft buttons' accessible names, in tray order. */
function draftLabels(page: Page): Promise<string[]> {
  return page
    .locator('button[data-testid^="draft-die-"]')
    .evaluateAll((dice) => dice.map((die) => die.getAttribute('aria-label')!))
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-15', () => ({ urls, shots })))

/** AT-15: FR-16.1 to 16.5, 16.7; FR-13.10, 13.11. */
test('AT-15 challenge another player', async ({ browser }) => {
  test.setTimeout(240_000)
  shots = new ShotLog('AT15')
  const one = await freshPage(browser)
  const page1 = one.page
  urls = one.urls
  // Clipboard path only: the share-sheet path is covered by tests/e2e/mobile.spec.ts.
  await page1.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page1.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
  })
  const replica = replicaFor(3, 'novice-rose')
  await startSeeded(page1, 3, 'novice-rose')

  const copied = await test.step('1 finish a run and press Challenge', async () => {
    const t0 = Date.now()
    await playMoves(page1, replica, 'end')
    await expect(page1.getByTestId('game-over')).toBeVisible({ timeout: 15_000 })
    const playMs = Date.now() - t0
    // Skip the staged reveal (as AT-08 does), then let the report settle so the toast shot is quick.
    await page1.getByTestId('game-over').click({ position: { x: 5, y: 5 } })
    const total = page1.getByTestId('final-total')
    await expect(total).toHaveText(String(replica.report!.total))
    const aria = (await total.getAttribute('aria-label'))!
    expect(aria).toMatch(/^final score \d+$/)
    const score = Number(aria.replace('final score ', ''))
    expect(score).toBe(replica.report!.total)
    await expect.poll(() => runningAnimations(page1), { timeout: 10_000 }).toBe(0)
    const profile1 = await storedProfile(page1)
    expect(profile1?.totalRuns).toBe(1)

    const share = page1.getByTestId('share-result')
    await expect(share).toHaveText(/Challenge/)
    const t1 = Date.now()
    await share.click()
    const toast = page1.getByTestId('app-toast')
    await expect(toast).toHaveText(COPIED)
    const toastMs = Date.now() - t1
    await shots.take(page1, 'toast', 'challenge')
    const toastShotMs = Date.now() - t1
    // The shot was taken while the toast was still up (App clears it after 3.2 s).
    expect(toastShotMs).toBeLessThan(TOAST_MS)

    const text = await page1.evaluate(() => navigator.clipboard.readText())
    const url = linkFrom(text)
    expect([...url.searchParams.keys()]).toEqual(['challenge'])
    expect(url.hash).toBe('')
    const code = url.searchParams.get('challenge')!
    expect(code).toMatch(/^RW1\./)
    expect(decodeChallenge(code)).toEqual(
      expect.objectContaining({ seed: 3, patternId: 'novice-rose', targetScore: score }),
    )
    return { text, url, code, score, playMs, toastMs, toastShotMs, totalRuns1: profile1!.totalRuns }
  })

  const challengePath = copied.url.pathname + copied.url.search
  const altered = alterCheck(copied.code)
  expect(altered).not.toBe(copied.code)
  expect(decodeChallenge(altered)).toBeNull()
  const alteredPath = `${copied.url.pathname}?challenge=${altered}`
  const fresh = replicaFor(3, 'novice-rose')
  const expectedDraft = fresh.draftPool.dice.map((die) => `select ${die.color} ${die.value}`)

  const second = await browser.browserType().launch()
  let urls2: string[] = []
  let urls3: string[] = []
  try {
    const b2 = await test.step('2 open the link in a second browser with a clean profile', async () => {
      const two = await freshPage(second)
      const page2 = two.page
      urls2 = two.urls
      const t0 = Date.now()
      await page2.goto(challengePath)
      const cards = page2.locator('button[data-testid^="pattern-"]')
      await expect(cards).toHaveCount(1)
      const openMs = Date.now() - t0
      await expect(page2.getByTestId('pattern-novice-rose')).toBeVisible()
      await expect(page2.locator('.pick__seed')).toHaveText('Window #3')
      await expect(page2.locator('.chip').filter({ hasText: 'Beat' })).toHaveText(`Beat ${copied.score}`)
      await expect(page2.getByTestId('tutorial-card')).toHaveCount(0)
      const before = await storedProfile(page2)
      expect(before === null || before.totalRuns === 0).toBe(true)
      await shots.take(page2, 'challenged-run', 'setup')

      const t1 = Date.now()
      await page2.getByTestId('pattern-novice-rose').click()
      await expect(settledBoard(page2)).toBeVisible({ timeout: 60_000 })
      const boardMs = Date.now() - t1
      await expect(page2.getByTestId('glass-board')).toHaveAttribute(
        'aria-label',
        'Glass window pattern: Novice Rose',
      )
      await expect(page2.getByTestId('round-indicator')).toHaveText('ROUND 1/8')
      const labels = await draftLabels(page2)
      expect(labels).toEqual(expectedDraft)
      const after = await storedProfile(page2)
      expect(after === null || after.totalRuns === 0).toBe(true)

      await page2.getByTestId('game-menu').click()
      await expect(page2.getByTestId('pause-menu').locator('.menu__seed')).toHaveText(
        'Friend challenge · Novice Rose · window #3',
      )
      await page2.getByTestId('menu-resume').click()
      await expect(page2.getByTestId('pause-menu')).toHaveCount(0)
      // The "Round 1" ribbon crosses the board for 1.5 s; the mockup is the board without it.
      await expect(page2.locator('.ribbon')).toHaveCount(0)
      await shots.take(page2, 'challenged-board', 'board')
      await page2.context().close()
      return { labels, before, after, openMs, boardMs }
    })

    const rejected = await test.step('3 a one-character change to the code is refused', async () => {
      const three = await freshPage(second)
      const page3 = three.page
      urls3 = three.urls
      const t0 = Date.now()
      await page3.goto(alteredPath)
      const toast = page3.getByTestId('app-toast')
      await expect(toast).toContainText('incomplete')
      const toastMs = Date.now() - t0
      const message = (await toast.textContent())!
      await expect.poll(() => new URL(page3.url()).search).toBe('')
      expect(page3.url()).not.toContain('challenge=')
      await expect(page3.locator('button[data-testid^="pattern-"]')).toHaveCount(2)
      await expect(page3.locator('.chip').filter({ hasText: 'Beat' })).toHaveCount(0)
      await expect(page3.getByText('Daily window')).toHaveCount(0)
      await expect(page3.getByText('Friend challenge')).toHaveCount(0)
      await expect(page3.getByTestId('glass-board')).toHaveCount(0)
      const seedLine = (await page3.locator('.pick__seed').textContent())!
      const tutorial = (await page3.getByTestId('tutorial-card').count()) > 0
      await shots.take(page3, 'rejected', 'setup')
      const shotMs = Date.now() - t0
      // Upper bound from goto: the shot caught the rejection toast before App cleared it.
      expect(shotMs).toBeLessThan(TOAST_MS)
      await page3.context().close()
      return { message, seedLine, tutorial, toastMs, shotMs }
    })

    urls = [
      ...one.urls,
      ...urls2.map((url) => `${url} (second browser)`),
      ...urls3.map((url) => `${url} (second browser, altered code)`),
    ]
    logResult({
      at: 'AT-15',
      urls,
      shots,
      notes:
        `Run /?seed=3 Novice Rose (replica moves), total ${copied.score}, rounds ${replica.roundScores.join(', ')}. ` +
        `navigator.share removed in browser 1, clipboard path. Copied text: "${copied.text}". ` +
        `Link ${copied.url.href}: query keys [challenge] only, no hash; code ${copied.code} decodes to ` +
        `seed 3, novice-rose, target ${copied.score}. ` +
        `Browser 2 (separate launch, clean profile): one card pattern-novice-rose, Window #3, chip "Beat ${copied.score}", ` +
        `no tutorial card, profile ${b2.before === null ? 'absent' : `totalRuns ${b2.before.totalRuns}`} before and ` +
        `${b2.after === null ? 'absent' : `totalRuns ${b2.after.totalRuns}`} after choosing (browser 1 has totalRuns ${copied.totalRuns1}); ` +
        `board "Glass window pattern: Novice Rose", pause line "Friend challenge · Novice Rose · window #3", ` +
        `draft [${b2.labels.join(', ')}] equals a fresh seed-3 Novice Rose replica. ` +
        `Altered link ${alteredPath} (last check character changed): toast "${rejected.message}", ` +
        `URL reset to /, two unlocked cards, no Beat chip, no Daily window/Friend challenge, no glass-board; ` +
        `setup reads "${rejected.seedLine}" (the first-launch teaching window)` +
        `${rejected.tutorial ? ', first-launch tutorial card shown (not a started run)' : ''}. ` +
        `Timings (test wall clock): play-through ${copied.playMs} ms; Challenge click → toast ${copied.toastMs} ms, ` +
        `→ toast shot saved ${copied.toastShotMs} ms (toast lasts ${TOAST_MS} ms); browser 2 goto → card ${b2.openMs} ms, ` +
        `card → settled board ${b2.boardMs} ms; altered goto → toast ${rejected.toastMs} ms, → shot saved ${rejected.shotMs} ms. ` +
        `Screenshots to be compared with ${MOCKUP.challenge} (toast wording/position), ${MOCKUP.setup} (Beat chip), ` +
        `${MOCKUP.board} and ${MOCKUP.report} (Challenge button) by a person under the policy above.`,
    })
  } finally {
    await second.close()
  }
  await page1.context().close()
})
