import { expect, test } from '@playwright/test'
import type { BrowserContextOptions, Locator, Page } from '@playwright/test'
import { MOCKUP, ShotLog, freshPage, logFailure, logResult, settledBoard } from './harness'
import { bestPair, replicaFor } from './model'
import type { Candidate, Game } from './model'

/**
 * The two bounds of NFR-5.7 / 5.12. The viewport is set here, on the test's own context, so the
 * test runs at these sizes whatever device the Playwright project emulates.
 */
const SIZES = [
  {
    name: '360',
    label: '360×640 touch',
    options: { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true },
  },
  { name: '1920', label: '1920×1080', options: { viewport: { width: 1920, height: 1080 } } },
] as const satisfies readonly { name: string; label: string; options: BrowserContextOptions }[]

/** Everything NFR-5.12 says must be in view at once on the board. */
const MUST_SEE = [
  'glass-board',
  'draft-pool',
  'beam-total',
  'round-indicator',
  'game-menu',
  'sound-toggle',
  'refresh-dice',
  'objectives',
] as const

/** Longest wait for the round-1 beam (as the harness allows). */
const BEAM_TIMEOUT = 60_000

/** What the init script adds to `window` (test-only; nothing under `src/` changes). */
interface Probe {
  /** `pointerdown` timeStamps and pointer types, in order. */
  __taps: { t: number; type: string }[]
  /** Every `navigator.vibrate` call, with its pattern. */
  __buzz: { t: number; pattern: number | number[] }[]
  /** The pending response watch: when the change reached the DOM and the next two frames. */
  __resp: { dom: number; frame1: number; frame2: number } | null
}

/** Logs pointers and vibration before any page script runs. */
function probe(): void {
  const w = window as unknown as Window & Probe
  w.__taps = []
  w.__buzz = []
  w.__resp = null
  window.addEventListener(
    'pointerdown',
    (event) => w.__taps.push({ t: event.timeStamp, type: event.pointerType }),
    true,
  )
  Object.defineProperty(Navigator.prototype, 'vibrate', {
    configurable: true,
    value(pattern: number | number[]) {
      w.__buzz.push({ t: performance.now(), pattern })
      return true
    },
  })
}

/** Page size against the viewport. */
async function pageSize(page: Page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }))
}

/** No scrolling in either direction (1 px tolerance for sub-pixel rounding). */
async function noScroll(page: Page): Promise<boolean> {
  const s = await pageSize(page)
  return s.scrollHeight <= s.innerHeight + 1 && s.scrollWidth <= s.innerWidth + 1
}

/** The element's bounding box lies fully inside the viewport. */
async function boxInView(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.left >= -0.5 &&
      r.top >= -0.5 &&
      r.right <= window.innerWidth + 0.5 &&
      r.bottom <= window.innerHeight + 0.5
    )
  })
}

/** The test id's bounding box lies fully inside the viewport. */
function inView(page: Page, id: string): Promise<boolean> {
  return boxInView(page.getByTestId(id))
}

/** Visible controls (buttons, links, grid cells) narrower or shorter than 24 CSS px. */
async function smallControls(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('button, a[href], [role="button"], [role="gridcell"], input, select')]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const shown = r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        return shown && (r.width < 24 || r.height < 24)
      })
      .map((el) => {
        const r = el.getBoundingClientRect()
        const name = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.tagName
        return `${name} ${r.width.toFixed(1)}×${r.height.toFixed(1)}`
      }),
  )
}

/**
 * Overlap among the MUST_SEE elements (ancestor/descendant pairs excepted), and any of them whose
 * centre is covered by an element that is not itself or inside it.
 */
async function layoutClashes(page: Page): Promise<{ overlaps: string[]; covered: string[] }> {
  return page.evaluate((ids) => {
    const els = ids.map((id) => [id, document.querySelector(`[data-testid="${id}"]`)!] as const)
    const overlaps: string[] = []
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const [ia, a] = els[i]!
        const [ib, b] = els[j]!
        if (a.contains(b) || b.contains(a)) continue
        const ra = a.getBoundingClientRect()
        const rb = b.getBoundingClientRect()
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left)
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top)
        if (w > 1 && h > 1) overlaps.push(`${ia}∩${ib} ${w.toFixed(0)}×${h.toFixed(0)}`)
      }
    }
    const covered = els
      .filter(([, el]) => {
        const r = el.getBoundingClientRect()
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return top === null || !(top === el || el.contains(top))
      })
      .map(([id]) => id)
    return { overlaps, covered }
  }, MUST_SEE)
}

