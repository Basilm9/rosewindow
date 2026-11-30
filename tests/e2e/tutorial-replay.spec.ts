import { expect, test } from '@playwright/test'

// F-04 (FR-9.4): the How to play sheet replays the tutorial without touching the run.
test('Replay tutorial restarts the tutorial at step 1 and leaves the run unchanged', async ({ page }) => {
  await page.goto('/?seed=3')
  await page.getByTestId('pattern-novice-rose').click()
  await page.getByTestId('draft-die-0').click()
  await page.locator('[role="gridcell"][data-legal="true"]').first().click()
  const round = await page.getByTestId('round-indicator').textContent()
  const placed = await page.locator('[data-testid^="die-r"]').count()

  await page.getByTestId('game-menu').click()
  await page.getByTestId('tutorial-replay').click()
  await expect(page.getByTestId('rules-sheet').getByTestId('tutorial-restart')).toHaveText('Replay tutorial')
  await page.getByTestId('tutorial-restart').click()

  await expect(page.getByTestId('rules-sheet')).toHaveCount(0)
  await expect(page.getByTestId('tutorial-card')).toContainText('1/6')
  await expect(page.getByTestId('tutorial-card')).toContainText('Welcome, glazier')
  await expect(page.getByTestId('round-indicator')).toHaveText(round!)
  await expect(page.locator('[data-testid^="die-r"]')).toHaveCount(placed)
})
