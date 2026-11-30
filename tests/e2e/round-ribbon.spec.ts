import { expect, test } from '@playwright/test'

// F-05 (FR-5.1): the "Round N" ribbon shows every round, after the round-score burst clears.
test('the round ribbon shows in round 1 and again in round 2, then clears', async ({ page }) => {
  await page.goto('/?seed=3')
  await page.getByTestId('pattern-novice-rose').click()
  await expect(page.locator('.ribbon')).toContainText('Round 1')
  await expect(page.locator('.ribbon')).toContainText('Light enters')
  for (let i = 0; i < 2; i++) {
    await page.getByTestId('draft-die-0').click()
    await page.locator('[role="gridcell"][data-legal="true"]').first().click()
  }
  await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 2/8', { timeout: 15000 })
  await expect(page.locator('.ribbon')).toContainText('Round 2', { timeout: 4000 })
  await expect(page.locator('.ribbon')).toHaveCount(0, { timeout: 4000 })
})

test('the last round shows the Final round ribbon', async ({ page }) => {
  await page.goto('/?seed=3&round=8')
  await expect(page.locator('.ribbon')).toContainText('Final round')
})
