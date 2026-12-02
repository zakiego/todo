import { describe, expect, it } from 'vitest'
import { RUNNING_SOUNDS, loopable, nextTickAt, renderLoop, tickDrift } from './soundscapes'

const RATE = 8000

// The same noise every run.
function seeded(seed = 1) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}

const peak = (samples: Float32Array) => samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0)

describe('renderLoop', () => {
  for (const sound of RUNNING_SOUNDS) {
    if (sound === 'none') continue
    it(`makes ${sound} audible and in range`, () => {
      const samples = renderLoop(sound, RATE, seeded())
      expect(samples.length).toBeGreaterThan(0)
      expect(samples.every(Number.isFinite)).toBe(true)
      expect(peak(samples)).toBeGreaterThan(0.1)
      expect(peak(samples)).toBeLessThanOrEqual(0.91)
    })
  }

  it('ticks on the second and is silent between', () => {
    const samples = renderLoop('tick', RATE, seeded())
    expect(samples.length).toBe(RATE * 2)
    expect(peak(samples.subarray(0, RATE * 0.03))).toBeGreaterThan(0.1)
    expect(peak(samples.subarray(RATE, RATE + RATE * 0.03))).toBeGreaterThan(0.1)
    expect(peak(samples.subarray(RATE * 0.1, RATE * 0.9))).toBe(0)
  })

  it('swells and falls for waves', () => {
    const samples = renderLoop('waves', RATE, seeded())
    const window = RATE / 2
    const trough = peak(samples.subarray(0, window / 4))
    const crest = peak(samples.subarray(RATE * 4 - window, RATE * 4 + window))
    expect(crest).toBeGreaterThan(trough)
  })
})

describe('nextTickAt', () => {
  it('lands on the next whole second', () => {
    expect(nextTickAt(10, 5_250, 0)).toBeCloseTo(10.75)
  })

  it('plays early by the output latency, so it is heard on the second', () => {
    expect(nextTickAt(10, 5_250, 0.2)).toBeCloseTo(10.55)
  })

  it('moves to the second after when the next is too close to schedule', () => {
    expect(nextTickAt(10, 5_995, 0)).toBeCloseTo(11.005)
    expect(nextTickAt(10, 5_900, 0.2)).toBeCloseTo(10.9)
  })
})

describe('tickDrift', () => {
  it('is zero for a loop started by nextTickAt, however many seconds later', () => {
    const startedAt = nextTickAt(10, 5_250, 0.1)
    expect(tickDrift(startedAt, 10, 5_250, 0.1)).toBeCloseTo(0)
    expect(tickDrift(startedAt, 73.4, 68_650, 0.1)).toBeCloseTo(0)
  })

  it('shows a context that lost time while suspended', () => {
    const startedAt = nextTickAt(10, 5_250, 0)
    // 3.3s on the wall, but the audio clock stood still for all of it.
    expect(tickDrift(startedAt, 10, 8_550, 0)).toBeCloseTo(0.3)
  })

  it('wraps to the nearest second, on either side', () => {
    expect(tickDrift(10.9, 10, 5_000, 0)).toBeCloseTo(-0.1)
    expect(tickDrift(11.1, 10, 5_000, 0)).toBeCloseTo(0.1)
  })
})

describe('loopable', () => {
  it('fades the extra past its end into its start', () => {
    const raw = Float32Array.from([1, 1, 1, 1, 0, 0])
    const looped = loopable(raw, 2)
    expect(looped.length).toBe(4)
    // The first sample is the extra's first, where the loop's end would run on to.
    expect(looped[0]).toBeCloseTo(0)
    expect(looped[1]).toBeCloseTo(Math.SQRT1_2)
    // Past the seam it's untouched.
    expect(looped[2]).toBe(1)
    expect(looped[3]).toBe(1)
  })

  it('leaves no jump where the loop comes round', () => {
    const raw = Float32Array.from({ length: 200 }, (_, i) => i / 200)
    const looped = loopable(raw, 50)
    const jump = Math.abs(looped[0] - looped[looped.length - 1])
    expect(jump).toBeLessThan(0.01)
  })
})
