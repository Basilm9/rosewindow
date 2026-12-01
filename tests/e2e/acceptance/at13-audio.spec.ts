import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { MOCKUP, ShotLog, freshPage, logFailure, logResult, settledBoard } from './harness'
import { bestPair, replicaFor } from './model'
import type { Game } from './model'

/** One oscillator start: when `setValueAtTime` was called, the waveform, the rounded Hz. */
interface SfxCall {
  readonly t: number
  readonly type: string
  readonly freq: number
}

/** What the init script adds to `window`. */
interface SfxProbe {
  /** Every oscillator frequency set, in call order. */
  __sfx: SfxCall[]
  /** How many `AudioContext`s the page constructed. */
  __sfxContexts: number
  /** `performance.now()`-based times of every `pointerdown`, for the click-to-sound gap. */
  __taps: number[]
}

/**
 * The app has no test hook for sound, so WebAudio is observed by wrapping `AudioContext` before
 * any page script runs (test-only; nothing under `src/` changes). `sfx.ts` sets each tone's start
 * frequency with `osc.frequency.setValueAtTime`, so that call is what is logged.
 */
function probeAudio(): void {
  const probe = window as unknown as Window & SfxProbe
  probe.__sfx = []
  probe.__sfxContexts = 0
  probe.__taps = []
  window.addEventListener('pointerdown', (event) => probe.__taps.push(event.timeStamp), true)
  const Native = window.AudioContext
  window.AudioContext = class extends Native {
    constructor(options?: AudioContextOptions) {
      super(options)
      probe.__sfxContexts += 1
    }
    override createOscillator(): OscillatorNode {
      const osc = super.createOscillator()
      const set = osc.frequency.setValueAtTime.bind(osc.frequency)
      osc.frequency.setValueAtTime = (value: number, time: number) => {
        probe.__sfx.push({ t: performance.now(), type: osc.type, freq: Math.round(value) })
        return set(value, time)
      }
      return osc
    }
  }
}

/** Sound calls logged since `mark` (an index into the log). */
const sfxSince = (page: Page, mark: number): Promise<SfxCall[]> =>
  page.evaluate((m) => (window as unknown as SfxProbe).__sfx.slice(m), mark)
/** The current length of the log, to mark from. */
const sfxMark = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as SfxProbe).__sfx.length)
const contexts = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as SfxProbe).__sfxContexts)
const lastTap = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as SfxProbe).__taps.at(-1) ?? NaN)

const freqs = (calls: readonly SfxCall[]) => calls.map((c) => c.freq)
const asSet = (calls: readonly SfxCall[]) => [...new Set(freqs(calls))].sort((a, b) => a - b)

let shots: ShotLog
const urls: string[] = []
test.afterEach(() => logFailure('AT-13', () => ({ urls, shots })))

/** Gestures: select the replica's best die, then place it; returns the calls each one made. */
async function selectAndPlace(
  page: Page,
  replica: Game,
): Promise<{ select: SfxCall[]; place: SfxCall[]; selectMs: number; placeMs: number }> {
  const move = bestPair(replica)
  if (move === null) throw new Error(`no move in round ${replica.round}`)
  const { color, value } = move.die
  const { row, col } = move.target

  let mark = await sfxMark(page)
  await page.getByRole('button', { name: `select ${color} ${value}`, exact: true }).first().click()
  await expect(page.getByTestId('held-die')).toBeVisible()
  const select = await sfxSince(page, mark)
  const selectMs = (select[0]?.t ?? NaN) - (await lastTap(page))

  mark = await sfxMark(page)
  await page.getByTestId(`cell-r${row}c${col}`).click()
  await expect(page.getByTestId(`die-r${row}c${col}`)).toBeVisible()
  const place = await sfxSince(page, mark)
  const placeMs = (place[0]?.t ?? NaN) - (await lastTap(page))

  replica.selectDie(move.die)
  replica.placeDie(move.target)
  return { select, place, selectMs, placeMs }
}

