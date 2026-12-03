package main

// The window, drawn to match the web app's desktop layout (src/components/
// AppShell.tsx, ScreenHeader.tsx, SectionHeader.tsx, TaskRow.tsx, pills.tsx):
// the same tokens, type sizes and spacing, converted from Tailwind to DIPs.

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// pal is the palette of the frame being built.
var pal = &lightPalette

func (a *app) view(c *ui.Context) {
	a.systemDark = c.Theme().Dark
	if a.isDark(a.systemDark) {
		pal = &darkPalette
	} else {
		pal = &lightPalette
	}
	c.SetTheme(pal.theme(c.Theme()))

	for _, t := range a.toasts {
		c.AddToast(t)
	}
	a.toasts = nil

	if a.api == nil {
		a.signInView(c)
		return
	}

	// Load on first sight, and again whenever the window comes back to the
	// front, as the web app refetches on focus.
	active := c.WindowActive()
	if !a.loaded && !a.loading && a.loadErr == "" {
		a.refresh()
		a.refreshExtras()
	} else if active && !a.wasActive && a.loaded {
		a.refresh()
		a.refreshExtras()
	}
	a.wasActive = active

	if !a.ed.open && !a.searchOpen {
		if c.Shortcut(ui.Cmd, ui.KeyN) {
			a.newTask = true
		}
		if c.Shortcut(ui.Cmd, ui.KeyK) {
			a.searchOpen, a.query = true, ""
		}
		if c.Shortcut(ui.Cmd, ui.KeyR) {
			a.refresh()
		}
		if c.Shortcut(ui.Cmd, ui.KeyJ) {
			a.toggleChat()
		}
	}
	if a.newTask {
		a.newTask = false
		a.openNew()
		if a.newTag != "" {
			a.addTag(a.newTag)
			a.newTag = ""
		}
	}

	a.loadScreen()
	a.tickSounds()
	if a.x.focus != nil && a.x.focus.Status == "running" || a.x.timer != nil && a.x.timer.Status == "running" {
		c.After(time.Second) // the sidebar's live countdowns
	}
	switch {
	case a.cfg.Simple:
		a.simpleScreen(c)
		a.editorView(c)
		return
	case a.list == viewFocus:
		a.focusScreen(c)
		return
	case a.list == viewTimer:
		a.timerScreen(c)
		return
	case a.list == viewFocusHistory:
		a.historyScreen(c, false)
		return
	case a.list == viewTimerHistory:
		a.historyScreen(c, true)
		return
	}
	ui.Row(c).Fill().AlignItems(ui.Stretch).Background(pal.background).Children(func() {
		a.sidebar(c)
		if strings.HasPrefix(a.list, mindmapView) {
			// A map takes the full width, as the web's isWideScreen pages do.
			ui.Column(c).Grow(1).MinWidth(0).Padding(40, 32+pageGutter, 64, 32).Children(func() { a.screen(c) })
			if a.cfg.ChatOpen {
				ww, _ := c.Size()
				a.chatPanel(c, chatWidth(ww))
			}
			return
		}
		ui.Scroll(c).Grow(1).MinWidth(0).Children(func() {
			ui.Column(c).FillWidth().PaddingRight(pageGutter).Children(func() {
				ui.Column(c).FillWidth().MaxWidth(672).Margin(0, ui.Auto).Padding(40, 32, 64, 32).Children(func() {
					a.screen(c)
				})
			})
		})
		if a.cfg.ChatOpen {
			ww, _ := c.Size()
			a.chatPanel(c, chatWidth(ww))
		}
	})
	a.editorView(c)
	a.searchView(c)
}

// --- Small parts

func mono(c *ui.Context, s string, size float32) ui.Element {
	return ui.Text(c, s).Font(fontMono).FontSize(size).LetterSpacing(-0.02 * size).LineHeight(1.5).Top(cssBaselineOf(fontMono, size, 1.5)).NoWrap()
}

// iconButton is the web's ghost icon button: 36 DIPs, an icon 16 across.
func iconButton(c *ui.Context, name, label string, size float32, onClick func()) ui.Element {
	b := ui.ButtonBase(c).Label(label).Size(size, size).Radius(8).Center().Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
	if b.Hovered() {
		b.Background(pal.accent).TextColor(pal.foreground)
	}
	b.Children(func() { ui.Icon(c, icon(name)).Size(16, 16) })
	if onClick != nil {
		b.OnClick(onClick)
	}
	return b
}

// primaryButton is the web's ink button with a leading icon.
func primaryButton(c *ui.Context, label, iconName string, onClick func()) ui.Element {
	b := ui.ButtonBase(c).Label(label).Height(36).PaddingX(14).Gap(8).AlignItems(ui.Center).Radius(8).
		Background(pal.primary).TextColor(pal.primaryForeground).Cursor(ui.CursorPointer)
	if b.Hovered() {
		b.Background(tint(pal.primary, 0.9))
	}
	b.Children(func() {
		if iconName != "" {
			ui.Icon(c, icon(iconName)).Size(16, 16)
		}
		ui.Text(c, label).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).NoWrap()
	})
	b.OnClick(onClick)
	return b
}

func dot(c *ui.Context, color ui.Color, size float32) ui.Element {
	return ui.Box(c).Size(size, size).Radius(size / 2).Background(color).Shrink(0)
}

// --- Sign in