/** Starts watching for `selector` to appear; read the result with `responseMs` after the gesture. */
async function watchFor(page: Page, selector: string): Promise<void> {
  await page.evaluate((sel) => {
    const w = window as unknown as Window & Probe
    w.__resp = null
    const observer = new MutationObserver(() => {
      if (document.querySelector(sel) === null) return
      observer.disconnect()
      const dom = performance.now()
      requestAnimationFrame(() => {
        const frame1 = performance.now()
        requestAnimationFrame(() => {
          w.__resp = { dom, frame1, frame2: performance.now() }
        })
      })
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true })
  }, selector)
}

/** One tap-to-visible-change timing, all on the page clock (ms after the last pointerdown). */
interface Response {
  readonly what: string
  readonly pointer: string
  readonly dom: number
  readonly frame1: number
  readonly frame2: number
}

async function responseMs(page: Page, what: string): Promise<Response> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Probe).__resp !== null))
    .toBe(true)
  const { tap, resp } = await page.evaluate(() => {
    const w = window as unknown as Probe
    return { tap: w.__taps.at(-1)!, resp: w.__resp! }
  })
  return {
    what,
    pointer: tap.type,
    dom: resp.dom - tap.t,
    frame1: resp.frame1 - tap.t,
    frame2: resp.frame2 - tap.t,
  }
}

const buzzMark = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as Probe).__buzz.length)
const buzzSince = (page: Page, mark: number): Promise<(number | number[])[]> =>
  page.evaluate((m) => (window as unknown as Probe).__buzz.slice(m).map((b) => b.pattern), mark)
const pointerTypes = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...new Set((window as unknown as Probe).__taps.map((t) => t.type))])

/** What the failure hook needs: the page in use and its shot log. */
let current: { page: Page; shots: ShotLog; prefix: string; urls: string[] } | null = null

test.afterEach(async () => {
  const info = test.info()
  if (current === null) return
  const { page, shots, prefix, urls } = current
  current = null
  if (info.status !== info.expectedStatus && info.status !== 'skipped' && !page.isClosed()) {
    // The failing step's screen, so the failure row shows what went wrong.
    await shots.take(page, `${prefix}-failed`, null, { settle: false }).catch(() => undefined)
  }
  const label = SIZES.find((size) => size.name === prefix)!.label
  logFailure(`AT-16 ${label}`, () => ({ urls, shots }))
  await page.context().close()
})

