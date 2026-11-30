import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { MOCKUP, ShotLog, freshPage, logFailure, logResult, settledBoard } from './harness'

/** What the tutorial must cover (FR-9.1), matched against the card titles shown. */
const TOPICS = ['Draft a die', 'Place it', 'The beam', 'Lockout', 'Objectives'] as const

/** The run continues in order: A's shots are 01–06, B's 07–08, C's 09. */
test.describe.configure({ mode: 'serial' })

let shots: ShotLog
/** Each context's visited URLs, labelled for the results row. */
const visits: { readonly label: string; readonly urls: string[] }[] = []
/** One line per tutorial card reached in context A: counter, title, what advanced it. */
const walk: string[] = []
const notes: string[] = []
/** Set once a known fault has been logged by hand, so the afterEach does not log it again. */
let faultLogged = false

const allUrls = () =>
  visits.flatMap(({ label, urls }) => urls.map((url, i) => `${url} (${label}${i > 0 ? ', reload' : ''})`))
test.afterEach(() => {
  if (!faultLogged) logFailure('AT-12', () => ({ urls: allUrls(), shots }))
})

/** The coach card's step counter (e.g. `2/6`) and title. */
async function card(page: Page): Promise<{ counter: string; title: string }> {
  const coach = page.getByTestId('tutorial-card')
  return {
    counter: ((await coach.locator('.coach__step').textContent()) ?? '').trim(),
    title: ((await coach.locator('h2').textContent()) ?? '').trim(),
  }
}

/** Per in-run card: the gap in px from the card's bottom to the board's top (negative = overlap). */
const gaps: string[] = []

/**
 * Expects the card at `counter` / `title` and photographs it. On the board it also records the
 * card-to-board gap, so the person comparing with the mockup has the measurement (no assertion).
 */
async function expectCard(page: Page, counter: string, title: string, shot: string): Promise<void> {
  const coach = page.getByTestId('tutorial-card')
  await expect(coach).toContainText(counter)
  await expect(coach.locator('h2')).toHaveText(title)
  await shots.take(page, shot, 'tutorial')
  const board = page.getByTestId('glass-board')
  if ((await board.count()) === 1) {
    const c = (await coach.boundingBox())!
    const b = (await board.boundingBox())!
    gaps.push(`${counter} ${Math.round(b.y - (c.y + c.height))}`)
  }
}

/** AT-12: FR-9.1 to 9.5; NFR-5.8. */
test('AT-12 A walks the whole tutorial from a first launch', async ({ browser }) => {
  shots = new ShotLog('AT12')
  const { page, urls } = await freshPage(browser)
  visits.push({ label: 'A', urls })
  const coach = page.getByTestId('tutorial-card')
  const next = page.getByTestId('tutorial-next')
  const seen: string[] = []

  await test.step('1 open and start: Welcome, glazier advances on choosing a pattern', async () => {
    await page.goto('/')
    await expectCard(page, '1/6', 'Welcome, glazier', 'step1')
    await expect(next).toHaveCount(0)
    seen.push((await card(page)).title)
    const pattern = page.locator('[data-testid^="pattern-"]').first()
    const id = await pattern.getAttribute('data-testid')
    await pattern.click()
    walk.push(`1/6 Welcome, glazier → advanced by choosing ${id} (no tutorial-next shown)`)
  })

  await test.step('2a Draft a die advances on drafting', async () => {
    await expectCard(page, '2/6', 'Draft a die', 'step2')
    await expect(next).toHaveCount(0)
    seen.push((await card(page)).title)
    const label = await page.getByTestId('draft-die-0').getAttribute('aria-label')
    await page.getByTestId('draft-die-0').click()
    walk.push(`2/6 Draft a die → advanced by clicking draft-die-0 (${label}) (no tutorial-next shown)`)
  })

  await test.step('2b Place it advances on placing', async () => {
    await expectCard(page, '3/6', 'Place it', 'step3')
    await expect(next).toHaveCount(0)
    seen.push((await card(page)).title)
    const cell = page.locator('[role="gridcell"][data-legal="true"]').first()
    const id = await cell.getAttribute('data-testid')
    await cell.click()
    await expect(settledBoard(page)).toBeVisible()
    walk.push(`3/6 Place it → advanced by clicking ${id}, the first legal pane (no tutorial-next shown)`)
  })

  const info = [
    ['4/6', 'The beam', 'step4', 'Got it'],
    ['5/6', 'Lockout & multiplier', 'step5', 'Got it'],
    ['6/6', 'Objectives & the end', 'step6', 'Start building'],
  ] as const
  for (const [counter, title, shot, button] of info) {
    await test.step(`2c ${title} (information only) advances with ${button}`, async () => {
      await expectCard(page, counter, title, shot)
      seen.push((await card(page)).title)
      await expect(next).toHaveText(button)
      await next.click()
      walk.push(`${counter} ${title} → advanced by tutorial-next "${button}" (information only, accepted)`)
    })
  }

  await test.step('3 after the last card the tutorial is gone', async () => {
    await expect(coach).toHaveCount(0)
    for (const topic of TOPICS) expect(seen.some((title) => title.includes(topic)), topic).toBe(true)
  })

  notes.push(
    `A: ${walk.join('; ')}. Topics shown: ${TOPICS.join(', ')}. ` +
      `Card bottom to the glass-board element's top, px (negative = the card overlaps it; ` +
      `the decorative frame drawn around it is not part of the box): ${gaps.join(', ')}.`,
  )
  await page.context().close()
})

