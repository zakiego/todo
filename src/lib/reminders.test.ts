import { describe, expect, it } from 'vitest'
import { reminderBody, reminderLabel, reminderTime, reminderTimes, zonedToUtc } from './reminders'
import type { Task } from './types'

const task = (fields: Partial<Task>): Pick<Task, 'dueDate' | 'dueTime' | 'reminders'> => ({
  dueDate: null,
  dueTime: null,
  reminders: [],
  ...fields,
})

describe('zonedToUtc', () => {
  it('places a wall clock in its timezone', () => {
    // WITA is UTC+8 all year.
    expect(new Date(zonedToUtc('2026-09-21', '07:00', 'Asia/Makassar')).toISOString()).toBe(
      '2026-09-20T23:00:00.000Z',
    )
    expect(new Date(zonedToUtc('2026-09-21', '07:00', 'UTC')).toISOString()).toBe('2026-09-21T07:00:00.000Z')
  })

  it('follows a timezone across a DST change', () => {
    // New York is UTC-4 in July and UTC-5 in January.
    expect(new Date(zonedToUtc('2026-07-01', '09:00', 'America/New_York')).toISOString()).toBe(
      '2026-07-01T13:00:00.000Z',
    )
    expect(new Date(zonedToUtc('2026-01-05', '09:00', 'America/New_York')).toISOString()).toBe(
      '2026-01-05T14:00:00.000Z',
    )
  })
})

describe('reminderTime', () => {
  const tz = 'Asia/Makassar'

  it('counts back from the due date and time', () => {
    const t = task({ dueDate: '2026-09-21', dueTime: '09:00' })
    const at = reminderTime(t, { type: 'relative', minutesBefore: 30 }, tz)
    expect(new Date(at!).toISOString()).toBe('2026-09-21T00:30:00.000Z')
  })

  it('uses 09:00 when the task has a date but no time', () => {
    const t = task({ dueDate: '2026-09-21' })
    const at = reminderTime(t, { type: 'relative', minutesBefore: 0 }, tz)
    expect(new Date(at!).toISOString()).toBe('2026-09-21T01:00:00.000Z')
  })

  it('has nowhere to put a relative reminder on an undated task', () => {
    expect(reminderTime(task({}), { type: 'relative', minutesBefore: 10 }, tz)).toBeNull()
  })

  it('takes an absolute time with an offset as it is', () => {
    const at = reminderTime(task({}), { type: 'absolute', at: '2026-07-03T07:00:00+08:00' }, tz)
    expect(new Date(at!).toISOString()).toBe('2026-07-02T23:00:00.000Z')
  })

  it("reads an absolute time without one in the account's timezone", () => {
    const at = reminderTime(task({}), { type: 'absolute', at: '2026-07-03T07:00:00' }, tz)
    expect(new Date(at!).toISOString()).toBe('2026-07-02T23:00:00.000Z')
  })
})

describe('reminderTimes', () => {
  it('sorts what it can place and drops what it cannot', () => {
    const t = task({
      dueDate: '2026-09-21',
      dueTime: '09:00',
      reminders: [
        { type: 'relative', minutesBefore: 10 },
        { type: 'relative', minutesBefore: 60 },
        { type: 'absolute', at: 'not a date' },
      ],
    })
    const times = reminderTimes(t, 'UTC').map((ms) => new Date(ms).toISOString())
    expect(times).toEqual(['2026-09-21T08:00:00.000Z', '2026-09-21T08:50:00.000Z'])
  })
})

describe('reminderBody', () => {
  const now = Date.parse('2026-09-21T00:00:00Z')
  it('says how long is left', () => {
    expect(reminderBody({ dueDate: '2026-09-21', dueTime: '09:00' }, 'UTC', now)).toBe('Due in 9 h')
    expect(reminderBody({ dueDate: '2026-09-21', dueTime: '00:30' }, 'UTC', now)).toBe('Due in 30 min')
    expect(reminderBody({ dueDate: '2026-09-21', dueTime: '00:00' }, 'UTC', now)).toBe('Due at 00:00')
  })
})

describe('reminderLabel', () => {
  it('shortens the presets for the chip', () => {
    expect(reminderLabel([{ type: 'relative', minutesBefore: 0 }])).toBe('On time')
    expect(reminderLabel([{ type: 'relative', minutesBefore: 30 }])).toBe('30 minutes')
    expect(reminderLabel([])).toBeNull()
  })
})
