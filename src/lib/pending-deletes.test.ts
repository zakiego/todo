import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  finishDeleteFold,
  getFoldingDeletes,
  getPendingDeletes,
  hideTasks,
  subscribePendingDeletes,
  unhideTasks,
} from './pending-deletes'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  unhideTasks([...getPendingDeletes(), ...getFoldingDeletes()])
  vi.useRealTimers()
})

describe('pending deletes', () => {
  it('hides at once without a fold, as before', () => {
    hideTasks(['a'])
    expect(getPendingDeletes().has('a')).toBe(true)
    expect(getFoldingDeletes().has('a')).toBe(false)
  })

  it('keeps a folding row listed until its fold ends', () => {
    hideTasks(['a'], { fold: true })
    expect(getFoldingDeletes().has('a')).toBe(true)
    expect(getPendingDeletes().has('a')).toBe(false)

    finishDeleteFold('a')
    expect(getFoldingDeletes().has('a')).toBe(false)
    expect(getPendingDeletes().has('a')).toBe(true)
  })

  it('hides a row whose fold never ran after a second', () => {
    hideTasks(['a'], { fold: true })
    vi.advanceTimersByTime(999)
    expect(getPendingDeletes().has('a')).toBe(false)
    vi.advanceTimersByTime(1)
    expect(getPendingDeletes().has('a')).toBe(true)
    expect(getFoldingDeletes().has('a')).toBe(false)
  })

  it('puts a row back on Undo, mid-fold or after it', () => {
    hideTasks(['a', 'b'], { fold: true })
    finishDeleteFold('b')
    unhideTasks(['a', 'b'])
    expect(getFoldingDeletes().size).toBe(0)
    expect(getPendingDeletes().size).toBe(0)

    // The fallback timer doesn't hide it again later.
    vi.advanceTimersByTime(2000)
    expect(getPendingDeletes().size).toBe(0)
  })

  it('ignores a fold ending for a row that was not deleted', () => {
    const listener = vi.fn()
    const off = subscribePendingDeletes(listener)
    finishDeleteFold('nope')
    expect(listener).not.toHaveBeenCalled()
    off()
  })
})
