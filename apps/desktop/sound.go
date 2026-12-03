package main

// The web app's sounds, made the same way with no files: the end chimes
// (src/lib/chime.ts) and what plays under a running session
// (src/lib/soundscapes.ts, src/lib/running-sound.ts), rendered to samples
// and played through MyGo's audio package.

import (
	"math"
	"math/rand/v2"
	"sync"

	"github.com/egoist/mygo/audio"
)

const sampleRate = 48000

var runningLevel = map[string]float64{"tick": 0.3, "rain": 0.2, "waves": 0.3, "brown": 0.3}

// sounds keeps the rendered loops and the one playing.
var sounds struct {
	sync.Mutex
	loops   map[string]*audio.Sound
	playing string
	player  *audio.Player
}

func normalized(s []float32) []float32 {
	peak := float32(0)
	for _, v := range s {
		peak = max(peak, float32(math.Abs(float64(v))))
	}
	if peak == 0 {
		return s
	}
	for i := range s {
		s[i] = s[i] / peak * 0.9
	}
	return s
}

// loopable fades a loop's last `seam` samples into its start, so it loops
// without a click.
func loopable(s []float32, seam int) []float32 {
	n := len(s) - seam
	out := append([]float32(nil), s[:n]...)
	for i := 0; i < seam; i++ {
		t := float64(i) / float64(seam)
		out[i] = s[i]*float32(math.Sqrt(t)) + s[n+i]*float32(math.Sqrt(1-t))
	}
	return out
}

func brown(n int) []float32 {
	out := make([]float32, n)
	last := 0.0
	for i := range out {
		last = (last + 0.02*(rand.Float64()*2-1)) / 1.02
		out[i] = float32(last)
	}
	return out
}

// renderLoop is one turn of a running sound's loop.
func renderLoop(kind string) []float32 {
	r := sampleRate
	switch kind {
	case "tick":
		out := make([]float32, r*2)
		for _, p := range [][2]float64{{0, 2400}, {float64(r), 1900}} {
			for i := 0; i < r*3/100; i++ {
				t := float64(i) / float64(r)
				ring := math.Sin(2*math.Pi*p[1]*t) * math.Exp(-t/0.006)
				click := (rand.Float64()*2 - 1) * 0.5 * math.Exp(-t/0.002)
				out[int(p[0])+i] = float32(ring + click)
			}
		}
		return normalized(out)
	case "rain":
		n := r * 13
		out := make([]float32, n)
		low, high := 0.0, 0.0
		for i := range out {
			white := rand.Float64()*2 - 1
			low += 0.55 * (white - low)
			high += 0.04 * (low - high)
			out[i] = float32((low - high) * 0.5)
		}
		for d := 0; d < n/r*40; d++ {
			start := rand.IntN(n)
			freq := 1200 + rand.Float64()*3000
			level := 0.05 + rand.Float64()*0.2
			for i := 0; i < r/100 && start+i < n; i++ {
				t := float64(i) / float64(r)
				out[start+i] += float32(math.Sin(2*math.Pi*freq*t) * level * math.Exp(-t/0.003))
			}
		}
		return normalized(loopable(out, r))
	case "waves":
		n := r * 16
		noise := normalized(loopable(brown(n+r), r))
		for i := range noise {
			s := math.Sin(math.Pi * float64(i) / float64(r*8))
			noise[i] *= float32(0.2 + 0.8*s*s)
		}
		return noise
	case "brown":
		return normalized(loopable(brown(r*13), r))
	}
	return nil
}

// setRunningSound plays the loop for kind ("none" for silence), once.
func setRunningSound(kind string) {
	sounds.Lock()
	defer sounds.Unlock()
	if sounds.playing == kind {
		return
	}
	if sounds.player != nil {
		sounds.player.Stop()
		sounds.player = nil
	}
	sounds.playing = kind
	if kind == "none" || kind == "" {
		return
	}
	if sounds.loops == nil {
		sounds.loops = map[string]*audio.Sound{}
	}
	s := sounds.loops[kind]
	if s == nil {
		s = audio.NewSound(sampleRate, 1, renderLoop(kind))
		sounds.loops[kind] = s
	}
	p := s.NewPlayer().SetLoop(true).SetVolume(runningLevel[kind])
	p.Play()
	sounds.player = p
}

// envelope is the web's gain ramps: up to peak in `rise`, down to nothing
// by `fade`, exponentially, as exponentialRampToValueAtTime does.
func envelope(t, rise, hold, fade, peak float64) float64 {
	const floor = 0.0001
	switch {
	case t < rise:
		return floor * math.Pow(peak/floor, t/rise)
	case t < hold:
		return peak
	case t < fade:
		return peak * math.Pow(floor/peak, (t-hold)/(fade-hold))
	}
	return 0
}

// chime renders the end sound: a bell's two notes, a gong, or three beeps.
func chime(after, kind string) []float32 {
	r := float64(sampleRate)
	out := make([]float32, int(r*3.6))
	bell := func(freq, at, peak, fade float64) {
		for i := 0; i < int(r*(fade+0.1)) && int(at*r)+i < len(out); i++ {
			t := float64(i) / r
			v := math.Sin(2*math.Pi*freq*t) + 0.12*math.Sin(2*math.Pi*freq*2.76*t)
			out[int(at*r)+i] += float32(v * envelope(t, 0.01, 0.01, fade, peak))
		}
	}
	switch kind {
	case "gong":
		bell(196, 0.02, 0.32, 3.4)
		bell(293.66, 0.02, 0.1, 2.6)
	case "beeps":
		for _, off := range []float64{0, 0.2, 0.4} {
			at := int((0.02 + off) * r)
			for i := 0; i < int(0.16*r) && at+i < len(out); i++ {
				t := float64(i) / r
				ph := math.Mod(1320*t, 1)
				tri := 4*math.Abs(ph-0.5) - 1
				out[at+i] += float32(tri * envelope(t, 0.008, 0.11, 0.14, 0.12))
			}
		}
	default:
		first, second := 659.25, 880.0
		if after == "break" {
			first, second = second, first
		}
		bell(first, 0.02, 0.22, 1.8)
		bell(second, 0.24, 0.22, 1.8)
	}
	return out
}

// playChime rings the end sound, unless the sound is off.
func playChime(after, kind string) {
	audio.NewSound(sampleRate, 1, chime(after, kind)).Play()
}
