// What plays while a focus session or the timer runs, and the sounds it can end
// on. Like the chime, nothing here is a file to fetch or cache: each loop is
// worked out once as plain samples, which a looping buffer then plays
// (running-sound.ts). Pure, so the loops can be tested without a sound card.
export const RUNNING_SOUNDS = ['none', 'tick', 'rain', 'waves', 'brown'] as const
export type RunningSound = (typeof RUNNING_SOUNDS)[number]

export const ALARM_SOUNDS = ['bell', 'gong', 'beeps'] as const
export type AlarmSound = (typeof ALARM_SOUNDS)[number]

type Random = () => number

/** Long enough that the ear doesn't catch the loop coming round. */
const NOISE_SECONDS = 12
/** A wave comes in over this long, and the loop holds two. */
const WAVE_SECONDS = 8
/** How long the end of a noise loop fades into its start. */
const SEAM_SECONDS = 1
const PEAK = 0.9
/** The soonest a tick can be scheduled and still start on time. */
const TICK_LEAD_SECONDS = 0.02

/**
 * Makes `samples` loop without a click: its last `seam` samples, the extra past
 * the loop's end, fade into the start. The result is that much shorter.
 */
export function loopable(samples: Float32Array, seam: number): Float32Array {
  const length = samples.length - seam
  const out = samples.slice(0, length)
  for (let i = 0; i < seam; i++) {
    const t = i / seam
    out[i] = samples[i] * Math.sqrt(t) + samples[length + i] * Math.sqrt(1 - t)
  }
  return out
}

function normalized(samples: Float32Array): Float32Array {
  let peak = 0
  for (const s of samples) peak = Math.max(peak, Math.abs(s))
  if (peak === 0) return samples
  return samples.map((s) => (s / peak) * PEAK)
}

// A tick, and a slightly lower tock a second later: a click of noise with a
// short ring in it, the way a clock's escapement sounds. Two seconds, so the
// buffer lands on the screen's seconds if it starts on one.
function ticking(rate: number, random: Random): Float32Array {
  const out = new Float32Array(rate * 2)
  for (const [start, freq] of [
    [0, 2400],
    [rate, 1900],
  ]) {
    const length = Math.floor(rate * 0.03)
    for (let i = 0; i < length; i++) {
      const t = i / rate
      const ring = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t / 0.006)
      const click = (random() * 2 - 1) * 0.5 * Math.exp(-t / 0.002)
      out[start + i] = ring + click
    }
  }
  return normalized(out)
}

// Noise with the highs rolled off, which reads as a low steady rush.
function brownNoise(length: number, random: Random): Float32Array {
  const out = new Float32Array(length)
  let last = 0
  for (let i = 0; i < length; i++) {
    last = (last + 0.02 * (random() * 2 - 1)) / 1.02
    out[i] = last
  }
  return out
}

// A hiss with its rumble taken out, for the rain as a whole, and a few dozen
// tiny high pings a second, for the drops.
function rain(rate: number, random: Random): Float32Array {
  const length = rate * (NOISE_SECONDS + SEAM_SECONDS)
  const out = new Float32Array(length)
  let low = 0
  let high = 0
  for (let i = 0; i < length; i++) {
    const white = random() * 2 - 1
    low += 0.55 * (white - low)
    high += 0.04 * (low - high)
    out[i] = (low - high) * 0.5
  }
  const drops = Math.floor((length / rate) * 40)
  for (let d = 0; d < drops; d++) {
    const start = Math.floor(random() * length)
    const freq = 1200 + random() * 3000
    const level = 0.05 + random() * 0.2
    const ring = Math.floor(rate * 0.01)
    for (let i = 0; i < ring && start + i < length; i++) {
      const t = i / rate
      out[start + i] += Math.sin(2 * Math.PI * freq * t) * level * Math.exp(-t / 0.003)
    }
  }
  return normalized(loopable(out, rate * SEAM_SECONDS))
}

// A low rush that swells and falls. The swell comes round exactly twice, so
// only the noise under it needs a seam.
function waves(rate: number, random: Random): Float32Array {
  const length = rate * WAVE_SECONDS * 2
  const noise = normalized(loopable(brownNoise(length + rate * SEAM_SECONDS, random), rate * SEAM_SECONDS))
  return noise.map((s, i) => s * (0.2 + 0.8 * Math.sin((Math.PI * i) / (rate * WAVE_SECONDS)) ** 2))
}

// The audio clock's time when a sound played then is heard on the next whole second.
function nextSecondAt(contextNow: number, wallMs: number, latency: number): number {
  return contextNow + (1000 - (wallMs % 1000)) / 1000 - latency
}

/** When to start a ticking loop so it's heard on the screen's seconds, with time left to schedule it. */
export function nextTickAt(contextNow: number, wallMs: number, latency: number): number {
  const at = nextSecondAt(contextNow, wallMs, latency)
  const soonest = contextNow + TICK_LEAD_SECONDS
  return at < soonest ? at + Math.ceil(soonest - at) : at
}

/** How far a loop begun at `startedAt` is heard from the screen's seconds, -0.5 to 0.5. */
export function tickDrift(startedAt: number, contextNow: number, wallMs: number, latency: number): number {
  const off = (startedAt - nextSecondAt(contextNow, wallMs, latency)) % 1
  return off - Math.round(off)
}

/** One turn of a running sound's loop, as mono samples between -1 and 1. */
export function renderLoop(
  sound: Exclude<RunningSound, 'none'>,
  rate: number,
  random: Random = Math.random,
): Float32Array {
  switch (sound) {
    case 'tick':
      return ticking(rate, random)
    case 'rain':
      return rain(rate, random)
    case 'waves':
      return waves(rate, random)
    case 'brown':
      return normalized(loopable(brownNoise(rate * (NOISE_SECONDS + SEAM_SECONDS), random), rate * SEAM_SECONDS))
  }
}
