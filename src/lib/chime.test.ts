// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ringAlarm, silenceAlarm } from './chime'

const param = () => ({
  value: 1,
  setValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
  setTargetAtTime: vi.fn(),
})

const gains: { gain: ReturnType<typeof param> }[] = []
let oscillators = 0

class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  resume = vi.fn()
  createGain() {
    const node = { gain: param(), connect: (to: unknown) => to }
    gains.push(node)
    return node
  }
  createOscillator() {
    oscillators++
    return { type: '', frequency: { value: 0 }, connect: (to: unknown) => to, start: vi.fn(), stop: vi.fn() }
  }
}

// The alarm's own output is the first gain it makes.
const faded = () => gains[0].gain.setTargetAtTime.mock.calls.length > 0

describe('the alarm', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('AudioContext', FakeAudioContext)
    gains.length = 0
    oscillators = 0
    ringAlarm('bell')
  })

  afterEach(() => {
    silenceAlarm()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('rings again until it gives up', () => {
    const first = oscillators
    vi.advanceTimersByTime(3500)
    expect(oscillators).toBe(first * 2)
    vi.advanceTimersByTime(30_000)
    expect(faded()).toBe(true)
  })

  it("isn't stopped by a tap as it starts", () => {
    window.dispatchEvent(new Event('pointerdown'))
    expect(faded()).toBe(false)
  })

  it('stops on a tap once it has been heard', () => {
    vi.advanceTimersByTime(1500)
    window.dispatchEvent(new Event('pointerdown'))
    expect(faded()).toBe(true)
  })

  it('stops on a key outside a field', () => {
    vi.advanceTimersByTime(1500)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(faded()).toBe(true)
  })

  it('keeps ringing through typing in a field, until a tap', () => {
    document.body.innerHTML = '<div contenteditable="true"><p id="line"></p></div>'
    vi.advanceTimersByTime(1500)
    document.getElementById('line')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(faded()).toBe(false)
    window.dispatchEvent(new Event('pointerdown'))
    expect(faded()).toBe(true)
  })
})
