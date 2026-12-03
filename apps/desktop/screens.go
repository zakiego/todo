package main

// Completed, Tags, a tag's page, Settings and Calendar, drawn as the web's
// src/screens/{Completed,Tags,TagView,Settings,CalendarView}.tsx.

import (
	"fmt"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// screenHeader is the web's ScreenHeader: a mono line over a big title, and
// the actions on the right.
func screenHeader(c *ui.Context, title, subtitle string, subDot *ui.Color, actions func()) {
	ui.Row(c).MarginBottom(24).AlignItems(ui.End).Gap(16).Children(func() {
		ui.Column(c).Grow(1).MinWidth(0).Children(func() {
			if subtitle != "" {
				ui.Row(c).Gap(6).AlignItems(ui.Center).Children(func() {
					if subDot != nil {
						dot(c, *subDot, 8)
					}
					mono(c, subtitle, 13).FontWeight(500).TextColor(pal.mutedForeground)
				})
			}
			ui.Text(c, title).FontSize(30).Top(cssBaseline(30, 1.25)).FontWeight(800).LetterSpacing(-0.75).LineHeight(1.25).MarginTop(2).MaxLines(2)
		})
		if actions != nil {
			ui.Row(c).Gap(8).AlignItems(ui.Center).Children(actions)
		}
	})
}

// outlineButton is the web's outline button: a border on the card color.
func outlineButton(c *ui.Context, label, iconName string, height float32, onClick func()) ui.Element {
	b := ui.ButtonBase(c).Label(label).Height(height).PaddingX(12).Gap(6).AlignItems(ui.Center).Radius(8).
		Border(1, pal.input).Background(pal.background).Cursor(ui.CursorPointer)
	if b.Hovered() {
		b.Background(pal.accent)
	}
	b.Children(func() {
		if iconName != "" {
			ui.Icon(c, icon(iconName)).Size(14, 14)
		}
		ui.Text(c, label).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500).NoWrap()
	})
	b.OnClick(onClick)
	return b
}

// card is the web's settings and list card: rounded, bordered, on the card color.
func card(c *ui.Context) ui.Element {
	return ui.Column(c).Radius(18).Border(1, pal.border).Background(pal.card)
}

func plural(n int, one, many string) string {
	if n == 1 {
		return fmt.Sprintf("%d %s", n, one)
	}
	return fmt.Sprintf("%d %s", n, many)
}

// --- Completed

func (a *app) completedScreen(c *ui.Context) {
	groups := a.completedGroups()
	n := 0
	for _, g := range groups {
		n += g.count
	}
	screenHeader(c, "Completed", fmt.Sprintf("%d done", n), nil, nil)
	if len(groups) == 0 {
		emptyBlock(c, "Nothing done yet", "Tasks you finish land here.")
		return
	}
	today := a.today()
	ui.Column(c).Gap(28).Children(func() {
		for _, g := range groups {
			ui.Column(c.Key(g.key)).Children(func() {
				if len(groups) > 1 {
					ui.Row(c).Height(30).Padding(0, 4, 6, 4).Gap(8).AlignItems(ui.Center).Children(func() {
						ui.Text(c, g.label).FontSize(13).Top(cssBaseline(13, 1.5)).FontWeight(600).LineHeight(1.5)
						mono(c, fmt.Sprint(g.count), 12).TextColor(pal.mutedForeground)
						ui.Spacer(c)
						if g.meta != "" {
							mono(c, g.meta, 12).TextColor(pal.mutedForeground)
						}
					})
				}
				for i, r := range g.rows {
					a.taskRow(c, r, i == 0, today)
				}
			})
		}
	})
}

func emptyBlock(c *ui.Context, title, body string) {
	ui.Column(c).PaddingY(16).Gap(4).AlignItems(ui.Center).Children(func() {
		ui.Text(c, title).FontSize(15).Top(cssBaseline(15, 1.5)).LineHeight(1.5).FontWeight(600)
		if body != "" {
			ui.Text(c, body).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).TextAlign(ui.Center).MaxWidth(320)
		}
	})
}

