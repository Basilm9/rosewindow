/**
 * AT-04's seed search (prompt 65): the first seed and offered pattern where every placement law
 * can be broken in turn, checked only with the model's validator. Seeds 1…2000, seed 3 first.
 * Writes `at04-plan.json` beside this file and prints it.
 *
 *     node node_modules/.pnpm/vite-node@3.2.4*\/node_modules/vite-node/vite-node.mjs \
 *       tests/e2e/acceptance/at04-seed-search.ts
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { demandOf, replicaFor, fastForward, violationAt } from './model'
import type { Die, DieGrid, Game } from './model'

/** A cell. */
export interface Pos {
  readonly row: number
  readonly col: number
}

/** A die as plain data. */
export interface DieData {
  readonly color: string
  readonly value: number
}

/** Everything AT-04 plays. */
export interface At04Plan {
  readonly seed: number
  readonly patternId: string
  readonly first: DieData
  readonly interior: Pos
  readonly edge: Pos
  readonly second: DieData
  readonly colourCell: Pos
  readonly valueCell: Pos
  readonly adjacentCell: Pos
  readonly disconnectedCell: Pos
}

const SIZE = 4
const CELLS: Pos[] = Array.from({ length: SIZE * SIZE }, (_, i) => ({ row: Math.floor(i / SIZE), col: i % SIZE }))
const onRing = (p: Pos) => p.row === 0 || p.col === 0 || p.row === SIZE - 1 || p.col === SIZE - 1

/** The grid with one die placed. */
function withDie(grid: DieGrid, die: Die, at: Pos): DieGrid {
  return grid.map((row, r) => row.map((cell, c) => (r === at.row && c === at.col ? die : cell)))
}

/** The first cell (row-major) where `test` holds. */
function firstCell(test: (p: Pos) => boolean): Pos | undefined {
  return CELLS.find(test)
}

/** The plan for one seed and pattern, or `null`. */
function planFor(seed: number, patternId: string): At04Plan | null {
  const game: Game = replicaFor(seed, patternId)
  const empty = game.window!.dice
  const pool = game.draftPool.dice
  for (const [i, first] of pool.entries()) {
    const interior = firstCell(
      (p) => !onRing(p) && violationAt(game, empty, first, p)?.kind === 'illegalFirstPlacement',
    )
    if (interior === undefined) continue
    for (const edge of CELLS.filter((p) => onRing(p) && violationAt(game, empty, first, p) === null)) {
      const grid = withDie(empty, first, edge)
      for (const second of pool.filter((_, j) => j !== i)) {
        const kindAt = (p: Pos) => violationAt(game, grid, second, p)
        if (kindAt(edge)?.kind !== 'cellOccupied') continue
        const mismatch = (kind: 'color' | 'value') => (p: Pos) => {
          const v = kindAt(p)
          return v?.kind === 'constraintMismatch' && demandOf(v.expected).kind === kind
        }
        const colourCell = firstCell(mismatch('color'))
        const valueCell = firstCell(mismatch('value'))
        const adjacentCell = firstCell((p) => {
          const v = kindAt(p)
          return (
            v?.kind === 'adjacencyViolation' &&
            v.offendingNeighbors.some((n) => n.row === edge.row && n.col === edge.col)
          )
        })
        const disconnectedCell = firstCell((p) => kindAt(p)?.kind === 'disconnectedPlacement')
        if (colourCell && valueCell && adjacentCell && disconnectedCell) {
          const data = (d: Die): DieData => ({ color: d.color, value: d.value })
          return {
            seed,
            patternId,
            first: data(first),
            interior,
            edge,
            second: data(second),
            colourCell,
            valueCell,
            adjacentCell,
            disconnectedCell,
          }
        }
      }
    }
  }
  return null
}

/** Seeds 1…2000 with seed 3 first, each offered pattern in turn. */
export function searchAt04Plan(): At04Plan {
  const seeds = [3, ...Array.from({ length: 2000 }, (_, i) => i + 1).filter((s) => s !== 3)]
  for (const seed of seeds) {
    for (const pattern of fastForward(seed, 1).offeredPatterns) {
      const plan = planFor(seed, pattern.id)
      if (plan !== null) return plan
    }
  }
  throw new Error('no seed in 1…2000 lets every placement law be broken in turn')
}

const plan = searchAt04Plan()
const json = JSON.stringify(plan, null, 2)
writeFileSync(fileURLToPath(new URL('./at04-plan.json', import.meta.url)), `${json}\n`)
console.log(json)
