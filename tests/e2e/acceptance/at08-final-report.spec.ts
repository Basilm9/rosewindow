import { expect, test } from '@playwright/test'
import {
  ShotLog,
  freshPage,
  logFailure,
  logResult,
  playMoves,
  reportRevealed,
  startSeeded,
} from './harness'
import { PROFILE_STORAGE_KEY, achievementTitle, replicaFor } from './model'

/** The stored profile fields this test reads. */
interface StoredProfile {
  readonly history: readonly unknown[]
  readonly bestScore: number
  readonly achievements: readonly string[]
  readonly xp: number
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-08', () => ({ urls, shots })))

/** AT-08: FR-1.7; FR-8.1 to 8.5; FR-13.1 to 13.3, 13.6. */
test('AT-08 complete a run and review the score', async ({ browser }) => {
  test.setTimeout(240_000)
  shots = new ShotLog('AT08')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  const replica = replicaFor(3, 'novice-rose')
  await startSeeded(page, 3, 'novice-rose')

  await test.step('1 finish a run', async () => {
    await playMoves(page, replica, 'end')
    await expect(page.getByTestId('game-over')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('game-over').click({ position: { x: 5, y: 5 } })
    await expect(page.getByTestId('final-total')).toHaveText(String(replica.report!.total))
  })

  const report = replica.report!
  const tiers = replica.config.tiers
  const impliedTier =
    report.total >= tiers.gold
      ? 'gold'
      : report.total >= tiers.silver
        ? 'silver'
        : report.total >= tiers.bronze
          ? 'bronze'
          : 'none'
  let profile: StoredProfile | null = null
  let xpText = ''

  await test.step('2 the report: one line per goal and the beam, the sum, the tier and the rewards', async () => {
    const lines = page.getByTestId('score-lines')
    await expect(lines.locator('.tally__row')).toHaveCount(report.lines.length + 1)
    expect(
      (
        await lines
          .locator('strong')
          .evaluateAll((all) => all.map((line) => line.getAttribute('aria-label')!))
      ).sort(),
    ).toEqual(
      [
        ...report.lines.map((line) => `${line.name} scored ${line.points}`),
        `Beam scored ${report.beamTotal}`,
      ].sort(),
    )
    expect(report.beamTotal).toBe(156)
    expect(report.lines.reduce((sum, line) => sum + line.points, report.beamTotal)).toBe(
      report.total,
    )
    await expect(page.getByTestId('final-total')).toHaveText(String(report.total))
    expect(report.tier).toBe(impliedTier)
    await expect(page.getByTestId('final-tier')).toHaveText(impliedTier)
    const finished = page.getByLabel('Your finished window')
    await expect(finished.locator('.results__pane')).toHaveCount(16)
    await expect(finished.locator('.results__pane > *')).toHaveCount(16)
    await reportRevealed(page)
    await shots.take(page, 'report', 'report')

    await expect(page.getByText('New personal best')).toBeVisible()
    const rewards = page.getByTestId('earned-rewards')
    await expect(rewards).toContainText(/\+[1-9]\d* XP/)
    await expect(rewards.locator('.xp__level')).toHaveText(/^(Level \d+|Level up! \d+)$/)
    xpText = (await rewards.locator('.xp__head > span').allTextContents()).join(', ')
    await expect
      .poll(async () => (await rewards.locator('.xp__bar span').boundingBox())?.width ?? 0)
      .toBeGreaterThan(0)

    profile = JSON.parse(
      (await page.evaluate((key) => localStorage.getItem(key), PROFILE_STORAGE_KEY))!,
    ) as StoredProfile
    expect(profile.history).toHaveLength(1)
    expect(profile.bestScore).toBe(report.total)
    expect(profile.achievements.length).toBeGreaterThan(0)
    await expect(rewards.locator('.xp__keepsake')).toHaveText(
      `Unlocked: ${profile.achievements.map(achievementTitle).join(' · ')}`,
    )
    await shots.take(page, 'notices', 'report')
  })

  let newSeed = ''
  await test.step('3 a new run at a different seed', async () => {
    await page.getByTestId('play-again').click()
    const cards = page.getByTestId('patterns-offered').locator('[data-testid^="pattern-"]')
    await expect(cards).toHaveCount(2)
    const label = page.locator('.pick__seed')
    await expect(label).toHaveText(/^Window #\d+$/)
    newSeed = (await label.textContent())!.replace('Window #', '')
    expect(newSeed).not.toBe('3')
    await cards.first().click()
    await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 1/8')
    expect(
      await page
        .getByRole('gridcell')
        .evaluateAll(
          (all) =>
            all.filter((cell) => cell.getAttribute('aria-label')!.includes(', empty, ')).length,
        ),
    ).toBe(16)
    await expect(page.getByTestId('beam-total')).toHaveText('0')
    await shots.take(page, 'new-run', 'setup')
  })

  const stored = profile as StoredProfile | null
  logResult({
    at: 'AT-08',
    urls: [...urls, `(new run: seed ${newSeed})`],
    shots,
    notes:
      `Total ${report.total} (beam ${report.beamTotal}), tier ${report.tier} (gold ≥ ${tiers.gold}); ` +
      `${xpText.trim()}; achievements: ${stored?.achievements.map(achievementTitle).join(', ') ?? '—'}; ` +
      `new run seed ${newSeed}. ` +
      'Screenshots to be compared with 09-final-report.png and 01-setup.png by a person under the policy above.',
  })
  await page.context().close()
})
