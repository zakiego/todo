import { describe, expect, it } from 'vitest'
import {
  FOCUS_COMMANDS,
  MAX_COUNTDOWN_SECONDS,
  addScratchpadNotes,
  addTodoPad,
  applyCommand,
  breakOverClock,
  endsAt,
  focusName,
  focusTitles,
  focusedSecondsAt,
  formatClock,
  formatDuration,
  timerSetFor,
  inOvertime,
  isOnTask,
  liveClock,
  nextPhase,
  overtimeSecondsAt,
  pickFocusTasks,
  remainingSecondsAt,
  wholeSecond,
} from './focus'
import type { FocusSession } from './types'

const T0 = Date.UTC(2026, 8, 22, 9, 0, 0)
const sec = (n: number) => T0 + n * 1000
const min = (n: number) => sec(n * 60)

function session(fields: Partial<FocusSession> = {}): FocusSession {
  return {
    id: 'focus_1',
    tasks: [],
    label: 'Write',
    kind: 'focus',
    mode: 'timer',
    status: 'running',
    plannedSeconds: 25 * 60,
    startedAt: T0,
    pausedAt: null,
    pausedSeconds: 0,
    endedAt: null,
    focusedSeconds: 0,
    notes: '',
    ...fields,
  }
}

const stopwatch = (fields: Partial<FocusSession> = {}) => session({ mode: 'stopwatch', plannedSeconds: null, ...fields })

describe('the clock', () => {
  it('floors an instant to its second', () => {
    expect(wholeSecond(sec(12) + 999)).toBe(sec(12))
    expect(wholeSecond(sec(12))).toBe(sec(12))
  })

  it('counts a focus countdown down, then on past zero as overtime', () => {
    const s = session()
    expect(focusedSecondsAt(s, min(10))).toBe(600)
    expect(remainingSecondsAt(s, min(10))).toBe(15 * 60)
    expect(overtimeSecondsAt(s, min(10))).toBe(0)
    expect(inOvertime(s, min(10))).toBe(false)
    expect(endsAt(s)).toBe(min(25))
    expect(inOvertime(s, min(25))).toBe(true)
    // Nothing stopped it at its end, so it's still counting.
    expect(focusedSecondsAt(s, min(40))).toBe(40 * 60)
    expect(remainingSecondsAt(s, min(40))).toBe(0)
    expect(overtimeSecondsAt(s, min(40))).toBe(15 * 60)
  })

  it('stops a break at its length', () => {
    const s = session({ kind: 'break', plannedSeconds: 300 })
    expect(focusedSecondsAt(s, min(40))).toBe(300)
    expect(overtimeSecondsAt(s, min(40))).toBe(0)
    expect(inOvertime(s, min(40))).toBe(false)
  })

  it('reads the clock: time left, then the overtime, or a stopwatch counting up', () => {
    expect(liveClock(session(), sec(61))).toBe('23:59')
    expect(liveClock(session(), min(25))).toBe('00:00')
    expect(liveClock(session(), min(27) + 5000)).toBe('+02:05')
    expect(liveClock(session(), min(90))).toBe('+1:05:00')
    expect(liveClock(session({ status: 'paused', pausedAt: min(30) }), min(50))).toBe('+05:00')
    expect(liveClock(session({ kind: 'break', plannedSeconds: 300 }), min(9))).toBe('00:00')
    expect(liveClock(stopwatch(), min(3))).toBe('03:00')
  })

  it('counts on from the end of a break that ran out', () => {
    const over = session({ kind: 'break', plannedSeconds: 300, status: 'completed', endedAt: min(5), focusedSeconds: 300 })
    expect(breakOverClock(over, min(5) - 800)).toBe('00:00')
    expect(breakOverClock(over, min(5))).toBe('00:00')
    expect(breakOverClock(over, min(7) + 15_500)).toBe('+02:15')
    expect(breakOverClock(over, min(70))).toBe('+1:05:00')
  })

  it('freezes while paused and pushes the end back by every pause', () => {
    const paused = session({ status: 'paused', pausedAt: min(5), pausedSeconds: 60 })
    expect(focusedSecondsAt(paused, min(30))).toBe(4 * 60)
    expect(endsAt(paused)).toBeNull()
    const resumed = session({ pausedSeconds: 120 })
    expect(endsAt(resumed)).toBe(min(27))
  })

  it('lets a stopwatch run as long as it likes', () => {
    const s = stopwatch()
    expect(focusedSecondsAt(s, min(90))).toBe(90 * 60)
    expect(remainingSecondsAt(s, min(90))).toBeNull()
    expect(endsAt(s)).toBeNull()
  })

  it('reads an ended session from what was settled', () => {
    const s = session({ status: 'stopped', endedAt: min(10), focusedSeconds: 540 })
    expect(focusedSecondsAt(s, min(60))).toBe(540)
  })
})

