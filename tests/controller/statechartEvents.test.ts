/**
 * The state × event tables of both statecharts (docs/statechart-test-criteria.md, criterion S3).
 *
 * Test-design criterion: **state/event-pair coverage** (sneak paths). For every stable state of a
 * statechart and every event the chart defines, the test asserts whether the state accepts the
 * event (`can`), so an event a state should refuse is never silently taken, and an event it should
 * take is never lost. For the game statechart, every player action a state refuses is also sent
 * through the controller: it must be refused (`false`) and leave the model unchanged.
 * Expected values are literal tables read off docs/statecharts.md; rows use `it.each`; the loops
 * that step a beam into a state live in a helper outside the tests.
 */
import { describe, expect, it } from 'vitest'
import { createActor } from 'xstate'
import { BeamTracer, Direction, EntryPoint, Game } from '@model'
import type { BeamPath, DieGrid } from '@model'
import { beamStatechart } from '@controller/beamStatechart'
import type { GameAction } from '@controller/GameController'
import type { GameStatechartEvent } from '@controller/gameStatechart'
import { bestPair } from '../helpers/autoPlayer'
import { parseGrid } from '../helpers/board'
import { PATTERN, SEED, finishedGame, makeController, reach, wrap } from './fixtures'
import type { PauseFrom } from './fixtures'

/** The stable states of the game statechart a player can be in. */
type GameState = 'setup' | 'draft' | 'place' | 'illuminate' | 'paused' | 'gameOver'

/** A controller (animation gate on) brought to one stable state. */
function gameIn(state: GameState) {
  if (state === 'setup') return makeController(SEED, false)
  if (state === 'gameOver') return wrap(finishedGame(), false)
  if (state === 'paused') {
    const made = reach('round.draft')
    made.controller.pause()
    return made
  }
  return reach(`round.${state}` as PauseFrom)
}

/** Every event of the game statechart, with a payload the state could act on. */
function gameEvent(type: GameStatechartEvent['type'], game: Game): GameStatechartEvent {
  const move = game.window === null ? null : bestPair(game)
  const die = game.hand ?? game.draftPool.dice[0] ?? { color: 'red', value: 1 }
  switch (type) {
    case 'CHOOSE_PATTERN':
      return { type, id: PATTERN }
    case 'SELECT_DIE':
      return { type, die: { color: die.color, value: die.value } }
    case 'PLACE_DIE':
      return { type, position: move?.target ?? { row: 0, col: 0 } }
    default:
      return { type } as GameStatechartEvent
  }
}

/** What a refused action must not change. */
function modelState(game: Game) {
  return {
    phase: game.phase,
    round: game.round,
    hand: game.hand === null ? null : `${game.hand.color} ${game.hand.value}`,
    pool: game.draftPool.dice.map((die) => `${die.color} ${die.value}`),
    window: game.window?.dice.flat().map((die) => (die === null ? '.' : `${die.color} ${die.value}`)) ?? null,
    refreshes: game.refreshesRemaining,
    total: game.totalScore,
  }
}

/** Accepted (1) or refused (0), per state, in the column order of `GAME_EVENTS`. */
const GAME_EVENTS = [
  'CHOOSE_PATTERN',
  'SELECT_DIE',
  'PLACE_DIE',
  'CANCEL_SELECTION',
  'REFRESH_DRAFT',
  'PAUSE',
  'RESUME',
  'BEAM_ANIMATION_DONE',
  'DIE_PLACED',
  'ROUND_COMPLETED',
] as const
const GAME_TABLE: Record<GameState, readonly (0 | 1)[]> = {
  setup: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  draft: [0, 1, 0, 0, 1, 1, 0, 0, 0, 0],
  place: [0, 1, 1, 1, 1, 1, 0, 0, 1, 1],
  illuminate: [0, 0, 0, 0, 0, 1, 0, 1, 0, 0],
  paused: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  gameOver: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
}
const GAME_ROWS = (Object.keys(GAME_TABLE) as GameState[]).flatMap((state) =>
  GAME_EVENTS.map((event, i) => [state, event, GAME_TABLE[state][i] === 1] as const),
)

/** The player actions `dispatch` takes; `DIE_PLACED` and `ROUND_COMPLETED` are not among them. */
const ACTIONS = ['CHOOSE_PATTERN', 'SELECT_DIE', 'PLACE_DIE', 'CANCEL_SELECTION', 'REFRESH_DRAFT'] as const
const REFUSED_ACTIONS = GAME_ROWS.filter(
  ([, event, accepted]) => !accepted && (ACTIONS as readonly string[]).includes(event),
)

describe('game statechart — state × event table (S3)', () => {
  it.each(GAME_ROWS)('%s accepts %s: %s', (state, event, accepted) => {
    const { controller, game } = gameIn(state)
    expect(controller.can(gameEvent(event, game))).toBe(accepted)
  })

  it.each(REFUSED_ACTIONS)('%s refuses the player action %s and the model is unchanged', (state, event) => {
    const { controller, game } = gameIn(state)
    const path = controller.statePath
    const before = modelState(game)
    expect(controller.dispatch(gameEvent(event, game) as GameAction)).toBe(false)
    expect(modelState(game)).toEqual(before)
    expect(controller.statePath).toBe(path)
  })

  it('the internal events DIE_PLACED and ROUND_COMPLETED are not player actions', () => {
    expect(ACTIONS).toEqual(['CHOOSE_PATTERN', 'SELECT_DIE', 'PLACE_DIE', 'CANCEL_SELECTION', 'REFRESH_DRAFT'])
  })
})

/** The beam states with a step count that reaches each from the start of `LOCK`. */
type BeamState = 'traveling' | 'refracting' | 'lockedStraight' | 'terminated'

/** R6 bends at (0,1); Y3 at (1,1) is then struck under the V − 1 lockout. */
const LOCK: BeamPath = new BeamTracer(5).trace(
  parseGrid(['.. R6 .. ..', '.. Y3 .. ..', '.. .. .. ..', '.. .. .. ..']) as unknown as DieGrid,
  new EntryPoint({ row: 0, col: 0 }, Direction.EAST),
)

/** A beam actor on `LOCK`, advanced until it is in `state`. */
function beamIn(state: BeamState) {
  const actor = createActor(beamStatechart, { input: { path: LOCK, multiplierCap: 5 } }).start()
  let guard = 0
  while (actor.getSnapshot().value !== state && guard++ < 20) actor.send({ type: 'ADVANCE' })
  return actor
}

const BEAM_TABLE: Record<BeamState, readonly [advance: boolean, skip: boolean]> = {
  traveling: [true, true],
  refracting: [true, true],
  lockedStraight: [true, true],
  terminated: [false, false],
}

describe('beam statechart — state × event table (S3)', () => {
  it.each(Object.entries(BEAM_TABLE) as [BeamState, readonly [boolean, boolean]][])(
    '%s accepts ADVANCE and SKIP: %j',
    (state, [advance, skip]) => {
      const snapshot = beamIn(state).getSnapshot()
      expect(snapshot.value).toBe(state)
      expect([snapshot.can({ type: 'ADVANCE' }), snapshot.can({ type: 'SKIP' })]).toEqual([advance, skip])
    },
  )
})