// inputField is the web login's input: 44 high, rounded, on the background.
// Its label focuses it when clicked, as an HTML label does.
func inputField(c *ui.Context, label string, value *string, placeholder string, password bool, h *ui.Handle) ui.Element {
	var in ui.Element
	ui.Column(c.Key(label)).Gap(6).Children(func() {
		ui.Text(c, label).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).AccessHidden(true).OnClick(func() { h.Focus(c) })
		box := ui.Row(c).Height(44).PaddingX(14).AlignItems(ui.Center).Radius(8).Border(1, pal.input).Background(pal.background)
		box.Children(func() {
			in = ui.TextInputBase(c.Key("in"), value).Bind(h).Label(label).Placeholder(placeholder).FontSize(14).
				PlaceholderColor(pal.mutedForeground).Grow(1)
			if password {
				in.Password()
			}
		})
		if in.Focused() {
			box.BorderColor(pal.ring)
		}
	})
	return in
}

func (a *app) signInView(c *ui.Context) {
	ui.Row(c).Fill().AlignItems(ui.Stretch).Background(pal.background).Children(func() {
		// The ink panel, as the web's login has on a wide screen.
		ui.Column(c).WidthPercent(49.5).Padding(48).Justify(ui.SpaceBetween).Background(lightPalette.primary).
			TextColor(lightPalette.primaryForeground).Children(func() {
			ui.Row(c).Gap(10).AlignItems(ui.Center).Children(func() {
				ui.Box(c).Size(22, 22).Radius(11).Center().Background(oklch(0.72, 0.15, 66, 0.2)).Children(func() {
					dot(c, lightPalette.brand, 14)
				})
				ui.Text(c, "Todo").FontSize(18).Top(cssBaseline(18, 28.0/18)).LineHeight(28.0 / 18).FontWeight(700).LetterSpacing(-0.36)
			})
			ui.Column(c).Gap(24).Children(func() {
				ui.Text(c, "A calm place for everything on your mind").FontSize(48).Top(cssBaseline(48, 1.05)).FontWeight(800).LineHeight(1.05).
					LetterSpacing(-1.2).MaxWidth(448).Balance()
				ui.Text(c, "Write tasks the way you’d say them and let the assistant handle the busywork.").FontSize(18).Top(cssBaseline(18, 28.0/18)).LineHeight(28.0 / 18).
					LineHeight(1.55).TextColor(tint(lightPalette.primaryForeground, 0.7)).MaxWidth(384)
			})
			l := ui.ButtonBase(c).Label("See what Todo does").Justify(ui.Start).Cursor(ui.CursorPointer)
			l.Children(func() {
				t := ui.Text(c, "See what Todo does").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(tint(lightPalette.primaryForeground, 0.6))
				if l.Hovered() {
					t.Underline()
				}
			})
			l.OnClick(func() { c.Services().OpenURL(strings.TrimRight(a.serverDraft, "/") + "/") })
		})
		ui.Column(c).Grow(1).Center().Padding(40).Children(func() {
			ui.Column(c).Width(384).Children(func() {
				ui.Text(c, "Welcome back").FontSize(24).Top(cssBaseline(24, 32.0/24)).LineHeight(32.0 / 24).FontWeight(700).LetterSpacing(-0.6)
				ui.Text(c, "Sign in with a personal token.").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground).MarginTop(4)
				ui.Column(c).Gap(16).MarginTop(32).Children(func() {
					inputField(c, "Server", &a.serverDraft, defaultServer, false, &a.serverIn)
					if inputField(c, "Token", &a.tokenDraft, "todo_live_…", true, &a.tokenIn).AutoFocus().Submitted() {
						a.signIn()
					}
					if a.signInErr != "" {
						ui.Text(c, a.signInErr).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.destructive)
					}
					label := "Sign in"
					if a.signingIn {
						label = "Signing in…"
					}
					primaryButton(c, label, "", a.signIn).Height(44).Justify(ui.Center).Disabled(a.signingIn)
				})
				ui.Row(c).MarginTop(24).Justify(ui.Center).Gap(4).Children(func() {
					ui.Text(c, "No token yet?").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground)
					l := ui.ButtonBase(c.Key("create")).Label("Create a token").Cursor(ui.CursorPointer)
					l.Children(func() {
						t := ui.Text(c, "Create a token").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
						if l.Hovered() {
							t.Underline()
						}
					})
					l.OnClick(func() {
						server := strings.TrimRight(strings.TrimSpace(a.serverDraft), "/")
						if server == "" {
							server = defaultServer
						}
						c.Services().OpenURL(server + "/app/settings/tokens")
					})
				})
				ui.Text(c, "It opens Settings → Personal tokens in your browser. Sign in there, create one and paste it here.").
					FontSize(13).LineHeight(1.45).TextColor(pal.mutedForeground).TextAlign(ui.Center).MarginTop(6)
			})
		})
	})
}

// --- The sidebar

type navItem struct {
	list, label, icon, web string
}

// The web's nav (src/lib/nav.ts), in its order. The ones this app doesn't
// draw itself open in the browser.
var navItems = []navItem{
	{viewToday, "Today", "sun", ""},
	{viewUpcoming, "Upcoming", "calendar-clock", ""},
	{viewCalendar, "Calendar", "calendar-days", ""},
	{viewNotebooks, "Notebook", "notebook-pen", ""},
	{viewMindmaps, "Mindmaps", "network", ""},
	{viewInbox, "Inbox", "inbox", ""},
	{viewAll, "All tasks", "layers", ""},
	{viewTags, "Tags", "hash", ""},
	{viewCompleted, "Completed", "check-check", ""},
	{viewFocus, "Focus", "timer", ""},
	{viewTimer, "Timer", "hourglass", ""},
}