// --- Tags

func (a *app) tagsScreen(c *ui.Context) {
	screenHeader(c, "Tags", plural(len(a.tags), "tag", "tags"), nil, func() {
		outlineButton(c, "New tag", "plus", 32, func() { a.newTagOpen, a.newTagName = true, "" })
	})
	a.newTagDialog(c)
	ui.Row(c).Height(40).PaddingX(12).Gap(8).AlignItems(ui.Center).Radius(20).Border(1, pal.input).Background(pal.background).MarginBottom(24).
		Children(func() {
			ui.Icon(c, icon("search")).Size(16, 16).TextColor(pal.mutedForeground)
			ui.TextInputBase(c.Key("q"), &a.x.tagQuery).Label("Search tags").Placeholder("Search tags").FontSize(14).
				PlaceholderColor(pal.mutedForeground).Grow(1)
		})
	groups := a.tagGroups()
	if len(groups) == 0 {
		emptyBlock(c, "No tags yet", "Add #tags to tasks to find them here.")
		return
	}
	ui.Column(c).Gap(24).Children(func() {
		for _, g := range groups {
			ui.Column(c.Key(g.label)).Children(func() {
				ui.Row(c).Padding(0, 4, 6, 4).Gap(8).AlignItems(ui.Center).Children(func() {
					ui.Text(c, g.label).FontSize(13).Top(cssBaseline(13, 1.5)).FontWeight(600).LineHeight(1.5)
					mono(c, fmt.Sprint(len(g.tags)), 12).TextColor(pal.mutedForeground)
				})
				card(c).Children(func() {
					for i, t := range g.tags {
						b := ui.ButtonBase(c.Key(t.ID)).Label("#" + t.Name).Height(46).PaddingX(14).Gap(10).AlignItems(ui.Center).Cursor(ui.CursorPointer)
						if i > 0 {
							b.BorderWidth(1, 0, 0, 0).BorderColor(pal.border)
						}
						if b.Hovered() {
							b.Background(tint(pal.accent, 0.6))
						}
						b.Children(func() {
							ui.Text(c, "#").FontSize(15).Top(cssBaseline(15, 1.5)).LineHeight(1.5).FontWeight(600).TextColor(toneOf(t.Color).dot)
							ui.Text(c, t.Name).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).Grow(1).SingleLine()
							if n := a.tagCount(t.Name); n > 0 {
								mono(c, fmt.Sprint(n), 12).TextColor(pal.mutedForeground)
							}
							ui.Icon(c, icon("chevron-right")).Size(14, 14).TextColor(pal.mutedForeground)
						})
						b.OnClick(func() { a.show(tagView + t.ID) })
					}
				})
			})
		}
	})
}

// newTagDialog asks for a tag's name and color.
func (a *app) newTagDialog(c *ui.Context) {
	if !a.newTagOpen {
		return
	}
	ui.DialogBase(c, &a.newTagOpen, func(backdrop, panel ui.Element) {
		backdrop.Background(ui.RGBA(0, 0, 0, 0.5))
		panel.Width(400).Padding(20).Gap(14).Radius(14).Border(1, pal.border).Background(pal.background).Label("New tag")
		ui.Text(c, "New tag").FontSize(16).Top(cssBaseline(16, 24.0/16)).LineHeight(24.0 / 16).FontWeight(600)
		in := ui.TextInput(c.Key("name"), &a.newTagName).Placeholder("Tag name").Label("Tag name").AutoFocus()
		ui.Row(c).Gap(8).Wrap().Children(func() {
			for _, name := range []string{"amber", "orange", "rose", "violet", "blue", "cyan", "emerald", "lime", "slate"} {
				b := ui.ButtonBase(c.Key(name)).Label(name).Size(24, 24).Radius(12).Center().Cursor(ui.CursorPointer)
				if a.newTagColor == name || (a.newTagColor == "" && name == "slate") {
					b.Border(2, pal.foreground)
				}
				b.Children(func() { dot(c, toneOf(name).dot, 16) })
				b.OnClick(func() { a.newTagColor = name })
			}
		})
		ui.Row(c).Gap(8).Justify(ui.End).Children(func() {
			outlineButton(c, "Cancel", "", 36, func() { a.newTagOpen = false })
			primaryButton(c, "Create", "", a.createTag).Disabled(strings.TrimSpace(a.newTagName) == "")
		})
		if in.Submitted() {
			a.createTag()
		}
	})
}

