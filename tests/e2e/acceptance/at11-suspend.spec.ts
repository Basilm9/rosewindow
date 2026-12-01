import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { MOCKUP, ShotLog, freshPage, logFailure, logResult, settledBoard, startSeeded } from './harness'

/** Everything a player can see of the run around a held die, read from test ids and ARIA labels. */
interface Snapshot {
  /** The 16 pane labels, row by row. */
  cells: string[]
  /** The held die's label, or null when nothing is in hand. */
  held: string | null
  /** The draft dice's labels, in tray order. */
  draft: string[]
  /** The round indicator, e.g. `ROUND 1/8`. */
  round: string
  /** The placements-left label, e.g. `2 left to place this round`. */
  placementsLeft: string
  /** The recast control's label, e.g. `Reroll dice, 1 left`. */
  recast: string
  /** The running beam total. */
  total: string
}

/** Reads the run's visible state (prompt 72, §2). */
async function snap(page: Page): Promise<Snapshot> {
  const labels = (selector: string) =>
    page.locator(selector).evaluateAll((all) => all.map((el) => el.getAttribute('aria-label') ?? ''))
  const held = page.getByTestId('held-die')
  return {
    cells: await labels('[role="gridcell"]'),
    held: (await held.count()) === 0 ? null : await held.getAttribute('aria-label'),
    draft: await labels('button[data-testid^="draft-die-"]'),
    round: (await page.getByTestId('round-indicator').textContent()) ?? '',
    placementsLeft:
      (await page.locator('[aria-label$="left to place this round"]').getAttribute('aria-label')) ?? '',
    recast: (await page.getByTestId('refresh-dice').getAttribute('aria-label')) ?? '',
    total: (await page.getByTestId('beam-total').textContent()) ?? '',
  }
}

/** Whether the element's centre is covered by the pause menu or its scrim (prompt 72, §2). */
const covered = (page: Page, testId: string) =>
  page.evaluate((id) => {
    const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return top !== null && top.closest('[data-testid="pause-menu"], .scrim') !== null
  }, testId)

/** A point clicked in step 3 and what is under it in the running game. */
interface Target {
  readonly description: string
  readonly x: number
  readonly y: number
}

/**
 * Step 3's target, chosen once while the menu is open: the first legal empty pane outside the
 * sheet, else the first pane outside it, else a draft die above it, else the scrim over the
 * board's centre.
 */
async function chooseTarget(page: Page): Promise<Target> {
  const sheet = (await page.getByTestId('pause-menu').boundingBox())!
  const outside = (box: { x: number; y: number; width: number; height: number }) =>
    box.x + box.width <= sheet.x ||
    box.x >= sheet.x + sheet.width ||
    box.y + box.height <= sheet.y ||
    box.y >= sheet.y + sheet.height
  const centre = (box: { x: number; y: number; width: number; height: number }) => ({
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  })

  const panes: { label: string; testId: string; box: { x: number; y: number; width: number; height: number } }[] = []
  for (const cell of await page.getByRole('gridcell').all()) {
    const box = await cell.boundingBox()
    if (box === null || !outside(box)) continue
    panes.push({
      label: (await cell.getAttribute('aria-label')) ?? '',
      testId: (await cell.getAttribute('data-testid')) ?? '',
      box,
    })
  }
  const legal = panes.find((pane) => pane.label.endsWith(', legal placement'))
  const pane = legal ?? panes[0]
  if (pane !== undefined) {
    return { description: `${pane.testId} (${pane.label})`, ...centre(pane.box) }
  }
  for (const die of await page.locator('button[data-testid^="draft-die-"]').all()) {
    const box = await die.boundingBox()
    if (box !== null && outside(box)) {
      return { description: `${await die.getAttribute('data-testid')} (${await die.getAttribute('aria-label')})`, ...centre(box) }
    }
  }
  const board = (await page.getByTestId('glass-board').boundingBox())!
  return { description: 'no pane or die outside the sheet at 1280×900: the scrim at the board centre', ...centre(board) }
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-11', () => ({ urls, shots })))

/** AT-11: FR-17.1, 17.2; NFR-6.5. */
test('AT-11 suspend a run', async ({ browser }) => {
  shots = new ShotLog('AT11')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  let s1: Snapshot | undefined
  let coverage = { draft: false, recast: false }
  let target: Target | undefined

  await test.step('1 note board, held die, draft and counters', async () => {
    await startSeeded(page, 3, 'novice-rose')
    await page.getByTestId('draft-die-0').click()
    await expect(page.getByTestId('held-die')).toBeVisible()
    s1 = await snap(page)
    expect(s1.round).toBe('ROUND 1/8')
    expect(s1.placementsLeft).toBe('2 left to place this round')
  })

  await test.step('2 pause: the menu covers the draft and the recast', async () => {
    await page.getByTestId('game-menu').click()
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible()
    coverage = { draft: await covered(page, 'draft-pool'), recast: await covered(page, 'refresh-dice') }
    expect(coverage).toEqual({ draft: true, recast: true })
    await shots.take(page, 'pause', 'pause')
  })

  await test.step('3 click outside the menu: it only closes the menu', async () => {
    target = await chooseTarget(page)
    await page.mouse.click(target.x, target.y)
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await expect(settledBoard(page)).toBeVisible()
    expect(await snap(page)).toEqual(s1)
  })

  await test.step('4 pause again and resume: everything matches step 1', async () => {
    await page.getByTestId('game-menu').click()
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('menu-resume').click()
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    expect(await snap(page)).toEqual(s1)
    await expect(page.getByTestId('draft-die-0')).toBeEnabled()
    await shots.take(page, 'resumed', 'legal')
  })

  expect(urls).toEqual(['/?seed=3'])
  logResult({
    at: 'AT-11',
    urls,
    shots,
    notes:
      `Held ${s1!.held}; ${s1!.round}, ${s1!.placementsLeft}, ${s1!.recast}, beam total ${s1!.total}. ` +
      `While paused the menu or its scrim is on top at the centre of the draft (${coverage.draft}) ` +
      `and of the recast (${coverage.recast}). ` +
      `Step 3 clicked at (${Math.round(target!.x)}, ${Math.round(target!.y)}) over ${target!.description}: ` +
      'the menu closed, nothing placed or picked up, snapshot equal to step 1 ' +
      '(16 panes, hand, draft, round, placements left, recast, total). ' +
      'After pausing again and Resume the snapshot equals step 1 and draft-die-0 is enabled. ' +
      `Screenshots to be compared with ${MOCKUP.pause} and ${MOCKUP.legal} by a person under the policy above.`,
  })
  await page.context().close()
})