// navRow is the web's navBase: 32 high, an icon and a label, the active one
// on the sidebar accent. Folded to the rail it's the icon alone, 40 square,
// with the label as its tooltip.
func (a *app) navRow(c *ui.Context, active bool, indent float32, label string, lead, trail func()) ui.Element {
	b := ui.ButtonBase(c).Label(label).Radius(8).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground).AlignItems(ui.Center)
	if a.cfg.Rail {
		b.Size(40, 40).Justify(ui.Center).Tooltip(label)
	} else {
		b.Height(32).PaddingLeft(12 + indent).PaddingRight(12).Gap(12).Justify(ui.Start)
	}
	// The web's active row gets the accent fill but keeps its muted text:
	// TanStack's Link appends activeProps' classes to navBase's without
	// merging them, and text-muted-foreground comes later in the stylesheet.
	// Only hover darkens it.
	if active {
		b.Background(pal.sidebarAccent)
	}
	if b.Hovered() {
		b.Background(pal.sidebarAccent).TextColor(pal.foreground)
	}
	b.Children(func() {
		lead()
		if a.cfg.Rail {
			return
		}
		color := pal.mutedForeground
		if b.Hovered() {
			color = pal.foreground
		}
		ui.Text(c, label).FontSize(14).FontWeight(500).LineHeight(20.0 / 14).TextColor(color).SingleLine().Grow(1).MinWidth(0).Top(cssBaseline(14, 20.0/14))
		if trail != nil {
			trail()
		}
	})
	return b
}

func (a *app) toggleRail() {
	a.cfg.Rail = !a.cfg.Rail
	_ = saveConfig(a.cfgPath, a.cfg)
}

func (a *app) sidebar(c *ui.Context) {
	counts := a.projectCounts()
	rail := a.cfg.Rail
	width := float32(256)
	if rail {
		width = 64
	}
	themeIcon := "sun"
	if pal.dark {
		themeIcon = "moon"
	}
	ui.Column(c).Width(width).Shrink(0).PaddingY(16).Background(pal.sidebar).BorderWidth(0, 1, 0, 0).BorderColor(pal.sidebarLine).Children(func() {
		ui.Column(c).PaddingX(12).Children(func() {
			search := func() {
				iconButton(c, "search", "Search", 36, func() { a.searchOpen, a.query = true, "" }).Tooltip("Search (⌘K)")
			}
			assistant := func() {
				ai := iconButton(c, "sparkles", "Assistant", 36, a.toggleChat).Tooltip("Assistant (⌘J)")
				if a.cfg.ChatOpen {
					ai.TextColor(pal.brand)
				}
			}
			if rail {
				ui.Column(c).Gap(4).AlignItems(ui.Center).Children(func() {
					home := ui.ButtonBase(c).Label("Todo").Size(40, 40).Center().Cursor(ui.CursorPointer)
					home.Children(func() { dot(c, pal.brand, 14) })
					home.OnClick(func() { a.show(viewToday) })
					search()
					assistant()
				})
				b := ui.ButtonBase(c).Label("New task").Size(40, 40).Center().MarginTop(16).Radius(8).Background(pal.primary).
					TextColor(pal.primaryForeground).Cursor(ui.CursorPointer).Tooltip("New task")
				b.Children(func() { ui.Icon(c, icon("plus")).Size(16, 16) })
				b.OnClick(func() { a.newTask = true })
				return
			}
			ui.Row(c).PaddingLeft(8).AlignItems(ui.Center).Children(func() {
				ui.Row(c).Gap(10).AlignItems(ui.Center).Grow(1).Children(func() {
					dot(c, pal.brand, 14)
					ui.Text(c, "Todo").FontSize(18).Top(cssBaseline(18, 28.0/18)).LineHeight(28.0 / 18).FontWeight(700).LetterSpacing(-0.36)
				})
				search()
				assistant()
				iconButton(c, themeIcon, "Light or dark", 36, func() { a.toggleTheme(a.systemDark) }).Tooltip("Light or dark")
			})
			primaryButton(c, "New task", "plus", func() { a.newTask = true }).MarginTop(16).FillWidth().PaddingX(12).Justify(ui.Start)
		})
		ui.Scroll(c).Grow(1).MarginTop(8).Children(func() {
			ui.Column(c).PaddingX(12).PaddingY(4).Children(func() {
				ui.Column(c).Gap(2).Children(func() {
					for _, it := range navItems {
						r := a.navRow(c.Key(it.label), a.navActive(it.list), 0, it.label, func() {
							ui.Icon(c, icon(it.icon)).Size(16, 16)
						}, a.navLive(c, it.list))
						if it.web != "" {
							r.Tooltip(it.label + " (opens the web app)").OnClick(func() { c.Services().OpenURL(a.webURL(it.web)) })
						} else {
							r.OnClick(func() { a.show(it.list) })
						}
					}
				})
				a.projectsNav(c, counts)
			})
		})
		a.accountRow(c)
	})
}

