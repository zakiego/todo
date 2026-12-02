import { describe, expect, it } from 'vitest'
import { quickParse } from './quick-parse'

// 2026-09-20 is a Sunday.
const TODAY = '2026-09-20'
const projects = [
  { id: 'p_home', name: 'Home' },
  { id: 'p_side', name: 'Side project' },
]
const parse = (input: string, ignore?: string[]) => quickParse(input, { today: TODAY, projects, ignore })

describe('what counts as a tag', () => {
  it('keeps a number, or a # inside a word, in the title', () => {
    expect(parse('Review PR #84')).toMatchObject({ title: 'Review PR #84', tags: [] })
    expect(parse('read example.com/docs#setup_guide')).toMatchObject({
      title: 'read example.com/docs#setup_guide',
      tags: [],
    })
  })

  it('still takes a word after a space, or at the start', () => {
    expect(parse('#home water plants').tags).toEqual(['home'])
    expect(parse('water plants #v2').tags).toEqual(['v2'])
  })
})

describe('the everything example', () => {
  const r = parse('Call mom tomorrow 7pm #family !high @Home')

  it('leaves just the task behind', () => {
    expect(r.title).toBe('Call mom')
  })

  it('reads every field out of it', () => {
    expect(r.dueDate).toBe('2026-09-21')
    expect(r.dueTime).toBe('19:00')
    expect(r.tags).toEqual(['family'])
    expect(r.priority).toBe('high')
    expect(r.project).toEqual({ id: 'p_home', name: 'Home' })
  })

  it('labels each match for its chip', () => {
    expect(r.tokens.map((t) => [t.type, t.label])).toEqual([
      ['date', 'Tomorrow'],
      ['time', '7:00 PM'],
      ['tag', '#family'],
      ['priority', 'High'],
      ['project', 'Home'],
    ])
  })
})

describe('dates', () => {
  const on = (input: string) => parse(input).dueDate

  it('understands the English words', () => {
    expect(on('pay rent today')).toBe(TODAY)
    expect(on('pay rent tomorrow')).toBe('2026-09-21')
    expect(on('pay rent day after tomorrow')).toBe('2026-09-22')
    expect(on('pay rent next week')).toBe('2026-09-21')
    expect(on('pay rent this weekend')).toBe(TODAY)
  })

  it('understands the Indonesian ones', () => {
    expect(on('bayar listrik hari ini')).toBe(TODAY)
    expect(on('bayar listrik besok')).toBe('2026-09-21')
    expect(on('bayar listrik lusa')).toBe('2026-09-22')
    expect(on('bayar listrik minggu depan')).toBe('2026-09-21')
    expect(on('bayar listrik 3 hari lagi')).toBe('2026-09-23')
  })

  it('takes next month to its last day when it is shorter', () => {
    const from = (today: string, input = 'pay bills next month') => quickParse(input, { today }).dueDate
    expect(from(TODAY)).toBe('2026-10-20')
    expect(from('2026-01-31')).toBe('2026-02-28')
    expect(from('2028-01-31')).toBe('2028-02-29')
    expect(from('2026-03-31', 'bayar tagihan bulan depan')).toBe('2026-04-30')
    expect(from('2026-12-31')).toBe('2027-01-31')
  })

  it('takes a weekday as the next one, and "next" as the one in next week', () => {
    // From a Wednesday: Friday is two days out, next Friday is nine.
    const fromWed = (input: string) => quickParse(input, { today: '2026-09-23' }).dueDate
    expect(fromWed('gym friday')).toBe('2026-09-25')
    expect(fromWed('gym jumat')).toBe('2026-09-25')
    expect(fromWed('gym next friday')).toBe('2026-10-02')
    expect(fromWed('gym jumat depan')).toBe('2026-10-02')
    // Weeks start on Monday, so from a Sunday both mean the same day.
    expect(on('gym friday')).toBe('2026-09-25')
    expect(on('gym next friday')).toBe('2026-09-25')
  })

  it('reads a written-out date, rolling past ones into next year', () => {
    expect(on('trip 27 jul')).toBe('2027-07-27')
    expect(on('trip jul 27 2026')).toBe('2026-07-27')
    expect(on('trip 25 desember')).toBe('2026-12-25')
    expect(on('trip 2026-11-03')).toBe('2026-11-03')
  })

  it('leaves a day the month does not have in the title', () => {
    for (const input of ['trip 31 feb', 'trip 31 sep', 'trip 29 feb', 'trip 29 feb 2027', 'trip 2026-02-31', 'trip 2026-13-01']) {
      expect(parse(input)).toMatchObject({ title: input, dueDate: null })
      expect(parse(input).tokens).toEqual([])
    }
    expect(on('trip 30 sep')).toBe('2026-09-30')
    expect(on('trip feb 29 2028')).toBe('2028-02-29')
  })

  it('finds the next Feb 29 when one comes round within a year', () => {
    expect(quickParse('trip 29 feb', { today: '2027-03-05' }).dueDate).toBe('2028-02-29')
  })

  it('carries the time a phrase implies', () => {
    expect(parse('dinner tonight')).toMatchObject({ dueDate: TODAY, dueTime: '19:00' })
    expect(parse('telepon nanti malam')).toMatchObject({ dueDate: TODAY, dueTime: '19:00' })
    expect(parse('standup besok pagi')).toMatchObject({ dueDate: '2026-09-21', dueTime: '08:00' })
    // An explicit time wins over the implied one.
    expect(parse('dinner tonight 8pm').dueTime).toBe('20:00')
  })
})

