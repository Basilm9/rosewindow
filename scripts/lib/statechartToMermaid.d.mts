import type { AnyStateMachine } from 'xstate'

/** The Mermaid `stateDiagram-v2` text of a machine, ending with a newline. */
export function statechartToMermaid(machine: AnyStateMachine): string

/** Counts of states (history included) and transitions. */
export function statechartStats(machine: AnyStateMachine): { states: number; transitions: number }

/** Every transition of a machine as its diagram line, in definition order (final markers left out). */
export function transitionKeys(machine: AnyStateMachine): string[]

/** The diagram line of one transition definition as XState reports it while running. */
export function transitionKeyOf(transition: unknown): string