func (a *app) projectsNav(c *ui.Context, counts map[string]int) {
	rows := a.visibleProjectRows()
	if a.cfg.Rail {
		rows = nil
		for _, r := range a.projectRows() {
			rows = append(rows, r)
		}
	}
	ui.Column(c).MarginTop(20).Children(func() {
		if a.cfg.Rail {
			ui.Box(c).Height(1).Background(pal.sidebarLine).Margin(0, 8, 12, 8)
		} else {
			ui.Row(c).PaddingX(12).PaddingBottom(4).AlignItems(ui.Center).Children(func() {
				ui.Text(c, "PROJECTS").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).FontWeight(600).LetterSpacing(0.3).TextColor(pal.mutedForeground).Grow(1)
				iconButton(c, "plus", "Add a project", 16, func() { c.Services().OpenURL(a.webURL("/")) }).Tooltip("Add a project in the web app")
			})
		}
		ui.Column(c).Gap(2).Children(func() {
			for _, r := range rows {
				p := r.project
				id := projectView + p.ID
				indent := float32(min(r.depth, 4) * 16)
				row := a.navRow(c.Key(p.ID), a.list == id, indent, p.Name, func() {
					if r.kids > 0 && !a.cfg.Rail {
						closed := a.projectClosed[p.ID]
						ch := ui.ButtonBase(c.Key("fold")).Label(map[bool]string{true: "Expand ", false: "Collapse "}[closed]+p.Name).
							Size(10, 10).Center().Cursor(ui.CursorPointer)
						ch.OnClick(func() { a.projectClosed[p.ID] = !closed })
						ch.Children(func() {
							if closed || ch.Hovered() {
								ic := ui.Icon(c, icon("chevron-right")).Size(14, 14).TextColor(pal.mutedForeground)
								if !closed {
									ic.Rotate(90)
								}
							} else {
								dot(c, toneOf(p.Color).dot, 10)
							}
						})
						return
					}
					dot(c, toneOf(p.Color).dot, 10)
				}, func() {
					if n := counts[p.ID]; n > 0 {
						mono(c, fmt.Sprint(n), 12).TextColor(pal.mutedForeground)
					}
				})
				row.OnClick(func() { a.show(id) })
			}
		})
	})
}

func (a *app) accountRow(c *ui.Context) {
	name, email := a.account.Name, a.account.Email
	if name == "" {
		name = serverHost(a.cfg.Server)
	}
	initial := "?"
	if name != "" {
		initial = strings.ToUpper(string([]rune(name)[:1]))
	}
	rail := a.cfg.Rail
	row := ui.Row(c).PaddingX(12).PaddingTop(8).Gap(2).AlignItems(ui.Center)
	if rail {
		row.Column().Reverse()
	}
	row.Children(func() {
		b := ui.ButtonBase(c).Label("Account").Gap(10).AlignItems(ui.Center).Radius(8).Cursor(ui.CursorPointer)
		if rail {
			b.Size(40, 40).Justify(ui.Center)
		} else {
			b.Grow(1).MinWidth(0).Padding(8, 6, 8, 8)
		}
		if b.Hovered() {
			b.Background(pal.sidebarAccent)
		}
		b.Children(func() {
			ui.Box(c).Size(32, 32).Radius(16).Center().Border(1, pal.border).Background(pal.muted).Shrink(0).Children(func() {
				ui.Text(c, initial).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(600)
			})
			if rail {
				return
			}
			ui.Column(c).Grow(1).MinWidth(0).Children(func() {
				ui.Text(c, name).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500).SingleLine()
				if email != "" {
					ui.Text(c, email).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground).SingleLine()
				}
			})
			ui.Icon(c, icon("chevrons-up-down")).Size(16, 16).TextColor(pal.mutedForeground)
		})
		b.PopoverMenuButton(func(m *ui.Menu) {
			if email != "" {
				m.Item(email).Disabled(true)
				m.Separator()
			}
			if m.Item("Settings").Chosen() {
				a.show(viewSettings)
			}
			if m.Item("Refresh").Shortcut(ui.Cmd, ui.KeyR).Chosen() {
				a.refresh()
			}
			m.Separator()
			if m.Item("Sign out").Chosen() {
				a.signOut()
			}
		})
		name, tip := "panel-left-close", "Collapse sidebar"
		if rail {
			name, tip = "panel-left-open", "Expand sidebar"
		}
		iconButton(c, name, tip, 36, a.toggleRail).Tooltip(tip)
	})
}

func serverHost(s string) string {
	s = strings.TrimPrefix(strings.TrimPrefix(s, "https://"), "http://")
	return strings.TrimRight(s, "/")
}

// --- A list screen

