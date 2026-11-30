# Rose Window — Agent Instructions

Single-player stained-glass puzzle game: draft seeded dice, place them into a 4x4 window under color/value adjacency laws, then a light beam refracts through the placed dice and scores its path. Full ruleset: see `docs/build-plan.md` and the original pitch (§5 beam rules are law — do not reinterpret them).

## Stack

Vite + React 19 + TypeScript (strict) + Tailwind CSS v4 + XState v5. Vitest for unit tests, Playwright for e2e. Node >= 22, pnpm.

## Commands

| Command              | Purpose                                                                     |
| -------------------- | --------------------------------------------------------------------------- |
| `pnpm typecheck`     | TypeScript check + regenerate UML — run after every change                  |
| `pnpm lint`          | ESLint                                                                      |
| `pnpm check:classes` | Verify the assignment's 15-class minimum; list classes and source locations |
| `pnpm uml`           | Regenerate `docs/uml-class-diagram.md` from production TypeScript           |
| `pnpm test`          | Class-count check + Vitest, single run                                      |
| `pnpm dev`           | Vite dev server on `localhost:5173`                                         |
| `pnpm e2e`           | Playwright e2e (starts dev server itself)                                   |
| `pnpm build`         | typecheck + regenerate UML + production build                               |
| `pnpm format`        | Prettier write                                                              |

**Definition of done for any change:** `pnpm typecheck && pnpm lint && pnpm test` green; UI changes additionally verified visually (see Verification protocol).

## Architecture rules

- Push MVC (`ctxt/MVC_RoseWindow.md`): `src/model/` is **pure TypeScript** — zero React, zero DOM, zero storage, zero XState. All game rules live here, and `Game` publishes semantic events to registered listeners.
- `src/controller/` owns the two XState statecharts (`gameStatechart`, `beamStatechart`) through `GameController` and `BeamAnimationController`; guards only query the model. `snapshot.can()` is the phase-enforcement mechanism — no ad-hoc boolean flags.
- `src/view/` is dumb: it renders state from `GameController` and `useModelEvents` and sends gestures to the controllers. **No game rule is ever evaluated in the view.** `src/progression/` (records, profile, challenges) never changes rules or scores; `src/util/` holds `sfx` and the auto-player. The import rules (section 5) are enforced by ESLint and the UML generator.
- All randomness goes through the injected seeded RNG (`src/model/SeededRandom.ts`). Never call `Math.random()`.
- Beam behavior constants (turn colors, lockout formula `V-1`, multiplier cap 5) live in a single `GameConfig`-style constants module — tunable data, not scattered literals.
- Assignment requirement: maintain at least **15 distinct concrete production classes**. Interfaces, type aliases, React function components, and test helpers do not count. `pnpm check:classes` enforces this through the TypeScript compiler API; see `docs/class-structure.md` for the inventory.
- Every exported model, controller and progression declaration carries TSDoc (course documentation milestone); ambiguity resolutions (e.g., multiplier timing, cycle-guard semantics) are documented at the function that implements them.

## Verification protocol (UI changes)

This project uses **Playwright MCP** (configured in `.mcp.json`). For any visual change:

1. Start `pnpm dev`.
2. `browser_navigate` to `localhost:5173` (use `?seed=<n>` once seeded mode exists — every visual state must be reproducible).
3. Read `browser_snapshot` (a11y tree) to confirm semantic state.
4. `browser_take_screenshot` to confirm visual state.
5. Fix and repeat until correct. A UI change is not "done" until a screenshot has been reviewed.

Markup rules that make this possible:

- ARIA-first: board is `role="grid"`, cells are `role="gridcell"` with `aria-label="row R, column C, <die description>"`, draft dice are labeled buttons.
- `data-testid` on every interactive element (`cell-r{r}c{c}`, `draft-die-{i}`, `beam-layer`).

## Testing conventions

- Engine code is **test-first**: write the failing Vitest case, then implement.
- Golden-master tests: fixed seed + scripted draft/place sequence must produce an exact score. Any intentional rule/scoring change updates the golden values explicitly in the PR summary.
- One test per error reason in placement validation (there are 8 — see pitch §9).
- Beam tests assert the path cell-by-cell: value-6 lockout, multiplier cap, cycle guard, immediate exit are all mandatory cases.

## Git

- Conventional commits, concise: `feat(engine): ...`, `fix(view): ...`, `test(beam): ...`, `docs: ...`.
- Never commit secrets; never force-push `main`.
