import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/** Seed 3, Novice Rose: places two legal dice, which completes round 1 and fires the beam. */
async function placeTwo(page: Page): Promise<void> {
  await page.goto('/?seed=3')
  await page.getByTestId('pattern-novice-rose').click()
  for (let i = 0; i < 2; i++) {
    await page.getByTestId('draft-die-0').click()
    await page.locator('[role="gridcell"][data-legal="true"]').first().click()
  }
}

test('pausing mid-beam freezes the board; resuming finishes the beam and opens round 2', async ({ page }) => {
  await placeTwo(page)
  await expect(page.getByTestId('beam-layer')).toBeVisible()
  await page.getByTestId('game-menu').click()
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  const score = await page.getByTestId('beam-total').textContent()
  const placed = await page.locator('[data-testid^="die-r"]').count()
  await page.waitForTimeout(2500)
  await expect(page.getByTestId('beam-total')).toHaveText(score!)
  await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 1/8')

  await page.getByTestId('menu-resume').click()
  await expect(page.getByTestId('beam-layer')).toHaveAttribute('data-settled', 'true', { timeout: 15000 })
  await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 2/8', { timeout: 5000 })
  await expect(page.locator('[data-testid^="die-r"]')).toHaveCount(placed)
})

test('a click on the board while paused only closes the menu and places nothing (AT-11)', async ({ page }) => {
  await page.goto('/?seed=3')
  await page.getByTestId('pattern-novice-rose').click()
  await page.getByTestId('draft-die-0').click()
  await page.getByTestId('game-menu').click()
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('cell-r0c0').click({ force: true })
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)
  await expect(page.locator('[data-testid^="die-r"]')).toHaveCount(0)
  await expect(page.getByTestId('draft-hint')).toContainText('in hand')
})

test('with reduced motion the beam completes and round 2 opens', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await placeTwo(page)
  await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 2/8', { timeout: 3000 })
})

test('a demand mismatch names the demand (F-02, FR-4.11)', async ({ page }) => {
  await page.goto('/?seed=3')
  await page.getByTestId('pattern-novice-rose').click()
  await page.getByTestId('draft-die-0').click() // blue 2
  await page.getByTestId('cell-r2c0').click() // printed yellow
  await expect(page.getByTestId('rejection-hint')).toHaveText('Wrong color. This pane only takes yellow glass.')
})
