import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { BrowserContextOptions, Page } from '@playwright/test'
import {
  MOCKUP,
  ShotLog,
  expectScores,
  freshPage,
  logFailure,
  logResult,
  outputRoot,
  playMove,
  projectRelative,
  settledBoard,
} from './harness'
import { bestPair, demandOf, fastForward } from './model'
import type { Game } from './model'

/**
 * AT-17 runs in its own context (built by `freshPage`, so its URLs are logged): reduced motion
 * preferred, 1280×900. These are the options the prompt gives to `test.use`; they are passed to
 * the context directly because `freshPage` does not use the `page` fixture.
 */
const CONTEXT = {
  reducedMotion: 'reduce',
  viewport: { width: 1280, height: 900 },
} as const satisfies BrowserContextOptions

const VISION = ['deuteranopia', 'protanopia', 'tritanopia', 'achromatopsia'] as const

const SEED = 3
const ROUND = 2
const URL = `/?seed=${SEED}&round=${ROUND}`

/** The printed demand as the cell label words it (FR-4.11 wording in GlassBoard). */
function demandWords(game: Game, row: number, col: number): string {
  const demand = demandOf(game.window!.constraints[row]![col]!)
  if (demand.kind === 'color') return `requires ${demand.color} glass`
  if (demand.kind === 'value') return `requires value ${demand.value}`
  return 'any color or value'
}

/** The label a cell must carry: 1-based row and column, then the die or "empty" and the demand. */
function expectedLabel(game: Game, row: number, col: number): string {
  const die = game.window!.dice[row]![col]
  const contents = die ? `${die.color} ${die.value} die` : `empty, ${demandWords(game, row, col)}`
  return `row ${row + 1}, column ${col + 1}, ${contents}`
}

/** Each button's accessible name, read from its own aria snapshot (`- button "name"`). */
async function buttonNames(page: Page): Promise<{ id: string; name: string }[]> {
  const names: { id: string; name: string }[] = []
  for (const button of await page.getByRole('button').all()) {
    const first = (await button.ariaSnapshot()).split('\n')[0] ?? ''
    const match = /^- button(?: "((?:[^"\\]|\\.)*)")?/.exec(first)
    const id = (await button.getAttribute('data-testid')) ?? first
    names.push({ id, name: match?.[1] ?? '' })
  }
  return names
}

/** One animation seen while the beam ran. */
interface Seen {
  readonly what: string
  readonly duration: number
  readonly delay: number
}

/** What the motion probe adds to `window` (test-only; nothing under `src/` changes). */
interface MotionProbe {
  __motion: {
    samples: number
    sampled: Seen[]
    events: Seen[]
    tap: number | null
    settled: number | null
    pip: number | null
    stop: () => void
  }
}

/**
 * Watches motion from the next tap: samples `document.getAnimations()` every 100 ms until the beam
 * layer is settled, and logs every `animationstart`/`transitionrun` (so 1 ms animations that a
 * 100 ms sample would miss are still measured). Records, on the page clock, the tap, the moment
 * `beam-layer` gets `data-settled="true"`, and the moment the round's score pip appears.
 */
async function watchMotion(page: Page, round: number): Promise<void> {
  await page.evaluate((round) => {
    const describe = (a: Animation): Seen => {
      const timing = a.effect?.getComputedTiming()
      const target = (a.effect as KeyframeEffect | null)?.target
      const where = target instanceof Element ? `${target.tagName.toLowerCase()}.${[...target.classList].join('.')}` : '?'
      const name =
        a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? `transition ${a.transitionProperty}` : 'script'
      return { what: `${name} on ${where}`, duration: Number(timing?.activeDuration ?? 0), delay: Number(timing?.delay ?? 0) }
    }
    const probe: MotionProbe['__motion'] = {
      samples: 0,
      sampled: [],
      events: [],
      tap: null,
      settled: null,
      pip: null,
      stop: () => undefined,
    }
    ;(window as unknown as MotionProbe).__motion = probe
    const sample = () => {
      probe.samples += 1
      for (const a of document.getAnimations()) if (a.playState === 'running') probe.sampled.push(describe(a))
    }
    const timer = setInterval(() => {
      if (probe.settled !== null) return
      sample()
    }, 100)
    const onAnimation = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const name = event instanceof AnimationEvent ? event.animationName : (event as TransitionEvent).propertyName
      const own = target
        .getAnimations()
        .filter((a) => (a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? a.transitionProperty : '') === name)
      for (const a of own) probe.events.push(describe(a))
    }
    const onTap = () => {
      probe.tap = performance.now()
    }
    const observer = new MutationObserver(() => {
      const now = performance.now()
      if (probe.settled === null && document.querySelector('[data-testid="beam-layer"][data-settled="true"]')) {
        probe.settled = now
        sample()
      }
      if (probe.pip === null && document.querySelector(`[aria-label^="round ${round} scored"]`)) probe.pip = now
    })
    document.addEventListener('animationstart', onAnimation, true)
    document.addEventListener('transitionrun', onAnimation, true)
    window.addEventListener('pointerdown', onTap, true)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true })
    probe.stop = () => {
      clearInterval(timer)
      observer.disconnect()
      document.removeEventListener('animationstart', onAnimation, true)
      document.removeEventListener('transitionrun', onAnimation, true)
      window.removeEventListener('pointerdown', onTap, true)
    }
  }, round)
}

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-17', () => ({ urls, shots })))

