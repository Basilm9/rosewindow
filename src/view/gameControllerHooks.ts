import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'
import type { BeamAnimationController } from '@controller/BeamAnimationController'
import type { GameController, GameSnapshot } from '@controller/GameController'

/** The two controllers a run's views talk to. */
export interface RunControllers {
  /** The game controller: state, queries and gestures. */
  readonly controller: GameController
  /** The beam animation controller: playback of each beam. */
  readonly beam: BeamAnimationController
}

/** Holds the run's controllers; `null` outside a `GameControllerProvider`. */
export const RunControllersContext = createContext<RunControllers | null>(null)

/**
 * The run's controllers.
 *
 * @returns The controllers from the nearest provider.
 * @throws Error when used outside a `GameControllerProvider`.
 */
function useRunControllers(): RunControllers {
  const controllers = useContext(RunControllersContext)
  if (controllers === null) throw new Error('useGameController needs a GameControllerProvider')
  return controllers
}

/**
 * The run's game controller.
 *
 * @returns The game controller.
 * @throws Error outside a `GameControllerProvider`.
 */
export function useGameController(): GameController {
  return useRunControllers().controller
}

/**
 * The game statechart snapshot, re-rendering on every change.
 *
 * @returns The current snapshot.
 * @throws Error outside a `GameControllerProvider`.
 */
export function useGameSnapshot(): GameSnapshot {
  const controller = useGameController()
  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller])
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller])
  return useSyncExternalStore(subscribe, getSnapshot)
}

/**
 * The run's beam animation controller.
 *
 * @returns The beam controller.
 * @throws Error outside a `GameControllerProvider`.
 */
export function useBeamController(): BeamAnimationController {
  return useRunControllers().beam
}
