// Plays the sound under a running session: one looping buffer at a time, faded
// in and out so it never clicks. The audio clock does the looping, not a timer,
// so a hidden tab's throttled timers don't make the ticking limp. The audio clock
// isn't the screen's clock, though, so a check every second puts ticking that has
// slipped back on the digits.
import { audioContext } from './chime'
import { nextTickAt, renderLoop, tickDrift, type RunningSound } from './soundscapes'

/** How loud each one plays: a tick is short, so it can stand to peak higher than a steady rush. */
const LEVEL: Record<Exclude<RunningSound, 'none'>, number> = {
  tick: 0.3,
  rain: 0.2,
  waves: 0.3,
  brown: 0.3,
}
const FADE_S = 0.4
const PREVIEW_MS = 3500
/** How far ticking can slip off the digits before it's started again. */
const MAX_DRIFT_S = 0.05
const RESYNC_FADE_S = 0.01

interface Playing {
  sound: RunningSound
  source: AudioBufferSourceNode
  gain: GainNode
  /** The audio clock's time when the loop began: a tick falls a whole number of seconds after it. */
  startedAt: number
}

let playing: Playing | null = null
// What the session wants, which a preview gives way back to.
let wanted: RunningSound = 'none'
let previewEnds: ReturnType<typeof setTimeout> | null = null
let stepCheck: ReturnType<typeof setInterval> | null = null
const buffers = new Map<RunningSound, AudioBuffer>()

function bufferFor(c: AudioContext, sound: Exclude<RunningSound, 'none'>): AudioBuffer {
  const cached = buffers.get(sound)
  if (cached) return cached
  const samples = renderLoop(sound, c.sampleRate)
  const buffer = c.createBuffer(1, samples.length, c.sampleRate)
  buffer.getChannelData(0).set(samples)
  buffers.set(sound, buffer)
  return buffer
}

// Sound leaves the speaker this long after it's played. Safari has no outputLatency.
function latencyOf(c: AudioContext): number {
  return c.outputLatency || c.baseLatency || 0
}

function stop(c: AudioContext, fade = FADE_S) {
  if (stepCheck !== null) clearInterval(stepCheck)
  stepCheck = null
  if (!playing) return
  const { source, gain } = playing
  const now = c.currentTime
  gain.gain.cancelScheduledValues(now)
  gain.gain.setValueAtTime(gain.gain.value, now)
  gain.gain.linearRampToValueAtTime(0, now + fade)
  source.stop(now + fade)
  playing = null
}

function begin(c: AudioContext, sound: Exclude<RunningSound, 'none'>) {
  const source = c.createBufferSource()
  source.buffer = bufferFor(c, sound)
  source.loop = true
  const gain = c.createGain()
  source.connect(gain).connect(c.destination)
  // Ticking starts on the next whole second, in step with the digits.
  const at = sound === 'tick' ? nextTickAt(c.currentTime, Date.now(), latencyOf(c)) : c.currentTime
  gain.gain.setValueAtTime(0, c.currentTime)
  gain.gain.linearRampToValueAtTime(LEVEL[sound], at + (sound === 'tick' ? 0.01 : FADE_S))
  source.start(at)
  playing = { sound, source, gain, startedAt: at }
  if (sound === 'tick') stepCheck = setInterval(() => keepInStep(c), 1000)
}

// A context that was suspended (a locked phone, a start before the first tap)
// lost that time on its clock, and the two clocks drift apart anyway. A suspended
// clock isn't moving, so the check waits for it to run again.
function keepInStep(c: AudioContext) {
  if (playing?.sound !== 'tick' || c.state !== 'running') return
  if (Math.abs(tickDrift(playing.startedAt, c.currentTime, Date.now(), latencyOf(c))) < MAX_DRIFT_S) return
  stop(c, RESYNC_FADE_S)
  begin(c, 'tick')
}

function play(sound: RunningSound) {
  if ((playing?.sound ?? 'none') === sound) return
  const c = audioContext()
  if (!c) return
  stop(c)
  if (sound === 'none') return
  if (c.state === 'suspended') void c.resume()
  begin(c, sound)
}

/** What should play for now, 'none' for silence. A preview under way ends here. */
export function setRunningSound(sound: RunningSound): void {
  wanted = sound
  if (previewEnds !== null) clearTimeout(previewEnds)
  previewEnds = null
  play(sound)
}

/** A few seconds of a sound, picked in the settings, then back to what was playing. */
export function previewRunningSound(sound: RunningSound): void {
  if (previewEnds !== null) clearTimeout(previewEnds)
  play(sound)
  previewEnds = setTimeout(() => {
    previewEnds = null
    play(wanted)
  }, PREVIEW_MS)
}
