package main

// Focus, the Timer and their histories, as the web's src/screens/{Focus,
// Timer,FocusHistory,TimerHistory}.tsx: no sidebar, a Back link, the 320-wide
// ring (src/components/FocusRing.tsx) and round pill buttons.

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// barePage is a page without the sidebar: Back on the top left, and the
// content in the middle column.
func (a *app) barePage(c *ui.Context, back string, body func()) {
	dock := (a.list == viewFocus || a.list == viewTimer) && a.prefs().PadOpen
	ui.Row(c).Fill().AlignItems(ui.Stretch).Background(pal.background).Children(func() {
		ui.Column(c).Grow(1).MinWidth(0).Children(func() { a.bareBody(c, back, body) })
		if dock {
			// clamp(20rem, 40vw, 40rem), as the web's dock.
			ww, _ := c.Size()
			w := ww * 0.4
			a.padsDock(c, min(640, max(320, w)))
		}
	})
}

func (a *app) bareBody(c *ui.Context, back string, body func()) {
	ui.Column(c).Fill().Background(pal.background).Children(func() {
		b := ui.ButtonBase(c).Label("Back").Absolute().Left(20).Top(20).Height(32).PaddingLeft(6).PaddingRight(10).Gap(2).
			AlignItems(ui.Center).Radius(8).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground).ZIndex(2)
		if b.Hovered() {
			b.TextColor(pal.foreground)
		}
		b.Children(func() {
			ui.Icon(c, icon("chevron-left")).Size(16, 16)
			ui.Text(c, "Back").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
		})
		b.OnClick(func() { a.show(back) })
		ui.Scroll(c).Grow(1).Children(func() {
			ui.Column(c).FillWidth().PaddingRight(pageGutter).Children(func() {
				ui.Column(c).FillWidth().MaxWidth(672).Margin(0, ui.Auto).Padding(40, 32, 64, 32).Children(body)
			})
		})
	})
}

// headerIcon is the web's outline icon button in a screen header.
func headerIcon(c *ui.Context, name, label string, onClick func()) ui.Element {
	b := ui.ButtonBase(c.Key(label)).Label(label).Size(36, 36).Center().Radius(8).Border(1, pal.input).Background(pal.background).
		Cursor(ui.CursorPointer).Tooltip(label)
	if b.Hovered() {
		b.Background(pal.accent)
	}
	b.Children(func() { ui.Icon(c, icon(name)).Size(16, 16) })
	if onClick != nil {
		b.OnClick(onClick)
	}
	return b
}

// pillButton is the web's `h-12 rounded-full px-6 text-base` button.
func pillButton(c *ui.Context, label, iconName string, primary bool, onClick func()) ui.Element {
	b := ui.ButtonBase(c.Key(label)).Label(label).Height(48).PaddingX(24).Gap(8).AlignItems(ui.Center).Justify(ui.Center).Radius(24).Cursor(ui.CursorPointer)
	if primary {
		b.Background(pal.primary).TextColor(pal.primaryForeground).MinWidth(144)
		if b.Hovered() {
			b.Background(tint(pal.primary, 0.9))
		}
	} else {
		b.Border(1, pal.input).Background(pal.background)
		if b.Hovered() {
			b.Background(pal.accent)
		}
	}
	b.Children(func() {
		if iconName != "" {
			ui.Icon(c, icon(iconName)).Size(16, 16)
		}
		ui.Text(c, label).FontSize(16).Top(cssBaseline(16, 24.0/16)).LineHeight(24.0 / 16).FontWeight(500)
	})
	b.OnClick(onClick)
	return b
}

// ghostButton is a quiet text button: "× Cancel", "+ 1 min".
func ghostButton(c *ui.Context, label, iconName string, onClick func()) {
	b := ui.ButtonBase(c.Key(label)).Label(label).Height(36).PaddingX(12).Gap(8).AlignItems(ui.Center).Radius(8).
		Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
	if b.Hovered() {
		b.Background(pal.accent).TextColor(pal.foreground)
	}
	b.Children(func() {
		ui.Icon(c, icon(iconName)).Size(16, 16)
		ui.Text(c, label).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
	})
	b.OnClick(onClick)
}

