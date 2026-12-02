import { describe, expect, it } from 'vitest'
import { MAX_COLLAPSED, withCollapsed } from './view-prefs'

describe('withCollapsed', () => {
  it('keeps a collapsed group that has left the screen', () => {
    // Overdue collapsed, then emptied by "Move to today". Collapsing Today
    // mustn't forget it: it comes back collapsed once something is overdue.
    const collapsed = withCollapsed([], ['overdue'], true)
    expect(withCollapsed(collapsed, ['today'], true)).toEqual(['overdue', 'today'])
  })

  it('expands only the group asked for', () => {
    expect(withCollapsed(['overdue', 'today'], ['today'], false)).toEqual(['overdue'])
  })

  it('leaves a group already in the state asked for alone', () => {
    expect(withCollapsed(['overdue'], ['overdue'], true)).toEqual(['overdue'])
    expect(withCollapsed(['overdue'], ['today'], false)).toEqual(['overdue'])
  })

  it('collapses and expands a whole level without touching the rest', () => {
    // On screen: Overdue and Today. A section inside Today and a Tomorrow that
    // isn't showing were collapsed by hand, and stay that way throughout.
    const byHand = ['today/inbox', 'tomorrow']
    const all = withCollapsed(byHand, ['overdue', 'today'], true)
    expect(all).toEqual(['today/inbox', 'tomorrow', 'overdue', 'today'])
    expect(withCollapsed(all, ['overdue', 'today'], false)).toEqual(byHand)
  })

  it('lets the oldest keys go past the cap', () => {
    const days = Array.from({ length: MAX_COLLAPSED }, (_, i) => `day-${i}`)
    const next = withCollapsed(days, ['overdue'], true)
    expect(next).toHaveLength(MAX_COLLAPSED)
    expect(next[0]).toBe('day-1')
    expect(next[next.length - 1]).toBe('overdue')
  })
})
