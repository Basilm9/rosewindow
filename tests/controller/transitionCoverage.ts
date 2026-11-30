/**
 * Measures transition coverage of the two statecharts (docs/statechart-test-criteria.md).
 *
 * A test file mocks `xstate` with {@link withCoverage}, so every actor it creates — directly or
 * inside a controller — reports each microstep to XState's inspector. The transitions taken are
 * recorded by their diagram line ({@link transitionKeyOf}); {@link untaken} lists the transitions
 * of a machine definition that no test in the file has taken yet.
 */
import type * as XState from 'xstate'
import type { AnyStateMachine, InspectionEvent } from 'xstate'
import { transitionKeyOf, transitionKeys } from '../../scripts/lib/statechartToMermaid.mjs'

/** Diagram lines of every transition taken so far in this test file. */
const taken = new Set<string>()

/**
 * Records the transitions of one inspection event.
 *
 * @param event - Any inspection event; only microsteps carry transitions.
 */
function record(event: InspectionEvent): void {
  if (event.type !== '@xstate.microstep') return
  for (const transition of event._transitions) taken.add(transitionKeyOf(transition))
}

/**
 * `xstate` with a `createActor` that attaches the recorder to every actor.
 *
 * @param xstate - The real module.
 * @returns The module with the recording `createActor`.
 */
export function withCoverage(xstate: typeof XState): typeof XState {
  const createActor = ((logic: Parameters<typeof xstate.createActor>[0], options?: Parameters<typeof xstate.createActor>[1]) =>
    xstate.createActor(logic, { ...options, inspect: record })) as typeof xstate.createActor
  return { ...xstate, createActor }
}

/**
 * The transitions of a machine no test in this file has taken.
 *
 * @param machine - The machine definition.
 * @returns Their diagram lines, in definition order (empty when coverage is complete).
 */
export function untaken(machine: AnyStateMachine): string[] {
  return transitionKeys(machine).filter((key) => !taken.has(key))
}

/**
 * How many of a machine's transitions this file has taken.
 *
 * @param machine - The machine definition.
 * @returns Taken and total.
 */
export function coverage(machine: AnyStateMachine): { taken: number; total: number } {
  const keys = transitionKeys(machine)
  return { taken: keys.filter((key) => taken.has(key)).length, total: keys.length }
}