// ring is the FocusRing: a track, the arc of what's done in the phase's
// tone, a halo while it runs, and the digits with their caption.
func ring(c *ui.Context, tone ui.Color, frac float64, state, digits, caption string, inside func()) {
	const size = 320
	ui.Box(c.Key("ring")).Size(size, size).Center().Draw(func(p *ui.Painter, r ui.Rect) {
		cx, cy := r.X+r.W/2, r.Y+r.H/2
		rad := float32(88.0 / 200 * size)
		stroke := float32(8.0 / 200 * size)
		if state != "" {
			halo := float32(0.32)
			if state == "paused" {
				halo *= 0.45
			}
			// radial-gradient(closest-side, tone 32%, transparent), inset 4%.
			in := r.W * 0.46
			for i := 24; i >= 1; i-- {
				f := float32(i) / 24
				p.Fill(ui.Rect{X: cx - in*f, Y: cy - in*f, W: 2 * in * f, H: 2 * in * f}, tint(tone, halo/24), in*f)
			}
		}
		track := mix(tone, pal.muted, 0.18)
		var circle ui.Path
		circle.Circle(cx, cy, rad)
		p.StrokePath(&circle, stroke, track)
		if frac > 0 {
			var arc ui.Path
			arc.Cap(ui.RoundCap)
			steps := int(math.Max(2, frac*180))
			for i := 0; i <= steps; i++ {
				ang := -math.Pi/2 + 2*math.Pi*frac*float64(i)/float64(steps)
				x, y := cx+rad*float32(math.Cos(ang)), cy+rad*float32(math.Sin(ang))
				if i == 0 {
					arc.MoveTo(x, y)
				} else {
					arc.LineTo(x, y)
				}
			}
			p.StrokePath(&arc, stroke, tone)
		}
	}).Children(func() {
		if inside != nil {
			inside()
			return
		}
		ui.Column(c).AlignItems(ui.Center).Children(func() {
			fs := float32(0.19 * size)
			if len(digits) > 7 {
				fs = 0.15 * size
			}
			ui.Text(c, digits).Font(fontMono).FontSize(fs).FontWeight(600).LetterSpacing(-0.025 * fs).LineHeight(1).NoWrap()
			ui.Text(c, caption).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500).TextColor(pal.mutedForeground).MarginTop(10)
		})
	})
}

// mix is color-mix(in srgb, a p%, b).
func mix(a, b ui.Color, p float32) ui.Color {
	m := func(x, y uint8) uint8 { return uint8(float32(x)*p + float32(y)*(1-p)) }
	return ui.RGBA(m(a.R, b.R), m(a.G, b.G), m(a.B, b.B), 1)
}

// --- Focus

func (a *app) focusScreen(c *ui.Context) {
	x := &a.x
	s := x.focus
	running := s != nil && s.Status == "running"
	if running {
		c.After(time.Second)
	}
	if x.bare {
		digits, _, _ := a.focusClock()
		a.justTheTime(c, digits)
		return
	}
	if !x.historyLoaded {
		// The last finished session, for its card, and today's count, for a long break.
		x.historyLoaded = true
		a.loadHistory()
	}
	fin := a.finished()
	a.barePage(c, viewToday, func() {
		screenHeader(c, "Focus", "", nil, func() {
			a.timerHeader(c, func() {
				a.show(viewFocusHistory)
				a.loadHistory()
			}, s != nil)
		})
		if s == nil && fin != nil {
			a.finishedCard(c, fin)
			return
		}
		ui.Column(c).Gap(28).AlignItems(ui.Center).PaddingTop(24).Children(func() {
			tone := pal.inProgress
			if s != nil && s.Kind == "break" {
				tone = pal.dotLater
				ui.Row(c).Height(40).Gap(8).AlignItems(ui.Center).TextColor(pal.mutedForeground).Children(func() {
					ui.Text(c, "Break").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
				})
			} else {
				a.focusLabelChip(c)
			}
			digits, frac, over := a.focusClock()
			state, caption := "", "Focus"
			if s != nil {
				state = s.Status
				switch {
				case s.Kind == "break":
					caption = "Break"
				case s.Status == "paused":
					caption = "Paused"
				case over:
					caption = "Overtime"
				}
			}
			a.face(c, tone, frac, state, digits, caption, nil)
			ui.Row(c).Gap(12).Wrap().Justify(ui.Center).Children(func() {
				switch {
				case s == nil:
					pillButton(c, "Start focus", "play-fill", true, func() { a.startFocus("focus", a.focusMinutes(), x.focusLabel) }).MinWidth(176)
				default:
					if s.elapsed(a.now()) < 60 {
						pillButton(c, "Cancel", "x", false, func() { a.cancelFocus() })
					} else {
						pillButton(c, "Stop", "square-fill", false, func() { a.focusAction("stop") })
					}
					if s.Status == "paused" {
						pillButton(c, "Resume", "play-fill", true, func() { a.focusAction("resume") })
					} else {
						pillButton(c, "Pause", "pause-fill", true, func() { a.focusAction("pause") })
					}
				}
			})
		})
	})
}

