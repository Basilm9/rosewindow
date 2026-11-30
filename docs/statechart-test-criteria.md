# Statechart test criteria

Rose Window has two statecharts, both written in XState v5 and drawn in [statecharts.md](statecharts.md):

| Statechart | Code | Owner | States | Transitions |
|---|---|---|---|---|
| Game | [`gameStatechart.ts`](../src/controller/gameStatechart.ts) | `GameController` | 11: `setup`, `round` (with `draft`, `place`, `forfeit`, `illuminate`, `announceNext`, deep history `H*`), `paused`, `finalScoring`, `gameOver` | 26 |
| Beam | [`beamStatechart.ts`](../src/controller/beamStatechart.ts) | `BeamAnimationController` | 4: `traveling`, `refracting`, `lockedStraight`, `terminated` | 10 |

Five criteria test them. Two are **measured** by the build rather than claimed: S2 is computed while the tests run, and S3 is a literal table checked on every run. They run with `pnpm test`, so `pnpm test` fails if a criterion stops being met.

| ID | Criterion | What it requires | Met by | Result |
|---|---|---|---|---|
| S1 | **All states** | Every state of each chart is entered at least once. | S2: every state is the target of a taken transition (`setup` is the initial state). | 11/11 and 4/4 |
| S2 | **All transitions** | Every transition in the machine definitions is taken at least once. This includes each guard's fallback branch and the transitions that fire with no event (boot, forfeit, beam gate, final scoring, reduced motion). | The `C1` test at the end of [`GameController.test.ts`](../tests/controller/GameController.test.ts) and [`BeamAnimationController.test.ts`](../tests/controller/BeamAnimationController.test.ts). It fails, naming the transition, when any is missing. | 26/26 and 10/10, measured |
| S3 | **State × event pairs** (sneak paths) | For every stable state and every event the chart defines, the state accepts exactly the events the diagram gives it. A player action the state refuses changes nothing. | [`statechartEvents.test.ts`](../tests/controller/statechartEvents.test.ts): 60 game pairs (6 states × 10 events), 8 beam pairs (4 × 2), and 23 refused player actions sent through `dispatch` with the model compared before and after. | 91/91 |
| S4 | **History** | Pausing from each in-round substate and resuming returns to that same substate (deep history), and nothing can be played while paused. | `T23`, `T24`, `T27` (from `draft`, `place` and `illuminate`) and the paused refusal table in `GameController.test.ts`; S3's `paused` row. | 3/3 substates |
| S5 | **Controller branches** | Every branch of the code around the charts is taken: each error kind the game controller can report, and each pacing branch of the beam controller (`play`, `advance`, `pause`, `resume`, `dispose`, `recover`, reduced motion). | `E1`–`E7` in `GameController.test.ts`; `P1`–`P9` in `BeamAnimationController.test.ts`. | all pass |

## How S2 is measured

[`tests/controller/transitionCoverage.ts`](../tests/controller/transitionCoverage.ts) mocks `xstate` in the two controller test files. Every actor they create, directly or inside a controller, gets XState's inspector. Each `@xstate.microstep` lists the transition definitions it took. Each one is recorded by the same text the diagram uses for it (`transitionKeyOf` in [`statechartToMermaid.mjs`](../scripts/lib/statechartToMermaid.mjs)), so the list of transitions can't drift from the diagrams. The last test in each file compares the recorded set with every transition of the machine definition (`transitionKeys`). No production code is changed for it.

Measuring found one gap that the tests' names had hidden. `T9` was named "draft → forfeit → illuminate", but it takes `place → forfeit`. XState checks a state's no-event transitions before an event raised in the same step, so the deadlock is noticed while still in `place`. `draft → forfeit` happens only when a run enters `draft` already deadlocked. `T9` was renamed to what it tests, and `T9b` (a restored deadlocked run with nothing in hand) now takes `draft → forfeit`.

## Game statechart: transition → test