func (a *app) screen(c *ui.Context) {
	switch {
	case a.list == viewCompleted:
		a.completedScreen(c)
		return
	case a.list == viewTags:
		a.tagsScreen(c)
		return
	case a.list == viewSettings:
		a.settingsScreen(c)
		return
	case a.list == viewTokens:
		a.tokensScreen(c)
		return
	case a.list == viewCalendar:
		a.calendarScreen(c)
		return
	case a.list == viewNotebooks:
		a.notebooksScreen(c)
		return
	case strings.HasPrefix(a.list, notebookView):
		a.notebookScreen(c)
		return
	case a.list == viewMindmaps:
		a.mindmapsScreen(c)
		return
	case strings.HasPrefix(a.list, mindmapView):
		a.mindmapScreen(c)
		return
	}
	title, subtitle := a.header()
	groups := a.groups()
	ui.Row(c).MarginBottom(24).AlignItems(ui.End).Gap(16).Children(func() {
		ui.Column(c).Grow(1).MinWidth(0).Children(func() {
			if subtitle != "" {
				ui.Row(c).Gap(6).AlignItems(ui.Center).Children(func() {
					if t := a.tagByID(strings.TrimPrefix(a.list, tagView)); t != nil {
						dot(c, toneOf(t.Color).dot, 8)
					}
					mono(c, subtitle, 13).FontWeight(500).TextColor(pal.mutedForeground)
				})
			}
			ui.Text(c, title).FontSize(30).Top(cssBaseline(30, 1.25)).FontWeight(800).LetterSpacing(-0.75).LineHeight(1.25).MarginTop(2).MaxLines(2)
		})
		ui.Row(c).Gap(8).AlignItems(ui.Center).Children(func() {
			if a.list != viewUpcoming {
				primaryButton(c, "New task", "plus", func() {
					a.newTask = true
					if t := a.tagByID(strings.TrimPrefix(a.list, tagView)); t != nil {
						a.newTag = t.Name
					}
				})
			}
			a.viewMenu(c)
			if t := a.tagByID(strings.TrimPrefix(a.list, tagView)); t != nil {
				a.tagMenu(c, t)
			}
		})
	})
	if subs := a.subProjects(); len(subs) > 0 {
		counts := a.projectCounts()
		// The web's SubProjectLinks: -mt-2 mb-7, chips h-9 px-3.5 in text-[13px].
		ui.Row(c).Gap(8).Wrap().MarginTop(-8).MarginBottom(28).Children(func() {
			for _, p := range subs {
				chip := ui.ButtonBase(c.Key(p.ID)).Label(p.Name).Height(36).PaddingX(14).Gap(8).AlignItems(ui.Center).
					Radius(18).Border(1, pal.border).Background(pal.card).Cursor(ui.CursorPointer)
				if chip.Hovered() {
					chip.Background(pal.accent)
				}
				chip.Children(func() {
					dot(c, toneOf(p.Color).dot, 8)
					ui.Text(c, p.Name).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500)
					if n := counts[p.ID]; n > 0 {
						mono(c, fmt.Sprint(n), 12).TextColor(pal.mutedForeground)
					}
				})
				chip.OnClick(func() { a.show(projectView + p.ID) })
			}
		})
	}
	if a.loadErr != "" {
		ui.Row(c).Gap(8).AlignItems(ui.Center).Padding(10, 14).Radius(12).MarginBottom(16).Background(tint(pal.destructive, 0.1)).Children(func() {
			ui.Text(c, "Couldn't load: "+a.loadErr).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.destructive).Grow(1).MinWidth(0)
			ui.Button(c, "Try again").OnClick(func() {
				a.loadErr = ""
				a.refresh()
			})
		})
	}
	if len(groups) == 0 {
		a.emptyState(c)
		return
	}
	today := a.today()
	ui.Column(c).Gap(28).PaddingTop(2).Children(func() {
		for _, g := range groups {
			key := a.list + "/" + g.key
			closed := a.groupClosed[key]
			ui.Column(c.Key(g.key)).Children(func() {
				if g.label != "" {
					ui.Row(c.Key("head-row")).AlignItems(ui.Center).Gap(8).Children(func() {
						h := ui.ButtonBase(c.Key("head")).Label(g.label).Grow(1).MinWidth(0).Height(30).Padding(0, 4, 6, 4).Gap(12).AlignItems(ui.Center).Cursor(ui.CursorPointer)
						h.OnClick(func() { a.groupClosed[key] = !closed })
						h.Children(func() {
							ui.Row(c).Gap(8).AlignItems(ui.Center).Grow(1).MinWidth(0).Children(func() {
								if g.hasDot {
									dot(c, g.dot, 8)
								}
								l := ui.Text(c, g.label).FontSize(13).Top(cssBaseline(13, 1.5)).FontWeight(600).LetterSpacing(-0.33).LineHeight(1.5).SingleLine()
								if g.alert {
									l.TextColor(pal.prioHigh)
								}
								mono(c, fmt.Sprint(g.count), 12).TextColor(pal.mutedForeground)
							})
							ui.Row(c).Gap(6).AlignItems(ui.Center).Children(func() {
								if g.meta != "" && g.action == "" {
									mono(c, g.meta, 12).TextColor(pal.mutedForeground)
								}
								ch := ui.Icon(c, icon("chevron-down")).Size(14, 14).TextColor(pal.mutedForeground)
								if closed {
									ch.Rotate(-90)
								}
							})
						})
						if g.action == "move-today" {
							mv := ui.ButtonBase(c.Key("move")).Label("Move to today").Height(32).PaddingX(10).Gap(6).MarginTop(-6).AlignItems(ui.Center).
								Radius(8).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
							if mv.Hovered() {
								mv.Background(pal.accent).TextColor(pal.foreground)
							}
							mv.Children(func() {
								ui.Icon(c, icon("calendar-arrow-down")).Size(14, 14)
								ui.Text(c, "Move to today").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).FontWeight(500)
							})
							var list []*Task
							for _, r := range g.rows {
								list = append(list, r.task)
							}
							mv.OnClick(func() { a.moveToToday(list) })
						}
					})
				}
				if closed {
					return
				}
				ui.Column(c).Children(func() {
					for i, r := range g.rows {
						// No line between a parent and its first sub-task.
						a.taskRow(c, r, i == 0 || r.depth > g.rows[i-1].depth, today)
					}
				})
			})
		}
	})
}

func (a *app) emptyState(c *ui.Context) {
	title, body := "Nothing here", "Tasks you add show up here."
	switch {
	case !a.loaded && a.loadErr == "":
		title, body = "Loading…", ""
	case a.list == viewToday:
		title, body = "All done for today", "Enjoy the rest of your day."
	case a.list == viewUpcoming:
		title, body = "Nothing coming up", "Tasks with a date show up here."
	case a.list == viewInbox:
		title, body = "Inbox zero", "Every task has a home."
	}
	ui.Column(c).PaddingY(64).Gap(4).AlignItems(ui.Center).Children(func() {
		ui.Text(c, title).FontSize(15).Top(cssBaseline(15, 1.5)).LineHeight(1.5).FontWeight(600)
		if body != "" {
			ui.Text(c, body).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground)
		}
	})
}

// --- A task row