// finished is the focus session that just ended, for its card: the last one,
// up to thirty minutes on, until Skip or a break puts it away.
func (a *app) finished() *FocusSession {
	x := &a.x
	if x.focus != nil {
		return nil
	}
	var last *FocusSession
	for i := range x.sessions {
		s := &x.sessions[i]
		if s.Kind == "focus" && s.EndedAt != nil && (last == nil || *s.EndedAt > *last.EndedAt) {
			last = s
		}
	}
	if j := x.justEnded; j != nil && (last == nil || j.ID == last.ID || *j.EndedAt > *last.EndedAt) {
		last = j
	}
	if last == nil || last.ID == a.cfg.FocusSeen || a.now().Sub(time.UnixMilli(*last.EndedAt)) > 30*time.Minute {
		return nil
	}
	return last
}

func (a *app) dismissFinished(s *FocusSession) {
	a.cfg.FocusSeen = s.ID
	_ = saveConfig(a.cfgPath, a.cfg)
}

// breakNext is the break the finished card offers: long after every Nth
// focus session today.
func (a *app) breakNext() (label string, minutes int) {
	p := a.prefs()
	n := 0
	for _, s := range a.x.sessions {
		if s.Kind == "focus" && s.EndedAt != nil && time.UnixMilli(s.StartedAt).Format(isoDate) == a.today() {
			n++
		}
	}
	if n > 0 && n%p.LongEvery == 0 {
		return "Long break", p.LongBreak
	}
	return "Short break", p.ShortBreak
}

// finishedCard is the web's FinishedCard: the ring closed with a check, how
// long it ran and on what, Skip or the break, and a note.
func (a *app) finishedCard(c *ui.Context, s *FocusSession) {
	x := &a.x
	ui.Column(c).Gap(28).AlignItems(ui.Center).PaddingTop(24).Children(func() {
		label := s.Label
		if len(s.Tasks) > 0 {
			label = s.Tasks[0].Title
		}
		if label == "" {
			label = "What are you working on?"
		}
		ui.Row(c).Height(40).PaddingX(14).Gap(8).AlignItems(ui.Center).Radius(20).Border(1, pal.border).Background(pal.background).Children(func() {
			ui.Box(c).Size(14, 14).Radius(7).Background(tint(pal.mutedForeground, 0.5)).Center().Children(func() {
				dot(c, pal.background, 6)
			})
			ui.Text(c, label).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).SingleLine().MaxWidth(320)
			ui.Icon(c, icon("chevron-down")).Size(14, 14).TextColor(pal.mutedForeground)
		})
		a.face(c, pal.inProgress, 1, "done", "", "", func() {
			ui.Column(c).AlignItems(ui.Center).Children(func() {
				ui.Box(c).Size(64, 64).Radius(32).Center().Background(pal.inProgress).Children(func() {
					ui.Icon(c, icon("check-bold")).Size(32, 32).TextColor(pal.background)
				})
				ui.Text(c, "Focus done").FontSize(15).Top(cssBaseline(15, 1.5)).LineHeight(1.5).FontWeight(600).MarginTop(12)
			})
		})
		ui.Column(c).Gap(16).AlignItems(ui.Center).Children(func() {
			name := s.Label
			if len(s.Tasks) > 0 {
				name = s.Tasks[0].Title
			}
			line := duration(s.FocusedSeconds) + " of focus"
			if name != "" {
				line = duration(s.FocusedSeconds) + " on " + name
			}
			ui.Text(c, line).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground).TextAlign(ui.Center).MaxWidth(320).MaxLines(2)
			label, minutes := a.breakNext()
			ui.Row(c).Gap(12).Children(func() {
				pillButton(c, "Skip", "", false, func() { a.dismissFinished(s) })
				pillButton(c, "Start "+strings.ToLower(label), "coffee", true, func() {
					a.dismissFinished(s)
					a.startFocus("break", minutes, "")
				}).MinWidth(176)
			})
			if x.noteFor != s.ID && s.Notes == "" {
				ghostButton(c, "Add a note", "notebook-pen", func() { x.noteFor, x.note = s.ID, s.Notes })
				return
			}
			if x.noteFor != s.ID {
				x.noteFor, x.note = s.ID, s.Notes
			}
			in := ui.TextArea(c.Key("note"), &x.note).Placeholder("What got done?").Label("Note").Lines(2, 8).Width(384)
			if in.FocusLeft() && x.note != s.Notes {
				s.Notes = x.note
				id, notes := s.ID, x.note
				callInto(a, "update_focus_session", map[string]any{"id": id, "notes": notes}, "save the note", func(any) {})
			}
		})
	})
}