for (const size of SIZES) {
  /** AT-16: NFR-5.7, NFR-5.10 to 5.13. */
  test(`AT-16 play a round at ${size.label}`, async ({ browser }) => {
    test.setTimeout(180_000)
    const touch = size.name === '360'
    const prefix = size.name
    const shots = new ShotLog('AT16')
    const { page, urls } = await freshPage(browser, size.options)
    current = { page, shots, prefix, urls }
    await page.addInitScript(probe)
    const { width, height } = size.options.viewport
    expect(page.viewportSize()).toEqual({ width, height })

    /** One single tap at 360 px (never click), one click at 1920 px. */
    const press = (locator: Locator) => (touch ? locator.tap() : locator.click())
    const replica: Game = replicaFor(3, 'novice-rose')
    const sizes: string[] = []
    const small: string[] = []
    const responses: Response[] = []
    const haptics: string[] = []

    /** After every step: no scrolling; at 360 px, no control under 24×24 px. */
    async function layoutOk(step: string): Promise<void> {
      const s = await pageSize(page)
      sizes.push(`${step} ${s.scrollWidth}×${s.scrollHeight}`)
      expect(await noScroll(page), `${step}: page scrolls (${JSON.stringify(s)})`).toBe(true)
      if (touch) {
        const offenders = await smallControls(page)
        small.push(...offenders.map((o) => `${step}: ${o}`))
        expect(offenders, `${step}: controls under 24×24 px: ${offenders.join(', ')}`).toEqual([])
      }
    }

    /** Every MUST_SEE element and the placements label in view, uncovered and not overlapping. */
    async function boardInView(step: string, left: number): Promise<void> {
      for (const id of MUST_SEE) expect(await inView(page, id), `${step}: ${id} in view`).toBe(true)
      const pips = page.getByLabel(`${left} left to place this round`, { exact: true })
      await expect(pips).toBeVisible()
      expect(await boxInView(pips), `${step}: placements left in view`).toBe(true)
      const clashes = await layoutClashes(page)
      expect(clashes, `${step}: overlapping or covered`).toEqual({ overlaps: [], covered: [] })
    }

    await test.step('1 start at /?seed=3 on Novice Rose', async () => {
      await page.goto('/?seed=3')
      const card = page.getByTestId('pattern-novice-rose')
      await expect(card).toBeVisible()
      await layoutOk('setup')
      await press(card)
      await expect(settledBoard(page)).toBeVisible({ timeout: BEAM_TIMEOUT })
      // The "Round 1" ribbon crosses the board for 1.5 s; the mockup is the board without it.
      await expect(page.locator('.ribbon')).toHaveCount(0)
      await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 1/8')
      await layoutOk('board')
      await boardInView('board', 2)
      await shots.take(page, `${prefix}-board`, 'board')
    })

    if (touch) {
      await test.step('2 open and close the goal sheet', async () => {
        await watchFor(page, '[data-testid="goals-sheet"]')
        await press(page.getByTestId('objectives'))
        const sheet = page.getByTestId('goals-sheet')
        await expect(sheet).toBeVisible()
        responses.push(await responseMs(page, 'goal chips → goal sheet'))
        await expect.poll(() => inView(page, 'goals-sheet')).toBe(true)
        await expect.poll(() => inView(page, 'close-dialog')).toBe(true)
        await layoutOk('goals')
        await shots.take(page, `${prefix}-goals`, 'goals')
        await press(page.getByTestId('close-dialog'))
        await expect(sheet).toHaveCount(0)
        await layoutOk('goals closed')
      })
    } else {
      await test.step('2 open and close the goal sheet', async () => {
        await press(page.getByTestId('objectives'))
        await expect(page.getByTestId('goals-sheet')).toBeVisible()
        await expect.poll(() => inView(page, 'goals-sheet')).toBe(true)
        await layoutOk('goals')
        await press(page.getByTestId('close-dialog'))
        await expect(page.getByTestId('goals-sheet')).toHaveCount(0)
      })
    }

    let beamMark = 0
    await test.step('3 draft and place two dice, one tap each', async () => {
      for (let n = 0; n < 2; n++) {
        const move: Candidate | null = bestPair(replica)
        if (move === null) throw new Error('no legal move in round 1')
        const { color, value } = move.die
        const { row, col } = move.target

        let mark = await buzzMark(page)
        await watchFor(page, '[data-testid="held-die"]')
        await press(page.getByRole('button', { name: `select ${color} ${value}`, exact: true }).first())
        await expect(page.getByTestId('held-die')).toBeVisible()
        responses.push(await responseMs(page, `select ${color} ${value}`))
        const pick = await buzzSince(page, mark)
        expect(pick.length, 'a haptic pulse on pick-up').toBeGreaterThanOrEqual(1)
        haptics.push(`pick-up ${JSON.stringify(pick)}`)
        await layoutOk(`holding ${n + 1}`)
        if (n === 0 && touch) await shots.take(page, `${prefix}-holding`, 'legal')

        mark = await buzzMark(page)
        if (n === 1) beamMark = mark
        await watchFor(page, `[data-testid="die-r${row}c${col}"]`)
        await press(page.getByTestId(`cell-r${row}c${col}`))
        await expect(page.getByTestId(`die-r${row}c${col}`)).toBeVisible()
        responses.push(await responseMs(page, `place r${row}c${col}`))
        replica.selectDie(move.die)
        replica.placeDie(move.target)
        if (n === 0) {
          const place = await buzzSince(page, mark)
          expect(place.length, 'a haptic pulse on placing').toBeGreaterThanOrEqual(1)
          haptics.push(`place ${JSON.stringify(place)}`)
          await expect(settledBoard(page)).toBeVisible()
          await layoutOk('placed 1')
          await boardInView('placed 1', 1)
        }
      }
    })

    let beamBox = ''
    await test.step('4 watch the beam', async () => {
      const layer = page.getByTestId('beam-layer')
      await expect(layer).toBeVisible()
      expect(await boxInView(layer), 'beam layer in view while running').toBe(true)
      await layoutOk('beam running')
      await expect(layer).toHaveAttribute('data-settled', 'true', { timeout: BEAM_TIMEOUT })
      const box = (await layer.boundingBox())!
      beamBox = `${box.x.toFixed(0)},${box.y.toFixed(0)} ${box.width.toFixed(0)}×${box.height.toFixed(0)}`
      expect(await boxInView(layer), 'beam layer in view when settled').toBe(true)
      await expect(page.getByTestId('round-scores').getByLabel('round 1 scored 5')).toBeVisible({
        timeout: BEAM_TIMEOUT,
      })
      await layoutOk('beam settled')
      if (touch) await shots.take(page, `${prefix}-beam`, 'beam', { settle: false })
      const beam = await buzzSince(page, beamMark)
      // The second placement's pulse, then at least one strike.
      expect(beam.length, 'haptic pulses for the second placement and the beam').toBeGreaterThanOrEqual(2)
      haptics.push(`second place + beam ${JSON.stringify(beam)}`)
      await expect(settledBoard(page)).toBeVisible({ timeout: BEAM_TIMEOUT })
      await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 2/8')
      await expect(page.getByTestId('beam-total')).toHaveText('5')
    })

    await test.step('5 open and close the pause menu', async () => {
      await watchFor(page, '[data-testid="pause-menu"]')
      await press(page.getByTestId('game-menu'))
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      responses.push(await responseMs(page, 'pause → pause menu'))
      await expect.poll(() => inView(page, 'pause-menu')).toBe(true)
      await expect.poll(() => inView(page, 'menu-resume')).toBe(true)
      await layoutOk('pause')
      if (touch) await shots.take(page, `${prefix}-pause`, 'pause')
      await press(page.getByTestId('menu-resume'))
      await expect(page.getByTestId('pause-menu')).toHaveCount(0)
      await expect(page.getByTestId('draft-die-0')).toBeEnabled()
      await layoutOk('resumed')
      await boardInView('resumed', 2)
    })

    const pointers = await pointerTypes(page)
    if (touch) expect(pointers, 'every gesture at 360 px arrived as a touch').toEqual(['touch'])
    const fmt = (r: Response) =>
      `${r.what} (${r.pointer}): DOM ${r.dom.toFixed(1)} / next frame ${r.frame1.toFixed(1)} / frame after ${r.frame2.toFixed(1)} ms`
    logResult({
      at: `AT-16 ${size.label}`,
      urls,
      shots,
      notes:
        `Viewport ${width}×${height}${touch ? ', hasTouch, isMobile, every gesture locator.tap()' : ', mouse clicks'}; ` +
        `pointer types seen: ${pointers.join(', ')}. ` +
        `No scrolling (scrollWidth×scrollHeight per step: ${sizes.join('; ')}). ` +
        `MUST_SEE (${MUST_SEE.join(', ')}) and the "N left to place this round" label in view, no overlaps, ` +
        `none covered, at the board, after the first placement and after resuming. ` +
        (touch ? `Controls under 24×24 px: ${small.length === 0 ? 'none' : small.join('; ')}. ` : '') +
        `Goal sheet and pause menu fully in view; beam layer ${beamBox} in view running and settled; ` +
        `round 1 scored 5, beam total 5. Haptics (navigator.vibrate stub): ${haptics.join('; ')}. ` +
        `Tap/click → visible change, page clock from pointerdown, desktop Chromium emulation (not a phone ` +
        `profiler, so indicative for NFR-3.7 only): ${responses.map(fmt).join('; ')}. ` +
        (touch
          ? `Screenshots to be compared with ${MOCKUP.board}, ${MOCKUP.goals}, ${MOCKUP.legal}, ${MOCKUP.beam}, ` +
            `${MOCKUP.pause} by a person under the policy above. For that comparison: the mockups are ` +
            `about 370×718 CSS px; at heights up to 700 px the goal chips show icon and points only ` +
            `(gameplay.css, max-height: 700px, hides .goal__name), and the names are on the goal sheet. ` +
            `The beam shot is taken once beam-layer is settled, so it shows the round-score burst over ` +
            `the board, not the beam mid-flight as in ${MOCKUP.beam}.`
          : `Board shot to be compared with ${MOCKUP.board} for content (the mockups are phone-width captures).`),
    })
  })
}
