/**
 * Package `controller`: `GameController` (owns the game statechart) and
 * `BeamAnimationController` (owns the beam statechart) (MVC_RoseWindow.md §4, §6).
 * Imports `@model`, `@mvc` and XState — no React components (§5).
 * @packageDocumentation
 */
export { gameStatechart, statePath } from './gameStatechart'
export type { GameStatechartInput, GameStatechartContext, GameStatechartEvent } from './gameStatechart'