// focusLabelChip is "● Write the post ⌄": what the session is for.
func (a *app) focusLabelChip(c *ui.Context) {
	x := &a.x
	label := x.focusLabel
	if s := x.focus; s != nil {
		label = s.Label
		if len(s.Tasks) > 0 {
			label = s.Tasks[0].Title
		}
	}
	if x.focus != nil {
		ui.Row(c).Height(40).PaddingX(14).Gap(8).AlignItems(ui.Center).Radius(20).Border(1, pal.border).Background(pal.background).Children(func() {
			ui.Box(c).Size(14, 14).Radius(7).Background(tint(pal.mutedForeground, 0.5)).Center().Children(func() {
				dot(c, pal.background, 6)
			})
			ui.Text(c, label).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).SingleLine().MaxWidth(320)
			ui.Icon(c, icon("chevron-down")).Size(14, 14).TextColor(pal.mutedForeground)
		})
		return
	}
	ui.Row(c).Height(40).Width(256).PaddingX(14).AlignItems(ui.Center).Radius(20).Border(1, pal.border).Background(pal.background).Children(func() {
		ui.TextInputBase(c.Key("label"), &x.focusLabel).Label("What are you working on?").Placeholder("What are you working on?").
			FontSize(14).TextAlign(ui.Center).PlaceholderColor(pal.mutedForeground).Grow(1)
	})
}

// cancelFocus drops a session in its first minute, leaving no record.
func (a *app) cancelFocus() {
	s := a.x.focus
	if s == nil {
		return
	}
	a.x.focus = nil
	id := s.ID
	callInto(a, "delete_focus_session", map[string]any{"id": id}, "cancel the session", func(any) {})
}

// --- Timer

func (a *app) timerScreen(c *ui.Context) {
	x := &a.x
	t := x.timer
	if t != nil && t.Status == "running" {
		c.After(time.Second)
	}
	a.barePage(c, viewToday, func() {
		screenHeader(c, "Timer", "", nil, func() {
			a.timerHeader(c, func() {
				a.show(viewTimerHistory)
				a.loadRuns()
			}, false)
		})
		ui.Column(c).Gap(28).AlignItems(ui.Center).PaddingTop(24).Children(func() {
			if t == nil {
				a.timerSetup(c)
				return
			}
			left := t.left(a.now())
			done := left == 0 && t.Status != "paused"
			line := "Timer"
			if t.Label != "" {
				line = t.Label
			}
			if t.Status == "running" && t.EndsAt != nil {
				line += " · until " + time.UnixMilli(*t.EndsAt).Format("3:04 PM")
			}
			ui.Row(c).Height(40).AlignItems(ui.Center).Children(func() {
				ui.Text(c, line).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).TextColor(pal.mutedForeground)
			})
			caption := "Timer"
			switch {
			case done:
				caption = "Time's up"
			case t.Status == "paused":
				caption = "Paused"
			}
			frac := 1.0
			if t.Seconds > 0 {
				frac = 1 - float64(left)/float64(t.Seconds)
			}
			a.face(c, pal.inProgress, frac, t.Status, clock(left), caption, nil)
			ui.Row(c).Gap(12).Children(func() {
				pillButton(c, "Done", "check-bold", false, func() {
					x.alarmAck = t.ID
					a.timerAction("done")
				})
				switch {
				case done:
					pillButton(c, "Again", "rotate-ccw", true, func() {
						x.alarmAck = t.ID
						x.timerSetH, x.timerSetM, x.timerSetS = t.Seconds/3600, t.Seconds%3600/60, t.Seconds%60
						x.timerLabel = t.Label
						a.startTimer()
					})
				case t.Status == "paused":
					pillButton(c, "Resume", "play-fill", true, func() { a.timerAction("resume") })
				default:
					pillButton(c, "Pause", "pause-fill", true, func() { a.timerAction("pause") })
				}
			})
			ui.Row(c).Gap(8).Children(func() {
				if !done {
					ghostButton(c, "Cancel", "x", func() { a.timerAction("cancel") })
				}
				ghostButton(c, "1 min", "plus", func() { a.timerAction("add_minute") })
			})
		})
	})
}

