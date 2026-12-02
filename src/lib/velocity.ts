// How fast a drag was moving when it let go, in px per ms. Read from the
// samples of the last 100ms rather than the last move alone: pointerup usually
// lands where the last pointermove did, which reads as standing still. A finger
// that held still before lifting reads 0, which is right.
const WINDOW_MS = 100

export function createVelocityTracker() {
  let samples: { t: number; pos: number }[] = []
  return {
    reset(t: number, pos: number) {
      samples = [{ t, pos }]
    },
    add(t: number, pos: number) {
      samples.push({ t, pos })
      while (samples.length > 2 && t - samples[0].t > WINDOW_MS) samples.shift()
    },
    velocity(now: number): number {
      const recent = samples.filter((s) => now - s.t <= WINDOW_MS)
      if (recent.length < 2) return 0
      const first = recent[0]
      const last = recent[recent.length - 1]
      return (last.pos - first.pos) / Math.max(1, last.t - first.t)
    },
  }
}
