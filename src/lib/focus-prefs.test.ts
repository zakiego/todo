import { describe, expect, it } from 'vitest'
import { DEFAULT_FOCUS_PREFS, parseFocusPrefs } from './focus-prefs'

describe('parseFocusPrefs', () => {
  it('falls back to the defaults for anything that is not an object', () => {
    for (const raw of [null, undefined, 'x', 42, []]) expect(parseFocusPrefs(raw)).toEqual(DEFAULT_FOCUS_PREFS)
  })

  it('keeps what was stored when it makes sense', () => {
    const stored = {
      mode: 'stopwatch',
      focusMinutes: 50,
      shortBreakMinutes: 10,
      longBreakMinutes: 30,
      longBreakEvery: 3,
      autoStartBreak: true,
      sound: false,
      runningSound: 'rain',
      alarmSound: 'gong',
      timerSeconds: 90,
      keepScreenOn: false,
      dailyGoalMinutes: 240,
      scratchpadOpen: true,
      padTab: 'todo',
      timerFace: 'ticks',
      notebookTimer: false,
    }
    expect(parseFocusPrefs(stored)).toEqual(stored)
  })

  it('replaces each bad field on its own, leaving the rest', () => {
    const prefs = parseFocusPrefs({
      mode: 'egg timer',
      focusMinutes: 0,
      shortBreakMinutes: 2.5,
      longBreakMinutes: '15',
      longBreakEvery: 99,
      autoStartBreak: 'yes',
      sound: false,
      runningSound: 'whale song',
      alarmSound: 42,
      timerSeconds: -1,
      dailyGoalMinutes: 5,
      padTab: 'notes',
      timerFace: 'hourglass',
      notebookTimer: 'no',
    })
    expect(prefs).toEqual({ ...DEFAULT_FOCUS_PREFS, sound: false })
  })

  it('takes the ends of each range', () => {
    expect(parseFocusPrefs({ focusMinutes: 1, longBreakEvery: 8 })).toMatchObject({ focusMinutes: 1, longBreakEvery: 8 })
  })
})
