import { describe, expect, it } from 'vitest'
import {
  MAX_TIMER_SECONDS,
  applyTimerCommand,
  finishTimer,
  parseTimer,
  sameTimer,
  startTimer,
  timerLeftAt,
  timerProgressAt,
  type TimerState,
} from './timer'

const T0 = Date.UTC(2026, 9, 31, 8, 0, 0)
const sec = (n: number) => T0 + n * 1000

const running = (seconds = 300) => startTimer('t1', seconds, ' Pasta ', T0) as TimerState & { status: 'running' }

describe('the countdown', () => {
  it('starts on the whole second and trims the label', () => {
    const t = startTimer('t1', 90, ' Pasta ', T0 + 400)
    expect(t).toEqual({ id: 't1', label: 'Pasta', seconds: 90, status: 'running', endsAt: sec(90) })
  })

  it('never starts past the longest there is', () => {
    expect(startTimer('t1', MAX_TIMER_SECONDS + 500, '', T0).seconds).toBe(MAX_TIMER_SECONDS)
  })

  it('shows the full length on the tap, then counts down to zero and stays there', () => {
    const t = running()
    expect(timerLeftAt(t, T0 + 400)).toBe(300)
    expect(timerLeftAt(t, sec(1) + 5)).toBe(299)
    expect(timerLeftAt(t, sec(300))).toBe(0)
    expect(timerLeftAt(t, sec(400))).toBe(0)
  })

  it('fills up as it goes', () => {
    const t = running(100)
    expect(timerProgressAt(t, T0)).toBe(0)
    expect(timerProgressAt(t, sec(25))).toBe(0.25)
    expect(timerProgressAt(finishTimer(t), sec(101))).toBe(1)
  })
})

describe('applyTimerCommand', () => {
  it('holds what is left through a pause', () => {
    const paused = applyTimerCommand(running(), 'pause', sec(100))
    expect(paused).toMatchObject({ status: 'paused', left: 200 })
    expect(timerLeftAt(paused, sec(9000))).toBe(200)
    const resumed = applyTimerCommand(paused, 'resume', sec(1000))
    expect(resumed).toMatchObject({ status: 'running', endsAt: sec(1200) })
    expect(resumed).not.toHaveProperty('left')
  })

  it('adds a minute to a running timer and a paused one', () => {
    const t = applyTimerCommand(running(), 'add', sec(10))
    expect(t).toMatchObject({ seconds: 360, endsAt: sec(360) })
    const paused = applyTimerCommand(applyTimerCommand(running(), 'pause', sec(100)), 'add', sec(110))
    expect(paused).toMatchObject({ seconds: 360, left: 260 })
  })

  it('keeps to the longest there is', () => {
    const t = running(MAX_TIMER_SECONDS)
    expect(applyTimerCommand(t, 'add', T0)).toBe(t)
  })

  it('leaves a timer alone when the command has no effect', () => {
    const t = running()
    expect(applyTimerCommand(t, 'resume', sec(1))).toBe(t)
    const paused = applyTimerCommand(t, 'pause', sec(1))
    expect(applyTimerCommand(paused, 'pause', sec(2))).toBe(paused)
  })

  it('ignores everything once it has gone off', () => {
    const done = finishTimer(running())
    for (const cmd of ['pause', 'resume', 'add'] as const) expect(applyTimerCommand(done, cmd, sec(400))).toBe(done)
  })
})

describe('finishTimer', () => {
  it('goes off at the end it was counting to, however late that was noticed', () => {
    expect(finishTimer(running())).toEqual({ id: 't1', label: 'Pasta', seconds: 300, status: 'done', doneAt: sec(300) })
  })
})

describe('parseTimer', () => {
  it('reads back every state', () => {
    const t = running()
    expect(parseTimer(t, T0)).toEqual(t)
    const paused = applyTimerCommand(t, 'pause', sec(1))
    expect(parseTimer(paused, T0)).toEqual(paused)
    const done = finishTimer(t)
    expect(parseTimer(done, sec(301))).toEqual(done)
  })

  it('keeps a running timer whose end passed while the app was away', () => {
    const t = running()
    expect(parseTimer(t, sec(99999))).toEqual(t)
  })

  it('forgets a timer that went off long ago', () => {
    expect(parseTimer(finishTimer(running()), sec(300) + 31 * 60_000)).toBeNull()
  })

  it('rejects what does not read back as a timer', () => {
    const bad = [
      null,
      'x',
      {},
      { ...running(), id: '' },
      { ...running(), seconds: 0 },
      { ...running(), seconds: 1.5 },
      { ...running(), label: 3 },
      { ...running(), endsAt: 'soon' },
      { ...running(), status: 'paused' },
      { ...running(), status: 'boiling' },
    ]
    for (const raw of bad) expect(parseTimer(raw, T0)).toBeNull()
  })
})

describe('two copies of it', () => {
  it('agree on the same state, and on one gone off and one still running past its end', () => {
    const t = running()
    expect(sameTimer(t, { ...t })).toBe(true)
    expect(sameTimer(t, finishTimer(t))).toBe(true)
    expect(sameTimer(finishTimer(t), t)).toBe(true)
    expect(sameTimer(null, null)).toBe(true)
  })

  it('differ on anything else', () => {
    const t = running()
    const paused = applyTimerCommand(t, 'pause', sec(10))
    expect(sameTimer(t, null)).toBe(false)
    expect(sameTimer(t, paused)).toBe(false)
    expect(sameTimer(paused, applyTimerCommand(t, 'pause', sec(20)))).toBe(false)
    expect(sameTimer(paused, { ...paused })).toBe(true)
    expect(sameTimer(t, applyTimerCommand(t, 'add', sec(10)))).toBe(false)
    expect(sameTimer(t, { ...t, id: 't2' })).toBe(false)
  })
})