// timerSetup is the idle Timer: what it's for, the hours, minutes and
// seconds in the ring, the presets and Start.
func (a *app) timerSetup(c *ui.Context) {
	x := &a.x
	if x.timerSetH == 0 && x.timerSetM == 0 && x.timerSetS == 0 {
		x.timerSetM = 5
	}
	ui.Row(c).Height(40).Width(256).PaddingX(14).AlignItems(ui.Center).Radius(20).Border(1, pal.border).Background(pal.background).Children(func() {
		ui.TextInputBase(c.Key("label"), &x.timerLabel).Label("What's it for?").Placeholder("What's it for?").FontSize(14).
			TextAlign(ui.Center).PlaceholderColor(pal.mutedForeground).Grow(1)
	})
	a.face(c, pal.inProgress, 0, "", "", "", func() {
		ui.Row(c).AlignItems(ui.Center).Children(func() {
			spin(c, "hr", &x.timerSetH, 23)
			spin(c, "min", &x.timerSetM, 59)
			spin(c, "sec", &x.timerSetS, 59)
		})
	})
	// The web's SheetChips: a row padded 16 across and 6 down, chips 44 high.
	ui.Row(c).Gap(8).Wrap().Justify(ui.Center).Padding(6, 16).Children(func() {
		for _, m := range []int{1, 3, 5, 10, 15, 30} {
			on := x.timerSetH == 0 && x.timerSetM == m && x.timerSetS == 0
			b := ui.ButtonBase(c.Key(m)).Label(fmt.Sprintf("%d min", m)).Height(44).PaddingX(14).Radius(22).Center().Cursor(ui.CursorPointer)
			if on {
				b.Background(pal.foreground).TextColor(pal.background)
			} else {
				b.Border(1, pal.border).Background(pal.background)
				if b.Hovered() {
					b.Background(pal.accent)
				}
			}
			b.Children(func() {
				ui.Text(c, fmt.Sprintf("%d min", m)).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
			})
			b.OnClick(func() { x.timerSetH, x.timerSetM, x.timerSetS = 0, m, 0 })
		}
	})
	pillButton(c, "Start timer", "play-fill", true, a.startTimer).MinWidth(176)
}

// spin is one of the Timer's fields: an up arrow, the number, a down arrow.
func spin(c *ui.Context, unit string, v *int, maxv int) {
	ui.Column(c.Key(unit)).Width(80).Gap(2).AlignItems(ui.Center).Children(func() {
		arrow := func(rot float32, label string, d int) {
			b := ui.ButtonBase(c.Key(label)).Label(label).Size(32, 32).Center().Radius(16).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
			if b.Hovered() {
				b.Background(pal.accent).TextColor(pal.foreground)
			}
			b.Children(func() { ui.Icon(c, icon("chevron-down")).Size(16, 16).Rotate(rot) })
			b.OnClick(func() { *v = (*v + d + maxv + 1) % (maxv + 1) })
		}
		arrow(180, "More "+unit, 1)
		ui.Text(c, fmt.Sprintf("%02d", *v)).Font(fontMono).FontSize(48).Top(cssBaseline(48, 1.25)).FontWeight(600).LetterSpacing(-1.2).LineHeight(1.25)
		arrow(0, "Less "+unit, -1)
		ui.Text(c, unit).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).FontWeight(500).TextColor(pal.mutedForeground)
	})
}

// --- Histories

