/**
 * Package `controller`: `GameController` (owns the game statechart) and
 * `BeamAnimationController` (owns the beam statechart) (MVC_RoseWindow.md §4, §6).
 * Imports `@model`, `@mvc` and XState — no React components (§5).
 * @packageDocumentation
 */
export { gameStatechart, statePath } from './gameStatechart'
export type {
  GameStatechartInput,
  GameStatechartContext,
  GameStatechartEvent,
  PlacementRejection,
  StateValueHolder,
} from './gameStatechart'
export { GameController, refractionOf } from './GameController'
export type {
  GameAction,
  GameSnapshot,
  GameReadModel,
  GameFeedback,
  GameControllerOptions,
} from './GameController'
export { beamStatechart, classifyStep, applyStep } from './beamStatechart'
export type {
  PlayablePath,
  PlayableSegment,
  BeamStatechartInput,
  BeamStatechartContext,
  BeamStatechartEvent,
  BeamStepKind,
} from './beamStatechart'
export { BeamAnimationController } from './BeamAnimationController'
export type {
  Scheduler,
  BeamStep,
  BeamRun,
  BeamPlaybackListener,
  BeamPlaybackState,
  BeamAnimationControllerOptions,
} from './BeamAnimationController'