test('AT-12 B skips partway, reloads, and replays from How to play', async ({ browser }) => {
  const { page, urls } = await freshPage(browser)
  visits.push({ label: 'B', urls })
  const coach = page.getByTestId('tutorial-card')

  await test.step('4 skip at Place it and reload: the tutorial stays away', async () => {
    await page.goto('/')
    await expect(coach).toContainText('1/6')
    await page.locator('[data-testid^="pattern-"]').first().click()
    await expect(coach).toContainText('2/6')
    await page.getByTestId('draft-die-0').click()
    await expect(coach.locator('h2')).toHaveText('Place it')
    await page.getByTestId('tutorial-skip').click()
    await expect(coach).toHaveCount(0)
    await page.reload()
    await expect(page.getByTestId('glass-board')).toBeVisible()
    await expect(settledBoard(page)).toBeVisible()
    await expect(coach).toHaveCount(0)
    await shots.take(page, 'after-reload', 'board')
  })

  let round = ''
  let replayButton = ''
  await test.step('5 How to play covers the rules and Replay tutorial restarts at 1/6', async () => {
    round = (await page.getByTestId('round-indicator').textContent()) ?? ''
    await page.getByTestId('game-menu').click()
    await page.getByTestId('tutorial-replay').click()
    const sheet = page.getByTestId('rules-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText('Build the window') // drafting and placement
    await expect(sheet).toContainText('Bend the light') // the beam
    await expect(sheet).toContainText('goes straight for N−1 panes') // the lockout
    await expect(sheet).toContainText('the four goals under the score pay out') // objectives
    await expect(sheet).toContainText('Score') // scoring

    const restart = sheet.getByTestId('tutorial-restart')
    if ((await restart.count()) === 0) {
      faultLogged = true
      logResult({
        at: 'AT-12',
        result: 'Fail',
        fault: 'F-04',
        urls: allUrls(),
        shots,
        notes: 'F-04 (FR-9.4): no Replay tutorial button (tutorial-restart) in the How to play sheet.',
      })
    }
    await expect(restart).toHaveText('Replay tutorial')
    await restart.click()
    await expect(sheet).toHaveCount(0)
    const restarted = (await coach.count()) === 1 && (await card(page)).counter === '1/6'
    if (!restarted) {
      faultLogged = true
      logResult({
        at: 'AT-12',
        result: 'Fail',
        fault: 'F-04',
        urls: allUrls(),
        shots,
        notes: 'F-04 (FR-9.4): Replay tutorial did not start the tutorial at step 1.',
      })
    }
    await expect(coach).toBeVisible()
    await expect(coach).toContainText('1/6')
    await expect(coach.locator('h2')).toHaveText('Welcome, glazier')
    await expect(page.getByTestId('round-indicator')).toHaveText(round)
    await shots.take(page, 'replay', 'tutorial')
    const button = page.getByTestId('tutorial-next')
    replayButton = (await button.count()) === 0 ? 'no button' : `"${await button.textContent()}"`
    await page.getByTestId('tutorial-skip').click()
    await expect(coach).toHaveCount(0)
  })

  notes.push(
    'B: skipped at 3/6 Place it (die in hand); after reload the board shows, no tutorial card. ' +
      `How to play (rules-sheet) shows Build the window, Bend the light, Score (N−1 lockout) and Finish strong (goals). ` +
      `Replay tutorial (tutorial-restart) closed the sheet and showed 1/6 Welcome, glazier; round indicator "${round}" unchanged; ` +
      `the replayed 1/6 card shows ${replayButton} because a pattern is already chosen; closed with Skip.`,
  )
  await page.context().close()
})

test('AT-12 C a seeded run in a clean profile shows no tutorial', async ({ browser }) => {
  const { page, urls } = await freshPage(browser)
  visits.push({ label: 'C', urls })

  await test.step('6 /?seed=3 in a fresh context: no tutorial', async () => {
    await page.goto('/?seed=3')
    await page.getByTestId('pattern-novice-rose').click()
    await expect(settledBoard(page)).toBeVisible()
    await expect(page.getByTestId('tutorial-card')).toHaveCount(0)
    expect(
      await page.evaluate(() => {
        try {
          return localStorage.getItem('rosewindow-tutorial')
        } catch {
          return 'unreadable'
        }
      }),
    ).toBeNull()
    await shots.take(page, 'seeded', 'board')
  })

  await test.step('7 log the result', async () => {
    expect(visits.map(({ label, urls }) => `${label}: ${urls.join(', ')}`)).toEqual([
      'A: /',
      'B: /, /',
      'C: /?seed=3',
    ])
    notes.push('C: fresh context, no rosewindow-tutorial flag stored; Novice Rose board with no tutorial card.')
    logResult({
      at: 'AT-12',
      urls: allUrls(),
      shots,
      notes:
        notes.join(' ') +
        ` Step shots to be compared with ${MOCKUP.tutorial} (coach card wording, step counter, Skip control) ` +
        `and board shots with ${MOCKUP.board} by a person under the policy above.`,
    })
  })
  await page.context().close()
})
