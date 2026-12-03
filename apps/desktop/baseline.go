package main

import (
	"math"

	"github.com/egoist/mygo/ui"
)

// cssBaseline is how far to move a line of text so its baseline lands where
// Chrome puts it. Both put half the leading above the font's ascent, but
// Chrome rounds the baseline to the nearest pixel and MyGo rounds it up, so
// a line whose baseline falls in the lower half of a pixel sits one lower
// here. lh is the line height as a multiple of size.
func cssBaseline(size, lh float32) float32 { return cssBaselineOf(fontSans, size, lh) }

func cssBaselineOf(family string, size, lh float32) float32 {
	m := ui.Font{Family: family, Size: size}.Metrics()
	b := float64((size*lh-(m.Ascent+m.Descent))/2 + m.Ascent)
	return float32(math.Round(b) - math.Ceil(b-1e-3))
}