/** AT-17: NFR-5.3 to 5.6. */
test('AT-17 accessibility: grid rows, named controls, numerals, reduced motion', async ({ browser }) => {
  test.setTimeout(120_000)
  shots = new ShotLog('AT17')
  const fresh = await freshPage(browser, CONTEXT)
  const page = fresh.page
  urls = fresh.urls
  const replica = fastForward(SEED, ROUND)
  expect(replica.round, 'replica fast-forwarded to round 2').toBe(ROUND)

  await page.goto(URL)
  await expect(page.getByTestId('round-indicator')).toHaveText(`ROUND ${ROUND}/8`)
  await expect(settledBoard(page)).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.ribbon')).toHaveCount(0, { timeout: 5_000 })
  expect(
    await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches),
    'the page sees prefers-reduced-motion: reduce',
  ).toBe(true)
  // The page is the replica's run: round 1 scored the same.
  await expect(page.getByTestId('round-scores').locator('.pip--done')).toHaveText(replica.roundScores.map(String))

  const treeFile = join(outputRoot(), 'AT17', 'a11y-tree.yml')
  const board = page.getByTestId('glass-board')
  let buttons: { id: string; name: string }[] = []
  let placed = 0

  await test.step('1 inspect the accessibility tree', async () => {
    const tree = await board.ariaSnapshot()
    mkdirSync(join(outputRoot(), 'AT17'), { recursive: true })
    writeFileSync(treeFile, `# AT-17: ${URL}, reducedMotion: reduce, 1280×900\n${tree}\n`)
    await shots.take(page, 'a11y-tree', 'board')

    // F-03 retest: a grid of 4 row elements, each holding 4 gridcells.
    const grid = page.getByRole('grid')
    await expect(grid).toHaveCount(1)
    const rows = grid.getByRole('row')
    await expect(rows).toHaveCount(4)
    for (let r = 0; r < 4; r++) {
      await expect(rows.nth(r).getByRole('gridcell')).toHaveCount(4)
      await expect(rows.nth(r)).toHaveAttribute('aria-rowindex', String(r + 1))
    }
    await expect(grid.getByRole('gridcell')).toHaveCount(16)

    // Every cell: 1-based indexes and a label naming row, column and contents.
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const cell = page.getByTestId(`cell-r${r}c${c}`)
        await expect(cell).toHaveAttribute('aria-rowindex', String(r + 1))
        await expect(cell).toHaveAttribute('aria-colindex', String(c + 1))
        await expect(cell).toHaveAccessibleName(expectedLabel(replica, r, c))
        // The cell sits in the row element of its own row.
        await expect(rows.nth(r).getByTestId(`cell-r${r}c${c}`)).toHaveCount(1)
      }
    }
    placed = await board.locator('[data-testid^="die-r"]').count()
    expect(placed, 'round 1 placed two dice').toBe(2)

    // Every button has a descriptive name: at least 3 letters, not a bare symbol.
    buttons = await buttonNames(page)
    expect(buttons.length).toBeGreaterThan(0)
    const offenders = buttons.filter((b) => (b.name.match(/\p{L}/gu) ?? []).length < 3)
    expect(offenders, `buttons without a descriptive name: ${JSON.stringify(offenders)}`).toEqual([])
  })

  const numerals: string[] = []
  await test.step('2 colour-blindness simulation', async () => {
    const cdp = await page.context().newCDPSession(page)
    const dice = board.locator('[data-testid^="die-r"]')
    for (const type of VISION) {
      await cdp.send('Emulation.setEmulatedVisionDeficiency', { type })
      await shots.take(page, `vision-${type}`, 'board')
      for (const die of await dice.all()) {
        const id = (await die.getAttribute('data-testid'))!
        const [, r, c] = /^die-r(\d)c(\d)$/.exec(id)!
        const label = (await page.getByTestId(`cell-r${r}c${c}`).getAttribute('aria-label'))!
        const value = /(\d) die$/.exec(label)?.[1]
        expect(value, `${id} label names a value`).toBeDefined()
        const numeral = die.locator('.glass-die__value')
        await expect(numeral, `${type}: ${id} numeral visible`).toBeVisible()
        await expect(numeral, `${type}: ${id} numeral reads the labelled value`).toHaveText(value!)
        if (type === VISION[0]) numerals.push(`${id}=${value}`)
      }
    }
    await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'none' })
    await cdp.detach()
  })

  let motion: MotionProbe['__motion'] | null = null
  await test.step('3 place both round-2 dice and fire the beam', async () => {
    const first = bestPair(replica)
    if (first === null) throw new Error('no legal move in round 2')
    await playMove(page, replica, first)
    const second = bestPair(replica)
    if (second === null) throw new Error('no second legal move in round 2')
    await watchMotion(page, ROUND)
    await playMove(page, replica, second)
    await expect(page.getByTestId('beam-layer')).toHaveAttribute('data-settled', 'true', { timeout: 60_000 })
    await expect(page.getByTestId('round-scores').getByLabel(`round ${ROUND} scored ${replica.roundScores[ROUND - 1]}`)).toBeVisible()
    await shots.take(page, 'reduced-motion-beam', 'beam', { settle: false })
    await expectScores(page, replica)
    motion = await page.evaluate(() => {
      const probe = (window as unknown as MotionProbe).__motion
      probe.stop()
      // Functions do not cross back to Node; return the data fields only.
      return {
        samples: probe.samples,
        sampled: probe.sampled,
        events: probe.events,
        tap: probe.tap,
        settled: probe.settled,
        pip: probe.pip,
      } as MotionProbe['__motion']
    })
  })

  const m = motion!
  const all = [...m.sampled, ...m.events]
  const longest = all.reduce<Seen | null>((a, b) => (a === null || b.duration > a.duration ? b : a), null)
  const longestDelay = all.reduce((a, b) => Math.max(a, b.delay), 0)
  const kinds = [...new Set(all.map((s) => s.what.split(' on ')[0]))]
  const tooLong = all.filter((s) => s.duration > 1 + 1e-6)
  expect(tooLong, `animations or transitions longer than 1 ms: ${JSON.stringify(tooLong.slice(0, 10))}`).toEqual([])
  expect(m.tap, 'the placing tap was seen').not.toBeNull()
  expect(m.settled, 'the beam layer settled').not.toBeNull()
  const settleMs = m.settled! - m.tap!
  const pipMs = m.pip === null ? NaN : m.pip - m.tap!

  logResult({
    at: 'AT-17',
    urls,
    shots,
    notes:
      `Context reducedMotion: reduce (matchMedia confirmed), 1280×900; ${URL} (auto-player fast-forward, ` +
      `replica fastForward(${SEED}, ${ROUND}), round 1 scored ${replica.roundScores[0]}). ` +
      `Accessibility tree of glass-board saved to ${projectRelative(treeFile)}. ` +
      `F-03 retest: closed — one role=grid with 4 role=row elements (aria-rowindex 1–4), 4 gridcells each, ` +
      `every cell aria-rowindex/aria-colindex = test id + 1 and named "row R, column C, …" (from 1) with its die ` +
      `or "empty" and printed demand, matched exactly against the replica for all 16 cells. ` +
      `${buttons.length} buttons, all named with ≥ 3 letters: ${buttons.map((b) => `${b.id} "${b.name}"`).join(', ')}. ` +
      `Colour-blindness simulation (CDP Emulation.setEmulatedVisionDeficiency: ${VISION.join(', ')}): ` +
      `the .glass-die__value numeral of each of the ${placed} placed dice visible and equal to its label (${numerals.join(', ')}). ` +
      `Reduced-motion beam (round 2, ${replica.roundScores[ROUND - 1]} points, beam total ${replica.totalScore}): ` +
      `getAnimations sampled every 100 ms (${m.samples} samples) plus animationstart/transitionrun events ` +
      `(${m.events.length}); ${all.length} animations seen (${kinds.join(', ') || 'none'}), longest active duration ` +
      `${longest === null ? 'n/a' : `${longest.duration} ms (${longest.what})`}, longest delay ${longestDelay} ms; ` +
      `none over 1 ms. Placing tap → beam-layer data-settled ${settleMs.toFixed(1)} ms, → round-2 score pip ` +
      `${pipMs.toFixed(1)} ms (page clock). The beam is not stepped by timers under reduced motion (beam ` +
      `statechart completes at once); the round-score burst and the next "Round N" ribbon are still held on ` +
      `screen by 1.5 s setTimeouts (static, 1 ms animations), and animation-delay is not reduced: the new ` +
      `draft's deal-in keeps its inline stagger (DraftPool, i × 45 ms, so the fifth die appears after ` +
      `${longestDelay} ms), for the reviewer to judge as non-essential motion. ` +
      `Screenshots to compare with ${MOCKUP.board} (tree and vision shots: round 2 board on Lancet, the ` +
      `mockup's pattern, desktop width) and ${MOCKUP.beam} (taken as soon as the round-2 pip shows, so it ` +
      `has the settled path and round 3 already open, not a mid-flight beam: animation reduced, not content; ` +
      `the draft may be caught mid-stagger — cosmetic: capture timing).`,
  })
  await page.context().close()
})
