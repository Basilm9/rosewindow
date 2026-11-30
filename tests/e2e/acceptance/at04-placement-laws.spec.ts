import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ShotLog, freshPage, logFailure, logResult, startSeeded } from './harness'
import type { At04Plan, Pos } from './at04-seed-search'

/** The plan found by `at04-seed-search.ts` (seeds 1…2000, the model's validator). */
const plan = JSON.parse(
  readFileSync(fileURLToPath(new URL('./at04-plan.json', import.meta.url)), 'utf8'),
) as At04Plan

const cell = (page: Page, p: Pos) => page.getByTestId(`cell-r${p.row}c${p.col}`)

/** Every pane's label: what "the window is unchanged" compares. */
async function windowLabels(page: Page): Promise<string[]> {
  return page.getByRole('gridcell').evaluateAll((all) => all.map((c) => c.getAttribute('aria-label') ?? ''))
}

/** A box rounded to whole pixels, for the notes. */
async function box(page: Page, testId: string | Pos): Promise<string> {
  const locator = typeof testId === 'string' ? page.getByTestId(testId) : cell(page, testId)
  const b = (await locator.boundingBox())!
  return `(${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}×${Math.round(b.height)})`
}

let shots: ShotLog
let urls: string[] = []
const boxes: string[] = []
test.afterEach(() => logFailure('AT-04', () => ({ urls, shots })))

/**
 * Clicks `target` with `held` in hand and checks the refusal: its law, its message at the cell,
 * the die still in hand, the window unchanged, no dialog.
 */
async function refused(
  page: Page,
  target: Pos,
  held: string,
  kind: string,
  text: string | null,
  step: string,
): Promise<void> {
  const before = await windowLabels(page)
  await cell(page, target).click()
  const hint = page.getByTestId('rejection-hint')
  await expect(hint).toHaveAttribute('data-error-kind', kind)
  if (text !== null) await expect(hint).toContainText(text)
  await expect(cell(page, target)).toHaveAttribute('data-rejected', 'true')
  await expect(page.getByTestId('held-die')).toHaveAttribute('aria-label', `${held} selected, tap to put back`)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await windowLabels(page)).toEqual(before)
  boxes.push(`${step}: hint ${await box(page, 'rejection-hint')}, cell ${await box(page, target)}`)
}

/** AT-04: FR-4.1, 4.2, 4.4 to 4.8, 4.10 to 4.13; NFR-5.1, 5.2; NFR-6.1. */
test('AT-04 one rejection per placement law', async ({ browser }) => {
  shots = new ShotLog('AT04')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  const first = `${plan.first.color} ${plan.first.value}`
  const second = `${plan.second.color} ${plan.second.value}`
  await startSeeded(page, plan.seed, plan.patternId)

  await test.step('1 the first die over an interior pane: previewed illegal, first-placement law', async () => {
    await page.getByRole('button', { name: `select ${first}`, exact: true }).first().click()
    await cell(page, plan.interior).hover()
    const ghost = page.getByTestId(`ghost-r${plan.interior.row}c${plan.interior.col}`)
    await expect(ghost).toHaveAttribute('data-legal', 'false')
    await expect(ghost).toHaveAttribute('aria-label', new RegExp('illegal$'))
    await shots.take(page, 'illegal-preview', 'rejected')
    await refused(page, plan.interior, first, 'illegalFirstPlacement', 'Start at the edge', 'first-law')
    await shots.take(page, 'first-law', 'rejected')
  })

  await test.step('2 on the outer ring: placed, one placement used', async () => {
    await expect(page.getByLabel('2 left to place this round')).toBeVisible()
    await cell(page, plan.edge).click()
    await expect(page.getByTestId(`die-r${plan.edge.row}c${plan.edge.col}`)).toBeVisible()
    await expect(page.getByLabel('1 left to place this round')).toBeVisible()
    await expect(page.getByTestId('held-die')).toHaveCount(0)
    await shots.take(page, 'placed', 'legal')
  })

  await test.step('3 the occupied pane', async () => {
    await page.getByRole('button', { name: `select ${second}`, exact: true }).first().click()
    await refused(page, plan.edge, second, 'cellOccupied', null, 'occupied')
    await shots.take(page, 'occupied', 'rejected')
  })

  await test.step('4 a colour demand', async () => {
    await refused(page, plan.colourCell, second, 'constraintMismatch', 'Wrong color', 'colour')
    await shots.take(page, 'colour', 'rejected')
  })

  await test.step('5 a value demand', async () => {
    await refused(page, plan.valueCell, second, 'constraintMismatch', 'Wrong number', 'value')
    await shots.take(page, 'value', 'rejected')
  })

  await test.step('6 next to a die of the same colour or value: the neighbour is outlined', async () => {
    await refused(page, plan.adjacentCell, second, 'adjacencyViolation', null, 'adjacency')
    await expect(cell(page, plan.edge)).toHaveAttribute('data-offending', 'true')
    await shots.take(page, 'adjacency', 'rejected')
  })

  await test.step('7 a pane touching no placed die', async () => {
    await refused(page, plan.disconnectedCell, second, 'disconnectedPlacement', 'Keep the glass connected', 'connection')
    await shots.take(page, 'connection', 'rejected')
  })

  logResult({
    at: 'AT-04',
    urls,
    shots,
    notes:
      `Plan (at04-plan.json): ${JSON.stringify(plan)}. ` +
      `Message and cell boxes: ${boxes.join('; ')}. ` +
      'Screenshots to be compared with 04-placement-rejected.png and 03-legal-preview.png by a person under the policy above.',
  })
  await page.context().close()
})