func (a *app) createTag() {
	name := strings.TrimSpace(strings.TrimPrefix(a.newTagName, "#"))
	if name == "" {
		return
	}
	color := a.newTagColor
	if color == "" {
		color = "slate"
	}
	a.newTagOpen = false
	callInto(a, "create_tag", map[string]any{"name": name, "color": color}, "make the tag", func(t Tag) {
		a.tags = append(a.tags, t)
	})
}

// --- Settings

func (a *app) settingsScreen(c *ui.Context) {
	screenHeader(c, "Settings", "Preferences", nil, nil)
	// The web's Section: p-5, the title in text-sm, a text-xs description
	// 2 under it and 12 above the body, or the body 12 under a bare title.
	section := func(title, sub string, body func()) {
		card(c.Key(title)).Padding(20).Radius(22.4).MarginBottom(24).Children(func() {
			ui.Text(c, title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(600)
			if sub != "" {
				ui.Text(c, sub).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground).MarginTop(2)
			}
			ui.Column(c).MarginTop(12).Gap(12).Children(body)
		})
	}
	section("Account", "", func() {
		ui.Row(c).Gap(12).AlignItems(ui.Center).Children(func() {
			name := a.account.Name
			if name == "" {
				name = "?"
			}
			ui.Box(c).Size(44, 44).Radius(22).Center().Background(pal.foreground).Shrink(0).Children(func() {
				ui.Text(c, strings.ToUpper(string([]rune(name)[:1]))).FontSize(18).Top(cssBaseline(18, 28.0/18)).LineHeight(28.0 / 18).FontWeight(600).TextColor(pal.background)
			})
			ui.Column(c).Children(func() {
				ui.Text(c, a.account.Name).FontSize(16).Top(cssBaseline(16, 1.5)).LineHeight(1.5).FontWeight(500)
				ui.Text(c, a.account.Email).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground)
			})
		})
		ui.Row(c).Children(func() { outlineButton(c, "Sign out", "log-out", 36, a.signOut).PaddingX(16).Gap(8) })
	})
	section("Appearance", "", func() {
		// Two FieldSets 28 apart, each a text-sm legend 12 above its tiles.
		ui.Column(c).Gap(28).Children(func() {
			ui.Column(c).Gap(12).Children(func() {
				ui.Text(c, "Theme").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
				ui.Row(c).Gap(8).Children(func() {
					for _, o := range [][3]string{{"light", "Light", "sun"}, {"dark", "Dark", "moon"}, {"", "System", "monitor"}} {
						choice(c, o[1], o[2], a.cfg.Theme == o[0], func() {
							a.cfg.Theme = o[0]
							_ = saveConfig(a.cfgPath, a.cfg)
						})
					}
				})
			})
			ui.Column(c).Gap(12).Children(func() {
				ui.Text(c, "Interface").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
				ui.Text(c, "Simple is one list: add a to-do, tick it off. Tap a to-do to change its words. Everything else stays in Standard, untouched. This device only.").
					FontSize(14).LineHeight(1.5).TextColor(pal.mutedForeground).MarginTop(-4)
				ui.Row(c).Gap(8).Children(func() {
					choice(c, "Standard", "layout-list", !a.cfg.Simple, func() { a.setSimple(false) })
					choice(c, "Simple", "list", a.cfg.Simple, func() { a.setSimple(true) })
				})
			})
		})
	})
	section("Notifications", "Reminders set on tasks, and the Focus timer saying time's up, arrive as notifications, even when Todo is closed.", func() {
		ui.Text(c, "On this computer they come from the web app: turn them on in its Settings.").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground)
		ui.Row(c).Children(func() {
			outlineButton(c, "Open in the web app", "external-link", 32, func() { c.Services().OpenURL(a.webURL("/settings")) })
		})
	})
	section("AI & MCP", "Todo is an MCP server: let an AI assistant read and manage your tasks.", func() {
		ui.Text(c, "MCP endpoint").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).FontWeight(500)
		ui.Row(c).Height(36).PaddingX(12).AlignItems(ui.Center).Radius(8).Background(pal.muted).Children(func() {
			mono(c, strings.TrimRight(a.cfg.Server, "/")+"/api/mcp", 12)
		})
		ui.Text(c, "Connect from the Claude web/desktop connector (OAuth), or sign in the desktop app, the CLI or another client with a personal token.").
			FontSize(13).LineHeight(1.5).TextColor(pal.mutedForeground)
		ui.Row(c).Children(func() {
			outlineButton(c, "Personal tokens", "key-round", 32, func() { a.show(viewTokens) })
		})
	})
	section("About", "", func() {
		ui.Row(c).Children(func() {
			ui.Text(c, "Todo").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(600)
			ui.Text(c, ", a calm place for your tasks. Light. Simple. Done.").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14)
		})
	})
}

