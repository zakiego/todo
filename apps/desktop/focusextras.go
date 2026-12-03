package main

// What sits around the Focus and Timer rings, as on the web: the settings
// popover (src/components/FocusSettings.tsx), the scratchpad dock with its
// Todo tab (src/components/FocusScratchpad.tsx), "Just the time"
// (src/components/JustTheTime.tsx), the other timer faces, and the sounds.

import (
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// focusPrefs are the web's per-device Focus prefs (src/lib/focus-prefs.ts).
type focusPrefs struct {
	Mode         string `json:"mode,omitempty"` // "timer" or "stopwatch"
	FocusMinutes int    `json:"focusMinutes,omitempty"`
	ShortBreak   int    `json:"shortBreakMinutes,omitempty"`
	LongBreak    int    `json:"longBreakMinutes,omitempty"`
	LongEvery    int    `json:"longBreakEvery,omitempty"`
	Face         string `json:"timerFace,omitempty"`
	SoundOff     bool   `json:"soundOff,omitempty"`
	Running      string `json:"runningSound,omitempty"`
	Alarm        string `json:"alarmSound,omitempty"`
	PadOpen      bool   `json:"scratchpadOpen,omitempty"`
	PadTab       string `json:"padTab,omitempty"`
}

func (p *focusPrefs) withDefaults() focusPrefs {
	q := *p
	if q.Mode == "" {
		q.Mode = "timer"
	}
	if q.FocusMinutes == 0 {
		q.FocusMinutes = 25
	}
	if q.ShortBreak == 0 {
		q.ShortBreak = 5
	}
	if q.LongBreak == 0 {
		q.LongBreak = 15
	}
	if q.LongEvery == 0 {
		q.LongEvery = 4
	}
	if q.Face == "" {
		q.Face = "ring"
	}
	if q.Running == "" {
		q.Running = "none"
	}
	if q.Alarm == "" {
		q.Alarm = "bell"
	}
	if q.PadTab == "" {
		q.PadTab = "scratchpad"
	}
	return q
}

func (a *app) prefs() focusPrefs { return a.cfg.Focus.withDefaults() }

func (a *app) setPrefs(change func(*focusPrefs)) {
	p := a.prefs()
	change(&p)
	a.cfg.Focus = p
	_ = saveConfig(a.cfgPath, a.cfg)
}

// --- Settings popover

func (a *app) focusSettings(c *ui.Context, anchor ui.Element) {
	x := &a.x
	ui.PopoverBase(c, anchor, &x.settingsOpen, func(panel ui.Element) {
		p := a.prefs()
		panel.AttachTo(anchor, ui.AnchorBottomRight, ui.AnchorTopRight).Margin(6, 0, 0, 0).Width(352).Radius(12).Background(pal.card).Border(1, pal.border).
			Shadow(0, 12, 32, 0, ui.RGBA(0, 0, 0, 0.1)).Clip()
		ui.Scroll(c).MaxHeight(560).Children(func() {
			ui.Column(c).Children(func() {
				head := func(t string) {
					ui.Text(c, strings.ToUpper(t)).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).FontWeight(600).LetterSpacing(0.4).TextColor(pal.mutedForeground).Padding(14, 16, 8, 16)
				}
				block := func(fn func()) {
					ui.Column(c).Padding(0, 16, 14, 16).Gap(8).BorderWidth(0, 0, 1, 0).BorderColor(pal.border).Children(fn)
				}
				head("Timer")
				block(func() {
					ui.Row(c).Gap(6).Children(func() {
						segPill(c, "Countdown", "", p.Mode == "timer", func() { a.setPrefs(func(q *focusPrefs) { q.Mode = "timer" }) })
						segPill(c, "Stopwatch", "", p.Mode == "stopwatch", func() { a.setPrefs(func(q *focusPrefs) { q.Mode = "stopwatch" }) })
					})
					stepper(c, "Focus", p.FocusMinutes, "min", 5, 180, 5, func(v int) { a.setPrefs(func(q *focusPrefs) { q.FocusMinutes = v }) })
					stepper(c, "Short break", p.ShortBreak, "min", 1, 60, 1, func(v int) { a.setPrefs(func(q *focusPrefs) { q.ShortBreak = v }) })
					stepper(c, "Long break", p.LongBreak, "min", 5, 90, 5, func(v int) { a.setPrefs(func(q *focusPrefs) { q.LongBreak = v }) })
					stepper(c, "Long break after", p.LongEvery, "sessions", 2, 12, 1, func(v int) { a.setPrefs(func(q *focusPrefs) { q.LongEvery = v }) })
				})
				head("Style")
				block(func() {
					ui.Row(c).Gap(6).Wrap().Children(func() {
						for _, f := range [][3]string{{"ring", "Ring", "circle"}, {"ticks", "Ticks", "loader"}, {"bar", "Bar", "chart-no-axes-column"}, {"digits", "Digits", "hash"}} {
							segPill(c, f[1], f[2], p.Face == f[0], func() { a.setPrefs(func(q *focusPrefs) { q.Face = f[0] }) })
						}
					})
				})
				head("Sound")
				ui.Column(c).Padding(0, 16, 14, 16).Gap(8).Children(func() {
					ui.Row(c).AlignItems(ui.Center).Children(func() {
						ui.Text(c, "Play sounds").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).Grow(1)
						on := !p.SoundOff
						if ui.Switch(c.Key("sound"), &on).Label("Play sounds").Changed() {
							a.setPrefs(func(q *focusPrefs) { q.SoundOff = !on })
						}
					})
					ui.Text(c, "While it runs").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground)
					ui.Row(c).Gap(6).Wrap().Children(func() {
						for _, s := range [][2]string{{"none", "Off"}, {"tick", "Ticking"}, {"rain", "Rain"}, {"waves", "Waves"}, {"brown", "Brown noise"}} {
							segPill(c, s[1], "", p.Running == s[0], func() { a.setPrefs(func(q *focusPrefs) { q.Running = s[0] }) })
						}
					})
					ui.Text(c, "When it ends").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground)
					ui.Row(c).Gap(6).Wrap().Children(func() {
						for _, s := range [][2]string{{"bell", "Bell"}, {"gong", "Gong"}, {"beeps", "Beeps"}} {
							segPill(c, s[1], "", p.Alarm == s[0], func() {
								a.setPrefs(func(q *focusPrefs) { q.Alarm = s[0] })
								if !p.SoundOff {
									a.chime("focus", s[0])
								}
							})
						}
					})
				})
			})
		})
	})
}