func (a *app) historyScreen(c *ui.Context, timer bool) {
	sessions := a.x.sessions
	back, kind := viewFocus, "Focus"
	if timer {
		sessions, back, kind = a.x.runs, viewTimer, "Timer"
	}
	today := a.today()
	day := map[string]int{}
	runs := map[string]int{}
	for _, s := range sessions {
		if s.Kind == "break" {
			continue
		}
		d := time.UnixMilli(s.StartedAt).Format(isoDate)
		secs := s.FocusedSeconds
		if s.EndedAt == nil {
			secs = s.elapsed(a.now())
		}
		day[d] += secs
		runs[d]++
	}
	week := 0
	weekRuns := 0
	for i := 0; i < 7; i++ {
		d := addDays(today, -i)
		week += day[d]
		weekRuns += runs[d]
	}
	a.barePage(c, back, func() {
		screenHeader(c, "History", kind, nil, nil)
		goal := 2 * 3600
		ui.Row(c).Gap(12).Children(func() {
			tile := func(key string, lead func(), big, small string) {
				card(c.Key(key)).Grow(1).Basis(0).Padding(16).Children(func() {
					ui.Row(c).Gap(12).AlignItems(ui.Center).Children(func() {
						lead()
						ui.Column(c).Children(func() {
							ui.Text(c, big).FontSize(20).Top(cssBaseline(20, 1.25)).FontWeight(700).LineHeight(1.25)
							ui.Text(c, small).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground)
						})
					})
				})
			}
			round := func(name string) func() {
				return func() {
					ui.Box(c).Size(40, 40).Radius(20).Center().Background(pal.muted).Children(func() {
						ui.Icon(c, icon(name)).Size(20, 20)
					})
				}
			}
			if timer {
				tile("today", round("hourglass"), duration(day[today]), plural(runs[today], "run today", "runs today"))
				tile("week", round("calendar-days"), duration(week), plural(weekRuns, "run last 7 days", "runs last 7 days"))
				return
			}
			share := math.Min(1, float64(day[today])/float64(goal))
			tile("today", func() {
				ui.Box(c).Size(40, 40).Draw(func(p *ui.Painter, r ui.Rect) {
					cx, cy := r.X+20, r.Y+20
					var track ui.Path
					track.Circle(cx, cy, 16)
					p.StrokePath(&track, 5, tint(pal.chartFocus, 0.2))
					if share > 0 {
						var arc ui.Path
						arc.Cap(ui.RoundCap)
						for i := 0; i <= 60; i++ {
							ang := -math.Pi/2 + 2*math.Pi*share*float64(i)/60
							x, y := cx+16*float32(math.Cos(ang)), cy+16*float32(math.Sin(ang))
							if i == 0 {
								arc.MoveTo(x, y)
							} else {
								arc.LineTo(x, y)
							}
						}
						p.StrokePath(&arc, 5, pal.chartFocus)
					}
				})
			}, duration(day[today]), "of "+duration(goal)+" today")
			streak := 0
			for i := 0; day[addDays(today, -i)] >= goal; i++ {
				streak++
			}
			tile("streak", round("flame"), plural(streak, "day", "days"), "goal streak")
		})
		card(c).Padding(16).MarginTop(12).Children(func() {
			ui.Row(c).MarginBottom(16).AlignItems(ui.Baseline).Children(func() {
				ui.Text(c, "Last 7 days").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(600)
				mono(c, " · "+duration(week), 13).TextColor(pal.mutedForeground)
				ui.Spacer(c)
				if !timer {
					ui.Row(c).Gap(6).AlignItems(ui.Center).Children(func() {
						ui.Box(c).Size(12, 1).Background(tint(pal.foreground, 0.3))
						ui.Text(c, "Goal "+duration(goal)).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground)
					})
				}
			})
			const plot = 112
			top := 60
			if !timer {
				top = goal
			}
			for i := 0; i < 7; i++ {
				top = max(top, day[addDays(today, -i)])
			}
			topF := float32(top) * 1.2
			height := func(sec int) float32 {
				if sec <= 0 {
					return 0
				}
				return max(2, float32(sec)/topF*plot)
			}
			ui.Box(c).Height(plot).Children(func() {
				if !timer {
					ui.Box(c).Absolute().Left(0).Right(0).Bottom(float32(goal) / topF * plot).Height(1).Background(tint(pal.foreground, 0.15))
				}
				ui.Row(c).Absolute().Left(0).Right(0).Top(0).Bottom(0).Gap(4).AlignItems(ui.End).Children(func() {
					for i := 6; i >= 0; i-- {
						d := addDays(today, -i)
						ui.Column(c.Key(d)).Grow(1).Basis(0).FillHeight().Justify(ui.End).AlignItems(ui.Center).Children(func() {
							h := height(day[d])
							if i == 0 {
								mono(c, duration(day[d]), 11).FontWeight(500).MarginBottom(4)
							}
							ui.Box(c).Height(h).FillWidth().MaxWidth(24).Radius(4, 4, 0, 0).Background(pal.chartFocus)
						})
					}
				})
			})
			ui.Row(c).MarginTop(8).Gap(4).Children(func() {
				for i := 6; i >= 0; i-- {
					d := addDays(today, -i)
					t, _ := parseISO(d)
					l := ui.Text(c.Key(d), t.Format("Mon")).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).Grow(1).Basis(0).TextAlign(ui.Center)
					if d == today {
						l.FontWeight(600).TextColor(pal.foreground)
					}
				}
			})
		})
		if !timer {
			// Top tasks: what the last seven days went on.
			totals := map[string]int{}
			var names []string
			for _, s := range sessions {
				if s.Kind == "break" || time.UnixMilli(s.StartedAt).Format(isoDate) < addDays(today, -6) {
					continue
				}
				name := s.Label
				if len(s.Tasks) > 0 {
					name = s.Tasks[0].Title
				}
				if name == "" {
					continue
				}
				secs := s.FocusedSeconds
				if s.EndedAt == nil {
					secs = s.elapsed(a.now())
				}
				if _, ok := totals[name]; !ok {
					names = append(names, name)
				}
				totals[name] += secs
			}
			if len(names) > 0 {
				most := 1
				for _, n := range names {
					most = max(most, totals[n])
				}
				ui.Column(c).MarginTop(20).Children(func() {
					ui.Row(c).PaddingX(4).AlignItems(ui.Baseline).Children(func() {
						ui.Text(c, "Top tasks").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(600).Grow(1)
						mono(c, "Last 7 days", 11).TextColor(pal.mutedForeground)
					})
					ui.Column(c).Gap(14).PaddingX(4).PaddingTop(8).Children(func() {
						for _, n := range names {
							ui.Column(c.Key(n)).Children(func() {
								ui.Row(c).AlignItems(ui.Baseline).Children(func() {
									ui.Text(c, n).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).Grow(1).SingleLine()
									mono(c, duration(totals[n]), 13).TextColor(pal.mutedForeground)
								})
								ui.Box(c).Height(4).MarginTop(6).Radius(2).Background(tint(pal.chartFocus, 0.15)).Children(func() {
									ui.Box(c).Height(4).WidthPercent(float32(totals[n]) / float32(most) * 100).Radius(2).Background(pal.chartFocus)
								})
							})
						}
					})
				})
			}
		}
		// Every finished session a day at a time, as the web's FocusSessionList:
		// the focus sessions, and on Focus the Timer runs that took notes too.
		var done []FocusSession
		for _, s := range sessions {
			if s.EndedAt == nil || s.Kind == "break" {
				continue
			}
			if !timer && s.Kind == "timer" && strings.TrimSpace(s.Notes) == "" {
				continue
			}
			done = append(done, s)
		}
		ui.Box(c).Height(40 - 12)
		if len(done) == 0 {
			title, body := "No sessions yet", "Each finished session lands here, with how long it ran and what it was for."
			if timer {
				title, body = "No timer runs yet", "Each timer you finish lands here, with how long it ran and any notes it took."
			}
			ui.Column(c).MarginTop(12).Children(func() {
				name := "timer"
				if timer {
					name = "hourglass"
				}
				emptyIcon(c, name)
				emptyBlock(c, title, body)
			})
			return
		}
		slices.SortStableFunc(done, func(x, y FocusSession) int { return int(*y.EndedAt - *x.EndedAt) })
		var days []string
		byDay := map[string][]FocusSession{}
		for _, s := range done {
			d := time.UnixMilli(s.StartedAt).Format(isoDate)
			if _, ok := byDay[d]; !ok {
				days = append(days, d)
			}
			byDay[d] = append(byDay[d], s)
		}
		ui.Column(c).Gap(24).Children(func() {
			for _, d := range days {
				list := byDay[d]
				ui.Column(c.Key(d)).Children(func() {
					total := 0
					for _, s := range list {
						if (s.Kind == "timer") == timer {
							total += s.FocusedSeconds
						}
					}
					ui.Row(c).PaddingTop(4).Padding(4, 4, 6, 4).AlignItems(ui.Center).Children(func() {
						ui.Text(c, relativeDayLabel(d, today)).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(600).LetterSpacing(-0.33).Grow(1)
						mono(c, duration(total), 12).TextColor(pal.mutedForeground)
					})
					for i, s := range list {
						r := ui.Column(c.Key(s.ID)).Padding(10, 4).Gap(4).Radius(8)
						if i > 0 {
							r.BorderWidth(1, 0, 0, 0).BorderStyle(ui.BorderDashed).BorderColor(pal.border)
						}
						r.Children(func() {
							ui.Row(c).Gap(12).AlignItems(ui.Center).Children(func() {
								ui.Column(c).Grow(1).MinWidth(0).Children(func() {
									title := s.Label
									if len(s.Tasks) > 0 {
										title = s.Tasks[0].Title
									}
									if title == "" {
										title = kind
										if s.Kind == "timer" {
											title = "Timer"
										}
									}
									ui.Text(c, title).FontSize(15).Top(cssBaseline(15, 1.5)).LineHeight(1.5).FontWeight(500).SingleLine()
									rng := timeRange(s.StartedAt, *s.EndedAt)
									if timer {
										rng += " · " + duration(s.PlannedSeconds) + " timer"
									}
									mono(c, rng, 13).TextColor(pal.mutedForeground).MarginTop(2)
								})
								mono(c, duration(s.FocusedSeconds), 13).FontWeight(500)
							})
							if n := strings.TrimSpace(strings.ReplaceAll(s.Notes, "\n", " · ")); n != "" {
								ui.Text(c, n).FontSize(13).LineHeight(1.5).TextColor(pal.mutedForeground).MaxLines(2)
							}
						})
					}
				})
			}
		})
	})
}

