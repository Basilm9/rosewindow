/**
 * Package `model`: all game state and every game rule (MVC_RoseWindow.md §4).
 * Imports only `@mvc` and itself — no React, DOM, `window`, `localStorage`, XState (§5).
 * @packageDocumentation
 */
export type { Position } from './Position'
export { ORTHOGONAL_DELTAS, DIAGONAL_DELTAS } from './Position'
export { Direction, DIRECTION_NAMES } from './Direction'
export type { DirectionName } from './Direction'
export { OpenConstraint, ColorConstraint, ValueConstraint } from './CellConstraint'
export type { CellConstraint, ConstraintKind } from './CellConstraint'
export { WindowPattern, ALL_PATTERNS } from './WindowPattern'
export { WindowCell } from './WindowCell'
export { GlassWindow } from './GlassWindow'
export type { DieGrid } from './GlassWindow'
export { DiceBag } from './DiceBag'
export { DraftPool } from './DraftPool'
export { PlacementValidator } from './PlacementValidator'
export type { PlacementCheck } from './PlacementValidator'
export { EntryPoint } from './EntryPoint'
export type { EntryPointData } from './EntryPoint'
export { BeamSegment } from './BeamSegment'
export type { LegacyBeamSegmentData } from './BeamSegment'
export { BeamPath } from './BeamPath'
export type { BeamTermination, LegacyBeamPathData } from './BeamPath'
export { BeamTracer } from './BeamTracer'
export { REFRACTION_BY_COLOR } from './Refraction'
export type { Refraction } from './Refraction'
export type { Objective } from './Objective'
export { PublicObjective } from './PublicObjective'
export type { PublicObjectiveStrategy } from './PublicObjective'
export { PrivateObjective } from './PrivateObjective'
export { ScoreReport } from './ScoreReport'
export type { ScoreLine, Tier } from './ScoreReport'
export { ScoreCalculator } from './ScoreCalculator'
export type { ScoreInput } from './ScoreCalculator'
export { dealObjectives } from './objectiveDeal'
export type { DealtObjectives } from './objectiveDeal'
export { GameError, PlacementError } from './GameError'
export type { GameViolation, PlacementViolation } from './GameError'
export { Die, DIE_COLORS } from './Die'
export type { DieColor, DieData } from './Die'
export { SeededRandom, mulberry32, normalizeSeed } from './SeededRandom'
export type { Rng } from './SeededRandom'
export { GameConfig, createGameConfig, PROVISIONAL_TIERS, DEFAULT_MULTIPLIER_CAP, DEFAULT_GRID_SIZE } from './GameConfig'
export type { TierThresholds } from './GameConfig'
export { Game } from './Game'
export type { GamePhase } from './Game'
export {
  DiePlacedEvent,
  PlacementRejectedEvent,
  DraftPoolRefreshedEvent,
  BeamTracedEvent,
  RoundScoredEvent,
  RoundForfeitedEvent,
  GameOverEvent,
} from './events'
export type { GameEvent, GameEventData } from './events'
