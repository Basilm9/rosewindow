/**
 * Shim (strangler migration): friend challenges and the daily window now live in
 * `src/progression/ChallengeCodec.ts` (prompt 57). These one-line delegates keep the old function
 * API for the views and the reference tests.
 */
import { ChallengeCodec } from './ChallengeCodec'
import type { ChallengeInput, DailyWindow, FriendChallenge } from './ChallengeCodec'

export { CHALLENGE_RULESET } from './ChallengeCodec'
export type { FriendChallenge } from './ChallengeCodec'

/** The shared codec behind the function API. */
const codec = new ChallengeCodec()

/** A stable daily window: same UTC date, seed, offered pattern, and default rules. */
export function dailyChallenge(date: Date): DailyWindow {
  return codec.daily(date)
}

/** Validate the chosen pattern is one the canonical seeded game actually offers. */
export function createChallenge(input: ChallengeInput): FriendChallenge {
  return codec.create(input)
}

/** Portable code pins both seed and pattern; score affects the target, never gameplay. */
export function encodeChallenge(challenge: FriendChallenge): string {
  return codec.encode(challenge)
}

/** Accept a copied code or HTTP(S) link. Malformed, altered, or unsupported codes return null. */
export function decodeChallenge(input: string): FriendChallenge | null {
  return codec.decode(input)
}

/** A share link carries only challenge data; unrelated URL parameters are removed. */
export function challengeUrl(challenge: FriendChallenge, baseUrl: string): string {
  return codec.shareUrl(challenge, baseUrl)
}
