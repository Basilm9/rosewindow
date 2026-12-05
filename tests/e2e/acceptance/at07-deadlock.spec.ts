import { expect, test } from '@playwright/test'
import {
  ShotLog,
  elementsSettled,
  expectScores,
  freshPage,
  logFailure,
  logResult,
  playMove,
  playMoves,
  reportRevealed,
  startSeeded,
} from './harness'
import { bestPair, fastForward, legalPairs } from './model'
import type { Candidate, Game } from './model'

/** The move choosers tried in order: the max-flex player, then the first legal pair. */
const STRATEGIES = {
  'max-flex (bestPair)': (game: Game) => bestPair(game),
  'first legal pair': (game: Game) => legalPairs(game)[0] ?? null,
} as const
type Strategy = keyof typeof STRATEGIES

/** The blue 1 in the bottom-right corner, as the row asks. */
const CORNER = { row: 3, col: 3 }

/** Seed 7, Clerestory, round 1, node-side. */
function freshReplica(): Game {
  const game = fastForward(7, 1)
  game.choosePattern('clerestory')
  return game
}

/** The moves after the blue 1 up to the first deadlocked round `F`, by one strategy. */
function preflight(strategy: Strategy): { moves: Candidate[]; F: number } | null {
  const game = freshReplica()
  const blueOne = game.draftPool.dice.find((d) => d.color === 'blue' && d.value === 1)!
  game.selectDie(blueOne)
  game.placeDie(CORNER)
  const moves: Candidate[] = []
  while (game.phase !== 'gameOver') {
    if (!game.hasLegalMove()) return { moves, F: game.round }
    const move = STRATEGIES[strategy](game)!
    moves.push(move)
    game.selectDie(move.die)
    game.placeDie(move.target)
  }
  return null
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-07', () => ({ urls, shots })))

/** AT-07: FR-6.1, 6.2, 6.4 to 6.6. */
test('AT-07 deadlocked round', async ({ browser }) => {
  test.setTimeout(240_000)
  shots = new ShotLog('AT07')
  urls = ['/?seed=7']

  const probe = fastForward(7, 1)
  if (
    !probe.offeredPatterns.some((p) => p.id === 'clerestory') ||
    !freshReplica().draftPool.dice.some((d) => d.color === 'blue' && d.value === 1)
  ) {
    logResult({ at: 'AT-07', result: 'Fail', urls, notes: 'AT-07 precondition not met at seed 7' })
    throw new Error('AT-07 precondition not met at seed 7')
  }
  const strategy = (Object.keys(STRATEGIES) as Strategy[]).find((s) => preflight(s) !== null)
  if (strategy === undefined) {
    logResult({
      at: 'AT-07',
      result: 'Fail',
      urls,
      notes: 'no deadlock reached on seed 7 / Clerestory',
    })
    throw new Error('no deadlock reached on seed 7 / Clerestory')
  }
  const { moves, F } = preflight(strategy)!

  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  const replica = freshReplica()
  await startSeeded(page, 7, 'clerestory')

  await test.step('1 the blue 1 in the bottom-right corner', async () => {
    const blueOne = replica.draftPool.dice.find((d) => d.color === 'blue' && d.value === 1)!
    await playMove(page, replica, { die: blueOne, target: CORNER })
    await expect(page.getByTestId('die-r3c3')).toBeVisible()
  })

  let message = ''
  await test.step(`2 continue to round ${F}, where nothing fits: forfeited, the beam still scores`, async () => {
    for (const move of moves) await playMove(page, replica, move)
    expect(replica.hasLegalMove()).toBe(false)
    const banner = page.getByTestId('forfeit-banner')
    await expect(banner).toBeVisible({ timeout: 15_000 })
    await expect(banner).toContainText(`No die fit anywhere in round ${F}`)
    await expect(banner).toContainText('The beam still scores')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    message = (await banner.textContent()) ?? ''
    // The forfeit beam keeps moving, so the page never settles while the message is up: wait for
    // the message and the last placed die to finish drawing, then photograph the beam as it is.
    const last = moves.at(-1)?.target ?? CORNER
    await elementsSettled(banner, page.getByTestId(`die-r${last.row}c${last.col}`))
    await shots.take(page, 'forfeit', 'forfeit', { settle: false })

    replica.forfeitRound()
    await expect(page.getByTestId('beam-layer')).toHaveAttribute('data-settled', 'true', {
      timeout: 15_000,
    })
    await expectScores(page, replica)
    await expect(
      page
        .getByTestId('round-scores')
        .getByLabel(`round ${F} scored ${replica.roundScores[F - 1]}`),
    ).toBeVisible()
    await shots.take(page, 'forfeit-beam', 'beam')
  })

  await test.step('3 on to the final report after round 8', async () => {
    await playMoves(page, replica, 'end')
    await expect(page.getByTestId('game-over')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('round-scores').locator('[aria-label^="round "]')).toHaveCount(8)
    await reportRevealed(page)
    await shots.take(page, 'report', 'report')
  })

  logResult({
    at: 'AT-07',
    urls,
    shots,
    notes:
      `Strategy ${strategy}; F = ${F} (${moves.length} moves after the blue 1); message "${message.trim()}"; ` +
      `round scores ${replica.roundScores.join(', ')}, total ${replica.totalScore}. ` +
      'Screenshots to be compared with 08-round-forfeit.png, 05-beam.png and 09-final-report.png by a person under the policy above.',
  })
  await page.context().close()
})
