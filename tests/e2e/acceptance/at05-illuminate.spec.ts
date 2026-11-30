import { expect, test } from '@playwright/test'
import { ShotLog, freshPage, logFailure, logResult, playMove, settledBoard, startSeeded } from './harness'
import { announcedEntry, bestPair, replicaFor } from './model'

/** One drawn element as the page's observer saw it. */
interface Seen {
  readonly id: string
  readonly cx: number | null
  readonly cy: number | null
  readonly at: number
}

/** The beam layer's viewBox centre of a cell (`BeamLayer.cellCenter`): 14 + 24 per step. */
const toCell = (v: number) => Math.round((v - 14) / 24)

let shots: ShotLog
let urls: string[] = []
test.afterEach(() => logFailure('AT-05', () => ({ urls, shots })))

/** AT-05: FR-5.1, 5.2, 5.10, 5.11; FR-7.2, 7.3; NFR-6.3. */
test('AT-05 illuminate the window', async ({ browser }) => {
  shots = new ShotLog('AT05')
  const opened = await freshPage(browser)
  const page = opened.page
  urls = opened.urls
  const replica = replicaFor(3, 'novice-rose')
  const entry = announcedEntry(replica)
  let path: { row: number; col: number; points: number }[] = []
  let pathTotal = 0
  replica.addModelListener({
    modelChanged: (event) => {
      if (event.kind !== 'beamTraced') return
      path = event.path.segments.map((s) => ({ row: s.position.row, col: s.position.col, points: s.points }))
      pathTotal = event.path.totalScore
    },
  })
  await startSeeded(page, 3, 'novice-rose')

  await test.step('1 the announced entry', async () => {
    await expect(
      page.getByTestId(`cell-r${entry.row}c${entry.col}`).getByTestId('entry-arrow'),
    ).toHaveAttribute('aria-label', `beam enters heading ${entry.direction}`)
    await shots.take(page, 'entry', 'board')
  })

  const seen: Seen[] = []
  await test.step('2 both placements', async () => {
    await playMove(page, replica, bestPair(replica)!)
    await page.exposeFunction('at05Seen', (item: Seen) => seen.push(item))
    await page.evaluate(() => {
      const report = (window as unknown as { at05Seen: (item: unknown) => void }).at05Seen
      const pick = (node: Element) => {
        const id = node.getAttribute('data-testid') ?? ''
        if (!/^(bead|score-float)-/.test(id)) return
        const cx = node.getAttribute('cx')
        const cy = node.getAttribute('cy')
        report({ id, cx: cx === null ? null : Number(cx), cy: cy === null ? null : Number(cy), at: performance.now() })
      }
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (!(node instanceof Element)) continue
            pick(node)
            node.querySelectorAll('[data-testid]').forEach(pick)
          }
        }
      }).observe(document.getElementById('root') ?? document.body, { childList: true, subtree: true })
    })
    await playMove(page, replica, bestPair(replica)!)
  })

  await test.step('3 the beam: drawn cell by cell from the entry, then scored', async () => {
    await expect(page.getByTestId('beam-layer')).toBeVisible()
    await expect(page.getByTestId('glass-board')).toHaveAttribute('aria-busy', 'true')
    await expect(page.locator('[data-testid^="score-float-"]').first()).toBeAttached()
    await shots.take(page, 'beam-mid', 'beam', { settle: false })
    await expect(page.getByTestId('beam-layer')).toHaveAttribute('data-settled', 'true', { timeout: 15_000 })

    const beads = seen.filter((item) => item.id.startsWith('bead-'))
    expect(beads.map((b) => ({ row: toCell(b.cy!), col: toCell(b.cx!) }))).toEqual(
      path.map(({ row, col }) => ({ row, col })),
    )
    expect(beads[0]).toMatchObject({ id: 'bead-0' })
    expect({ row: toCell(beads[0]!.cy!), col: toCell(beads[0]!.cx!) }).toEqual({ row: entry.row, col: entry.col })
    const times = beads.map((b) => b.at)
    expect(times).toEqual([...times].sort((x, y) => x - y))

    await expect(page.getByLabel(/^beam path scoring 5 points, /)).toBeAttached()
    await expect(settledBoard(page)).toBeVisible()
    await expect(page.getByTestId('round-scores').getByLabel('round 1 scored 5')).toBeVisible()
    const rounds = await page
      .getByTestId('round-scores')
      .locator('[aria-label^="round "]')
      .evaluateAll((all) => all.map((pip) => Number(pip.getAttribute('aria-label')!.split(' scored ')[1])))
    expect(rounds).toEqual([5])
    await expect(page.getByTestId('beam-total')).toHaveText(String(rounds.reduce((a, b) => a + b, 0)))
    await expect(page.getByTestId('round-indicator')).toHaveText('ROUND 2/8')
    const next = announcedEntry(replica)
    await expect(
      page.getByTestId(`cell-r${next.row}c${next.col}`).getByTestId('entry-arrow'),
    ).toHaveAttribute('aria-label', `beam enters heading ${next.direction}`)
    await shots.take(page, 'round-score', 'beam')
  })

  const beads = seen.filter((item) => item.id.startsWith('bead-'))
  const t0 = beads[0]?.at ?? 0
  logResult({
    at: 'AT-05',
    urls,
    shots,
    notes:
      `Entry r${entry.row}c${entry.col} heading ${entry.direction}; path ` +
      path.map((s, i) => `r${s.row}c${s.col}${s.points > 0 ? `+${s.points}` : ''}@${Math.round((beads[i]?.at ?? t0) - t0)}ms`).join(' → ') +
      ` = ${pathTotal}. Beads map to cells by their centres (BeamLayer.cellCenter). ` +
      'The "beam path scoring" label sits on the beam\'s overlay svg beside `beam-layer` (which is aria-hidden). ' +
      'Screenshots to be compared with 05-beam.png and 02-board-round1.png by a person under the policy above.',
  })
  await page.context().close()
})
