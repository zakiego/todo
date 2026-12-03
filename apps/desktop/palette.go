package main

// The web app's design tokens (src/styles/app.css and PROJECT_COLORS in
// src/lib/constants.ts), written in the same oklch values and converted to
// sRGB, so the desktop app draws in exactly the web's colors.

import (
	"math"

	"github.com/egoist/mygo/ui"
)

// oklch converts an oklch color (lightness 0..1, chroma, hue in degrees) to
// sRGB, as a browser does for `oklch(L C H / alpha)`.
func oklch(l, c, h float64, alpha ...float32) ui.Color {
	hr := h * math.Pi / 180
	a, b := c*math.Cos(hr), c*math.Sin(hr)
	l_ := l + 0.3963377774*a + 0.2158037573*b
	m_ := l - 0.1055613458*a - 0.0638541728*b
	s_ := l - 0.0894841775*a - 1.2914855480*b
	L, M, S := l_*l_*l_, m_*m_*m_, s_*s_*s_
	r := 4.0767416621*L - 3.3077115913*M + 0.2309699292*S
	g := -1.2684380046*L + 2.6097574011*M - 0.3413193965*S
	bl := -0.0041960863*L - 0.7034186147*M + 1.7076147010*S
	enc := func(x float64) uint8 {
		if x <= 0.0031308 {
			x = 12.92 * x
		} else {
			x = 1.055*math.Pow(x, 1/2.4) - 0.055
		}
		return uint8(math.Round(math.Max(0, math.Min(1, x)) * 255))
	}
	al := float32(1)
	if len(alpha) > 0 {
		al = alpha[0]
	}
	return ui.RGBA(enc(r), enc(g), enc(bl), al)
}

// palette is the web's tokens for one theme.
type palette struct {
	dark                                bool
	background, foreground              ui.Color
	card                                ui.Color
	primary, primaryForeground          ui.Color
	muted, mutedForeground              ui.Color
	accent                              ui.Color
	destructive                         ui.Color
	border, input, ring                 ui.Color
	brand                               ui.Color
	dotToday, dotTomorrow, dotLater     ui.Color
	dotNextWeek, dotNone                ui.Color
	prioHigh, prioMedium, prioLow       ui.Color
	inProgress, chartFocus              ui.Color
	sidebar, sidebarAccent, sidebarLine ui.Color
}

var lightPalette = palette{
	background:        oklch(0.988, 0.005, 85),
	foreground:        oklch(0.20, 0.012, 60),
	card:              oklch(1, 0, 0),
	primary:           oklch(0.24, 0.014, 60),
	primaryForeground: oklch(0.985, 0.003, 85),
	muted:             oklch(0.965, 0.005, 85),
	mutedForeground:   oklch(0.52, 0.012, 60),
	accent:            oklch(0.955, 0.006, 85),
	destructive:       oklch(0.58, 0.2, 27),
	border:            oklch(0.92, 0.006, 85),
	input:             oklch(0.91, 0.006, 85),
	ring:              oklch(0.72, 0.15, 66),
	brand:             oklch(0.72, 0.15, 66),
	dotToday:          oklch(0.72, 0.15, 66),
	dotTomorrow:       oklch(0.60, 0.2, 300),
	dotLater:          oklch(0.64, 0.14, 156),
	dotNextWeek:       oklch(0.64, 0.11, 215),
	dotNone:           oklch(0.70, 0.02, 80),
	prioHigh:          oklch(0.58, 0.2, 27),
	prioMedium:        oklch(0.70, 0.16, 68),
	prioLow:           oklch(0.62, 0.13, 250),
	inProgress:        oklch(0.78, 0.17, 95),
	chartFocus:        oklch(0.66, 0.14, 90),
	sidebar:           oklch(0.98, 0.005, 85),
	sidebarAccent:     oklch(0.955, 0.006, 85),
	sidebarLine:       oklch(0.92, 0.006, 85),
}

