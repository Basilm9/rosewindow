import { useEffect, useRef } from 'react'
import type { GameController, GameFeedback } from '@controller/GameController'

/**
 * The React form of the MVC `View`: while the component is mounted it is the controller's view,
 * and every feedback the controller asks it to show is passed to `onFeedback` (non-blocking:
 * a toast, a shake). The latest `onFeedback` is always used.
 *
 * @param controller - The controller whose feedback to show.
 * @param onFeedback - Shows one feedback.
 */
export function useControllerView(controller: GameController, onFeedback: (feedback: GameFeedback) => void): void {
  const callback = useRef(onFeedback)
  useEffect(() => {
    callback.current = onFeedback
  })
  useEffect(() => {
    controller.setView({ showFeedback: (feedback) => callback.current(feedback as GameFeedback) })
    return () => controller.setView(null)
  }, [controller])
}
