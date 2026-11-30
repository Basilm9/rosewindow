import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ShotLog, freshPage, logFailure, logResult, playMove, startSeeded } from './harness'
import { GameError, bestPair, replicaFor } from './model'
import type { Game } from './model'

/** The visible draft's labels, sorted. */
const draftLabels = (page: Page) =>
  page
    .locator('button[data-testid^="draft-die-"]')
    .evaluateAll((all) => all.map((die) => die.getAttribute('aria-label')!).sort())

/** The 16 pane labels. */
const windowLabels = (page: Page) =>
  page.getByRole('gridcell').evaluateAll((all) => all.map((cell) => cell.getAttribute('aria-label')))

/** The dice the replica can show: window, draft and hand. */
function visibleDice(game: Game): number {
  const placed = game.window!.dice.flat().filter((die) => die !== null).length
  return placed + game.draftPool.dice.length + (game.hand === null ? 0 : 1)
}

/** What a recast must never change (NFR-6.4). */
function counters(game: Game) {
  return {
    round: game.round,
    placementsRemaining: game.placementsRemaining,
    totalScore: game.totalScore,
    roundScores: [...game.roundScores],
  }
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-09', () => ({ urls, shots })))

/** AT-09: FR-11.1, 11.3, 11.5, 11.6, 11.8; NFR-6.4. */
test('AT-09 recast the draft', async ({ browser }) => {
  shots = new ShotLog('AT09')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  const replica = replicaFor(3, 'novice-rose')
  const startingVisible = visibleDice(replica)
  await startSeeded(page, 3, 'novice-rose')
  const draft = page.locator('button[data-testid^="draft-die-"]')
  const refresh = page.getByTestId('refresh-dice')
  const first = bestPair(replica)!
  let before: string[] = []
  let held = ''

  await test.step('1 place a die: 4 in the draft, 1 placement left', async () => {
    await playMove(page, replica, first)
    await expect(draft).toHaveCount(4)
    await expect(page.getByLabel('1 left to place this round')).toBeVisible()
  })

  await test.step('2 hold a second die: 3 in the draft, 1 in hand', async () => {
    held = (await page.getByTestId('draft-die-0').getAttribute('aria-label'))!.replace('select ', '')
    const [color, value] = held.split(' ')
    await page.getByTestId('draft-die-0').click()
    replica.selectDie({ color: color!, value: Number(value) } as Parameters<Game['selectDie']>[0])
    await expect(draft).toHaveCount(3)
    await expect(page.getByTestId('held-die')).toBeVisible()
    before = await draftLabels(page)
    await shots.take(page, 'before', 'legal')
  })

  await test.step('3 the recast control: 1 left', async () => {
    await expect(refresh).toBeEnabled()
    await expect(refresh).toHaveAttribute('aria-label', 'Reroll dice, 1 left')
    await expect(refresh.locator('.tray__badge')).toHaveText('1')
  })

  let after: string[] = []
  await test.step('4 recast: 4 fresh dice, nothing in hand, still round 1 with 1 placement', async () => {
    const kept = counters(replica)
    await refresh.click()
    replica.refreshDraft()
    await expect(page.getByTestId('held-die')).toHaveCount(0)
    await expect(draft).toHaveCount(4)
    after = await draftLabels(page)
    expect(after).toEqual(replica.draftPool.dice.map((die) => `select ${die.color} ${die.value}`).sort())
    await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 1/8')
    await expect(page.getByLabel('1 left to place this round')).toBeVisible()
    await expect(page.getByTestId(`die-r${first.target.row}c${first.target.col}`)).toBeVisible()
    expect(counters(replica)).toEqual(kept)
    expect(visibleDice(replica)).toBe(startingVisible)
    await shots.take(page, 'after-recast', 'board')
  })

  await test.step('5 the control shows 0 and a second recast is refused', async () => {
    await expect(refresh).toHaveAttribute('aria-label', 'Reroll dice, 0 left')
    await expect(refresh.locator('.tray__badge')).toHaveText('0')
    await expect(refresh).toBeDisabled()
    const draftBefore = await draftLabels(page)
    const windowBefore = await windowLabels(page)
    await refresh.click({ force: true })
    expect(await draftLabels(page)).toEqual(draftBefore)
    expect(await windowLabels(page)).toEqual(windowBefore)
    expect(() => replica.refreshDraft()).toThrow(GameError)
    expect(() => replica.refreshDraft()).toThrow(expect.objectContaining({ violation: { kind: 'refreshSpent' } }))
    await shots.take(page, 'refused', 'board')
  })

  logResult({
    at: 'AT-09',
    urls,
    shots,
    notes:
      `Placed ${first.die.color} ${first.die.value} at r${first.target.row}c${first.target.col}; held ${held}; ` +
      `draft before the recast ${before.map((l) => l.replace('select ', '')).join(', ')} (+ ${held} in hand); ` +
      `after ${after.map((l) => l.replace('select ', '')).join(', ')}. ` +
      'The second recast is refused as a disabled control with no message (observation, not a fault). ' +
      'NFR-6.4 through the replica: round, placements left and scores unchanged by the recast, and window + draft + hand ' +
      `still ${startingVisible} dice; the bag itself is private to Game (no count getter), so its size is not read here ` +
      '(DiceBag.test.ts covers draw/return conservation). ' +
      'Screenshots to be compared with 02-board-round1.png and 03-legal-preview.png by a person under the policy above.',
  })
  await page.context().close()
})