describe('applyCommand', () => {
  it('pauses and resumes, counting the pause', () => {
    const paused = applyCommand(session(), { type: 'pause', at: min(5) })
    expect(paused).toMatchObject({ status: 'paused', pausedAt: min(5) })

    const resumed = applyCommand(paused, { type: 'resume', at: min(8) })
    expect(resumed).toMatchObject({ status: 'running', pausedAt: null, pausedSeconds: 180 })
    expect(endsAt(resumed)).toBe(min(28))
  })

  it('stops a countdown early with the time it had', () => {
    const ended = applyCommand(session(), { type: 'end', at: min(10) })
    expect(ended).toMatchObject({ status: 'stopped', endedAt: min(10), focusedSeconds: 600 })
  })

  it('ends a paused session at the tap, counting only up to the pause', () => {
    const paused = session({ status: 'paused', pausedAt: min(10) })
    const ended = applyCommand(paused, { type: 'end', at: min(15) })
    expect(ended).toMatchObject({ status: 'stopped', endedAt: min(15), focusedSeconds: 600, pausedSeconds: 300 })
    // Start to end is exactly focus plus pauses.
    expect(ended.endedAt! - ended.startedAt).toBe((ended.focusedSeconds + ended.pausedSeconds) * 1000)
  })

  it('ends a break that ran out at its end, whatever the command', () => {
    const s = session({ kind: 'break', plannedSeconds: 300, pausedSeconds: 60 })
    for (const type of FOCUS_COMMANDS) {
      expect(applyCommand(s, { type, at: min(40) })).toMatchObject({
        status: 'completed',
        endedAt: min(6),
        focusedSeconds: 300,
      })
    }
  })

  it('keeps a focus countdown going past its end, and counts the overtime when it stops', () => {
    const paused = applyCommand(session(), { type: 'pause', at: min(30) })
    expect(paused).toMatchObject({ status: 'paused', pausedAt: min(30) })
    const resumed = applyCommand(paused, { type: 'resume', at: min(35) })
    expect(resumed).toMatchObject({ status: 'running', pausedSeconds: 300 })
    expect(applyCommand(resumed, { type: 'end', at: min(45) })).toMatchObject({
      status: 'completed',
      endedAt: min(45),
      focusedSeconds: 40 * 60,
    })
    // Right on time counts as done too, and a second short of it doesn't.
    expect(applyCommand(session(), { type: 'end', at: min(25) })).toMatchObject({
      status: 'completed',
      focusedSeconds: 25 * 60,
    })
    expect(applyCommand(session(), { type: 'end', at: min(25) - 1000 }).status).toBe('stopped')
  })

  it('finishes a stopwatch when it stops', () => {
    expect(applyCommand(stopwatch(), { type: 'end', at: min(70) })).toMatchObject({
      status: 'completed',
      endedAt: min(70),
      focusedSeconds: 70 * 60,
    })
  })

  it('ignores a command that changes nothing, and anything sent to an ended session', () => {
    const running = session()
    expect(applyCommand(running, { type: 'resume', at: min(1) })).toBe(running)
    const paused = session({ status: 'paused', pausedAt: min(1) })
    expect(applyCommand(paused, { type: 'pause', at: min(2) })).toBe(paused)
    const ended = applyCommand(running, { type: 'end', at: min(3) })
    for (const type of FOCUS_COMMANDS) {
      expect(applyCommand(ended, { type, at: min(4) })).toBe(ended)
    }
  })

  it('gives a break five more minutes, which moves its end, and leaves focus alone', () => {
    const s = session({ kind: 'break', plannedSeconds: 300 })
    const longer = applyCommand(s, { type: 'extend', at: min(2) })
    expect(longer).toMatchObject({ status: 'running', plannedSeconds: 600 })
    expect(endsAt(longer)).toBe(min(10))
    expect(liveClock(longer, min(2))).toBe('08:00')
    // Paused, it waits for the resume like the rest of the break.
    const paused = session({ kind: 'break', plannedSeconds: 300, status: 'paused', pausedAt: min(1) })
    expect(applyCommand(paused, { type: 'extend', at: min(3) })).toMatchObject({ status: 'paused', plannedSeconds: 600 })
    // A focus countdown runs on past its end anyway.
    const focus = session()
    expect(applyCommand(focus, { type: 'extend', at: min(2) })).toBe(focus)
  })

  it('stops extending a break at the longest countdown', () => {
    const nearly = session({ kind: 'break', plannedSeconds: MAX_COUNTDOWN_SECONDS - 60 })
    expect(applyCommand(nearly, { type: 'extend', at: min(1) }).plannedSeconds).toBe(MAX_COUNTDOWN_SECONDS)
    const full = session({ kind: 'break', plannedSeconds: MAX_COUNTDOWN_SECONDS })
    expect(applyCommand(full, { type: 'extend', at: min(1) })).toBe(full)
  })

  it('never goes back before the start or the pause, and floors the tap', () => {
    expect(applyCommand(session(), { type: 'end', at: T0 - 5000 })).toMatchObject({
      endedAt: T0,
      focusedSeconds: 0,
    })
    const paused = session({ status: 'paused', pausedAt: min(5) })
    expect(applyCommand(paused, { type: 'resume', at: min(4) })).toMatchObject({ pausedSeconds: 0 })
    expect(applyCommand(session(), { type: 'pause', at: sec(30) + 700 }).pausedAt).toBe(sec(30))
  })
})

