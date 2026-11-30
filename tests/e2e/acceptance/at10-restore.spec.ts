import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  ShotLog,
  freshPage,
  logFailure,
  logResult,
  playMove,
  playMoves,
  settledBoard,
  startSeeded,
} from './harness'
import { bestPair, replicaFor } from './model'

/** The storage key of the run in progress (`RunRecorder.STORAGE_KEY`). */
const ACTIVE_RUN_KEY = 'rosewindow-active-v1'

/** Everything a player can see of a run in progress, read from the page's labels. */
interface RunState {
  /** The 16 pane labels, row by row. */
  cells: string[]
  /** The scored rounds' pip labels, e.g. `round 1 scored 5`. */
  rounds: string[]
  /** The running beam total. */
  total: string
  /** The round indicator, e.g. `ROUND 3/8`. */
  round: string
  /** The placements-left label, e.g. `1 left to place this round`. */
  placementsLeft: string
  /** The recast control's label, e.g. `Reroll dice, 0 left`. */
  recast: string
  /** The draft dice's labels, in tray order. */
  draft: string[]
  /** The held die's label, or null when nothing is in hand. */
  held: string | null
}

/** Reads the run's visible state (prompt 71, §2). */
async function readState(page: Page): Promise<RunState> {
  const labels = (selector: string) =>
    page.locator(selector).evaluateAll((all) => all.map((el) => el.getAttribute('aria-label') ?? ''))
  const held = page.getByTestId('held-die')
  return {
    cells: await page
      .getByRole('gridcell')
      .evaluateAll((all) => all.map((cell) => cell.getAttribute('aria-label') ?? '')),
    rounds: await labels('[data-testid="round-scores"] .pip--done'),
    total: (await page.getByTestId('beam-total').textContent()) ?? '',
    round: (await page.getByTestId('round-indicator').textContent()) ?? '',
    placementsLeft: (await page.locator('[aria-label$="left to place this round"]').getAttribute('aria-label')) ?? '',
    recast: (await page.getByTestId('refresh-dice').getAttribute('aria-label')) ?? '',
    draft: await labels('button[data-testid^="draft-die-"]'),
    held: (await held.count()) === 0 ? null : await held.getAttribute('aria-label'),
  }
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-10', () => ({ urls, shots })))

/** AT-10: FR-12.2, 12.3, 12.5; NFR-1.7, NFR-3.6. */
test('AT-10 interrupt and restore', async ({ browser }) => {
  test.setTimeout(240_000)
  shots = new ShotLog('AT10')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  const replica = replicaFor(3, 'novice-rose')
  let before: RunState | undefined
  let ms = -1

  await test.step('1 play into round 3, using the recast', async () => {
    await startSeeded(page, 3, 'novice-rose')
    await playMoves(page, replica, 2)
    await page.getByTestId('refresh-dice').click()
    replica.refreshDraft()
    await expect(page.getByTestId('refresh-dice')).toHaveAttribute('aria-label', 'Reroll dice, 0 left')
    await playMoves(page, replica, 3)
    const move = bestPair(replica)
    if (move === null) throw new Error('no legal move at the start of round 3')
    await playMove(page, replica, move)
    expect(replica.round).toBe(3)
    expect(replica.placementsRemaining).toBe(1)
    await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 3/8')
    await expect(page.getByTestId('refresh-dice')).toHaveAttribute('aria-label', 'Reroll dice, 0 left')
  })

  await test.step('2 note the state', async () => {
    await expect(settledBoard(page)).toBeVisible()
    before = await readState(page)
    expect(before.rounds).toEqual(replica.roundScores.map((score, i) => `round ${i + 1} scored ${score}`))
    expect(before.total).toBe(String(replica.totalScore))
    expect(before.placementsLeft).toBe('1 left to place this round')
    await shots.take(page, 'before-reload', 'board')
  })

  await test.step('3 load plain / : the run restores automatically, exactly, within 1 s', async () => {
    const t0 = Date.now()
    await page.goto('/')
    await expect(settledBoard(page)).toBeVisible()
    ms = Date.now() - t0
    expect(ms).toBeLessThanOrEqual(1000)
    expect(new URL(page.url()).searchParams.has('seed')).toBe(false)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('tutorial-card')).toHaveCount(0)
    await expect(page.locator('[data-testid^="pattern-"]')).toHaveCount(0)
    expect(await readState(page)).toEqual(before)
    await shots.take(page, 'restored', 'board')
  })

  await test.step('4 finish the run and reload: a new window, not the finished run', async () => {
    await playMoves(page, replica, 'end')
    await expect(page.getByTestId('game-over')).toBeVisible()
    // FR-12.5: the completed run is cleared from storage before the reload.
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), ACTIVE_RUN_KEY))
      .toBeNull()
    await page.goto('/')
    await expect(page.locator('button[data-testid^="pattern-"]')).toHaveCount(2)
    await expect(page.getByTestId('game-over')).toHaveCount(0)
    await expect(page.getByText(/^Window #\d+$/)).toBeVisible()
    await shots.take(page, 'new-window', 'setup')
  })

  expect(urls).toEqual(['/?seed=3', '/', '/'])
  logResult({
    at: 'AT-10',
    urls,
    shots,
    notes:
      `Restore took ${ms} ms (page.goto('/') to a settled board, dev server warmed by step 1; NFR-1.7, NFR-3.6). ` +
      `Noted at ${before!.round}, ${before!.placementsLeft}, beam total ${before!.total} ` +
      `(${before!.rounds.join(', ')}), recast used (${before!.recast}); ` +
      'restored state equal field by field (16 panes, round scores, total, round, placements left, recast, draft, hand). ' +
      'No dialog, tutorial or pattern choice on restore; URL has no seed. ' +
      `Finished run (total ${replica.totalScore} beam, rounds ${replica.roundScores.join(', ')}) cleared from storage; ` +
      'reloading / offers two new patterns. ' +
      "cosmetic: before the reload the board still shows round 2's spent beam trail (row 1); the restored " +
      'board does not draw it (the beam is decoration, not state; every labelled field matches). ' +
      'Screenshots to be compared with 02-board-round1.png and 01-setup.png by a person under the policy above.',
  })
  await page.context().close()
})
