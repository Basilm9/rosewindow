# Rose Window class structure

The assignment requires at least **15 distinct classes**. After the push-MVC migration (MoT prompts
01–59) the game has **36 concrete production classes** in four packages. Interfaces, type aliases,
React function components and test fixtures do not count. `pnpm check:classes` prints the inventory
with source locations (it parses `src/` with the TypeScript compiler API and requires at least 15
unique exported, named, concrete class declarations), and `pnpm test` runs it before Vitest.

The [UML class diagram](uml-class-diagram.md) shows each class's fields, operations and
relationships, grouped by package, with the import-rule report. It is generated from the production
TypeScript by `scripts/generate-uml.mjs` after every successful `pnpm typecheck`; run `pnpm uml` for
a standalone refresh. Do not edit the generated diagram by hand.

## Packages

| Package | Folder | May import |
| --- | --- | --- |
| MVC infrastructure | `src/mvc` | nothing |
| Model | `src/model` | `@mvc` only (no React, DOM, storage or XState) |
| Controller | `src/controller` | `@model`, `@mvc`, XState |
| View | `src/view` | `@controller`, `@mvc`, `@util`, model and progression types |
| Progression | `src/progression` | `@model` |
| Utility | `src/util` | `@model` |

Design detail: `ctxt/MVC_RoseWindow.md` (section 4 class list, section 5 import rules, section 6
statecharts).

## Classes

**Model (24 classes and 7 events)**

1. `GameConfig` — immutable run settings and the canonical seed. [GameConfig.ts](../src/model/GameConfig.ts)
2. `SeededRandom` — the mulberry32 stream every random choice draws from. [SeededRandom.ts](../src/model/SeededRandom.ts)
3. `Die` — immutable color and value. [Die.ts](../src/model/Die.ts)
4. `Direction` — the four compass directions and their turns. [Direction.ts](../src/model/Direction.ts)
5. `OpenConstraint`, 6. `ColorConstraint`, 7. `ValueConstraint` — the printed demands of a pane. [CellConstraint.ts](../src/model/CellConstraint.ts)
8. `WindowPattern` — a window's printed demands and the pattern catalogue. [WindowPattern.ts](../src/model/WindowPattern.ts)
9. `WindowCell` — one pane: its demand and its die. [WindowCell.ts](../src/model/WindowCell.ts)
10. `GlassWindow` — the 4×4 board and its occupancy queries. [GlassWindow.ts](../src/model/GlassWindow.ts)
11. `DiceBag` — builds, shuffles, draws and takes back the run's dice. [DiceBag.ts](../src/model/DiceBag.ts)
12. `DraftPool` — the visible dice. [DraftPool.ts](../src/model/DraftPool.ts)
13. `PlacementValidator` — the placement laws in their fixed order. [PlacementValidator.ts](../src/model/PlacementValidator.ts)
14. `EntryPoint` — where the beam enters each round. [EntryPoint.ts](../src/model/EntryPoint.ts)
15. `BeamSegment`, 16. `BeamPath` — one step of a traced beam, and the whole trace. [BeamSegment.ts](../src/model/BeamSegment.ts), [BeamPath.ts](../src/model/BeamPath.ts)
17. `BeamTracer` — traces and scores the beam (score before bend, V−1 lockout, cap, cycle guard). [BeamTracer.ts](../src/model/BeamTracer.ts)
18. `PublicObjective`, 19. `PrivateObjective` — the dealt goals. [PublicObjective.ts](../src/model/PublicObjective.ts), [PrivateObjective.ts](../src/model/PrivateObjective.ts)
20. `ScoreReport` — the itemized final score and tier. [ScoreReport.ts](../src/model/ScoreReport.ts)
21. `ScoreCalculator` — builds the report from the window, objectives and beam total. [ScoreCalculator.ts](../src/model/ScoreCalculator.ts)
22. `GameError`, 23. `PlacementError` — machine-readable rule violations. [GameError.ts](../src/model/GameError.ts)
24. `Game` — the model facade: owns the run's state and publishes events (`extends AbstractModel<GameEvent>`). [Game.ts](../src/model/Game.ts)
- Events: `DiePlacedEvent`, `PlacementRejectedEvent`, `DraftPoolRefreshedEvent`, `BeamTracedEvent`, `RoundScoredEvent`, `RoundForfeitedEvent`, `GameOverEvent`. [events.ts](../src/model/events.ts)

**Controller (2 classes)**

25. `GameController` — owns the game statechart; turns gestures into model calls; reports refusals to the view. [GameController.ts](../src/controller/GameController.ts), statechart [gameStatechart.ts](../src/controller/gameStatechart.ts)
26. `BeamAnimationController` — owns the beam statechart and paces each beam's playback. [BeamAnimationController.ts](../src/controller/BeamAnimationController.ts), statechart [beamStatechart.ts](../src/controller/beamStatechart.ts)

**Progression (3 classes)**

27. `RunRecorder` — records admitted actions and restores a run by replaying them. [RunRecorder.ts](../src/progression/RunRecorder.ts)
28. `PlayerProfile` — the immutable profile and its reward rules. [PlayerProfile.ts](../src/progression/PlayerProfile.ts)
29. `ChallengeCodec` — friend-challenge codes and the daily window. [ChallengeCodec.ts](../src/progression/ChallengeCodec.ts)

The MVC infrastructure (`ModelEvent`, `AbstractModel`, `AbstractController`) is abstract or a base
class and is listed in the UML diagram; `sfx` and the auto-player in `src/util` are modules, not
classes.

## Golden master

Seed **3**, pattern **novice-rose**, max-flex auto-player: round scores **5, 5, 31, 16, 2, 7, 53,
37**, beam total **156**, final report 186 gold. Every increment keeps it.