// segPill is a choice in the settings: ink when chosen, outlined when not.
func segPill(c *ui.Context, label, iconName string, on bool, onClick func()) {
	b := ui.ButtonBase(c.Key(label)).Label(label).Height(36).PaddingX(14).Gap(6).AlignItems(ui.Center).Radius(18).Cursor(ui.CursorPointer)
	if on {
		b.Background(pal.primary).TextColor(pal.primaryForeground)
	} else {
		b.Border(1, pal.border).Background(pal.background)
		if b.Hovered() {
			b.Background(pal.accent)
		}
	}
	b.Children(func() {
		if iconName != "" {
			ui.Icon(c, icon(iconName)).Size(14, 14)
		}
		ui.Text(c, label).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500)
	})
	b.OnClick(onClick)
}

// stepper is "Focus  (−) 25 min (+)".
func stepper(c *ui.Context, label string, v int, unit string, lo, hi, step int, set func(int)) {
	ui.Row(c.Key(label)).Height(40).AlignItems(ui.Center).Gap(8).Children(func() {
		ui.Text(c, label).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).Grow(1)
		round := func(name, l string, d int) {
			b := ui.ButtonBase(c.Key(l)).Label(l).Size(32, 32).Radius(16).Center().Border(1, pal.border).Cursor(ui.CursorPointer)
			if b.Hovered() {
				b.Background(pal.accent)
			}
			b.Children(func() { ui.Icon(c, icon(name)).Size(14, 14) })
			b.OnClick(func() { set(min(hi, max(lo, v+d))) })
		}
		round("minus", "Less "+strings.ToLower(label), -step)
		mono(c, fmt.Sprintf("%d %s", v, unit), 12).Width(88).TextAlign(ui.Center)
		round("plus", "More "+strings.ToLower(label), step)
	})
}

// --- Faces