describe('times', () => {
  const at = (input: string) => parse(input).dueTime

  it('reads the usual shapes', () => {
    expect(at('standup 9:30')).toBe('09:30')
    expect(at('standup 7pm')).toBe('19:00')
    expect(at('standup 7:05 am')).toBe('07:05')
    expect(at('standup at 14')).toBe('14:00')
    expect(at('rapat jam 19.30')).toBe('19:30')
    expect(at('rapat jam 7 malam')).toBe('19:00')
    expect(at('rapat jam 7 pagi')).toBe('07:00')
  })

  it("leaves a bare number alone, since it's a quantity", () => {
    expect(at('buy 2 apples')).toBeNull()
    expect(parse('buy 2 apples').title).toBe('buy 2 apples')
  })

  it('leaves a decimal alone, but reads a dot time that says it is one', () => {
    expect(parse('pay 2.50 for parking')).toMatchObject({ title: 'pay 2.50 for parking', dueTime: null })
    expect(parse('pay 2.50 at 5pm')).toMatchObject({ title: 'pay 2.50', dueTime: '17:00' })
    expect(parse('rapat 7.30')).toMatchObject({ title: 'rapat 7.30', dueTime: null })
    // Two digits before the dot read as a clock on their own.
    expect(at('rapat 19.30')).toBe('19:30')
    expect(at('rapat 07.30')).toBe('07:30')
    expect(at('rapat 19:30')).toBe('19:30')
    // One digit needs "jam", "pukul", "at" or a part of the day.
    expect(at('rapat jam 7.30')).toBe('07:30')
    expect(at('rapat pukul 7.30')).toBe('07:30')
    expect(at('rapat 7.30 malam')).toBe('19:30')
    expect(at('call 7.30pm')).toBe('19:30')
  })

  it('rejects impossible clock times', () => {
    expect(at('call 45:00')).toBeNull()
  })
})

describe('tags, priority and project', () => {
  it('stacks tags but keeps one of everything else', () => {
    const r = parse('plan #work #home !low !high')
    expect(r.tags).toEqual(['work', 'home'])
    expect(r.priority).toBe('low')
  })

  it('takes the short forms', () => {
    expect(parse('ship it !h').priority).toBe('high')
    expect(parse('ship it p2').priority).toBe('medium')
    expect(parse('ship it !3').priority).toBe('low')
  })

  it('matches the longest project name', () => {
    expect(parse('write spec @Side project').project).toEqual({ id: 'p_side', name: 'Side project' })
    expect(parse('write spec @Side project').title).toBe('write spec')
  })

  it('needs a whole word after the @', () => {
    expect(parse('ping @Homer').project).toBeNull()
    expect(parse('ping @Homer').title).toBe('ping @Homer')
  })

  it('knows the Inbox by name', () => {
    expect(parse('idea @Inbox').project).toEqual({ id: null, name: 'Inbox' })
  })

  it('leaves an unknown project in the title', () => {
    expect(parse('ping @Nowhere').project).toBeNull()
    expect(parse('ping @Nowhere').title).toBe('ping @Nowhere')
  })
})

describe('dismissing a match', () => {
  it('keeps the words and drops the field', () => {
    const r = parse('read the friday paper', ['date:friday'])
    expect(r.dueDate).toBeNull()
    expect(r.title).toBe('read the friday paper')
    expect(r.tokens).toEqual([])
  })

  it('leaves the other matches alone', () => {
    const r = parse('call mom tomorrow #family', ['date:tomorrow'])
    expect(r.dueDate).toBeNull()
    expect(r.tags).toEqual(['family'])
    expect(r.title).toBe('call mom tomorrow')
  })
})

describe('nothing to find', () => {
  it('returns the title unchanged', () => {
    const r = parse('Buy milk')
    expect(r).toMatchObject({ title: 'Buy milk', dueDate: null, dueTime: null, priority: null, tags: [] })
    expect(r.tokens).toEqual([])
  })
})
