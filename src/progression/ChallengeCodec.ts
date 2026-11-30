import { Game, createGameConfig } from '@model'
import { dailyKey, dailySeed } from './profile'

/** Ruleset version: it must change if seeded generation or any competitive rule changes. */
export const CHALLENGE_RULESET = 'classic-v1' as const

/** A friend challenge. Friend scores are self-reported until an authoritative replay service exists. */
export interface FriendChallenge {
  /** Code format version. */
  readonly version: 1
  /** The ruleset the challenge was made under. */
  readonly ruleset: typeof CHALLENGE_RULESET
  /** The seed both players play. */
  readonly seed: number
  /** The pattern both players play; one the seed offers. */
  readonly patternId: string
  /** The score to beat. */
  readonly targetScore: number
}

/** What {@link ChallengeCodec.create} needs. */
export interface ChallengeInput {
  /** The seed, 0…0xffffffff. */
  readonly seed: number
  /** The pattern; must be one the seed offers. */
  readonly patternId: string
  /** The score to beat, 0…1 000 000. */
  readonly targetScore: number
}

/** The daily window: the same UTC date, seed and offered pattern for everyone. */
export interface DailyWindow {
  /** The UTC date key, `YYYY-MM-DD`. */
  readonly date: string
  /** The day's seed. */
  readonly seed: number
  /** The first pattern the seed offers. */
  readonly patternId: string
}

/** Returns the pattern ids a seed offers; injected so tests can avoid building a `Game`. */
export type OfferedPatterns = (seed: number) => readonly string[]

/** The real offered patterns: the ones a fresh seeded `Game` offers. */
const MODEL_OFFERED: OfferedPatterns = (seed) =>
  new Game(createGameConfig(seed)).offeredPatterns.map((pattern) => pattern.id)

/** The code grammar: `RW1.<seed36>.<patternId>.<target36>.<check>`. */
const CODE = /^RW1\.[0-9a-z]{1,7}\.[a-z][a-z0-9-]{0,63}\.[0-9a-z]{1,4}\.[0-9a-z]{1,7}$/

/**
 * Encodes and decodes versioned friend-challenge codes and derives the daily window
 * (MVC_RoseWindow.md §4, class 29). A code pins a seed and an offered pattern; the target score
 * changes the goal, never gameplay (FR-16.6). Decoding treats the input as untrusted: malformed,
 * altered or unsupported codes are refused without throwing (FR-16.4). The model is read only to
 * confirm the seed really offers the pattern.
 */
export class ChallengeCodec {
  /** The code format version. */
  static readonly VERSION = 1

  /** The code prefix. */
  static readonly PREFIX = 'RW1'

  /** The ruleset a code is valid for. */
  static readonly RULESET = CHALLENGE_RULESET

  /** The longest input `decode` reads. */
  static readonly MAX_INPUT = 2048

  /** The highest target score. */
  static readonly MAX_TARGET = 1_000_000

  /** The offered-pattern lookup. */
  readonly #offered: OfferedPatterns

  /**
   * Creates a codec.
   *
   * @param offered - The offered-pattern lookup; defaults to a fresh seeded `Game`.
   */
  constructor(offered: OfferedPatterns = MODEL_OFFERED) {
    this.#offered = offered
  }

  /**
   * Creates a challenge after checking the seed offers the pattern.
   *
   * @param input - Seed, pattern and target.
   * @returns The challenge.
   * @throws Error `'Invalid friend challenge'` when any field is out of range or the pattern is
   *   not offered.
   */
  create(input: ChallengeInput): FriendChallenge {
    const challenge: FriendChallenge = {
      ...input,
      version: 1,
      ruleset: CHALLENGE_RULESET,
    }
    if (!this.isValid(challenge)) throw new Error('Invalid friend challenge')
    return challenge
  }

  /**
   * Encodes a challenge as `RW1.<seed36>.<patternId>.<target36>.<check>`.
   *
   * @param challenge - The challenge.
   * @returns The code.
   * @throws Error `'Invalid friend challenge'` for an invalid challenge.
   */
  encode(challenge: FriendChallenge): string {
    if (!this.isValid(challenge)) throw new Error('Invalid friend challenge')
    const body = `${ChallengeCodec.PREFIX}.${challenge.seed.toString(36)}.${challenge.patternId}.${challenge.targetScore.toString(36)}`
    return `${body}.${this.#checksum(body)}`
  }