| Transition (as in the diagram) | Test |
|---|---|
| `setup --> round : CHOOSE_PATTERN [patternOffered] / choosePattern` | T1 |
| `setup --> setup : CHOOSE_PATTERN / assign` (pattern not offered) | T2 |
| `setup --> finalScoring : [isGameOver]` | T3 |
| `setup --> round_place : [isHoldingDie]` | T4 |
| `setup --> round : [gameAlreadyInRound]` | T5 |
| `round --> paused : PAUSE / clearFeedback` | T23 (from draft, place, illuminate) |
| `round_draft --> round_draft : REFRESH_DRAFT [refreshAvailable] / refreshDraft` | T8 |
| `round_draft --> round_place : SELECT_DIE [selectLegal] / selectDie` | T6 |
| `round_draft --> round_draft : SELECT_DIE / assign` (die not in the pool) | T7 |
| `round_draft --> round_forfeit : [noLegalMoves]` | T9b |
| `round_place --> round_draft : REFRESH_DRAFT [refreshAvailable] / refreshDraft` | T16 |
| `round_place --> round_draft : CANCEL_SELECTION [isHoldingDie] / cancelSelection` | T15 |
| `round_place --> round_place : PLACE_DIE [placementLegal] / performPlacement` | T10, T11 |
| `round_place --> round_place : PLACE_DIE / assign` (placement refused) | T12 |
| `round_place --> round_place : SELECT_DIE [selectLegal] / selectDie` | T13 |
| `round_place --> round_place : SELECT_DIE / assign` (die not in the pool) | T14 |
| `round_place --> round_draft : DIE_PLACED` | T10 |
| `round_place --> round_illuminate : ROUND_COMPLETED` | T11 |
| `round_place --> round_forfeit : [noLegalMoves]` | T9, T17 |
| `round_forfeit --> round_illuminate` | T9, T9b, T18 |
| `round_illuminate --> round_announceNext : BEAM_ANIMATION_DONE / clearFeedback` | T19 |
| `round_illuminate --> round_announceNext : [skipAnimations]` | T20 |
| `round_announceNext --> finalScoring : [isGameOver]` | T21 |
| `round_announceNext --> round_draft` | T22 |
| `paused --> round_hist : RESUME / clearFeedback` | T24 |
| `finalScoring --> gameOver` | T25 |

## Beam statechart: transition → test

| Transition | Test |
|---|---|
| `traveling --> terminated : ADVANCE [pathExhausted]` | B1 |
| `traveling --> refracting : ADVANCE [nextBends] / applyBend` | B2 |
| `traveling --> lockedStraight : ADVANCE [nextLocked] / applyLocked` | B3 |
| `traveling --> traveling : ADVANCE / advanceStraight` | B4 |
| `refracting --> traveling : ADVANCE` | B5 |
| `lockedStraight --> traveling : ADVANCE` | B6 |
| `traveling --> terminated : SKIP / completeAll` | B7 (from traveling) |
| `refracting --> terminated : SKIP / completeAll` | B7 (from refracting) |
| `lockedStraight --> terminated : SKIP / completeAll` | B7 (from lockedStraight) |
| `traveling --> terminated : [reducedMotion] / completeAll` | B8 |

## The state × event tables (S3)

Accepted = `can(event)` is true in that state. Read off [statecharts.md](statecharts.md).

| Game state | CHOOSE_PATTERN | SELECT_DIE | PLACE_DIE | CANCEL_SELECTION | REFRESH_DRAFT | PAUSE | RESUME | BEAM_ANIMATION_DONE | DIE_PLACED | ROUND_COMPLETED |
|---|---|---|---|---|---|---|---|---|---|---|
| setup | ✓ | | | | | | | | | |
| draft | | ✓ | | | ✓ | ✓ | | | | |
| place | | ✓ | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ |
| illuminate | | | | | | ✓ | | ✓ | | |
| paused | | | | | | | ✓ | | | |
| gameOver | | | | | | | | | | |

`place` accepts `DIE_PLACED` and `ROUND_COMPLETED` because the statechart raises them itself after a placement. They are not player actions: `GameController.dispatch` takes only the five player actions (`GameAction`), so a view cannot send them. The table pins down that design.

| Beam state | ADVANCE | SKIP |
|---|---|---|
| traveling | ✓ | ✓ |
| refracting | ✓ | ✓ |
| lockedStraight | ✓ | ✓ |
| terminated | | |

## Checking the criteria

```bash
pnpm vitest run tests/controller   # S1–S5: GameController, BeamAnimationController, statechartEvents
pnpm test                           # the whole suite, including the above
```

Each criterion was also run against a deliberately broken build. With `REFRESH_DRAFT` removed from `draft`, five tests fail, S3's `draft accepts REFRESH_DRAFT` among them. Before T9b existed, S2's `C1` failed, naming `round_draft --> round_forfeit : [noLegalMoves]`.
