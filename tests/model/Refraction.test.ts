/**
 * Tests of the colour → refraction table (ported from tests/engine/types.test.ts in prompt 59).
 * Criterion: one case per colour family, plus the table covering exactly the five die colours.
 */
import { describe, expect, it } from 'vitest'
import { DIE_COLORS, REFRACTION_BY_COLOR } from '@model'

describe('REFRACTION_BY_COLOR', () => {
  it('bends warm colors clockwise (ported)', () => {
    expect(REFRACTION_BY_COLOR.red).toBe('clockwise')
    expect(REFRACTION_BY_COLOR.yellow).toBe('clockwise')
  })

  it('bends cool colors counter-clockwise (ported)', () => {
    expect(REFRACTION_BY_COLOR.blue).toBe('counterClockwise')
    expect(REFRACTION_BY_COLOR.green).toBe('counterClockwise')
  })

  it('passes purple straight through (ported)', () => {
    expect(REFRACTION_BY_COLOR.purple).toBe('straight')
  })

  it('covers exactly the five colors (ported)', () => {
    expect(Object.keys(REFRACTION_BY_COLOR).sort()).toEqual([...DIE_COLORS].sort())
  })
})