describe('the rhythm', () => {
  const rhythm = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 }

  it('takes a short break, and a long one every fourth pomodoro', () => {
    expect(nextPhase('focus', 1, rhythm)).toEqual({ kind: 'break', label: 'Short break', seconds: 300 })
    expect(nextPhase('focus', 3, rhythm).label).toBe('Short break')
    expect(nextPhase('focus', 4, rhythm)).toEqual({ kind: 'break', label: 'Long break', seconds: 900 })
    expect(nextPhase('focus', 8, rhythm).label).toBe('Long break')
    // A stopwatch session counts no pomodoro, so it never earns the long one.
    expect(nextPhase('focus', 0, rhythm).label).toBe('Short break')
  })

  it('goes back to focus after any break', () => {
    expect(nextPhase('break', 4, rhythm)).toEqual({ kind: 'focus', label: 'Focus', seconds: 1500 })
  })
})

describe('formatting', () => {
  it('shows the ring as minutes and seconds, with hours past the hour', () => {
    expect(formatClock(25 * 60)).toBe('25:00')
    expect(formatClock(299)).toBe('04:59')
    expect(formatClock(3723)).toBe('1:02:03')
    expect(formatClock(-3)).toBe('00:00')
  })

  it('shows a total in hours and minutes', () => {
    expect(formatDuration(0)).toBe('0m')
    expect(formatDuration(45)).toBe('45s')
    expect(formatDuration(25 * 60 + 59)).toBe('25m')
    expect(formatDuration(100 * 60)).toBe('1h 40m')
    expect(formatDuration(2 * 3600)).toBe('2h')
  })

  it('names what a Timer run was set for', () => {
    expect(timerSetFor({ mode: 'timer', plannedSeconds: 600 })).toBe('10m timer')
    expect(timerSetFor({ mode: 'timer', plannedSeconds: 90 * 60 })).toBe('1h 30m timer')
    expect(timerSetFor({ mode: 'stopwatch', plannedSeconds: null })).toBe('Stopwatch')
  })
})