// face draws the time in the chosen style: the ring, sixty ticks, a bar, or
// the digits alone.
func (a *app) face(c *ui.Context, tone ui.Color, frac float64, state, digits, caption string, inside func()) {
	switch a.prefs().Face {
	case "ticks":
		const size = 320
		lit := int(math.Round(frac * 60))
		if state != "" && frac > 0 && lit == 0 {
			lit = 1
		}
		ui.Box(c.Key("ticks")).Size(size, size).Center().Draw(func(p *ui.Painter, r ui.Rect) {
			cx, cy := r.X+r.W/2, r.Y+r.H/2
			for i := 0; i < 60; i++ {
				ang := -math.Pi/2 + 2*math.Pi*float64(i)/60
				major := i%5 == 0
				in, out := float32(0.40*size), float32(0.46*size)
				if major {
					in = 0.38 * size
				}
				var t ui.Path
				t.Cap(ui.RoundCap)
				t.MoveTo(cx+in*float32(math.Cos(ang)), cy+in*float32(math.Sin(ang)))
				t.LineTo(cx+out*float32(math.Cos(ang)), cy+out*float32(math.Sin(ang)))
				col := mix(tone, pal.muted, 0.18)
				if i < lit {
					col = tone
				}
				w := float32(2.5)
				if major {
					w = 3.5
				}
				p.StrokePath(&t, w, col)
			}
		}).Children(func() { faceDigits(c, digits, caption, 0.19*size, inside) })
	case "bar":
		ui.Column(c.Key("bar")).Width(320).Gap(14).AlignItems(ui.Center).Children(func() {
			faceDigits(c, digits, caption, 80, inside)
			ui.Box(c).Height(8).FillWidth().Radius(4).Background(mix(tone, pal.muted, 0.18)).Children(func() {
				ui.Box(c).Height(8).WidthPercent(float32(math.Min(1, frac) * 100)).Radius(4).Background(tone)
			})
		})
	case "digits":
		ui.Column(c.Key("digits")).Width(320).Height(200).Center().Children(func() { faceDigits(c, digits, caption, 96, inside) })
	default:
		ring(c, tone, frac, state, digits, caption, inside)
	}
}

func faceDigits(c *ui.Context, digits, caption string, fs float32, inside func()) {
	if inside != nil {
		inside()
		return
	}
	ui.Column(c).AlignItems(ui.Center).Children(func() {
		ui.Text(c, digits).Font(fontMono).FontSize(fs).FontWeight(600).LetterSpacing(-0.025 * fs).LineHeight(1).NoWrap()
		if caption != "" {
			ui.Text(c, caption).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500).TextColor(pal.mutedForeground).MarginTop(10)
		}
	})
}

// justTheTime is the web's "Just the time": the digits over the whole
// window, and a tap anywhere to come back.
func (a *app) justTheTime(c *ui.Context, digits string) {
	b := ui.ButtonBase(c.Key("bare")).Label("Come back").Fill().Background(pal.background).Center().Cursor(ui.CursorPointer)
	b.Children(func() {
		ui.Text(c, digits).Font(fontMono).FontSize(300).Top(cssBaseline(300, 1)).FontWeight(600).LetterSpacing(-7.5).LineHeight(1).NoWrap()
		ui.Text(c, "Tap anywhere to come back").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground).Absolute().Bottom(28)
	})
	b.OnClick(func() { a.x.bare = false })
	if c.Shortcut(0, ui.KeyEscape) {
		a.x.bare = false
	}
}

// --- The scratchpad dock

