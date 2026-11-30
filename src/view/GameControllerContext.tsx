import type { ReactNode } from 'react'
import type { BeamAnimationController } from '@controller/BeamAnimationController'
import type { GameController } from '@controller/GameController'
import { RunControllersContext } from './gameControllerHooks'

/**
 * Provides a run's controllers to the views below it. The composition root (`App`) creates the
 * controllers; views read state and send gestures only through them, using the hooks in
 * `gameControllerHooks.ts` (`useGameController`, `useGameSnapshot`, `useBeamController`).
 *
 * @param props - The controllers and the views that use them.
 * @returns The provider element.
 */
export function GameControllerProvider(props: {
  controller: GameController
  beam: BeamAnimationController
  children: ReactNode
}) {
  const { controller, beam, children } = props
  return <RunControllersContext.Provider value={{ controller, beam }}>{children}</RunControllersContext.Provider>
}