  /**
   * Decodes a copied code or an HTTP(S) link carrying one. Checks, in order: type and length;
   * URL unwrapping (`challenge` parameter exactly once); the grammar; the checksum; the canonical
   * base-36 round trip; {@link ChallengeCodec.isValid}. Never throws.
   *
   * @param input - The untrusted input.
   * @returns The challenge, or `null` when any check fails (FR-16.4).
   */
  decode(input: string): FriendChallenge | null {
    try {
      if (typeof input !== 'string' || input.length > ChallengeCodec.MAX_INPUT) return null
      let code = input.trim()
      if (/^https?:\/\//i.test(code)) {
        const url = new URL(code)
        if (url.searchParams.getAll('challenge').length !== 1) return null
        code = url.searchParams.get('challenge') ?? ''
      }
      if (!CODE.test(code)) return null
      const parts = code.split('.')
      const body = parts.slice(0, 4).join('.')
      if (this.#checksum(body) !== parts[4]) return null
      const seed = Number.parseInt(parts[1]!, 36)
      const targetScore = Number.parseInt(parts[3]!, 36)
      if (seed.toString(36) !== parts[1] || targetScore.toString(36) !== parts[3]) return null
      const challenge: FriendChallenge = {
        version: 1,
        ruleset: CHALLENGE_RULESET,
        seed,
        patternId: parts[2]!,
        targetScore,
      }
      return this.isValid(challenge) ? challenge : null
    } catch {
      return null
    }
  }

  /**
   * A share link that carries only the code: every other parameter and the hash are removed
   * (FR-16.7).
   *
   * @param challenge - The challenge.
   * @param baseUrl - The page URL to share.
   * @returns The link.
   * @throws Error `'An HTTP(S) URL is required'` for any other scheme; Error
   *   `'Invalid friend challenge'` for an invalid challenge.
   */
  shareUrl(challenge: FriendChallenge, baseUrl: string): string {
    const url = new URL(baseUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('An HTTP(S) URL is required')
    }
    url.search = ''
    url.hash = ''
    url.searchParams.set('challenge', this.encode(challenge))
    return url.toString()
  }

  /**
   * The daily window for a date: the UTC date key, its seed and the first offered pattern.
   *
   * @param date - The date.
   * @returns The window.
   * @throws Error `'A valid date is required'` for an invalid date (from `dailyKey`).
   */
  daily(date: Date): DailyWindow {
    const seed = dailySeed(date)
    return { date: dailyKey(date), seed, patternId: this.#offered(seed)[0]! }
  }

  /**
   * Whether a challenge is well formed and its seed offers its pattern.
   *
   * @param challenge - The challenge.
   * @returns True when version, ruleset, seed, target and pattern all hold.
   */
  isValid(challenge: FriendChallenge): boolean {
    return (
      challenge.version === ChallengeCodec.VERSION &&
      challenge.ruleset === CHALLENGE_RULESET &&
      ChallengeCodec.#integerWithin(challenge.seed, 0xffffffff) &&
      ChallengeCodec.#integerWithin(challenge.targetScore, ChallengeCodec.MAX_TARGET) &&
      this.#offered(challenge.seed).includes(challenge.patternId)
    )
  }

  /**
   * FNV-1a 32-bit hash in base 36. It only detects typos; it is deliberately NOT a signature and
   * does not authenticate a code.
   *
   * @param text - The code body.
   * @returns The checksum.
   */
  #checksum(text: string): string {
    let hash = 2166136261
    for (const character of text) {
      hash ^= character.charCodeAt(0)
      hash = Math.imul(hash, 16777619)
    }
    return (hash >>> 0).toString(36)
  }

  /**
   * Whether a value is a safe integer in `0…max`.
   *
   * @param value - The value.
   * @param max - The upper bound.
   * @returns True when in range.
   */
  static #integerWithin(value: number, max: number): boolean {
    return Number.isSafeInteger(value) && value >= 0 && value <= max
  }
}
