# Controllers and statecharts

_Draft for the system description document. Diagrams: [statecharts.md](../statecharts.md) and the [controller package's class diagram](../uml/controller.md). Tests: [statechart test criteria](../statechart-test-criteria.md)._

## Role in the architecture

The controller package (`src/controller`) sits between the views and the model:

- **Views send it gestures.** A view never changes the model; it asks a controller to act.
- **Views read the model only through it.** A read-only face of the model (`GameReadModel`), the statechart snapshot, and model events delivered by `useModelEvents`.

The package may import only the model, the MVC base classes and XState; it never imports React (MVC_RoseWindow.md section 5, checked by the import-rule report on every `pnpm typecheck`). It has two classes. Each owns one statechart written in XState v5:

| Class | Owns | Responsibility |
|---|---|---|
| `GameController` | the game statechart | Turns each player gesture into one statechart event, refuses what the current state does not allow, and reports refusals to the view as feedback |
| `BeamAnimationController` | one beam statechart per traced beam | Paces the beam's playback step by step, and tells the game statechart when the animation is done |

Both extend `AbstractController<Game>` from the MVC package, which holds the model and the attached view.

## GameController

**One gateway for every gesture.** The view calls one method per gesture: `choosePattern`, `selectDie`, `placeDie`, `cancelSelection`, `recast`, `pause`, `resume`, or the generic `dispatch`. Each becomes one statechart event. The controller sends an event only if the current snapshot accepts it (`can(event)`). Otherwise it refuses at once, returns `false` and leaves the model untouched (NFR-2.3, NFR-6.5).

**Errors become feedback, not crashes.** The model reports a broken rule by throwing a `GameError`, for example a placement law with the offending cell. XState v5 does not rethrow an error raised inside an action; it stops the actor with status `error`. The controller detects that, rebuilds the actor from the model so the game carries on, and shows the error to the view as non-blocking feedback. Any other exception is a programming fault and is rethrown.

**What the view reads:**

- `statePath`: the current state, e.g. `round.place`.
- `viewPath`: the state to draw. While paused this is the state the game was paused from, so the board stays as it was under the pause menu.
- `game`: the read-only model.
- `legalPreview()`: for each empty pane, whether the held die may go there and, if not, which law forbids it. This drives the glowing panes and the red outline of an offending neighbour.
- `objectiveLines()`: each objective's points so far, through the same `ScoreCalculator` the final report uses.

**Recording the run.** Each player action that took effect is passed to an `onAction` callback. The progression package's `RunRecorder` uses it to save the run, so a reload can replay it.

**Lifecycle.** `start` and `stop` let the controller survive React 19 StrictMode, which mounts components twice. `stop` keeps the actor's persisted snapshot, and the next `start` restores it. A stopped XState actor cannot be restarted.

## The game statechart

`setup → round → finalScoring → gameOver`, with `paused` beside `round` (diagram in [statecharts.md](../statecharts.md); 11 states, 26 transitions).

| State | Meaning | Left by |
|---|---|---|
| `setup` | Choosing one of the two offered windows. Also the boot state: a restored run goes straight to the state its model is in (round, die in hand, or game over). | `CHOOSE_PATTERN` for an offered pattern; the boot checks |
| `round.draft` | No die in hand. | `SELECT_DIE`; `REFRESH_DRAFT` (the once-per-run recast) re-enters `draft`; no legal move → `forfeit` |
| `round.place` | A die in hand; the board shows where it may go. | `PLACE_DIE` (legal: back to `draft`, or `illuminate` after the round's last placement); `SELECT_DIE` swaps the held die; `CANCEL_SELECTION`; `REFRESH_DRAFT`; no legal move → `forfeit` |
| `round.forfeit` | No die in the draft or hand fits anywhere: the model forfeits the round (entry action). | at once → `illuminate` (the beam still scores) |
| `round.illuminate` | The beam is being drawn; nothing can be placed. | `BEAM_ANIMATION_DONE` from the beam controller, or at once when animations are skipped |
| `round.announceNext` | The round is scored and the next entry is announced. | `finalScoring` after round 8, otherwise `draft` |
| `paused` | Entered by `PAUSE` from any substate of `round`. Every game action is refused. | `RESUME` returns through deep history (`H*`) to the exact substate left |
| `finalScoring` | The report is stored (entry action). | at once → `gameOver` (final) |

Every guarded player event has a fallback branch. When the guard fails, for example a die not in the pool or an illegal placement, the state stays the same and only the refusal (`lastError`, `lastRejection`) is recorded for the view. That is why some states point at themselves in the diagram.

`DIE_PLACED` and `ROUND_COMPLETED` are raised by the statechart itself after a legal placement. `dispatch` accepts only the five player actions, so a view cannot send them.

## BeamAnimationController

**Listening.** It listens to the model, and for each `BeamTracedEvent` it starts a beam statechart on the traced path.

**Pacing.** It plays one step every `STEP_MS` (400 ms). After the last step it waits `TAIL_MS` (450 ms), then calls `onFinished`, which is wired to `GameController.beamAnimationDone()` and releases the `illuminate` gate.

**What it tells the view.** Playback listeners (`onStart`, `onStep`, `onSettled`) receive each step with the presentation values already worked out:

- the cell;
- the points struck;
- the current multiplier;
- whether the beam bent;
- the running tally.

The view only draws what it is told.

**Edge cases:**

- `pause` and `resume` stop and continue the clock with no step lost or repeated (FR-17.1).
- With reduced motion, the whole path completes at once (NFR-5.6).
- A second beam replaces one still playing.
- `recover` plays the last scored round's beam when that round was scored before anything was listening. A run restored onto a deadlocked draft is forfeited while the game controller is being created; without this, the game would wait in `illuminate` for ever.
- `dispose` leaves no timer running. No timer runs while no beam is playing (NFR-3.4).

**Testing.** Time is injected through a `Scheduler`, so tests drive it with a fake clock.

## The beam statechart

`traveling`, `refracting`, `lockedStraight`, `terminated` (4 states, 10 transitions).

- **Advancing.** Each `ADVANCE` consumes the path's next segment and does one of three things:
  - stays `traveling` on an empty or plain cell;
  - enters `refracting` when a die bends the beam, raising the multiplier up to its cap of 5;
  - enters `lockedStraight` when a die is struck under the V − 1 lockout.
- **Back to traveling.** The next `ADVANCE` returns `refracting` and `lockedStraight` to `traveling`.
- **Terminating.** The machine terminates when the path runs out. `SKIP`, or the reduced-motion input, completes every remaining step at once with the same final result.

## How they are tested

Five criteria are set and checked in [statechart-test-criteria.md](../statechart-test-criteria.md):
- all states;
- all transitions;
- every state × event pair;
- deep history;
- every controller branch.

Transition coverage is measured while the tests run, not claimed. Every actor created in the controller tests reports each transition it takes, and the build fails if any transition of either statechart is never taken. Both are at 100 % (26/26 and 10/10).
