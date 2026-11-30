/**
 * Tests of `ChallengeCodec` (prompt 57).
 *
 * Test-design criterion: **input-domain partitioning** of `decode` input (a valid code, a valid
 * URL, and each malformed partition: wrong version, altered checksum, foreign scheme, repeated
 * parameter, oversized input, pattern not offered) and **branch coverage** of `create` and
 * `shareUrl`. A fresh codec per test, with `offered = () => ['novice-rose', 'lancet']` injected
 * except in D1 and D9, which use the real model. Literal expected values, no control flow.
 */
import { describe, expect, it } from 'vitest'
import { ChallengeCodec } from '@progression/ChallengeCodec'
import type { FriendChallenge } from '@progression/ChallengeCodec'

/** The injected offered-pattern lookup. */
const OFFERED = () => ['novice-rose', 'lancet'] as const

/** The seed-3 example challenge. */
const SEED_3: FriendChallenge = {
  version: 1,
  ruleset: 'classic-v1',
  seed: 3,
  patternId: 'lancet',
  targetScore: 90,
}

/** Its code. */
const CODE = 'RW1.3.lancet.2i.1e4vo9w'

describe('ChallengeCodec — decode', () => {
  it('D1 encode and decode round-trip the seed-3 challenge with the real model', () => {
    const codec = new ChallengeCodec()
    const challenge = codec.create({ seed: 3, patternId: 'lancet', targetScore: 90 })
    expect(codec.encode(challenge)).toBe(CODE)
    expect(codec.decode(codec.encode(challenge))).toEqual(SEED_3)
  })

  it('D2 a link carrying the code, with spaces around it, decodes to the same challenge', () => {
    expect(new ChallengeCodec(OFFERED).decode(`  https://x.example/?challenge=${CODE}  `)).toEqual(SEED_3)
  })

  it('D3 another version is refused', () => {
    expect(new ChallengeCodec(OFFERED).decode('RW2.3.lancet.2i.1e4vo9w')).toBeNull()
  })

  it('D4 one changed checksum character is refused', () => {
    expect(new ChallengeCodec(OFFERED).decode('RW1.3.lancet.2i.1e4vo9x')).toBeNull()
  })

  it('D5 a javascript: input is refused', () => {
    expect(new ChallengeCodec(OFFERED).decode('javascript:alert(1)')).toBeNull()
  })

  it('D6 a link with two challenge parameters is refused', () => {
    expect(
      new ChallengeCodec(OFFERED).decode(`https://x.example/?challenge=${CODE}&challenge=${CODE}`),
    ).toBeNull()
  })

  it('D7 an input over 2048 characters is refused', () => {
    expect(new ChallengeCodec(OFFERED).decode(CODE + ' '.repeat(2049 - CODE.length))).toBeNull()
  })

  it('D8 a pattern the seed does not offer is refused', () => {
    expect(new ChallengeCodec(() => ['novice-rose']).decode(CODE)).toBeNull()
  })

  it('D9 the daily window is the same all UTC day (real model)', () => {
    const codec = new ChallengeCodec()
    expect(codec.daily(new Date('2026-09-04T00:00:00.000Z'))).toEqual(
      codec.daily(new Date('2026-09-04T23:59:59.999Z')),
    )
    expect(codec.daily(new Date('2026-09-04T12:00:00.000Z'))).toEqual({
      date: '2026-09-04',
      seed: 35623024,
      patternId: 'clerestory',
    })
  })
})

describe('ChallengeCodec — create and shareUrl', () => {
  it.each([
    ['a negative target', { seed: 3, patternId: 'lancet', targetScore: -1 }],
    ['an infinite target', { seed: 3, patternId: 'lancet', targetScore: Infinity }],
    ['a seed past 0xffffffff', { seed: 0x100000000, patternId: 'lancet', targetScore: 90 }],
  ])('C1 create refuses %s', (_case, input) => {
    expect(() => new ChallengeCodec(OFFERED).create(input)).toThrow('Invalid friend challenge')
  })

  it('C2 shareUrl refuses a non-HTTP(S) base', () => {
    expect(() => new ChallengeCodec(OFFERED).shareUrl(SEED_3, 'javascript:alert(1)')).toThrow('HTTP(S)')
  })

  it('C3 shareUrl keeps only the challenge parameter and drops the hash', () => {
    const url = new URL(new ChallengeCodec(OFFERED).shareUrl(SEED_3, 'https://x.example/?seed=3#a'))
    expect(url.search).toBe(`?challenge=${CODE}`)
    expect(url.hash).toBe('')
  })
})