// padsDock is the two pads behind tabs, docked down the right side.
func (a *app) padsDock(c *ui.Context, width float32) {
	x := &a.x
	p := a.prefs()
	if !x.padsLoaded {
		x.padsLoaded = true
		a.loadPads()
	}
	a.savePads(false)
	if x.padDirty {
		c.After(time.Second)
	}
	ui.Column(c).Width(width).Shrink(0).PaddingTop(40).BorderWidth(0, 0, 0, 1).BorderColor(pal.border).Background(pal.background).Children(func() {
		ui.Row(c).Height(44).PaddingX(24).AlignItems(ui.Center).Children(func() {
			ui.Row(c).Padding(3).Radius(8).Background(pal.muted).Children(func() {
				for _, t := range [][2]string{{"scratchpad", "Scratchpad"}, {"todo", "Todo"}} {
					b := ui.ButtonBase(c.Key(t[0])).Label(t[1]).Height(26).PaddingX(10).Radius(6).Center().Cursor(ui.CursorPointer)
					if p.PadTab == t[0] {
						b.Background(pal.card).Shadow(0, 1, 2, 0, ui.RGBA(0, 0, 0, 0.06))
					} else {
						b.TextColor(pal.mutedForeground)
					}
					b.Children(func() {
						ui.Text(c, t[1]).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).FontWeight(500)
					})
					b.OnClick(func() { a.setPrefs(func(q *focusPrefs) { q.PadTab = t[0] }) })
				}
			})
			ui.Spacer(c)
			iconButton(c, "x", "Close scratchpad", 32, func() { a.setPrefs(func(q *focusPrefs) { q.PadOpen = false }) })
		})
		ui.Scroll(c).Grow(1).Children(func() {
			ui.Column(c).Padding(8, 24, 40, 24).Children(func() {
				if p.PadTab == "todo" {
					if x.todoPad.view(c, "todo", "Plan your next focus session here. When it starts, this list moves onto the scratchpad.", 15) {
						x.padDirty, x.padEdited = true, a.now()
					}
					return
				}
				if x.scratch.view(c, "scratch", "Park stray thoughts here. When a focus session stops, they're saved with it.", 15) {
					x.padDirty, x.padEdited = true, a.now()
				}
			})
		})
	})
}

func (a *app) loadPads() {
	callInto(a, "get_scratchpad", nil, "load the scratchpad", func(r struct {
		Text string `json:"text"`
	}) {
		a.x.scratch.setText(r.Text)
	})
	callInto(a, "get_todo_pad", nil, "load the Todo pad", func(r struct {
		Text string `json:"text"`
	}) {
		a.x.todoPad.setText(r.Text)
	})
}

// savePads sends both pads once typing has paused, last save wins.
func (a *app) savePads(force bool) {
	x := &a.x
	if !x.padDirty || (!force && a.now().Sub(x.padEdited) < time.Second) {
		return
	}
	x.padDirty = false
	callInto(a, "update_scratchpad", map[string]any{"text": x.scratch.text()}, "save the scratchpad", func(any) {})
	callInto(a, "update_todo_pad", map[string]any{"text": x.todoPad.text()}, "save the Todo pad", func(any) {})
}

// --- Sounds

// chime rings unless the app has no sound (tests).
func (a *app) chime(after, kind string) {
	if a.sound != nil {
		a.sound.chime(after, kind)
	}
}

type soundOut interface {
	chime(after, kind string)
	running(kind string)
}

type realSound struct{}

func (realSound) chime(after, kind string) { go playChime(after, kind) }
func (realSound) running(kind string)      { go setRunningSound(kind) }

// tickSounds starts and stops what plays under a running session or Timer,
// and rings once each countdown ends, as SoundRunner and FocusRunner do.
func (a *app) tickSounds() {
	if a.sound == nil {
		return
	}
	p := a.prefs()
	x := &a.x
	live := (x.focus != nil && x.focus.Status == "running") || (x.timer != nil && x.timer.Status == "running" && x.timer.left(a.now()) > 0)
	want := "none"
	if live && !p.SoundOff {
		want = p.Running
	}
	if want != x.soundPlaying {
		x.soundPlaying = want
		a.sound.running(want)
	}
	if s := x.focus; s != nil && s.Status == "running" && s.Mode != "stopwatch" && s.PlannedSeconds > 0 {
		if s.elapsed(a.now()) >= s.PlannedSeconds && x.rang != s.ID {
			x.rang = s.ID
			if !p.SoundOff {
				a.chime(s.Kind, p.Alarm)
			}
			if s.Kind == "break" {
				a.focusAction("stop")
			}
		}
	}
	// The Timer's alarm rings every 3.5 seconds for up to 30, until a tap.
	if t := x.timer; t != nil && t.Status == "running" && t.left(a.now()) == 0 && t.EndsAt != nil && !p.SoundOff {
		since := a.now().Sub(time.UnixMilli(*t.EndsAt))
		if since < 30*time.Second && x.alarmAck != t.ID && a.now().Sub(x.lastRing) >= 3500*time.Millisecond {
			x.lastRing = a.now()
			a.chime("focus", p.Alarm)
		}
	}
}