/** AT-13: FR-10.1 to 10.4 (automated part; a person confirms the sounds audibly). */
test('AT-13 audio control', async ({ browser }) => {
  shots = new ShotLog('AT13')
  const { page, urls: visited } = await freshPage(browser)
  await page.addInitScript(probeAudio)
  const toggle = page.getByTestId('sound-toggle')
  const notes: string[] = []

  await test.step('1 load and wait: no sound before the first interaction', async () => {
    await page.goto('/?seed=3')
    await page.waitForTimeout(2_000)
    expect(await sfxSince(page, 0)).toEqual([])
    expect(await contexts(page)).toBe(0)
    notes.push('1: after load + 2 s, 0 oscillator calls and 0 AudioContexts constructed.')
  })

  let replica = replicaFor(3, 'novice-rose')
  await test.step('2 select, place, beam: three distinct sounds', async () => {
    await page.getByTestId('pattern-novice-rose').click() // first gesture
    await expect(settledBoard(page)).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-label', 'mute sounds')
    const onChoose = asSet(await sfxSince(page, 0))

    const first = await selectAndPlace(page, replica)
    expect(pickupFreqs(first.select)).toEqual([620, 930])
    expect(freqs(first.place)).toEqual(expect.arrayContaining([260, 2637]))

    const mark = await sfxMark(page)
    const second = await selectAndPlace(page, replica)
    await expect(page.locator('[data-testid="beam-layer"][data-settled="true"]')).toBeVisible({
      timeout: 60_000,
    })
    // Everything after the second select: its place sound, then the beam (which may start
    // before the die's appearance is confirmed, so the two are not split by time).
    const beam = (await sfxSince(page, mark)).slice(second.select.length)
    const strikes = beam.filter((c) => c.type === 'sine' && c.freq === 523)
    expect(strikes.length).toBeGreaterThanOrEqual(1)

    const pickup = asSet(first.select)
    const place = asSet(first.place)
    // The strike's own tones: the 523 Hz sine and its 1047 Hz triangle overtone.
    const strike = asSet(beam.filter((c) => c.freq === 523 || c.freq === 1047))
    expect(pickup).not.toEqual(place)
    expect(pickup).not.toEqual(strike)
    expect(place).not.toEqual(strike)
    for (const f of pickup) expect(place.concat(strike)).not.toContain(f)
    for (const f of strike) expect(place).not.toContain(f)

    await expect(settledBoard(page)).toBeVisible({ timeout: 60_000 })
    await shots.take(page, 'audio-on', 'board')
    notes.push(
      `2: choosing novice-rose (first gesture) played ${onChoose.join('/')} Hz (setup place sound + round start); ` +
        `select ${pickup.join('/')} Hz triangle; place ${place.join('/')} Hz; ` +
        `beam strike ${strike.join('/')} Hz (${strikes.length} strike(s) starting at 523 Hz sine); ` +
        `all calls from the second place to the settled beam: ${asSet(beam).join('/')} Hz. Sets pairwise disjoint.`,
      `Click-to-sound-call gap (pointerdown timeStamp → oscillator setValueAtTime, page clock; ` +
        `not a paint measurement): select ${first.selectMs.toFixed(1)} ms / ${second.selectMs.toFixed(1)} ms, ` +
        `place ${first.placeMs.toFixed(1)} ms / ${second.placeMs.toFixed(1)} ms.`,
    )
  })

  await test.step('3 mute', async () => {
    const mark = await sfxMark(page)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-label', 'unmute sounds')
    expect(await sfxSince(page, mark)).toEqual([])
    await shots.take(page, 'audio-off', 'board')
  })

  await test.step('4 reload and repeat 2: silent, still muted', async () => {
    await page.goto('/?seed=3')
    replica = replicaFor(3, 'novice-rose')
    await page.getByTestId('pattern-novice-rose').click()
    await expect(settledBoard(page)).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-label', 'unmute sounds')
    expect(await page.evaluate(() => localStorage.getItem('rosewindow-muted'))).toBe('1')
    const mark = await sfxMark(page)
    await selectAndPlace(page, replica)
    await selectAndPlace(page, replica)
    await expect(page.locator('[data-testid="beam-layer"][data-settled="true"]')).toBeVisible({
      timeout: 60_000,
    })
    await expect(settledBoard(page)).toBeVisible({ timeout: 60_000 })
    expect(await sfxSince(page, mark)).toEqual([])
    // Stronger than the mark: nothing at all since the reload, choosing the pattern included.
    expect(await sfxSince(page, 0)).toEqual([])
    expect(await contexts(page)).toBe(0)
    notes.push(
      '3–4: after mute and reload, sound-toggle reads "unmute sounds", rosewindow-muted = "1"; ' +
        'pattern choice, select, place and beam made 0 oscillator calls and constructed 0 AudioContexts.',
    )
  })

  await test.step('5 log the result', async () => {
    urls.push(...visited.map((url, i) => (i > 0 ? `${url} (reload)` : url)))
    logResult({
      at: 'AT-13',
      result: 'Pass (automated); audible check pending',
      urls,
      shots,
      notes:
        notes.join(' ') +
        ` Shots to be compared with the HUD of ${MOCKUP.board} (♪ control top right) by a person under the policy above. ` +
        'Manual checklist: on a device with speakers: no sound on load; select, place and beam strike sound different; ' +
        'muted stays silent after reload. Tester: ___ / date: ___ / result: ___ (replace "pending" with Pass or Fail F-nn).',
    })
  })
  await page.context().close()
})

/** The select gesture's calls, read as one pickup sound (620 then 930 Hz, both triangle). */
function pickupFreqs(calls: readonly SfxCall[]): number[] {
  expect(calls.every((c) => c.type === 'triangle')).toBe(true)
  return freqs(calls)
}