// choice is a big segmented option, an icon over a label.
func choice(c *ui.Context, label, iconName string, on bool, onClick func()) {
	b := ui.ButtonBase(c.Key(label)).Label(label).Grow(1).Basis(0).Height(78).Gap(8).Column().Center().Radius(12).
		Border(1, pal.border).Background(pal.background).Cursor(ui.CursorPointer)
	if on {
		b.Background(pal.accent).Border(1, tint(pal.foreground, 0.8))
	} else if b.Hovered() {
		b.Background(tint(pal.accent, 0.6))
	}
	b.Children(func() {
		ui.Icon(c, icon(iconName)).Size(16, 16)
		ui.Text(c, label).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500)
	})
	b.OnClick(onClick)
}

func (a *app) setSimple(on bool) {
	a.cfg.Simple = on
	_ = saveConfig(a.cfgPath, a.cfg)
	if on {
		a.list = viewToday
	}
}

// --- Calendar

func (a *app) calendarScreen(c *ui.Context) {
	today := a.today()
	x := &a.x
	if x.month.IsZero() {
		x.month, _ = parseISO(today[:8] + "01")
	}
	if x.day == "" {
		x.day = today
	}
	byDate := map[string][]*Task{}
	byWeek := map[string][]*Task{}
	for _, t := range a.shown() {
		if t.Completed {
			continue
		}
		if d := str(t.DueDate); d != "" {
			byDate[d] = append(byDate[d], t)
		} else if w := str(t.DueWeek); w != "" {
			byWeek[w] = append(byWeek[w], t)
		}
	}
	screenHeader(c, "Calendar", "Plan your month", nil, func() {
		iconButton(c, "chevron-left", "Previous month", 32, func() { x.month = x.month.AddDate(0, -1, 0) }).TextColor(pal.foreground)
		ui.Text(c, x.month.Format("January 2006")).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(600).Width(128).TextAlign(ui.Center)
		iconButton(c, "chevron-right", "Next month", 32, func() { x.month = x.month.AddDate(0, 1, 0) }).TextColor(pal.foreground)
	})
	ui.Row(c).Gap(4).PaddingBottom(4).Children(func() {
		for _, d := range []string{"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"} {
			ui.Text(c, d).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).FontWeight(500).TextColor(pal.mutedForeground).Grow(1).Basis(0).TextAlign(ui.Center)
		}
	})
	first := x.month.Format(isoDate)
	start := startOfWeek(first)
	ui.Column(c).Gap(4).Children(func() {
		for w := 0; w < 6; w++ {
			weekStart := addDays(start, w*7)
			if w > 0 && weekStart[:7] != first[:7] {
				break
			}
			ui.Row(c.Key(w)).Gap(4).AlignItems(ui.Stretch).Children(func() {
				for d := 0; d < 7; d++ {
					iso := addDays(weekStart, d)
					a.dayCell(c, iso, first[:7], today, byDate[iso])
				}
			})
		}
	})
	// The chosen day's tasks, then its week's.
	dayTasks := byDate[x.day]
	week := startOfWeek(x.day)
	label := relativeDayLabel(x.day, today)
	dayHead := func(l, meta string, add func()) {
		ui.Row(c).MarginTop(24).MarginBottom(8).AlignItems(ui.Center).Children(func() {
			ui.Text(c, l).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(600)
			if meta != "" {
				mono(c, " · "+meta, 14).TextColor(pal.mutedForeground)
			}
			ui.Spacer(c)
			outlineButton(c, "Add", "plus", 32, add)
		})
	}
	short := formatDayShort(x.day, today)
	if short == label {
		short = ""
	}
	day := x.day
	dayHead(label, short, func() {
		a.openNew()
		a.ed.dueDate = day
	})
	a.plainList(c, "day", dayTasks, today, "Nothing planned for this day.")
	if wt := byWeek[week]; len(wt) > 0 {
		dayHead(relativeWeekLabel(week, today), formatWeekRange(week, today), func() {
			a.openNew()
			a.ed.dueDate, a.ed.dueWeek = "", week
		})
		a.plainList(c, "week", wt, today, "")
	}
}

