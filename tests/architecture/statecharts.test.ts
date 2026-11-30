/**
 * Tests of the statechart diagram export (prompt 61). Criterion: one assertion per state and per
 * section 6 transition family, read from the diagrams generated from the real machine definitions.
 */
import { describe, expect, it } from 'vitest'
import { gameStatechart } from '@controller/gameStatechart'
import { beamStatechart } from '@controller/beamStatechart'
import { statechartToMermaid } from '../../scripts/lib/statechartToMermaid.mjs'

const game = statechartToMermaid(gameStatechart)
const beam = statechartToMermaid(beamStatechart)

describe('statechart diagram export', () => {
  it('G1 the game diagram starts in setup and contains every state', () => {
    expect(game).toContain('[*] --> setup')
    expect(game).toContain('state "draft" as round_draft')
    expect(game).toContain('state "place" as round_place')
    expect(game).toContain('state "forfeit" as round_forfeit')
    expect(game).toContain('state "illuminate" as round_illuminate')
    expect(game).toContain('state "announceNext" as round_announceNext')
    expect(game).toContain('state "paused" as paused')
    expect(game).toContain('state "finalScoring" as finalScoring')
    expect(game).toContain('state "gameOver" as gameOver')
  })

  it('G2 the game diagram has pause, resume, round completion, forfeit and the final state', () => {
    expect(game).toContain('round --> paused : PAUSE')
    expect(game).toContain('paused --> round_hist : RESUME')
    expect(game).toContain('round_place --> round_illuminate : ROUND_COMPLETED')
    expect(game).toContain('round_draft --> round_forfeit : [noLegalMoves]')
    expect(game).toContain('gameOver --> [*]')
  })

  it('G3 the deep-history pseudo-state is drawn inside round', () => {
    expect(game).toContain('state "H*" as round_hist')
  })

  it('B1 the beam diagram has the bend, reduced motion, SKIP and the final state', () => {
    expect(beam).toContain('traveling --> refracting : ADVANCE [nextBends] / applyBend')
    expect(beam).toContain('traveling --> terminated : [reducedMotion] / completeAll')
    expect(beam).toContain('refracting --> terminated : SKIP / completeAll')
    expect(beam).toContain('terminated --> [*]')
  })

  it('D1 the export is deterministic', () => {
    expect(statechartToMermaid(gameStatechart)).toBe(game)
  })
})
