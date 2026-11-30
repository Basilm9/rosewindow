# Manual verification of MoT prompts 49–70

**Tester:** Basil
**Date:** 2026-11-30, 15:02 onwards
**Branch:** `feat/mvc-controllers` (tags `inc-49-green` … `inc-70-green`; 60 and 62 have no tag and were checked at `inc-70-green`)
**Result:** all 22 prompts pass; 89 of 89 verification commands passed.

## How this was done

- The code for prompts 49–70 was written by a Claude agent.
- Basil verified them on his own machine, in his own terminal (Pop!_OS, Node 24 via nvm, pnpm). He ran one command:

  ```bash
  cd ~/dev/rosewindow && docs/verification-49-70/run.sh
  ```

- The script ([`verification-49-70/run.sh`](verification-49-70/run.sh)) handles each prompt in turn:
  1. It checks out the prompt's green tag.
  2. It reads the commands from that prompt's **Verification Protocol** (section 3 of `prompts/NN-*.md`). It skips the `git commit … && git tag` line, because those were already done.
  3. It runs each command, prints it with its output, and marks it PASS or FAIL. A PASS means the command exited 0. The `grep` checks pass only when they find nothing (or a count of 0).
  4. At the end it returns to the branch.
- One substitution: prompt 65's text runs `pnpm exec vite-node`, but vite-node is not a direct dependency. The script runs the same vite-node 3.2.4 that vitest installs.
- Outputs:
  - Full logs: [`verification-49-70/log-NN.txt`](verification-49-70/), the last 25 lines of each command's output.
  - Overview: [`verification-49-70/summary.txt`](verification-49-70/summary.txt).
  - Acceptance results and screenshots: [`acceptance/`](acceptance/results.md).
- Claude wrote the script and compiled this document and the TRACKING rows from those logs. The times are vitest's `Start at` lines.

## Results

| # | Prompt | Tag / commit | Commands | Unit tests | Golden master | e2e | Classes | First test run |
|---|---|---|---|---|---|---|---|---|
| 49 | Game statechart | `inc-49-green` `cd92605` | 5/5 | 1568/1568; gameMachine + runSession 47/47 | ✓ (30) | 23/23 | 31 | 15:02:56 |
| 50 | GameController | `inc-50-green` `eadbfbc` | 4/4 | 1568/1568 | ✓ (30) | 23/23 | 32 | 15:03:53 |
| 51 | GameController tests | `inc-51-green` `64fd9ed` | 3/3 | GameController.test.ts 68/68; full suite ✓ | ✓ (34) | 23/23 | — | 15:04:44 |
| 52 | Beam statechart | `inc-52-green` `4dcd12e` | 3/3 | beamMachine.test.ts 4/4; full suite ✓ | ✓ (34) | 23/23 | — | 15:05:41 |
| 53 | BeamAnimationController | `inc-53-green` `b8b0954` | 5/5 | 1636/1636; no `createActor`/`setInterval` in BeamLayer | ✓ (34) | 23/23 | 33 | 15:06:42 |
| 54 | BeamAnimationController tests | `inc-54-green` `08adb74` | 3/3 | BeamAnimationController.test.ts 25/25; full suite ✓ | ✓ (35) | 23/23 | — | 15:07:33 |
| 55 | RunRecorder | `inc-55-green` `1773271` | 5/5 | runSession + RunRecorder 45/45; no `xstate`/`@controller` import | ✓ (36) | 23/23 | 34 | 15:08:28 |
| 56 | PlayerProfile | `inc-56-green` `0ea7499` | 4/4 | tests/progression 80/80 | ✓ (36) | 23/23 | 35 | 15:09:25 |
| 57 | ChallengeCodec | `inc-57-green` `ef96268` | 5/5 | tests/progression 94/94; no `engine/` import | ✓ (36) | 23/23 | 36 | 15:10:22 |
| 58 | Views through GameController | `inc-58-green` `cfeb74f` | 6/6 | 1708/1708; the three view `grep` counts 0 | ✓ (36) | 31/31 | — | 15:11:23 |
| 59 | Util package, legacy removal | `inc-59-green` `fb0f1ab` | 4/4 | full suite ✓; `ls src` as listed | ✓ (30) | 31/31 | 36 | 15:13:13 |
| 60 | UML generator | `68403a6`, checked at `inc-70-green` | 4/4 | uml.test.ts 3/3; second UML run has no diff; import-rule violations 0 | ✓ (30) | ✓ | — | 15:13:15 |
| 61 | Statechart export | `inc-61-green` `16d5788` | 4/4 | statecharts.test.ts 5/5; second export has no diff | ✓ (30) | ✓ | — | 15:14:14 |
| 62 | Acceptance harness, AT-01 | `50245dd`, checked at `inc-70-green` | 1/1 | full suite ✓ | — | 31/31 + AT-01 1/1 | — | — |
| 63 | AT-02 objectives | `inc-63-green` `a625f32` | 1/1 | — | — | 31/31 + AT-02 Pass | — | — |
| 64 | AT-03 draft, swap, return | `inc-64-green` `6b56a64` | 1/1 | — | — | 31/31 + AT-03 Pass | — | — |
| 65 | AT-04 placement laws | `inc-65-green` `8e24c8e` | 1/1 | seed search found seed 3 / Lancet | — | 31/31 + AT-04 Pass | — | — |
| 66 | AT-05 illuminate | `inc-66-green` `307a4a9` | 1/1 | — | — | 31/31 + AT-05 Pass | — | — |
| 67 | AT-06 golden game | `inc-67-green` `95feda2` | 1/1 | full suite ✓ | ✓ in two browsers | 31/31 + AT-06 Pass | — | — |
| 68 | AT-07 deadlocked round | `inc-68-green` `f2cccd1` | 1/1 | — | — | 31/31 + AT-07 Pass | — | — |
| 69 | AT-08 final report | `inc-69-green` `480f314` | 1/1 | — | — | 31/31 + AT-08 Pass | — | — |
| 70 | AT-09 recast | `inc-70-green` `a103f34` | 1/1 | — | — | 31/31 + AT-09 Pass | — | — |

Notes on the table:

- **Golden master:** the number in brackets is how many golden tests ran (`vitest run -t golden`). Every run reproduced 5, 5, 31, 16, 2, 7, 53, 37 / 156.
- **Dashes:** a dash means that prompt's protocol did not ask for that check.
- **Missing counts:** where a check passed but the 25-line log tail cut off its count, the table shows ✓ instead of a number.
- **Prompt 60:** the protocol's comment expects `uml.test.ts` to have 8 tests. The 5 new tests are in `umlImportRules.test.ts` (7 tests) and ran in the full suite, so `uml.test.ts` itself has 3.
- **Prompt 58:** the protocol's comment expects 28 e2e tests. The build has 31; all passed.

## Acceptance tests (63–70, and AT-01 in 62)

All nine acceptance tests recorded **Pass** in [`acceptance/results.md`](acceptance/results.md), with their screenshots in `acceptance/AT01` … `AT09`. Under the results file's policy, a person compares each screenshot with its mockup in `ctxt/mockups/`. Points to look at when doing that:

- **AT07/01-forfeit.png:** the "Round 1" ribbon says "Light enters from the right", which is round 2's direction (round 1 enters from the top). The forfeit toast also covers the "ROUND 1/8" label. This behaviour predates these prompts: the ribbon reads the live `currentEntry`, so it shows the next round's direction when a round ends within the ribbon's 1.5 s.
- **AT-09:** a second recast is refused by disabling the control, with no message. AT-09's notes record this as an observation.
