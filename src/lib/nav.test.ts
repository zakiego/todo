import { describe, expect, it } from 'vitest'
import { BOTTOM_NAV, PRIMARY_NAV, bottomTabFor, isWideScreen, parentTabFor } from './nav'

const tabFor = (pathname: string) => bottomTabFor(pathname)?.to ?? null
const parentFor = (pathname: string) => parentTabFor(pathname)?.to ?? null

describe('nav items', () => {
  it('puts Today, Upcoming, Calendar and Browse in the bottom bar', () => {
    expect(BOTTOM_NAV.map((t) => t.label)).toEqual(['Today', 'Upcoming', 'Calendar', 'Browse'])
  })

  it('lists the sidebar paths in order', () => {
    expect(PRIMARY_NAV.map((t) => t.to)).toEqual([
      '/',
      '/upcoming',
      '/calendar',
      '/notebook',
      '/mindmap',
      '/inbox',
      '/all',
      '/tags',
      '/completed',
      '/focus',
      '/timer',
    ])
  })
})

describe('bottomTabFor', () => {
  it('maps each tab to itself', () => {
    for (const tab of BOTTOM_NAV) expect(tabFor(tab.to)).toBe(tab.to)
  })

  it('keeps Browse lit on the screens it opens', () => {
    expect(tabFor('/notebook')).toBe('/browse')
    expect(tabFor('/inbox')).toBe('/browse')
    expect(tabFor('/all')).toBe('/browse')
    expect(tabFor('/completed')).toBe('/browse')
    expect(tabFor('/projects/p1')).toBe('/browse')
    expect(tabFor('/focus')).toBe('/browse')
    expect(tabFor('/timer')).toBe('/browse')
    expect(tabFor('/tags')).toBe('/browse')
    expect(tabFor('/tags/tag_1')).toBe('/browse')
  })

  it('lights nothing on screens outside the bar', () => {
    expect(tabFor('/settings')).toBeNull()
  })

  it('matches whole path segments only', () => {
    expect(tabFor('/allx')).toBeNull()
    expect(tabFor('/browser')).toBeNull()
    expect(tabFor('/projectsx')).toBeNull()
  })

  it('ignores a trailing slash', () => {
    expect(tabFor('/all/')).toBe('/browse')
    expect(tabFor('/upcoming/')).toBe('/upcoming')
  })
})

describe('parentTabFor', () => {
  it('points the screens Browse opens back up to it', () => {
    expect(parentFor('/inbox')).toBe('/browse')
    expect(parentFor('/all')).toBe('/browse')
    expect(parentFor('/completed')).toBe('/browse')
    expect(parentFor('/projects/p1')).toBe('/browse')
    expect(parentFor('/projects/p1/')).toBe('/browse')
    expect(parentFor('/focus')).toBe('/browse')
    expect(parentFor('/timer')).toBe('/browse')
  })

  it("points a tag's page back to the tag list, with Browse still lit", () => {
    expect(parentFor('/tags')).toBe('/browse')
    expect(parentFor('/tags/tag_1')).toBe('/tags')
    expect(parentFor('/tags/tag_1/')).toBe('/tags')
    expect(parentFor('/tagsx')).toBeNull()
  })

  it('points a notebook back to the list of them, with Browse still lit', () => {
    expect(parentFor('/notebook')).toBe('/browse')
    expect(parentFor('/notebook/nb_1')).toBe('/notebook')
    expect(tabFor('/notebook/nb_1')).toBe('/browse')
  })

  it('points a mindmap back to the list of them, and gives it the whole width', () => {
    expect(parentFor('/mindmap')).toBe('/browse')
    expect(parentFor('/mindmap/mm_1')).toBe('/mindmap')
    expect(tabFor('/mindmap/mm_1')).toBe('/browse')
    expect(isWideScreen('/mindmap/mm_1')).toBe(true)
    expect(isWideScreen('/mindmap')).toBe(false)
  })

  it("points Focus's history back to the timer, with Browse still lit", () => {
    expect(parentFor('/focus/history')).toBe('/focus')
    expect(parentFor('/focus/history/')).toBe('/focus')
    expect(tabFor('/focus/history')).toBe('/browse')
  })

  it("points the Timer's history back to the Timer, with Browse still lit", () => {
    expect(parentFor('/timer/history')).toBe('/timer')
    expect(parentFor('/timer/history/')).toBe('/timer')
    expect(tabFor('/timer/history')).toBe('/browse')
  })

  it('is null on the tabs themselves', () => {
    for (const tab of BOTTOM_NAV) expect(parentFor(tab.to)).toBeNull()
  })

  it('is null on screens outside the bar', () => {
    expect(parentFor('/settings')).toBeNull()
    expect(parentFor('/projectsx')).toBeNull()
  })
})
