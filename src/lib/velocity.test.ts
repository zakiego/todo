import { describe, expect, it } from 'vitest'
import { createVelocityTracker } from '@/lib/velocity'

describe('createVelocityTracker', () => {
  it('reads a steady drag', () => {
    const v = createVelocityTracker()
    v.reset(0, 0)
    for (let t = 16; t <= 160; t += 16) v.add(t, t)
    expect(v.velocity(160)).toBeCloseTo(1)
  })

  it('reads a release on the last move as the speed so far, not 0', () => {
    const v = createVelocityTracker()
    v.reset(0, 0)
    for (let t = 16; t <= 96; t += 16) v.add(t, t * 2)
    // pointerup at the same place and a few ms after the last move
    v.add(100, 192)
    expect(v.velocity(100)).toBeGreaterThan(1.5)
  })

  it('reads 0 when the finger held still before letting go', () => {
    const v = createVelocityTracker()
    v.reset(0, 0)
    v.add(16, 40)
    v.add(32, 80)
    v.add(182, 80)
    expect(v.velocity(182)).toBe(0)
  })

  it('reads 0 from a single sample', () => {
    const v = createVelocityTracker()
    v.reset(0, 0)
    expect(v.velocity(0)).toBe(0)
  })

  it('ignores samples older than 100ms', () => {
    const v = createVelocityTracker()
    v.reset(0, 0)
    v.add(10, 500) // a fast start, long gone by the release
    v.add(150, 520)
    v.add(200, 540)
    expect(v.velocity(200)).toBeCloseTo(0.4)
  })
})