var darkPalette = palette{
	dark:              true,
	background:        oklch(0.155, 0.005, 75),
	foreground:        oklch(0.96, 0.004, 85),
	card:              oklch(0.195, 0.006, 75),
	primary:           oklch(0.96, 0.004, 85),
	primaryForeground: oklch(0.20, 0.006, 75),
	muted:             oklch(0.23, 0.006, 75),
	mutedForeground:   oklch(0.66, 0.008, 80),
	accent:            oklch(0.25, 0.006, 75),
	destructive:       oklch(0.64, 0.19, 27),
	border:            oklch(0.27, 0.006, 75),
	input:             oklch(0.29, 0.006, 75),
	ring:              oklch(0.76, 0.14, 66),
	brand:             oklch(0.77, 0.14, 66),
	dotToday:          oklch(0.78, 0.14, 66),
	dotTomorrow:       oklch(0.70, 0.17, 300),
	dotLater:          oklch(0.72, 0.13, 156),
	dotNextWeek:       oklch(0.72, 0.1, 215),
	dotNone:           oklch(0.55, 0.02, 80),
	prioHigh:          oklch(0.68, 0.19, 27),
	prioMedium:        oklch(0.78, 0.15, 70),
	prioLow:           oklch(0.70, 0.13, 250),
	inProgress:        oklch(0.84, 0.16, 97),
	chartFocus:        oklch(0.66, 0.13, 95),
	sidebar:           oklch(0.17, 0.005, 75),
	sidebarAccent:     oklch(0.24, 0.006, 75),
	sidebarLine:       oklch(0.27, 0.006, 75),
}

// tint is a color at an opacity, as Tailwind's `bg-accent/60`.
func tint(c ui.Color, alpha float32) ui.Color {
	c.A = uint8(float32(c.A) * alpha)
	return c
}

// projectTone is a project or tag color: the dot and its 14% chip fill.
type projectTone struct{ dot, soft ui.Color }

var projectTones = map[string][3]float64{
	"amber":   {0.72, 0.15, 66},
	"orange":  {0.68, 0.17, 45},
	"rose":    {0.64, 0.2, 12},
	"violet":  {0.60, 0.2, 300},
	"blue":    {0.62, 0.15, 250},
	"cyan":    {0.68, 0.12, 210},
	"emerald": {0.64, 0.14, 156},
	"lime":    {0.72, 0.16, 130},
	"slate":   {0.60, 0.02, 260},
}

func toneOf(key string) projectTone {
	v, ok := projectTones[key]
	if !ok {
		v = projectTones["slate"]
	}
	return projectTone{dot: oklch(v[0], v[1], v[2]), soft: oklch(v[0], v[1], v[2], 0.14)}
}

func (p *palette) priority(prio string) (ui.Color, bool) {
	switch prio {
	case "high":
		return p.prioHigh, true
	case "medium":
		return p.prioMedium, true
	case "low":
		return p.prioLow, true
	}
	return ui.Color{}, false
}

// theme is MyGo's theme in the web's tokens, so the stock widgets (inputs,
// popovers, menus, toasts) match the custom ones.
func (p *palette) theme(base *ui.Theme) *ui.Theme {
	t := *base
	t.Dark = p.dark
	t.Background = p.background
	t.Surface = p.card
	t.SurfaceHover = p.accent
	t.SurfacePressed = p.accent
	t.Border = p.input
	t.Text = p.foreground
	t.TextMuted = p.mutedForeground
	t.Accent = p.primary
	t.AccentHover = tint(p.primary, 0.9)
	t.AccentPressed = tint(p.primary, 0.8)
	t.AccentText = p.primaryForeground
	t.InactiveAccent = p.primary
	t.Danger = p.destructive
	t.Warning = p.prioMedium
	t.Success = p.dotLater
	t.Selection = tint(p.brand, 0.3)
	t.Focus = tint(p.ring, 0.5)
	t.Radius = 8
	t.FontSize = 14
	t.Font = fontSans
	return &t
}
