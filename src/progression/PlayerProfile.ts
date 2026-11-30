import {
  claimDailyReward,
  createProfile,
  getDailyQuests,
  getLevel,
  getStreak,
  isProfile,
  loadProfile,
  purchasePalette,
  recordRun,
  saveProfile,
  selectPalette,
  unlockedPalettes,
} from './profile'
import type {
  AchievementId,
  DailyQuest,
  PaletteId,
  ProfileData,
  RunResult,
  StorageLike,
} from './profile'

/** The result of {@link PlayerProfile.recordRun}. */
export interface RecordOutcome {
  /** The profile after the run (the receiver itself when nothing was recorded). */
  readonly profile: PlayerProfile
  /** False when the run id was already recorded. */
  readonly recorded: boolean
  /** XP the run earned. */
  readonly xpEarned: number
  /** Shards the run earned (achievements and quests included). */
  readonly shardsEarned: number
  /** Achievements this run unlocked. */
  readonly newAchievements: readonly AchievementId[]
  /** Whether the run beat the best score (always true for the first run). */
  readonly isPersonalBest: boolean
}

/** Level progress for an XP total: fixed 250-XP levels. */
export interface LevelProgress {
  /** The level, from 1. */
  readonly level: number
  /** XP into the current level. */
  readonly currentXp: number
  /** XP a level needs (250). */
  readonly requiredXp: number
  /** `currentXp / requiredXp`. */
  readonly progress: number
}

/** The result of {@link PlayerProfile.claimDailyReward}. */
export interface DailyClaim {
  /** The profile after the claim (the receiver when nothing was claimed). */
  readonly profile: PlayerProfile
  /** False when today's reward was already claimed. */
  readonly claimed: boolean
  /** Shards granted (50, or 0). */
  readonly shards: number
}

/** The result of {@link PlayerProfile.purchasePalette}. */
export interface PalettePurchase {
  /** The profile after the purchase (the receiver when nothing was bought). */
  readonly profile: PlayerProfile
  /** Whether shards were spent. */
  readonly purchased: boolean
  /** Why the purchase did or did not happen. */
  readonly reason: 'purchased' | 'already-unlocked' | 'insufficient-shards' | 'unknown-palette'
}

/**
 * The player's profile (MVC_RoseWindow.md §4, class 28): an immutable value over the validated
 * profile record (XP, level, shards, bests, achievements, daily progress), with the pure reward
 * rules of `profile.ts` as methods. Every method returns a new `PlayerProfile` and never changes
 * the receiver. Dates are always injected; only {@link PlayerProfile.load} and
 * {@link PlayerProfile.save} touch storage, through the optional parameter. Nothing here can reach
 * the model: no profile value alters dice, rules or scores (FR-13.11).
 *
 * Exceptions: progression is not model code, so the `GameError` rule does not apply; the reward
 * functions keep their plain `Error`s (`'A valid date is required'`, `'Invalid completed run'`).
 */
export class PlayerProfile {
  /** The frozen profile record. */
  readonly #data: ProfileData

  /**
   * Wraps a validated record.
   *
   * @param data - The record; frozen here.
   */
  private constructor(data: ProfileData) {
    this.#data = Object.freeze(data)
  }

  /**
   * A clean profile (`createProfile`).
   *
   * @returns A new profile with no progress.
   */
  static create(): PlayerProfile {
    return new PlayerProfile(createProfile())
  }

  /**
   * Validates an untrusted value (`isProfile`).
   *
   * @param value - Any value, e.g. parsed storage.
   * @returns The profile, or `null` when the value is not a valid profile record.
   */
  static from(value: unknown): PlayerProfile | null {
    return isProfile(value) ? new PlayerProfile(value) : null
  }

  /**
   * Loads the stored profile (`loadProfile`); missing, corrupt or unavailable storage yields a
   * clean profile. Never throws (NFR-1.6).
   *
   * @param storage - The storage to read; defaults to `localStorage`.
   * @returns The stored profile or a clean one.
   */
  static load(storage?: Pick<StorageLike, 'getItem'>): PlayerProfile {
    return new PlayerProfile(loadProfile(storage))
  }