func (a *app) dayCell(c *ui.Context, iso, month, today string, tasks []*Task) {
	sel := a.x.day == iso
	b := ui.ButtonBase(c.Key(iso)).Label(iso).Grow(1).Basis(0).Height(83).Column().AlignItems(ui.Center).Justify(ui.Start).Padding(4).
		Radius(14).Border(1, ui.Color{}).Cursor(ui.CursorPointer)
	if sel {
		b.Background(pal.accent).Border(1, tint(pal.foreground, 0.25))
	} else if b.Hovered() {
		b.Background(tint(pal.accent, 0.6))
	}
	if iso[:7] != month {
		b.Opacity(0.4)
	}
	b.OnClick(func() {
		a.x.day = iso
		if iso[:7] != month {
			a.x.month, _ = parseISO(iso[:8] + "01")
		}
	})
	b.Children(func() {
		n := ui.Box(c).Size(28, 28).Radius(14).Center()
		if iso == today {
			n.Background(pal.brand)
		}
		n.Children(func() {
			t := mono(c, fmt.Sprint(atoiDay(iso)), 13)
			if iso == today {
				t.FontWeight(600).TextColor(oklch(0.26, 0.05, 66))
			} else if sel {
				t.FontWeight(600)
			}
		})
		if len(tasks) > 0 {
			ui.Spacer(c)
			ui.Row(c).Gap(2).AlignItems(ui.Center).PaddingBottom(2).Children(func() {
				for i, t := range tasks {
					if i == 3 {
						mono(c, fmt.Sprintf("+%d", len(tasks)-3), 9).FontWeight(500).TextColor(pal.mutedForeground)
						break
					}
					color := pal.dotNone
					if p := a.project(a.effectiveProject(t)); p != nil {
						color = toneOf(p.Color).dot
					}
					dot(c, color, 6)
				}
			})
		}
	})
}

func atoiDay(iso string) int {
	t, _ := parseISO(iso)
	return t.Day()
}

// plainList is a flat list of rows with their project chips, or a dashed
// empty box.
func (a *app) plainList(c *ui.Context, key string, tasks []*Task, today, empty string) {
	if len(tasks) == 0 {
		if empty != "" {
			ui.Box(c.Key(key)).PaddingY(40).Radius(14).Border(1, pal.border).BorderStyle(ui.BorderDashed).Center().Children(func() {
				ui.Text(c, empty).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground)
			})
		}
		return
	}
	ui.Column(c.Key(key)).Children(func() {
		for i, t := range tasks {
			a.taskRow(c, row{task: t, parent: a.parentOf(t)}, i == 0, today)
		}
	})
}

var _ = time.Now
