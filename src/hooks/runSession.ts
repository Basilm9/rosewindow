/**
 * Shim (strangler migration): run recording and restoring now live in
 * `src/progression/RunRecorder.ts` (prompt 55). These one-line delegates keep the old function API
 * for `App`, `useGame` and the reference tests. Deleted in prompt 59.
 */
import { GameError } from '../model/GameError'
import type { Game } from '../model/Game'
import { RunRecorder } from '../progression/RunRecorder'
import type { RunSession } from '../progression/RunRecorder'

export type { RunSession } from '../progression/RunRecorder'

/**
 * Restores a run by replaying its actions through `Game` (never a stored board or score).
 * @throws GameError `invalidArgument` when the rules refuse a recorded action.
 */
export function replaySession(seed: number, actions: readonly { readonly type: string }[]): Game {
  const game = RunRecorder.restore({ seed, actions })
  if (game === null) {
    throw new GameError({ kind: 'invalidArgument', detail: 'recorded run cannot be replayed' })
  }
  return game
}

/** Stores the run; false when storage refused. */
export function saveSession(session: RunSession): boolean {
  const recorder = new RunRecorder()
  recorder.begin(session)
  return recorder.save()
}

/** Removes the stored run; never throws. */
export function clearSession(): void {
  new RunRecorder().clear()
}

/** The stored run when it is valid and restorable, else `null` (and the record is cleared). */
export function loadSession(): RunSession | null {
  return new RunRecorder().load()
}