  /**
   * Stores the profile (`saveProfile`).
   *
   * @param storage - The storage to write; defaults to `localStorage`.
   * @returns False on blocked storage or quota errors.
   */
  save(storage?: Pick<StorageLike, 'setItem'>): boolean {
    return saveProfile(this.#data, storage)
  }

  /**
   * The underlying record.
   *
   * @returns The frozen profile record.
   */
  toData(): ProfileData {
    return this.#data
  }

  /** Total XP. */
  get xp(): number {
    return this.#data.xp
  }

  /** Shards held. */
  get shards(): number {
    return this.#data.shards
  }

  /** Best run score. */
  get bestScore(): number {
    return this.#data.bestScore
  }

  /** Best beam total of a run. */
  get bestBeam(): number {
    return this.#data.bestBeam
  }

  /** Completed runs. */
  get totalRuns(): number {
    return this.#data.totalRuns
  }

  /** The equipped palette. */
  get selectedPalette(): PaletteId {
    return this.#data.selectedPalette
  }

  /** Achievements earned. */
  get achievements(): readonly AchievementId[] {
    return this.#data.achievements
  }

  /** Level progress for the XP total (`getLevel`, 250 XP a level). */
  get level(): LevelProgress {
    return getLevel(this.#data.xp)
  }

  /**
   * Claims today's reward once per UTC day (`claimDailyReward`, 50 shards).
   *
   * @param date - The current date.
   * @returns The new profile, whether it was claimed, and the shards granted.
   * @throws Error `'A valid date is required'` for an invalid date.
   */
  claimDailyReward(date: Date): DailyClaim {
    const result = claimDailyReward(this.#data, date)
    return { profile: this.#wrap(result.profile), claimed: result.claimed, shards: result.shards }
  }

  /**
   * Consecutive claimed days ending today (`getStreak`).
   *
   * @param date - The current date.
   * @returns The streak length.
   * @throws Error `'A valid date is required'` for an invalid date.
   */
  streak(date: Date): number {
    return getStreak(this.#data, date)
  }

  /**
   * Today's quests with progress (`getDailyQuests`).
   *
   * @param date - The current date.
   * @returns The quests.
   * @throws Error `'A valid date is required'` for an invalid date.
   */
  dailyQuests(date: Date): readonly DailyQuest[] {
    return getDailyQuests(this.#data, date)
  }

  /**
   * Records a finished run once (`recordRun`).
   *
   * @param result - The run's result.
   * @returns The new profile and what the run earned.
   * @throws Error `'Invalid completed run'` for a malformed result.
   */
  recordRun(result: RunResult): RecordOutcome {
    const outcome = recordRun(this.#data, result)
    return { ...outcome, profile: this.#wrap(outcome.profile) }
  }

  /**
   * The palettes the player may equip (`unlockedPalettes`).
   *
   * @returns The unlocked palette ids.
   */
  unlockedPalettes(): readonly PaletteId[] {
    return unlockedPalettes(this.#data)
  }

  /**
   * Equips a palette when it is unlocked (`selectPalette`).
   *
   * @param id - The palette.
   * @returns The new profile (the receiver when the palette is locked).
   */
  selectPalette(id: PaletteId): PlayerProfile {
    return this.#wrap(selectPalette(this.#data, id))
  }

  /**
   * Buys a palette with shards (`purchasePalette`).
   *
   * @param id - The palette.
   * @returns The new profile, whether it was bought, and why.
   */
  purchasePalette(id: PaletteId): PalettePurchase {
    const result = purchasePalette(this.#data, id)
    return { profile: this.#wrap(result.profile), purchased: result.purchased, reason: result.reason }
  }

  /**
   * Wraps a record returned by a reward function; returns the receiver when it is unchanged.
   *
   * @param data - The returned record.
   * @returns A profile over it.
   */
  #wrap(data: ProfileData): PlayerProfile {
    return data === this.#data ? this : new PlayerProfile(data)
  }
}
