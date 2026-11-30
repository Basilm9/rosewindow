import type { AnyStateMachine } from 'xstate'

/** The Mermaid `stateDiagram-v2` text of a machine, ending with a newline. */
export function statechartToMermaid(machine: AnyStateMachine): string

/** Counts of states (history included) and transitions. */
export function statechartStats(machine: AnyStateMachine): { states: number; transitions: number }
