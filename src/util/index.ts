/**
 * Package `util`: utilities outside the MVC triad — `sfx` (sound) and `autoPlayer`
 * (dev/test automatic player) (MVC_RoseWindow.md §4).
 * Never evaluates or changes game rules.
 * @packageDocumentation
 */
export { sfx } from './sfx'
export { legalPairs, bestPair, autoPlace, autoPlay, fastForward } from './autoPlayer'
export type { Candidate } from './autoPlayer'
