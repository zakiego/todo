// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useToday } from './useToday'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 10, 11, 23, 59, 0))
})
afterEach(() => vi.useRealTimers())

it('re-renders with the new date at local midnight, with nothing else changing', () => {
  const { result, unmount } = renderHook(() => useToday())
  expect(result.current).toBe('2026-11-11')
  act(() => {
    vi.advanceTimersByTime(60_000)
  })
  expect(result.current).toBe('2026-11-12')
  unmount()
})