describe('what a session is for', () => {
  const titles = new Map([
    ['task_a', 'Write (renamed)'],
    ['task_b', 'Plan'],
  ])
  const titleOf = (id: string) => titles.get(id)

  it("picks tasks in order, once each, leaving out ones it can't find", () => {
    expect(pickFocusTasks(['task_b', 'task_x', 'task_a', 'task_b'], titleOf)).toEqual([
      { id: 'task_b', title: 'Plan' },
      { id: 'task_a', title: 'Write (renamed)' },
    ])
  })

  it("keeps a task the session already had, with its old title, once it's gone", () => {
    const had = [{ id: 'task_gone', title: 'Old one' }]
    expect(pickFocusTasks(['task_gone', 'task_b'], titleOf, had)).toEqual([
      { id: 'task_gone', title: 'Old one' },
      { id: 'task_b', title: 'Plan' },
    ])
    expect(pickFocusTasks(['task_gone'], titleOf)).toEqual([])
  })

  it('names the tasks as they are now, a deleted one as it was, or else the words', () => {
    const s = session({ label: '', tasks: [{ id: 'task_a', title: 'Write' }, { id: 'task_gone', title: 'Old one' }] })
    expect(focusTitles(s, titleOf)).toEqual(['Write (renamed)', 'Old one'])
    expect(focusName(s)).toBe('Write, Old one')
    expect(focusName(session({ label: 'Reading' }))).toBe('Reading')
    expect(focusTitles(session({ label: '' }))).toEqual([])
    expect(isOnTask(s, 'task_gone')).toBe(true)
    expect(isOnTask(s, 'task_b')).toBe(false)
  })
})

describe('the scratchpad a session takes in', () => {
  it('becomes the notes, trimmed, or goes below them after a blank line', () => {
    expect(addScratchpadNotes('', '\n  call the bank\nlook up rrule  \n')).toBe('call the bank\nlook up rrule')
    expect(addScratchpadNotes('Drafted the intro\n', 'call the bank')).toBe('Drafted the intro\n\ncall the bank')
  })

  it('leaves the notes alone for an empty pad', () => {
    expect(addScratchpadNotes('Drafted the intro', '')).toBe('Drafted the intro')
    expect(addScratchpadNotes('Drafted the intro', ' \n\t')).toBe('Drafted the intro')
  })
})

describe('the Todo pad a start brings onto the scratchpad', () => {
  it('becomes the scratchpad, or goes below what was left on it after a blank line', () => {
    expect(addTodoPad('', '\n\n## Acme\n- [ ] fix the pin\n')).toBe('## Acme\n- [ ] fix the pin')
    expect(addTodoPad('- [x] replied to Sam\n', '## Acme')).toBe('- [x] replied to Sam\n\n## Acme')
    expect(addTodoPad(' \n', '- [ ] call the bank')).toBe('- [ ] call the bank')
  })

  it("keeps the first line's indent", () => {
    expect(addTodoPad('', '\n  - [ ] a sub-item')).toBe('  - [ ] a sub-item')
  })

  it('leaves the scratchpad alone for an empty Todo pad', () => {
    expect(addTodoPad('call the bank\n', '')).toBe('call the bank\n')
    expect(addTodoPad('call the bank', ' \n\t')).toBe('call the bank')
  })
})
