import type { Scheduler } from '@controller/BeamAnimationController'

/** One pending timer. */
interface PendingTimer {
  /** The callback. */
  readonly fn: () => void
  /** When it is next due, in fake milliseconds. */
  due: number
  /** Repeat interval for `setInterval`, or `null` for a one-shot timeout. */
  readonly every: number | null
  /** Creation order, to break ties between timers due at the same time. */
  readonly order: number
}

/**
 * A deterministic `Scheduler`: time moves only through {@link FakeScheduler.tick}, which runs every
 * due callback in time order (creation order on ties).
 */
export class FakeScheduler implements Scheduler {
  /** The current fake time in milliseconds. */
  now = 0

  /** The next handle. */
  #next = 1

  /** Pending timers by handle. */
  readonly #timers = new Map<number, PendingTimer>()

  /** Number of pending timers. */
  get pending(): number {
    return this.#timers.size
  }

  setInterval(fn: () => void, ms: number): unknown {
    return this.#add(fn, ms, ms)
  }

  clearInterval(handle: unknown): void {
    this.#timers.delete(handle as number)
  }

  setTimeout(fn: () => void, ms: number): unknown {
    return this.#add(fn, ms, null)
  }

  clearTimeout(handle: unknown): void {
    this.#timers.delete(handle as number)
  }

  /**
   * Advances fake time by `ms`, running every callback that falls due, in time order.
   *
   * @param ms - Milliseconds to advance (0 runs what is due now).
   */
  tick(ms: number): void {
    const end = this.now + ms
    for (let due = this.#nextDue(end); due !== null; due = this.#nextDue(end)) {
      const [handle, timer] = due
      this.now = timer.due
      if (timer.every === null) this.#timers.delete(handle)
      else timer.due += timer.every
      timer.fn()
    }
    this.now = end
  }

  /**
   * Registers a timer.
   *
   * @param fn - The callback.
   * @param ms - The delay.
   * @param every - Repeat interval, or `null`.
   * @returns The handle.
   */
  #add(fn: () => void, ms: number, every: number | null): number {
    const handle = this.#next++
    this.#timers.set(handle, { fn, due: this.now + ms, every, order: handle })
    return handle
  }

  /**
   * The earliest timer due at or before `end`.
   *
   * @param end - The time limit.
   * @returns Its handle and record, or `null` when none is due.
   */
  #nextDue(end: number): [number, PendingTimer] | null {
    let best: [number, PendingTimer] | null = null
    for (const entry of this.#timers) {
      const timer = entry[1]
      if (timer.due > end) continue
      if (best === null || timer.due < best[1].due || (timer.due === best[1].due && timer.order < best[1].order)) {
        best = entry
      }
    }
    return best
  }
}
