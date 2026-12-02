// The sounds a countdown ends on, made on the spot with Web Audio, so there's
// no sound file to fetch or cache: a bell, a gong or a few beeps. The bell is two
// soft notes, up a fourth when focus ends and back down when a break does.
//
// iOS keeps audio silent until a page has started some inside a tap, and a
// timer ending is no tap, so Start calls unlockAudio() while it has one.
import type { AlarmSound } from './soundscapes'

type AudioCtor = typeof AudioContext

/** How often the timer's alarm rings again, and for how long before it gives up. */
const ALARM_EVERY_MS = 3500
const ALARM_FOR_MS = 30_000
/** Nothing stops the alarm for this long, so the first ring always gets through. */
const ALARM_HEARD_MS = 1500

let ctx: AudioContext | null = null

export function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor: AudioCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext
  if (!Ctor) return null
  ctx ??= new Ctor()
  return ctx
}

/** Whether a tap is still needed for sound to come out. */
export function audioLocked(): boolean {
  return ctx?.state !== 'running'
}

/** Call from a tap: lets a later chime play on iOS. */
export function unlockAudio(): void {
  const c = audioContext()
  if (!c) return
  if (c.state !== 'running') void c.resume()
  // A silent blip, started inside the gesture, is what iOS checks for.
  const gain = c.createGain()
  gain.gain.value = 0
  const osc = c.createOscillator()
  osc.connect(gain).connect(c.destination)
  osc.start()
  osc.stop(c.currentTime + 0.01)
}

// One bell note: a sine with a quick strike and a long fade, plus a quiet
// inharmonic partial for the metal.
function bell(c: AudioContext, to: AudioNode, freq: number, at: number, peak = 0.22, fade = 1.8) {
  const out = c.createGain()
  out.gain.setValueAtTime(0.0001, at)
  out.gain.exponentialRampToValueAtTime(peak, at + 0.01)
  out.gain.exponentialRampToValueAtTime(0.0001, at + fade)
  out.connect(to)
  for (const [ratio, level] of [
    [1, 1],
    [2.76, 0.12],
  ]) {
    const osc = c.createOscillator()
    const g = c.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq * ratio
    g.gain.value = level
    osc.connect(g).connect(out)
    osc.start(at)
    osc.stop(at + fade + 0.1)
  }
}

function beep(c: AudioContext, to: AudioNode, at: number) {
  const out = c.createGain()
  out.gain.setValueAtTime(0.0001, at)
  out.gain.exponentialRampToValueAtTime(0.12, at + 0.008)
  out.gain.setValueAtTime(0.12, at + 0.11)
  out.gain.exponentialRampToValueAtTime(0.0001, at + 0.14)
  out.connect(to)
  const osc = c.createOscillator()
  osc.type = 'triangle'
  osc.frequency.value = 1320
  osc.connect(out)
  osc.start(at)
  osc.stop(at + 0.16)
}

function ring(c: AudioContext, to: AudioNode, sound: AlarmSound, after: 'focus' | 'break') {
  const now = c.currentTime + 0.02
  switch (sound) {
    case 'bell': {
      const [first, second] = after === 'focus' ? [659.25, 880] : [880, 659.25]
      bell(c, to, first, now)
      bell(c, to, second, now + 0.22)
      return
    }
    case 'gong':
      bell(c, to, 196, now, 0.32, 3.4)
      bell(c, to, 293.66, now, 0.1, 2.6)
      return
    case 'beeps':
      for (const offset of [0, 0.2, 0.4]) beep(c, to, now + offset)
      return
  }
}

export function playChime(after: 'focus' | 'break', sound: AlarmSound = 'bell'): void {
  const c = audioContext()
  if (!c) return
  if (c.state === 'suspended') void c.resume()
  ring(c, c.destination, sound, after)
}

let silence: (() => void) | null = null

/** Stop the timer's alarm, if it's ringing. */
export function silenceAlarm(): void {
  silence?.()
}

// Typing in a field is writing, not answering the alarm.
function isTyping(e: Event): boolean {
  return e.type === 'keydown' && e.target instanceof Element && !!e.target.closest('input, textarea, select, [contenteditable]')
}

/**
 * The timer's alarm: rings again and again, since it may be across the room,
 * until a tap or a key stops it, or until it gives up by itself. A tap already on
 * its way when it starts doesn't count, or the first ring would never be heard.
 */
export function ringAlarm(sound: AlarmSound): void {
  silenceAlarm()
  const c = audioContext()
  if (!c) return
  if (c.state === 'suspended') void c.resume()
  // Its own output, so stopping cuts off the notes already started too.
  const out = c.createGain()
  out.connect(c.destination)
  ring(c, out, sound, 'focus')
  const again = setInterval(() => ring(c, out, sound, 'focus'), ALARM_EVERY_MS)
  const giveUp = setTimeout(silenceAlarm, ALARM_FOR_MS)
  const startedAt = Date.now()
  const onInput = (e: Event) => {
    if (Date.now() - startedAt >= ALARM_HEARD_MS && !isTyping(e)) silenceAlarm()
  }
  silence = () => {
    silence = null
    clearInterval(again)
    clearTimeout(giveUp)
    window.removeEventListener('pointerdown', onInput)
    window.removeEventListener('keydown', onInput)
    out.gain.setTargetAtTime(0, c.currentTime, 0.05)
  }
  window.addEventListener('pointerdown', onInput)
  window.addEventListener('keydown', onInput)
}
