/**
 * Tests of `PlayerProfile` (prompt 56).
 *
 * Test-design criterion: **input-domain partitioning** per method: valid / invalid date; new /
 * duplicate run id; palette unknown / already unlocked / affordable / unaffordable; storage
 * valid / corrupt / unavailable. A fresh profile per test, literal expected values, no control
 * flow inside a test. The last block shows each method returns the same data as its function in
 * `profile.ts`.
 */
import { describe, expect, it } from 'vitest'
import { PlayerProfile } from '@progression/PlayerProfile'
import {
  claimDailyReward,
  createProfile,
  getDailyQuests,
  getStreak,
  purchasePalette,
  recordRun,
  selectPalette,
  unlockedPalettes,
} from '@progression/profile'
import type { PaletteId, ProfileData, RunResult, StorageLike } from '@progression/profile'

const DAY = new Date('2026-09-04T12:00:00.000Z')

/**
 * A completed run.
 *
 * @param id - Its id.
 * @param overrides - Fields to change.
 * @returns The run result.
 */
function run(id = 'run-1', overrides: Partial<RunResult> = {}): RunResult {
  return {
    id,
    seed: 3,
    patternId: 'novice-rose',
    mode: 'free',
    score: 90,
    beamTotal: 30,
    completedAt: '2026-09-04T18:30:00.000Z',
    ...overrides,
  }
}

/**
 * A profile with some fields changed, validated through `from`.
 *
 * @param overrides - Fields to change on a clean record.
 * @returns The profile.
 */
function profileWith(overrides: Partial<ProfileData>): PlayerProfile {
  return PlayerProfile.from({ ...createProfile(), ...overrides })!
}

describe('PlayerProfile', () => {
  it('P1 create: no XP, level 1', () => {
    const profile = PlayerProfile.create()
    expect(profile.xp).toBe(0)
    expect(profile.level.level).toBe(1)
  })

  it('P2 levels change at exactly 250 XP', () => {
    expect(profileWith({ xp: 249 }).level.level).toBe(1)
    expect(profileWith({ xp: 250 }).level.level).toBe(2)
  })

  it('P3 the daily reward is 50 shards once per UTC day', () => {
    const first = PlayerProfile.create().claimDailyReward(DAY)
    expect(first.claimed).toBe(true)
    expect(first.profile.shards).toBe(50)
    const second = first.profile.claimDailyReward(new Date('2026-09-04T23:59:00.000Z'))
    expect(second.claimed).toBe(false)
    expect(second.shards).toBe(0)
  })

  it('P4 an invalid date is refused', () => {
    expect(() => PlayerProfile.create().claimDailyReward(new Date('nope'))).toThrow('valid date')
  })

  it('P5 the same run id is recorded only once', () => {
    const once = PlayerProfile.create().recordRun(run('run-1'))
    expect(once.recorded).toBe(true)
    const twice = once.profile.recordRun(run('run-1'))
    expect(twice.recorded).toBe(false)
    expect(twice.profile).toBe(once.profile)
  })

  it('P6 a malformed run is refused', () => {
    expect(() => PlayerProfile.create().recordRun(run('run-1', { score: -1 }))).toThrow('Invalid completed run')
  })

  it.each<[string, PlayerProfile, string, boolean, number]>([
    ['unknown-palette', PlayerProfile.create(), 'neon', false, 0],
    ['already-unlocked', PlayerProfile.create(), 'cathedral', false, 0],
    ['insufficient-shards', PlayerProfile.create(), 'aurora', false, 0],
    ['purchased', profileWith({ shards: 200 }), 'aurora', true, 50],
  ])('P7 purchasePalette: %s', (reason, profile, id, purchased, shardsAfter) => {
    const result = profile.purchasePalette(id as PaletteId)
    expect(result.reason).toBe(reason)
    expect(result.purchased).toBe(purchased)
    expect(result.profile.shards).toBe(shardsAfter)
  })

  it('P8 corrupt stored JSON loads as a clean profile', () => {
    const storage: Pick<StorageLike, 'getItem'> = { getItem: () => '{oops' }
    expect(PlayerProfile.load(storage).toData()).toEqual(PlayerProfile.create().toData())
  })

  it('P9 save to storage that throws returns false', () => {
    const storage: Pick<StorageLike, 'setItem'> = {
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(PlayerProfile.create().save(storage)).toBe(false)
  })

  it('P10 the receiver is unchanged after recordRun', () => {
    const before = PlayerProfile.create()
    const after = before.recordRun(run()).profile
    expect(before.xp).toBe(0)
    expect(after.xp).toBe(95)
  })

  it('P11 from refuses an invalid record', () => {
    expect(PlayerProfile.from({})).toBeNull()
  })
})

describe('PlayerProfile — each method returns the same data as its function', () => {
  const data = profileWith({ shards: 200, xp: 600 }).toData()
  const profile = PlayerProfile.from(data)!

  it('claimDailyReward, streak and dailyQuests match their functions', () => {
    expect(profile.claimDailyReward(DAY).profile.toData()).toEqual(claimDailyReward(data, DAY).profile)
    expect(profile.streak(DAY)).toBe(getStreak(data, DAY))
    expect(profile.dailyQuests(DAY)).toEqual(getDailyQuests(data, DAY))
  })

  it('recordRun matches its function', () => {
    const { profile: next, ...rest } = profile.recordRun(run())
    const { profile: expected, ...expectedRest } = recordRun(data, run())
    expect(next.toData()).toEqual(expected)
    expect(rest).toEqual(expectedRest)
  })

  it('unlockedPalettes, selectPalette and purchasePalette match their functions', () => {
    expect(profile.unlockedPalettes()).toEqual(unlockedPalettes(data))
    expect(profile.selectPalette('aurora').toData()).toEqual(selectPalette(data, 'aurora'))
    expect(profile.purchasePalette('sunset').profile.toData()).toEqual(purchasePalette(data, 'sunset').profile)
  })
})