func (a *app) taskRow(c *ui.Context, r row, first bool, today string) {
	task := r.task
	id := task.ID
	ui.Row(c.Key(id)).AlignItems(ui.Stretch).Children(func() {
		// The guide on the left of a sub-task: a line down from its parent
		// with a short arm to its checkbox.
		// The web hangs a sub-task list off its parent's checkbox centre
		// (15 in from the row) and pads it 20 more, so each level is 35 in.
		for d := 1; d <= r.depth; d++ {
			ui.Box(c.Key(d)).Width(35).Shrink(0).Children(func() {
				line := ui.Box(c).Absolute().Left(15).Top(0).Width(1).Background(tint(pal.border, 0.6))
				if d == r.depth && r.last {
					line.Height(21)
				} else {
					line.Bottom(0)
				}
				if d == r.depth {
					ui.Box(c).Absolute().Left(15).Top(21).Width(20).Height(1).Background(tint(pal.border, 0.6))
				}
			})
		}
		el := ui.ButtonBase(c.Key("row")).Label(task.Title).Grow(1).MinWidth(0).Gap(12).AlignItems(ui.Start).
			Padding(10, 8, 10, 4).Radius(14).Cursor(ui.CursorPointer)
		if !first {
			el.BorderWidth(1, 0, 0, 0).BorderStyle(ui.BorderDashed).BorderColor(pal.border)
		}
		if el.Hovered() || (a.ed.open && a.ed.taskID == id) {
			el.Background(tint(pal.accent, 0.6))
		}
		el.OnClick(func() { a.openTask(id) })
		el.Children(func() {
			ui.Box(c).Height(21).Shrink(0).Center().Children(func() {
				a.checkbox(c, task, 22)
			})
			a.rowBody(c, r, today)
			if r.kids > 0 {
				closed := a.childrenClosed[id]
				ch := ui.ButtonBase(c.Key("kids")).Label(map[bool]string{true: "Show sub-tasks of ", false: "Hide sub-tasks of "}[closed]+task.Title).
					Size(22, 21).Center().Cursor(ui.CursorPointer).TextColor(tint(pal.mutedForeground, 0.6))
				if ch.Hovered() {
					ch.TextColor(pal.foreground)
				}
				ch.OnClick(func() { a.childrenClosed[id] = !closed })
				ch.Children(func() {
					ic := ui.Icon(c, icon("chevron-down")).Size(16, 16)
					if closed {
						ic.Rotate(-90)
					}
				})
			}
		})
	})
}

// checkbox is the web's TaskCheckbox: a ring tinted by priority, filled with
// ink and a check once done.
func (a *app) checkbox(c *ui.Context, task *Task, size float32) {
	id := task.ID
	done := task.Completed
	cb := ui.CheckboxBase(c.Key("done"), &done).Label("Complete "+task.Title).Size(size, size).Radius(size / 2).Center().Cursor(ui.CursorPointer)
	switch {
	case task.Status == "cancelled":
		cb.Background(tint(pal.mutedForeground, 0.4))
	case task.Completed:
		cb.Background(pal.foreground)
	case task.Status == "in_progress":
		cb.Border(2, pal.inProgress)
	default:
		color := tint(pal.mutedForeground, 0.35)
		if cb.Hovered() {
			color = tint(pal.foreground, 0.7)
		}
		if p, ok := pal.priority(task.Priority); ok {
			color = p
		}
		cb.Border(2, color)
	}
	cb.OnChange(func() { a.setDone(id, done) })
	cb.Children(func() {
		switch {
		case task.Status == "cancelled":
			ui.Icon(c, icon("x-bold")).Size(size*0.55, size*0.55).TextColor(pal.background)
		case task.Completed:
			ui.Icon(c, icon("check-bold")).Size(size*0.55, size*0.55).TextColor(pal.background)
		case task.Status == "in_progress":
			dot(c, pal.inProgress, size*0.45)
		}
	})
}

func (a *app) rowBody(c *ui.Context, r row, today string) {
	task := r.task
	ui.Column(c).Grow(1).MinWidth(0).Children(func() {
		if r.parent != nil {
			ui.Row(c).Gap(4).AlignItems(ui.Center).MarginBottom(2).TextColor(tint(pal.mutedForeground, 0.8)).Children(func() {
				ui.Icon(c, icon("corner-down-right")).Size(12, 12)
				ui.Text(c, r.parent.Title).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).SingleLine()
			})
		}
		ui.Row(c).Gap(8).AlignItems(ui.Baseline).Children(func() {
			if tm := str(task.DueTime); tm != "" {
				mono(c, formatTime(tm), 12).TextColor(pal.mutedForeground)
			}
			t := ui.Text(c, task.Title).FontSize(15).Top(cssBaseline(15, 1.375)).FontWeight(500).LineHeight(1.375).MaxLines(2).Grow(1).MinWidth(0)
			if task.Completed {
				t.TextColor(pal.mutedForeground).Strikethrough()
			}
		})
		if task.Notes != "" {
			n := ui.Text(c, firstLine(task.Notes)).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).MarginTop(2).SingleLine()
			if task.Completed {
				n.Strikethrough()
			}
		}
		a.rowMeta(c, r, today)
	})
}

func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		return s[:i]
	}
	return s
}

