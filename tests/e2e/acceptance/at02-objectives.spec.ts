import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ShotLog, freshPage, logFailure, logResult, playMove, startSeeded } from './harness'
import { legalPairs, objectivePoints, replicaFor } from './model'
import type { Candidate, Game } from './model'

/** What opening and closing the goal sheet must leave alone. */
async function boardSnapshot(page: Page) {
  return {
    cells: await page
      .getByRole('gridcell')
      .evaluateAll((all) => all.map((cell) => cell.getAttribute('aria-label'))),
    draft: await page
      .locator('button[data-testid^="draft-die-"]')
      .evaluateAll((all) => all.map((die) => die.getAttribute('aria-label'))),
    beamTotal: await page.getByTestId('beam-total').textContent(),
  }
}

/** The goal sheet's points column, read as numbers (`+N`). */
async function sheetPoints(page: Page): Promise<number[]> {
  const texts = await page.getByTestId('goals-sheet').locator('.goal-row__pts').allTextContents()
  return texts.map((text) => Number(text.replace('+', '')))
}

/**
 * The first legal pair (die by die, row by row) that raises an objective's points, found on
 * throw-away replicas: the model decides, never a guess.
 */
function firstScoringPair(seed: number, patternId: string): { move: Candidate; objectiveId: string } {
  const before = objectivePoints(replicaFor(seed, patternId))
  for (const move of legalPairs(replicaFor(seed, patternId))) {
    const trial: Game = replicaFor(seed, patternId)
    trial.selectDie(move.die)
    trial.placeDie(move.target)
    const after = objectivePoints(trial)
    const raised = Object.keys(after).find((id) => after[id]! > before[id]!)
    if (raised !== undefined) return { move, objectiveId: raised }
  }
  throw new Error('no legal first placement raises an objective')
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-02', () => ({ urls, shots })))

/** AT-02: FR-2.1 to 2.3, 2.6. */
test('AT-02 review the objectives mid-run', async ({ browser }) => {
  shots = new ShotLog('AT02')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  const replica = replicaFor(3, 'novice-rose')
  const { publics, privateObjective } = replica.objectives
  const ids = [...publics, privateObjective].map((card) => card.id)
  const { move, objectiveId } = firstScoringPair(3, 'novice-rose')
  const raisedIndex = ids.indexOf(objectiveId)
  const expectedAfter = objectivePoints(
    (() => {
      const trial = replicaFor(3, 'novice-rose')
      trial.selectDie(move.die)
      trial.placeDie(move.target)
      return trial
    })(),
  )

  await startSeeded(page, 3, 'novice-rose')
  const snapshot = await boardSnapshot(page)
  let before: number[] = []

  await test.step('the goal sheet: three different public goals and one private colour', async () => {
    await page.getByTestId('objectives').click()
    const sheet = page.getByTestId('goals-sheet')
    await expect(sheet).toBeVisible()
    const rows = sheet.locator('.goal-row')
    await expect(rows).toHaveCount(4)
    const names = await rows.locator('strong').allTextContents()
    expect(names).toEqual([...publics.map((card) => card.name), `${privateObjective.name}Only you`])
    expect(new Set(names.slice(0, 3)).size).toBe(3)
    expect(await rows.locator('p').allTextContents()).toEqual(
      [...publics, privateObjective].map((card) => card.description),
    )
    await expect(sheet.locator('.goal-row--secret')).toHaveCount(1)
    await expect(rows.nth(3)).toHaveClass(/goal-row--secret/)
    await expect(rows.nth(3).locator('.goal-row__tag')).toHaveText('Only you')
    await expect(rows.nth(3)).toContainText(privateObjective.color)
    before = await sheetPoints(page)
    expect(before).toEqual(ids.map((id) => objectivePoints(replica)[id]))
    await shots.take(page, 'goals-before', 'goals')
  })

  await test.step('closing the sheet changes nothing on the board', async () => {
    await page.getByTestId('close-dialog').click()
    await expect(page.getByTestId('goals-sheet')).toHaveCount(0)
    expect(await boardSnapshot(page)).toEqual(snapshot)
  })

  await test.step('a placement the model says scores', async () => {
    await playMove(page, replica, move)
    expect(objectivePoints(replica)).toEqual(expectedAfter)
  })

  await test.step('the sheet again: the affected goal has gone up', async () => {
    await page.getByTestId('objectives').click()
    await expect(page.getByTestId('goals-sheet')).toBeVisible()
    const after = await sheetPoints(page)
    expect(after[raisedIndex]).toBeGreaterThan(before[raisedIndex]!)
    expect(after).toEqual(ids.map((id) => expectedAfter[id]))
    await shots.take(page, 'goals-after', 'goals')
  })

  const names = [...publics, privateObjective].map((card) => card.name)
  logResult({
    at: 'AT-02',
    urls,
    shots,
    notes:
      `Goals: ${names.join(', ')} (private: ${privateObjective.color}). ` +
      `Placed ${move.die.color} ${move.die.value} at r${move.target.row}c${move.target.col}; ` +
      `${names[raisedIndex]} rose from ${before[raisedIndex]} to ${expectedAfter[objectiveId]}. ` +
      'Screenshots to be compared with 06-goal-sheet.png by a person under the policy above.',
  })
  await page.context().close()
})
