/**
 * The only place the acceptance tests touch game code, so that moving it (prompt 59:
 * `src/util/autoPlayer`) is an edit to these imports and nothing else. Since prompt 47 `Game`
 * and `CellConstraint` come from `src/model`.
 */
import { autoPlay, bestPair, fastForward, legalPairs } from '../../../src/util/autoPlayer'
import type { Candidate } from '../../../src/util/autoPlayer'
import { Game as GameModel } from '../../../src/model/Game'
import type { Game } from '../../../src/model/Game'
import { createGameConfig } from '../../../src/model/GameConfig'
import { ACHIEVEMENTS, PROFILE_STORAGE_KEY, dailyKey } from '../../../src/progression/profile'
import { ChallengeCodec } from '../../../src/progression/ChallengeCodec'
import type { DailyWindow, FriendChallenge } from '../../../src/progression/ChallengeCodec'
import type { CellConstraint } from '../../../src/model/CellConstraint'
import { ScoreCalculator } from '../../../src/model/ScoreCalculator'
import { PlacementValidator } from '../../../src/model/PlacementValidator'
import type { Die } from '../../../src/model/Die'
import type { DieGrid } from '../../../src/model/GlassWindow'
import { GameError } from '../../../src/model/GameError'
import type { PlacementViolation } from '../../../src/model/GameError'

export { GameError, PROFILE_STORAGE_KEY, bestPair, dailyKey, fastForward, legalPairs }
export type {
  Candidate,
  CellConstraint,
  DailyWindow,
  Die,
  DieGrid,
  FriendChallenge,
  Game,
  PlacementViolation,
}

/**
 * The daily window for `date` as the model derives it: the same `ChallengeCodec.daily` that the
 * app's pause-menu entry calls with the browser's clock (the `dailyChallenge` shim delegates here).
 */
export function dailyChallenge(date: Date): DailyWindow {
  return new ChallengeCodec().daily(date)
}

/**
 * A challenge code (or a link carrying one) decoded by the same `ChallengeCodec.decode` the app
 * runs on `?challenge=`; `null` when the codec refuses it.
 */
export function decodeChallenge(code: string): FriendChallenge | null {
  return new ChallengeCodec().decode(code)
}

/** A printed demand as plain data. */
export type Demand =
  | { readonly kind: 'color'; readonly color: string }
  | { readonly kind: 'value'; readonly value: number }
  | { readonly kind: 'open' }

/** Reads a constraint as plain data (`CellConstraint` is an interface since prompt 15). */
export function demandOf(constraint: CellConstraint): Demand {
  const data = constraint as unknown as Record<string, unknown>
  if (constraint.kind === 'color') return { kind: 'color', color: String(data.color) }
  if (constraint.kind === 'value') return { kind: 'value', value: Number(data.value) }
  return { kind: 'open' }
}

/** A node-side copy of the run the page plays: same seed, same pattern, round 1. */
export function replicaFor(seed: number, patternId: string): Game {
  const game = fastForward(seed, 1)
  game.choosePattern(patternId)
  return game
}

/** The announced beam entry, with the `Direction` read as its compass name. */
export function announcedEntry(game: Game): { row: number; col: number; direction: string } {
  const { position, direction } = game.currentEntry
  return { row: position.row, col: position.col, direction: direction.name }
}

/**
 * Each dealt objective's current points, by objective id, through the same scoring path the goal
 * sheet uses (`GameController.objectiveLines`: `ScoreCalculator` with a beam total of 0).
 */
export function objectivePoints(game: Game): Record<string, number> {
  const report = new ScoreCalculator(game.config.tiers).calculate({
    grid: game.window!.dice,
    objectives: game.objectives,
    beamTotal: 0,
  })
  return Object.fromEntries(report.lines.map((line) => [line.objectiveId, line.points]))
}

/** The model's own validator, shared by the node-side searches. */
const validator = new PlacementValidator()

/** The first placement law `die` breaks at `target` on `grid`, or `null` when it is legal. */
export function violationAt(
  game: Game,
  grid: DieGrid,
  die: Die,
  target: { row: number; col: number },
): PlacementViolation | null {
  return validator.findViolation({
    grid,
    constraints: game.window!.constraints,
    pool: [die],
    die,
    target,
  })
}

/** A whole run played node-side by the max-flex auto-player (`autoPlay`), from a new game. */
export function autoPlayed(seed: number, patternId: string): Game {
  const game = new GameModel(createGameConfig(seed))
  autoPlay(game, patternId)
  return game
}

/** An achievement's title, as the report's "Unlocked:" line shows it. */
export function achievementTitle(id: string): string {
  return ACHIEVEMENTS.find((achievement) => achievement.id === id)!.title
}