// timeRange is "1:01 – 2:12 PM", as Intl's formatRange writes a range in
// one half of the day, or "11:40 AM – 12:10 PM" across noon.
func timeRange(from, to int64) string {
	a, b := time.UnixMilli(from), time.UnixMilli(to)
	if a.Format("PM") == b.Format("PM") {
		return a.Format("3:04") + " – " + b.Format("3:04 PM")
	}
	return a.Format("3:04 PM") + " – " + b.Format("3:04 PM")
}

// duration is the web's formatDuration: "0m", "33s", "12m", "2h", "1h 5m".
func duration(sec int) string {
	switch {
	case sec <= 0:
		return "0m"
	case sec < 60:
		return fmt.Sprintf("%ds", sec)
	case sec < 3600:
		return fmt.Sprintf("%dm", sec/60)
	case sec%3600/60 == 0:
		return fmt.Sprintf("%dh", sec/3600)
	}
	return fmt.Sprintf("%dh %dm", sec/3600, sec%3600/60)
}

// timerHeader is the Focus and Timer header's buttons: sound, the
// scratchpad, Just the time (Focus), the history and the settings.
func (a *app) timerHeader(c *ui.Context, history func(), focus bool) {
	p := a.prefs()
	snd, tip := "volume-2", "Turn sound off"
	if p.SoundOff {
		snd, tip = "volume-x", "Turn sound on"
	}
	headerIcon(c, snd, tip, func() { a.setPrefs(func(q *focusPrefs) { q.SoundOff = !q.SoundOff }) })
	pad := headerIcon(c, "notepad-text", "Scratchpad", func() { a.setPrefs(func(q *focusPrefs) { q.PadOpen = !q.PadOpen }) })
	if p.PadOpen {
		pad.Background(pal.accent)
	}
	headerIcon(c, "rotate-ccw-clock", "History", history)
	if focus {
		headerIcon(c, "maximize-2", "Just the time", func() { a.x.bare = true })
	}
	set := headerIcon(c, "sliders-horizontal", "Focus settings", func() { a.x.settingsOpen = !a.x.settingsOpen })
	a.focusSettings(c, set)
}

// emptyIcon is an empty state's icon, on a muted round plate.
func emptyIcon(c *ui.Context, name string) {
	ui.Box(c).Size(56, 56).Radius(28).Center().Background(pal.muted).Margin(0, ui.Auto).Children(func() {
		ui.Icon(c, icon(name)).Size(24, 24)
	})
}
