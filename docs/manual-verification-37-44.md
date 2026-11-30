# Manual verification of MoT prompts 37–44

**Tester:** Basil
**Date:** 2026-11-27
**Branch:** `feat/mvc-scoring` (tags `inc-37-green` … `inc-44-green`)
**TRACKING update:** commit `fb33181` ("docs(tracking): manual verification of 37–44 by Basil")

## How this was done

- The code for prompts 37–44 was written by a Claude agent. Its own checks were recorded in TRACKING as "verified by Claude".
- After that, Basil ran each prompt's checks himself on his own machine, in his own terminal (Pop!_OS, Node 24.15.0 via nvm, pnpm through corepack).
- For each prompt, the steps were:
  1. Check out that prompt's tag.
  2. Run the full check: `pnpm typecheck`, `pnpm lint`, `pnpm test`. The test script also runs `check:classes`.
  3. Run the golden master and the prompt's own test file.
  4. Compare the results with the Verification Protocol boxes in `prompts/NN-*.md`.
- Each command reset the UML diagram before switching tags, because `typecheck` rewrites `docs/uml-class-diagram.md`.
- Claude compiled this document from the output of Basil's runs; the times are the `Start at` lines vitest printed. Basil ran 40–44 a second time (14:31–14:33) and got identical results.

The command pattern, with `NN` and the test file changed per prompt:

```bash
git checkout -- docs/uml-class-diagram.md && git checkout inc-NN-green \
  && pnpm typecheck && pnpm lint && pnpm test \
  && pnpm vitest run <the prompt's own test file>
```

## Results

| # | Prompt | Commit | typecheck | lint | Tests (files) | Golden master | Classes | Own test file | Test run started |
|---|---|---|---|---|---|---|---|---|---|
| 37 | Objective interface, PublicObjective | `27fea01` | 0 | 0/0 | 791/791 (42) | 3/3 ✓ (156) | 22 | objectives + scoreCalculator 21/21 | 13:54:41 |
| 38 | PublicObjective tests | `0c8b338` | 0 | 0/0 | 854/854 (43) | 3/3 ✓ | 22 | PublicObjective.test.ts 63/63 | 13:57:11 |
| 39 | PrivateObjective, objective deal | `f54eb89` | 0 | 0/0 | 854/854 (43) | ✓ (in game.test.ts 22/22) | 23 | objectives + game 28/28 | 13:59:13 |
| 40 | PrivateObjective and deal tests | `d25a51d` | 0 | 0/0 | 955/955 (44) | ✓ (in full run) | 23 | PrivateObjective.test.ts 101/101 | 14:02:15 |
| 41 | ScoreReport | `63b4e13` | 0 | 0/0 | 955/955 (44) | ✓ (game.test.ts 22/22) | 24 | scoreCalculator + game 37/37 | 14:02:54 |
| 42 | ScoreReport tests | `95d2561` | 0 | 0/0 | 978/978 (45) | ✓ (in full run) | 24 | ScoreReport.test.ts 23/23 | 14:08:01 |
| 43 | ScoreCalculator | `14258aa` | 0 | 0/0 | 978/978 (45) | ✓ (game.test.ts 22/22) | 24 | scoreCalculator + game 37/37 | 14:08:11 |
| 44 | ScoreCalculator tests | `2ebfe79` | 0 | 0/0 | 1011/1011 (46) | ✓ (in full run) | 24 | ScoreCalculator.test.ts 33/33 | 14:08:21 |

After merging main, on `feat/mvc-scoring` at `34d3abd`, the full check gave:

- 1020/1020 tests in 47 files;
- 0 import-rule violations;
- 24 classes.

The run started at 14:34:00.

## Protocol boxes, prompt by prompt

### 37

- [x] Typecheck, lint, tests and class check are green.
- [x] `PublicObjective.ALL` ids match the old `ALL_PUBLIC_OBJECTIVES`:
  - Old list: `git show 27fea01^:src/engine/objectives.ts`.
  - New list: grepped from `src/model/PublicObjective.ts`.
  - Both lists, in this order: odd-values, even-values, row-color-variety, column-color-variety, row-value-variety, column-value-variety, diagonal-color-variety, balanced-palette.
- [x] Golden report lines unchanged (column-color-variety 10, row-value-variety 4, even-values 7). The golden-master test "produces the exact recorded final score report" passed.

### 38

- [x] There are 14 ported cases: 12 family cases (V1–V2, L1–L5, D1–D3, Q1–Q2) and 2 catalogue cases (A1, A2).
- [x] At least 18 tests: 63, 100 % pass.
- [ ] Criterion comment present; no control flow in tests (by eye).
- [x] Golden master passes; check:classes 22 (≥ 22); lint 0/0.

### 39

- [x] Golden master passes, including the seed-3 deal and the patron-blue private line worth 9.
- [x] check:classes 23 (≥ 23), with `PrivateObjective` listed; lint 0/0.

### 40

- [x] There are 5 ported reference cases: S3, A1, D1, D2 (run over 50 seeds) and D3.
- [x] At least 12 tests: 101, 100 % pass.
- [x] D4: the seed-3 game's golden deal matches.
- [ ] Criterion comment present; no control flow in tests (by eye).

### 41

- [x] Typecheck and lint 0/0; tests green; check:classes 24, with `ScoreReport` listed; golden master passes.

### 42

- [x] At least 11 tests: 23, 100 % pass.
- [x] T2 (110) and G1/G2 (186) match the reference suites.
- [x] Golden master passes; check:classes 24; lint 0/0.
- [ ] Criterion comment present (by eye).

### 43

- [x] Golden report: lines 10, 4, 7, 9; beam 156; total 186; tier gold. The golden master passed.
- [x] `tierFor` boundaries 39 none, 40 bronze, 64 bronze, 65 silver, 89 silver, 90 gold. These are covered by prompt 44's tests, which passed.
- [x] `ScoreCalculator` is now in `src/model/`; check:classes 24.

### 44

- [x] 8 boundary rows: `tierFor` at 0, 39, 40, 64, 65, 89, 90 and 500. There are 25 other tests, so the "≥ 9 other" box passes.
- [x] Every tier boundary has a test on both sides (39/40, 64/65, 89/90).
- [ ] Criterion comment present; no control flow in tests (by eye).

## Not done in this pass

- **The by-eye checks marked [ ] above.**
- **Mutation checks.** Basil did not run his own. Darren did a mutation spot-check of 37–44 after the merge (see TRACKING's notes):
  - He changed the tier boundary, the report total, the private colour and Odd Values.
  - All four changes were caught.

## Screenshots

See `docs/manual-verification-37-44/` (screenshots added by Basil).
