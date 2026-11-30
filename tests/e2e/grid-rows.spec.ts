import { expect, test } from '@playwright/test'

// F-03: the window is a grid of rows, and cell labels count from 1.
test('the window exposes four rows of four cells labelled from 1', async ({ page }) => {
  await page.goto('/?seed=3')
  await page.getByTestId('pattern-novice-rose').click()
  const rows = page.getByRole('row')
  await expect(rows).toHaveCount(4)
  for (let row = 0; row < 4; row++) {
    await expect(rows.nth(row).getByRole('gridcell')).toHaveCount(4)
  }
  await expect(page.getByTestId('cell-r0c0')).toHaveAttribute('aria-label', /^row 1, column 1,/)
  await expect(page.getByTestId('cell-r3c3')).toHaveAttribute('aria-label', /^row 4, column 4,/)
})
