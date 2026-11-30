import { Game, PlacementValidator, createGameConfig } from '@model'
import type { Die, GameEvent, Position } from '@model'

/** Shared stateless validator for the legality checks. */
const validator = new PlacementValidator()

/**
 * Deterministic auto-player used by tests and the dev-only seeded demo mode
 * (`?seed=..&round=..`). Not part of game rules; prefers placements that leave
 * the most future options open.
 */

/** One legal move: a pool die and the cell it may go to. */
export interface Candidate {
  /** The die. */
  die: Die
  /** The cell. */
  target: Position
}

/**
 * Every legal (die, cell) pair for the visible pool.
 *
 * @param game - A game with a pattern chosen.
 * @returns The legal pairs, die by die, row by row.
 */
export function legalPairs(game: Game): Candidate[] {
  const window = game.window!
  const pairs: Candidate[] = []
  for (const die of game.draftPool.dice) {
    for (let row = 0; row < game.config.gridSize; row++) {
      for (let col = 0; col < game.config.gridSize; col++) {
        const target: Position = { row, col }
        if (
          validator.findViolation({
            grid: window.dice,
            constraints: window.constraints,
            pool: [die],
            die,
            target,
          }) === null
        ) {
          pairs.push({ die, target })
        }
      }
    }
  }
  return pairs
}

/**
 * How many legal pairs the rest of the pool would have after `candidate` (placed and removed
 * again on the window).
 *
 * @param game - The game.
 * @param candidate - The move to try.
 * @returns The number of legal pairs left.
 */
function pairsAfter(game: Game, candidate: Candidate): number {
  const window = game.window!
  window.place(candidate.die, candidate.target)
  const remaining = game.draftPool.dice.filter(
    (d) => !(d.color === candidate.die.color && d.value === candidate.die.value),
  )
  let count = 0
  for (const die of remaining) {
    for (let row = 0; row < game.config.gridSize; row++) {
      for (let col = 0; col < game.config.gridSize; col++) {
        const target: Position = { row, col }
        if (
          validator.findViolation({
            grid: window.dice,
            constraints: window.constraints,
            pool: [die],
            die,
            target,
          }) === null
        ) {
          count += 1
        }
      }
    }
  }
  window.remove(candidate.target)
  return count
}

/**
 * The legal placement leaving the most future options (max-flexibility greedy). Its choice order
 * defines the golden master.
 *
 * @param game - The game.
 * @returns The best move, or `null` when none is legal.
 */
export function bestPair(game: Game): Candidate | null {
  const candidates = legalPairs(game)
  if (candidates.length === 0) return null
  let best = candidates[0]!
  let bestFlex = -1
  for (const candidate of candidates) {
    const flex = pairsAfter(game, candidate)
    if (flex > bestFlex) {
      bestFlex = flex
      best = candidate
    }
  }
  return best
}

/**
 * Plays the best move on the model.
 *
 * @param game - The game.
 * @returns False when no move is legal.
 */
export function autoPlace(game: Game): boolean {
  const best = bestPair(game)
  if (best === null) return false
  game.selectDie(best.die)
  game.placeDie(best.target)
  return true
}

/**
 * Plays a full run, forfeiting a round with no legal move.
 *
 * @param game - A new game.
 * @param patternId - The pattern to choose.
 * @returns Every event the model published.
 * @throws GameError when the model refuses a move.
 */
export function autoPlay(game: Game, patternId: string): GameEvent[] {
  const events: GameEvent[] = []
  game.addModelListener({ modelChanged: (event) => events.push(event) })
  game.choosePattern(patternId)
  while (game.phase !== 'gameOver') {
    if (!autoPlace(game)) {
      game.forfeitRound()
    }
  }
  return events
}

/**
 * Dev demo factory: a seeded game booted straight into round `targetRound`
 * (9 = finished game). Offered patterns are probed first so the chosen one can
 * actually reach the target — dead-ended rounds are forfeited (the beam still
 * scores), so every seed completes.
 *
 * @param seed - The seed.
 * @param targetRound - The round to stop at (1 = a new game).
 * @returns The game.
 */
export function fastForward(seed: number, targetRound: number): Game {
  const config = createGameConfig(seed)
  const game = new Game(config)
  if (targetRound <= 1) return game

  const playTo = (sim: Game, patternId: string): boolean => {
    sim.choosePattern(patternId)
    let guard = 0
    while (sim.phase !== 'gameOver' && sim.round < targetRound && guard++ < 300) {
      if (!autoPlace(sim)) sim.forfeitRound()
    }
    return sim.phase === 'gameOver' || sim.round >= targetRound
  }

  const completable = game.offeredPatterns.find((p) => {
    const sim = new Game(config)
    try {
      return playTo(sim, p.id)
    } catch {
      return false
    }
  })
  if (completable === undefined) return game

  playTo(game, completable.id)
  return game
}
