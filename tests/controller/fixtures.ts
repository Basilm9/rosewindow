import { Game, createGameConfig } from '@model'
import type { GameEvent } from '@model'
import type { Feedback, View } from '@mvc'
import { GameController } from '@controller/GameController'
import type { GameAction, GameControllerOptions } from '@controller/GameController'
import { bestPair } from '../helpers/autoPlayer'

/** Seed of the golden master. */
export const SEED = 3
/** Pattern of the golden master. */
export const PATTERN = 'novice-rose'

/** A `View` that records every feedback it is asked to show. */
export interface RecordingView extends View {
  /** Every feedback shown, in order. */
  readonly feedback: Feedback[]
}

/**
 * A fresh recording view.
 *
 * @returns A view with an empty feedback list.
 */
export function recordingView(): RecordingView {
  const feedback: Feedback[] = []
  return {
    feedback,
    showFeedback(f: Feedback) {
      feedback.push(f)
    },
  }
}

/**
 * A fresh `Game` + `GameController` + recording `View` (no shared mutable state).
 *
 * @param seed - The game seed.
 * @param skipAnimations - Whether the beam gate is skipped.
 * @param onAction - Optional action callback.
 * @returns The model, the controller and the view.
 */
export function makeController(
  seed = SEED,
  skipAnimations = true,
  onAction?: GameControllerOptions['onAction'],
) {
  const game = new Game(createGameConfig(seed))
  return wrap(game, skipAnimations, onAction)
}

/**
 * Wraps an existing (possibly pre-advanced) model in a controller and a recording view.
 *
 * @param game - The model.
 * @param skipAnimations - Whether the beam gate is skipped.
 * @param onAction - Optional action callback.
 * @returns The model, the controller and the view.
 */
export function wrap(game: Game, skipAnimations = true, onAction?: (action: GameAction) => void) {
  const view = recordingView()
  const controller = new GameController(game, { skipAnimations, ...(onAction ? { onAction } : {}) })
  controller.setView(view)
  return { game, controller, view }
}

/**
 * Records every event the model publishes.
 *
 * @param game - The model.
 * @returns The live list of event kinds.
 */
export function recordKinds(game: Game): GameEvent['kind'][] {
  const kinds: GameEvent['kind'][] = []
  game.addModelListener({ modelChanged: (e) => kinds.push(e.kind) })
  return kinds
}

/**
 * Makes one best legal placement through the controller.
 *
 * @param controller - The controller.
 * @param game - Its model.
 */
export function placeBest(controller: GameController, game: Game): void {
  const pair = bestPair(game)
  if (pair === null) throw new Error('no legal placement')
  controller.selectDie(pair.die)
  controller.placeDie(pair.target)
}

/**
 * Drives the controller to game over with the deterministic max-flex player.
 *
 * @param controller - The controller.
 * @param game - Its model.
 */
export function driveToGameOver(controller: GameController, game: Game): void {
  let guard = 0
  while (controller.statePath !== 'gameOver' && guard++ < 200) {
    const path = controller.statePath
    if (path === 'round.draft' || path === 'round.place') placeBest(controller, game)
    else if (path === 'round.illuminate') controller.beamAnimationDone()
    else throw new Error(`driver stuck in ${path}`)
  }
}

/**
 * Drives the controller (animation gate on) until the last beam gate of the run.
 *
 * @param controller - The controller.
 * @param game - Its model.
 */
export function driveToLastIlluminate(controller: GameController, game: Game): void {
  let guard = 0
  while (!(controller.statePath === 'round.illuminate' && game.phase === 'gameOver') && guard++ < 200) {
    const path = controller.statePath
    if (path === 'round.draft' || path === 'round.place') placeBest(controller, game)
    else if (path === 'round.illuminate') controller.beamAnimationDone()
    else throw new Error(`driver stuck in ${path}`)
  }
}

/**
 * A model played to game over directly (no controller), for the setup boot transition.
 *
 * @returns A finished game.
 */
export function finishedGame(): Game {
  const game = new Game(createGameConfig(SEED))
  game.choosePattern(PATTERN)
  let guard = 0
  while (game.phase !== 'gameOver' && guard++ < 200) {
    const pair = bestPair(game)
    if (pair === null) game.forfeitRound()
    else {
      game.selectDie(pair.die)
      game.placeDie(pair.target)
    }
  }
  return game
}

/** A round state the pause tests start from. */
export type PauseFrom = 'round.draft' | 'round.place' | 'round.illuminate'

/**
 * A controller (animation gate on) brought to `from` in round 1.
 *
 * @param from - The state to reach.
 * @returns The model, the controller and the view.
 */
export function reach(from: PauseFrom) {
  const made = makeController(SEED, false)
  made.controller.choosePattern(PATTERN)
  if (from === 'round.place') made.controller.selectDie(bestPair(made.game)!.die)
  if (from === 'round.illuminate') {
    placeBest(made.controller, made.game)
    placeBest(made.controller, made.game)
  }
  return made
}
