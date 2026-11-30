import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ShotLog, freshPage, logFailure, logResult, startSeeded } from './harness'

/** The visible draft dice (the held die is a separate button). */
const draft = (page: Page) => page.locator('button[data-testid^="draft-die-"]')

/** The placements-remaining label. */
const PLACEMENTS = (n: number) => `${n} left to place this round`

/** The draft's labels, sorted, so a multiset compares as an array. */
async function draftLabels(page: Page): Promise<string[]> {
  const labels = await draft(page).evaluateAll((all) => all.map((die) => die.getAttribute('aria-label')!))
  return labels.sort()
}

/** Checked at every step: nothing placed and still round 1. */
async function nothingPlaced(page: Page): Promise<void> {
  const cells = await page
    .getByRole('gridcell')
    .evaluateAll((all) => all.map((cell) => cell.getAttribute('aria-label') ?? ''))
  expect(cells.filter((label) => label.includes(' die'))).toEqual([])
  await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 1/8')
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-03', () => ({ urls, shots })))

/** AT-03: FR-3.1 to 3.3, 3.6. */
test('AT-03 draft, swap and return a die', async ({ browser }) => {
  shots = new ShotLog('AT03')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  await startSeeded(page, 3, 'novice-rose')

  let opening: string[] = []
  let a = ''
  let b = ''

  await test.step('5 dice at the start of the round', async () => {
    await expect(draft(page)).toHaveCount(5)
    await expect(page.getByTestId('held-die')).toHaveCount(0)
    await expect(page.getByLabel(PLACEMENTS(2))).toBeVisible()
    opening = await draftLabels(page)
    a = (await draft(page).first().getAttribute('aria-label'))!.replace('select ', '')
    b = opening.map((label) => label.replace('select ', '')).find((label) => label !== a)!
    await nothingPlaced(page)
    await shots.take(page, 'count', 'board')
  })

  await test.step('select a die: it is in hand, 4 in the draft', async () => {
    await page.getByTestId('draft-die-0').click()
    await expect(page.getByTestId('held-die')).toHaveAttribute('aria-label', `${a} selected, tap to put back`)
    await expect(draft(page)).toHaveCount(4)
    await expect(page.getByTestId('draft-hint')).toContainText('in hand')
    await nothingPlaced(page)
    await shots.take(page, 'select', 'legal')
  })

  await test.step('select a different die: the first is back, the second in hand, still 4', async () => {
    await page.getByRole('button', { name: `select ${b}`, exact: true }).first().click()
    await expect(page.getByTestId('held-die')).toHaveAttribute('aria-label', `${b} selected, tap to put back`)
    await expect(draft(page)).toHaveCount(4)
    await expect(page.getByRole('button', { name: `select ${a}`, exact: true }).first()).toBeVisible()
    expect([...(await draftLabels(page)), `select ${b}`].sort()).toEqual(opening)
    await nothingPlaced(page)
    await shots.take(page, 'swap', 'legal')
  })

  await test.step('return the held die: 5 again and still 2 placements', async () => {
    // The held die bobs without end (`held-bob`), so it is never "stable" for an ordinary click.
    await expect(page.getByTestId('held-die')).toBeEnabled()
    await page.getByTestId('held-die').click({ force: true })
    await expect(page.getByTestId('held-die')).toHaveCount(0)
    await expect(draft(page)).toHaveCount(5)
    expect(await draftLabels(page)).toEqual(opening)
    await expect(page.getByLabel(PLACEMENTS(2))).toBeVisible()
    await expect(page.getByTestId('draft-hint')).toContainText('Draft a die')
    await nothingPlaced(page)
    await shots.take(page, 'return', 'board')
  })

  logResult({
    at: 'AT-03',
    urls,
    shots,
    notes:
      `Opening draft: ${opening.map((label) => label.replace('select ', '')).join(', ')}. ` +
      `Held ${a}, swapped for ${b}, returned. ` +
      'Screenshots to be compared with 03-legal-preview.png and 02-board-round1.png by a person under the policy above.',
  })
  await page.context().close()
})
