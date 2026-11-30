import { useCallback, useEffect, useRef, useState } from 'react'
import type { GameReadModel } from '@controller/GameController'

/** What the tutorial reads from the game. */
type TutorialGame = Pick<GameReadModel, 'hand' | 'window'>

/** A condition a step can wait for. */
type StepCondition = NonNullable<TutorialStep['requires']>

/** One tutorial step. */
export interface TutorialStep {
  /** The step's heading. */
  readonly title: string
  /** The step's text. */
  readonly body: string
  /**
   * When set, the step auto-advances once the condition holds (the player just
   * performed the taught action). Unset steps advance via the Next button.
   */
  readonly requires?: 'pattern' | 'draft' | 'placed1'
  /** Label of the last step's button. */
  readonly cta?: string
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    title: 'Welcome, glazier',
    body: 'Fill the window with glass dice, then bend a beam of light through them for points. Pick a window to begin.',
    requires: 'pattern',
  },
  {
    title: 'Draft a die',
    body: 'Tap any die in your tray to lift it.',
    requires: 'draft',
  },
  {
    title: 'Place it',
    body: 'Glowing panes can take it. Your first die goes on the outer edge. Tap one.',
    requires: 'placed1',
  },
  {
    title: 'The beam',
    body: 'After 2 dice, light enters at the sun. Red and yellow turn it right, blue and green turn it left, purple lets it pass straight. Every die it passes scores.',
  },
  {
    title: 'Lockout & multiplier',
    body: 'Each turn raises the multiplier, up to ×5. After a turn on a die showing N, the light goes straight for N−1 panes.',
  },
  {
    title: 'Objectives & the end',
    body: 'The four goals under the score pay out after round 8. Dice side by side can’t share a color or number, so plan ahead.',
    cta: 'Start building',
  },
]

const STORAGE_KEY = 'rosewindow-tutorial'

/** The tutorial's state and actions. */
export interface Tutorial {
  /** Whether the coach is showing. */
  active: boolean
  /** The current step index. */
  step: number
  /** Advances one step (finishing after the last). */
  next: () => void
  /** Ends the tutorial for good. */
  skip: () => void
  /** Restarts the tutorial at step 1 on the current screen; the run is untouched (FR-9.4). */
  restart: () => void
  /** Whether the current step advances with its button (no condition to wait for, or it held at restart). */
  showNext: boolean
}

/**
 * Whether a step's condition holds now.
 *
 * @param requires - The condition.
 * @param path - The statechart path.
 * @param game - The game.
 * @returns True when it holds.
 */
function conditionHolds(requires: StepCondition, path: string, game: TutorialGame): boolean {
  return requires === 'pattern'
    ? path !== 'setup'
    : requires === 'draft'
      ? game.hand !== null
      : (game.window?.placedCount ?? 0) >= 1
}

/**
 * First-run tutorial: shows organically on a fresh visit (no seed/round params,
 * flag unset), can be forced with `?tutorial=1`, and never shows again once
 * skipped or finished.
 */
export function useTutorial(game: TutorialGame, path: string, enabled?: boolean): Tutorial {
  const [active, setActive] = useState(() => {
    if (enabled !== undefined) return enabled
    const params = new URLSearchParams(window.location.search)
    if (params.get('tutorial') === '1') return true
    const organic = !params.has('seed') && !params.has('round') && !params.has('tutorial')
    try {
      return organic && localStorage.getItem(STORAGE_KEY) !== 'done'
    } catch {
      return organic
    }
  })
  const [step, setStep] = useState(0)
  const placedSeen = useRef(false)
  // Conditions that already held when the tutorial was restarted: those steps wait for the button.
  const [heldAtRestart, setHeldAtRestart] = useState<ReadonlySet<StepCondition>>(() => new Set())

  const finish = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, 'done')
    } catch {
      /* Tutorial works without storage. */
    }
    setActive(false)
  }, [])

  // auto-advance while the current step's condition already holds
  useEffect(() => {
    if (!active) return
    for (let i = step; i < TUTORIAL_STEPS.length; i++) {
      const requires = TUTORIAL_STEPS[i]!.requires
      if (requires === undefined || heldAtRestart.has(requires)) break
      if (!conditionHolds(requires, path, game)) break
      if (i === TUTORIAL_STEPS.length - 1) {
        finish()
        return
      }
      setStep(i + 1)
    }
  }, [active, step, path, game, finish, heldAtRestart])

  // a placement while teaching step 2 jumps to the post-placement rules
  useEffect(() => {
    if (!active) return
    if ((game.window?.placedCount ?? 0) >= 1 && !placedSeen.current) {
      placedSeen.current = true
      setStep((s) => (s < 3 ? 3 : s))
    }
  }, [active, game])

  const next = useCallback(() => {
    if (step >= TUTORIAL_STEPS.length - 1) {
      finish()
    } else {
      setStep((s) => s + 1)
    }
  }, [step, finish])

  const skip = finish

  const restart = useCallback(() => {
    const held = new Set<StepCondition>()
    for (const condition of ['pattern', 'draft', 'placed1'] as const) {
      if (conditionHolds(condition, path, game)) held.add(condition)
    }
    placedSeen.current = (game.window?.placedCount ?? 0) >= 1
    setHeldAtRestart(held)
    setStep(0)
    setActive(true)
  }, [path, game])

  const requires = TUTORIAL_STEPS[step]?.requires
  const showNext = requires === undefined || heldAtRestart.has(requires)

  return { active, step, next, skip, restart, showNext }
}
