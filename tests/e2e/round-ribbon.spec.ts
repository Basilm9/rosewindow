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

// F-06: the ribbon's round number and light direction come from the same round. Seed 7,
// Clerestory: round 1's light enters from the top (south, at 0,0), round 2's from the right
// (west, at 1,3). A blue 1 in the bottom-right corner leaves no legal move, so round 1 forfeits
// while its ribbon is still up and the model moves on to round 2's entry.
test('F-06 a ribbon still up when its round forfeits keeps that round’s light direction', async ({
  page,
}) => {
  // Frozen timers keep round 1's ribbon on screen through the forfeit, whatever the machine speed.
  await page.clock.install()
  await page.goto('/?seed=7')
  await page.getByTestId('pattern-clerestory').click()
  const label = page.locator('.ribbon__label')
  const sub = page.locator('.ribbon__sub')
  await expect(label).toHaveText('Round 1')
  await expect(sub).toHaveText('Light enters from the top')

  await page.getByRole('button', { name: 'select blue 1', exact: true }).first().click()
  await page.getByTestId('cell-r3c3').click()
  await expect(page.getByTestId('die-r3c3')).toBeVisible()
  await expect(page.getByTestId('forfeit-banner')).toContainText('No die fit anywhere in round 1')

  await expect(label).toHaveText('Round 1')
  await expect(sub).toHaveText('Light enters from the top')
})

test('the last round shows the Final round ribbon', async ({ page }) => {
  await page.goto('/?seed=3&round=8')
  await expect(page.locator('.ribbon')).toContainText('Final round')
})
