/**
 * Turns a real XState v5 machine into a UML state diagram in Mermaid `stateDiagram-v2` syntax
 * (MoT prompt 61). Pure and deterministic: it walks `machine.root` in definition order, so the
 * diagram can never drift from the code. Guards and actions named in `setup()` are strings in the
 * state-node tree; an inline `assign(…)` is a function whose `type` is `xstate.assign`.
 */

/** @param {{ path: readonly string[] }} node @returns {string} the Mermaid identifier */
function idOf(node) {
  return node.path.join('_')
}

/** @param {unknown} guard @returns {string | null} */
function guardName(guard) {
  if (guard === undefined || guard === null) return null
  if (typeof guard === 'string') return guard
  if (typeof guard === 'object' && 'type' in guard) return String(guard.type)
  return 'guard'
}

/** @param {unknown} action @returns {string} */
function actionName(action) {
  const name = typeof action === 'string' ? action : (action?.type ?? 'action')
  return name === 'xstate.assign' ? 'assign' : String(name).replace(/^xstate\./, '')
}

/**
 * One transition line.
 * @param {string} source @param {string | null} event @param {any} transition
 * @returns {string}
 */
function transitionLine(source, event, transition) {
  const targets = transition.target && transition.target.length > 0 ? transition.target : null
  const target = targets ? idOf(targets[0]) : source
  const guard = guardName(transition.guard)
  const actions = (transition.actions ?? []).map(actionName)
  const label = [
    event ?? '',
    guard ? `[${guard}]` : '',
    actions.length > 0 ? `/ ${actions.join(', ')}` : '',
  ]
    .filter((part) => part !== '')
    .join(' ')
  return label === '' ? `${source} --> ${target}` : `${source} --> ${target} : ${label}`
}

/**
 * Declares a node and its children (nested blocks), in definition order.
 * @param {any} node @param {string[]} lines @param {string} indent
 */
function declare(node, lines, indent) {
  const id = idOf(node)
  if (node.type === 'history') {
    lines.push(`${indent}state "H${node.history === 'deep' ? '*' : ''}" as ${id}`)
    return
  }
  const children = Object.values(node.states ?? {})
  if (children.length === 0) {
    lines.push(`${indent}state "${node.key}" as ${id}`)
  } else {
    lines.push(`${indent}state "${node.key}" as ${id} {`)
    lines.push(`${indent}  [*] --> ${idOf(node.initial.target[0])}`)
    for (const child of children) declare(child, lines, `${indent}  `)
    lines.push(`${indent}}`)
  }
  const entry = (node.entry ?? []).map(actionName)
  if (entry.length > 0) lines.push(`${indent}note right of ${id} : entry / ${entry.join(', ')}`)
}

/**
 * Collects every transition of a node and its descendants, in definition order.
 * @param {any} node @param {string[]} lines
 */
function collect(node, lines) {
  const id = idOf(node)
  for (const [event, transitions] of node.transitions ?? new Map()) {
    if (event.startsWith('xstate.')) continue
    for (const transition of transitions) lines.push(transitionLine(id, event, transition))
  }
  for (const transition of node.always ?? []) lines.push(transitionLine(id, null, transition))
  if (node.type === 'final') lines.push(`${id} --> [*]`)
  for (const child of Object.values(node.states ?? {})) collect(child, lines)
}

/**
 * The Mermaid state diagram of a machine.
 * @param {import('xstate').AnyStateMachine} machine
 * @returns {string} Mermaid `stateDiagram-v2` text, ending with a newline
 */
export function statechartToMermaid(machine) {
  const root = machine.root
  const lines = ['stateDiagram-v2']
  lines.push(`  [*] --> ${idOf(root.initial.target[0])}`)
  const body = []
  for (const child of Object.values(root.states)) declare(child, body, '')
  const transitions = []
  for (const child of Object.values(root.states)) collect(child, transitions)
  for (const line of [...body, ...transitions]) lines.push(`  ${line}`)
  return `${lines.join('\n')}\n`
}

/**
 * Counts the states (history pseudo-states included) and transitions of a machine.
 * @param {import('xstate').AnyStateMachine} machine
 * @returns {{ states: number, transitions: number }}
 */
export function statechartStats(machine) {
  let states = 0
  let transitions = 0
  const walk = (node) => {
    for (const child of Object.values(node.states ?? {})) {
      states += 1
      for (const [event, list] of child.transitions ?? new Map()) if (!event.startsWith('xstate.')) transitions += list.length
      transitions += (child.always ?? []).length
      walk(child)
    }
  }
  walk(machine.root)
  return { states, transitions }
}

/**
 * Every transition of a machine as its diagram line (`source --> target : EVENT [guard] / action`),
 * in definition order: the identity the transition-coverage tests use. Final-state markers are
 * not transitions and are left out.
 * @param {import('xstate').AnyStateMachine} machine
 * @returns {string[]}
 */
export function transitionKeys(machine) {
  const keys = []
  const walk = (node) => {
    for (const child of Object.values(node.states ?? {})) {
      const id = idOf(child)
      for (const [event, list] of child.transitions ?? new Map()) {
        if (event.startsWith('xstate.')) continue
        for (const transition of list) keys.push(transitionLine(id, event, transition))
      }
      for (const transition of child.always ?? []) keys.push(transitionLine(id, null, transition))
      walk(child)
    }
  }
  walk(machine.root)
  return keys
}

/**
 * The diagram line of one transition definition as XState reports it while running (an
 * inspection `@xstate.microstep` event's `_transitions`): the same text as {@link transitionKeys}.
 * @param {any} transition
 * @returns {string}
 */
export function transitionKeyOf(transition) {
  const event = transition.eventType === '' ? null : transition.eventType
  return transitionLine(idOf(transition.source), event, transition)
}