// rowMeta is the line of chips under a title: date, project, priority,
// sub-task count and tags, in the web's order.
func (a *app) rowMeta(c *ui.Context, r row, today string) {
	task := r.task
	project := a.effectiveProject(task)
	showProject := project != "" && a.list != projectView+project
	prio, hasPrio := pal.priority(task.Priority)
	showDate := r.showDate && (str(task.DueDate) != "" || str(task.DueWeek) != "")
	if !showDate && !showProject && !hasPrio && task.ChildTotal == 0 && task.SubtaskAll == 0 && len(task.Tags) == 0 &&
		task.Status != "in_progress" && task.Status != "cancelled" && !task.Blocked && len(task.Links) == 0 {
		return
	}
	ui.Row(c).MarginTop(6).GapX(8).GapY(4).Wrap().AlignItems(ui.Center).Children(func() {
		if showDate {
			ui.Row(c).Gap(4).AlignItems(ui.Center).TextColor(pal.mutedForeground).Children(func() {
				if d := str(task.DueDate); d != "" {
					ui.Icon(c, icon("calendar-days")).Size(12, 12)
					mono(c, relativeDayLabel(d, today), 11).FontWeight(500)
				} else {
					ui.Icon(c, icon("calendar-range")).Size(12, 12)
					mono(c, relativeWeekLabel(str(task.DueWeek), today), 11).FontWeight(500)
				}
			})
		}
		switch task.Status {
		case "in_progress":
			pill(c, "In progress", tint(pal.inProgress, 0.18), pal.foreground)
		case "cancelled":
			pill(c, "Cancelled", pal.muted, pal.mutedForeground)
		}
		if task.Blocked {
			ui.Row(c).Gap(4).AlignItems(ui.Center).Padding(2, 8).Radius(999).Background(pal.muted).TextColor(pal.mutedForeground).Children(func() {
				ui.Icon(c, icon("lock")).Size(12, 12)
				ui.Text(c, "Blocked").FontSize(11).Top(cssBaseline(11, 1.5)).FontWeight(500).LineHeight(1.5)
			})
		}
		if showProject {
			if p := a.project(project); p != nil {
				tone := toneOf(p.Color)
				ui.Row(c).Gap(6).AlignItems(ui.Center).Padding(2, 8).Radius(999).Background(tone.soft).MaxWidth(224).Children(func() {
					dot(c, tone.dot, 6)
					ui.Text(c, p.Name).FontSize(11).Top(cssBaseline(11, 1.5)).FontWeight(500).LineHeight(1.5).TextColor(tone.dot).SingleLine()
				})
			}
		}
		if hasPrio {
			ui.Row(c).Gap(4).AlignItems(ui.Center).TextColor(prio).Children(func() {
				ui.Icon(c, icon("flag-fill")).Size(12, 12)
				ui.Text(c, titleCase(task.Priority)).FontSize(11).Top(cssBaseline(11, 1.5)).FontWeight(500).LineHeight(1.5)
			})
		}
		if task.ChildTotal > 0 {
			progress(c, task.ChildDone, task.ChildTotal)
		}
		if task.SubtaskAll > 0 {
			progress(c, task.SubtaskDone, task.SubtaskAll)
		}
		if len(task.Links) > 0 {
			l := task.Links[0]
			ui.Row(c).Gap(4).AlignItems(ui.Center).TextColor(pal.mutedForeground).Children(func() {
				ui.Icon(c, icon("globe")).Size(14, 14).TextColor(pal.prioLow)
				ui.Text(c, l.Title).FontSize(11).Top(cssBaseline(11, 1.5)).FontWeight(500).LineHeight(1.5).SingleLine().MaxWidth(160)
				if len(task.Links) > 1 {
					mono(c, fmt.Sprintf("+%d", len(task.Links)-1), 11)
				}
			})
		}
		for i, name := range task.Tags {
			if i == 3 {
				mono(c, fmt.Sprintf("+%d", len(task.Tags)-3), 11).FontWeight(500).TextColor(pal.mutedForeground)
				break
			}
			a.tagPill(c, name, nil)
		}
	})
}

func pill(c *ui.Context, label string, bg, fg ui.Color) {
	ui.Row(c).Padding(2, 8).Radius(999).Background(bg).Children(func() {
		ui.Text(c, label).FontSize(11).Top(cssBaseline(11, 1.5)).FontWeight(500).LineHeight(1.5).TextColor(fg)
	})
}

// progress is "○ 0/2", or a green check and count once all are done.
func progress(c *ui.Context, done, total int) {
	color := pal.mutedForeground
	name := "circle"
	if done >= total {
		color, name = pal.dotLater, "check-bold"
	}
	ui.Row(c).Gap(4).AlignItems(ui.Center).TextColor(color).Children(func() {
		ui.Icon(c, icon(name)).Size(11, 11)
		mono(c, fmt.Sprintf("%d/%d", done, total), 11).FontWeight(500)
	})
}

// tagPill is "#name" on the muted fill, the # in the tag's color.
func (a *app) tagPill(c *ui.Context, name string, onRemove func()) {
	hash := pal.mutedForeground
	if t := a.tagByName(name); t != nil {
		hash = toneOf(t.Color).dot
	}
	pad := float32(8)
	if onRemove != nil {
		pad = 6
	}
	ui.Row(c.Key("tag:"+name)).AlignItems(ui.Center).Padding(2, pad, 2, 8).Radius(999).Background(pal.muted).Children(func() {
		ui.Text(c, "#").FontSize(11).Top(cssBaseline(11, 1.5)).FontWeight(500).LineHeight(1.5).TextColor(hash)
		ui.Text(c, name).FontSize(11).Top(cssBaseline(11, 1.5)).FontWeight(500).LineHeight(1.5).TextColor(pal.mutedForeground).SingleLine()
		if onRemove != nil {
			x := ui.ButtonBase(c).Label("Remove #"+name).Size(16, 16).Center().MarginLeft(2).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
			x.Children(func() { ui.Icon(c, icon("x")).Size(11, 11) })
			x.OnClick(onRemove)
		}
	})
}

// viewMenu is the web's View options button: Group by and Sort by for the
// list shown.
func (a *app) viewMenu(c *ui.Context) {
	b := ui.ButtonBase(c.Key("view")).Label("View options").Size(36, 36).Center().Radius(8).Border(1, pal.input).
		Background(pal.background).Cursor(ui.CursorPointer).TextColor(pal.foreground)
	if b.Hovered() {
		b.Background(pal.accent)
	}
	b.Children(func() { ui.Icon(c, icon("sliders-horizontal")).Size(16, 16) })
	pref := a.pref()
	b.PopoverMenuButton(func(m *ui.Menu) {
		m.Item("Group by").Disabled(true)
		for _, o := range [][2]string{{"default", "Smart"}, {"date", "Due date"}, {"project", "Project"}, {"priority", "Priority"}, {"tag", "Tag"}, {"none", "None"}} {
			if m.Item(o[1]).ID("group:" + o[0]).Radio(pref.Group == o[0]).Chosen() {
				a.setPref(func(p *viewPref) { p.Group = o[0] })
			}
		}
		m.Separator()
		m.Item("Sort by").Disabled(true)
		for _, o := range [][2]string{{"default", "Smart"}, {"dueDate", "Due date"}, {"priority", "Priority"}, {"title", "Name"}, {"created", "Date added"}} {
			if m.Item(o[1]).ID("sort:" + o[0]).Radio(pref.Sort == o[0]).Chosen() {
				a.setPref(func(p *viewPref) { p.Sort = o[0] })
			}
		}
		if pref.Group != "default" || pref.Sort != "default" {
			m.Separator()
			if m.Item("Reset view").Chosen() {
				a.setPref(func(p *viewPref) { *p = viewPref{} })
			}
		}
	})
}

// navActive is whether a nav row is the page shown, its sub-pages included.
func (a *app) navActive(list string) bool {
	switch {
	case list == "":
		return false
	case a.list == list:
		return true
	case list == viewTags:
		return strings.HasPrefix(a.list, tagView)
	case list == viewNotebooks:
		return strings.HasPrefix(a.list, notebookView)
	case list == viewMindmaps:
		return strings.HasPrefix(a.list, mindmapView)
	}
	return false
}

// navLive is the gold dot and countdown a nav row shows while a Focus
// session or the Timer runs, as the web's sidebar does.
func (a *app) navLive(c *ui.Context, list string) func() {
	var text string
	switch {
	case list == viewFocus && a.x.focus != nil:
		text, _, _ = a.focusClock()
	case list == viewTimer && a.x.timer != nil:
		text = clock(a.x.timer.left(a.now()))
	default:
		return nil
	}
	return func() {
		ui.Row(c).Gap(6).AlignItems(ui.Center).Children(func() {
			dot(c, pal.inProgress, 6)
			mono(c, text, 12).FontWeight(500).TextColor(pal.foreground)
		})
	}
}

// tagMenu is a tag page's ⋯: rename it, recolor it, or delete it.
func (a *app) tagMenu(c *ui.Context, t *Tag) {
	more := iconButton(c, "ellipsis", "More", 36, nil)
	more.PopoverMenuButton(func(m *ui.Menu) {
		if m.Item("Rename…").Chosen() {
			a.renameOpen, a.renameText = true, t.Name
		}
		m.Submenu("Color", func(sub *ui.Menu) {
			for _, k := range []string{"amber", "orange", "rose", "violet", "blue", "cyan", "emerald", "lime", "slate"} {
				if sub.Item(titleCase(k)).ID("color:" + k).Radio(t.Color == k).Chosen() {
					id := t.ID
					t.Color = k
					callInto(a, "update_tag", map[string]any{"id": id, "color": k}, "recolor the tag", func(any) {})
				}
			}
		})
		m.Separator()
		if m.Item("Delete").Danger().Chosen() {
			a.deleteTagNow(t)
		}
	})
	if !a.renameOpen {
		return
	}
	ui.DialogBase(c, &a.renameOpen, func(backdrop, panel ui.Element) {
		backdrop.Background(ui.RGBA(0, 0, 0, 0.5))
		panel.Width(400).Padding(20).Gap(14).Radius(14).Border(1, pal.border).Background(pal.background).Label("Rename tag")
		ui.Text(c, "Rename tag").FontSize(16).Top(cssBaseline(16, 24.0/16)).LineHeight(24.0 / 16).FontWeight(600)
		in := ui.TextInput(c.Key("name"), &a.renameText).Label("Tag name").AutoFocus()
		save := func() {
			name := strings.TrimSpace(strings.TrimPrefix(a.renameText, "#"))
			if name == "" {
				return
			}
			old, id := t.Name, t.ID
			t.Name = name
			for i := range a.tasks {
				for j, n := range a.tasks[i].Tags {
					if strings.EqualFold(n, old) {
						a.tasks[i].Tags[j] = name
					}
				}
			}
			a.renameOpen = false
			callInto(a, "rename_tag", map[string]any{"id": id, "name": name}, "rename the tag", func(any) {})
		}
		ui.Row(c).Gap(8).Justify(ui.End).Children(func() {
			outlineButton(c, "Cancel", "", 36, func() { a.renameOpen = false })
			primaryButton(c, "Save", "", save)
		})
		if in.Submitted() {
			save()
		}
	})
}

func (a *app) deleteTagNow(t *Tag) {
	id, name := t.ID, t.Name
	a.tags = slices.DeleteFunc(a.tags, func(x Tag) bool { return x.ID == id })
	for i := range a.tasks {
		a.tasks[i].Tags = slices.DeleteFunc(a.tasks[i].Tags, func(n string) bool { return strings.EqualFold(n, name) })
	}
	a.show(viewTags)
	callInto(a, "delete_tag", map[string]any{"id": id}, "delete the tag", func(any) {})
}
