package main

// The task dialog, as the web's TaskForm on desktop (src/components/
// TaskEditorProvider.tsx): a 512-wide panel over a 50% black backdrop, the
// title and notes, a row of chips (date, time, priority), tags, sub-tasks,
// and the project and Save in the footer. Nothing is saved until Save.

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// chip is the editor's chipCls: 32 high and round, filled once it holds a
// value, outlined while it doesn't.
func chip(c *ui.Context, label string, active bool, lead func()) ui.Element {
	b := ui.ButtonBase(c).Label(label).Height(32).PaddingX(10).Gap(6).AlignItems(ui.Center).Radius(16).Cursor(ui.CursorPointer)
	if active {
		b.Background(pal.accent).TextColor(pal.foreground)
	} else {
		b.Border(1, pal.border).TextColor(pal.mutedForeground)
		if b.Hovered() {
			b.Background(pal.accent).TextColor(pal.foreground)
		}
	}
	b.Children(func() {
		if lead != nil {
			lead()
		}
		ui.Text(c, label).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).FontWeight(500).NoWrap()
	})
	return b
}

// panelStyle is a popover's card: the popover color, a border, a soft shadow.
func panelStyle(p ui.Element) ui.Element {
	return p.Margin(6, 0, 0, 0).Padding(6).Radius(12).Background(pal.card).Border(1, pal.border).
		Shadow(0, 12, 32, 0, ui.RGBA(0, 0, 0, 0.1))
}

// menuRow is a row in a popover list.
func menuRow(c *ui.Context, label string, selected bool, lead func(), onClick func()) {
	b := ui.ButtonBase(c.Key(label)).Label(label).Height(32).PaddingX(8).Gap(8).AlignItems(ui.Center).Radius(8).Cursor(ui.CursorPointer)
	if b.Hovered() {
		b.Background(pal.accent)
	}
	b.Children(func() {
		if lead != nil {
			lead()
		}
		ui.Text(c, label).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).Grow(1).SingleLine()
		if selected {
			ui.Icon(c, icon("check-bold")).Size(12, 12).TextColor(pal.mutedForeground)
		}
	})
	b.OnClick(onClick)
}

// section is a block of the form under a dashed line.
func section(c *ui.Context, fn func()) {
	ui.Column(c).PaddingY(12).BorderWidth(1, 0, 0, 0).BorderStyle(ui.BorderDashed).BorderColor(pal.border).Children(fn)
}

func (a *app) editorView(c *ui.Context) {
	e := &a.ed
	if !e.open {
		return
	}
	today := a.today()
	editing := e.taskID != ""
	ui.DialogBase(c, &e.open, func(backdrop, panel ui.Element) {
		backdrop.Background(ui.RGBA(0, 0, 0, 0.5))
		panel.Width(512).MaxHeightPercent(92).Radius(14).Border(1, pal.border).Background(pal.background).
			Shadow(0, 12, 32, 0, ui.RGBA(0, 0, 0, 0.1)).Clip().Label(map[bool]string{true: "Edit task", false: "New task"}[editing])
		ui.Column(c).Grow(1).MinHeight(0).Children(func() {
			// Header
			ui.Row(c).Padding(16, 20, 0, 20).AlignItems(ui.Center).Gap(8).Children(func() {
				h := "New task"
				if editing {
					h = "Edit task"
				}
				ui.Text(c, h).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(600).TextColor(pal.mutedForeground).Grow(1)
				if editing {
					more := iconButton(c, "ellipsis", "More", 32, nil).Radius(16)
					more.PopoverMenuButton(func(m *ui.Menu) {
						if m.Item("Open in browser").Chosen() {
							c.Services().OpenURL(a.webURL("/?task=" + e.taskID))
						}
						m.Separator()
						if m.Item("Delete").Danger().Chosen() {
							a.deleteTask(e.taskID)
						}
					})
				}
				iconButton(c, "x", "Close", 32, func() { e.open = false }).Radius(16)
			})
			ui.Scroll(c).Grow(1).Shrink(1).MinHeight(0).Children(func() {
				ui.Column(c).Padding(8, 20, 12, 20).Children(func() {
					if p := a.task(e.parentID); p != nil {
						ui.Row(c).Gap(6).AlignItems(ui.Center).Padding(4, 8).Radius(6).Background(pal.muted).MarginBottom(8).
							TextColor(pal.mutedForeground).Children(func() {
							ui.Icon(c, icon("corner-down-right")).Size(14, 14)
							ui.Text(c, "Sub-task of "+p.Title).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).SingleLine()
						})
					}
					title := ui.TextInputBase(c.Key("title"), &e.title).Label("Title").Placeholder("What needs doing?").
						FontSize(18).FontWeight(600).PlaceholderColor(tint(pal.mutedForeground, 0.6))
					if !editing {
						title.AutoFocus()
					}
					if title.Submitted() {
						a.save()
					}
					ui.TextAreaBase(c.Key("notes"), &e.notes).Label("Notes").Placeholder("Add notes…").FontSize(14).
						TextColor(pal.mutedForeground).PlaceholderColor(tint(pal.mutedForeground, 0.5)).MarginTop(14).Lines(1, 12)
					ui.Box(c).Height(20)
					if a.cfg.Simple {
						return
					}
					section(c, func() {
						ui.Row(c).Gap(6).Wrap().Children(func() { a.chips(c, today) })
						if len(e.tags) > 0 {
							ui.Row(c).Gap(6).Wrap().MarginTop(8).AlignItems(ui.Center).Children(func() { a.tagRow(c) })
						}
					})
					if editing {
						a.lists(c)
					}
				})
			})
			// Footer
			ui.Row(c).Padding(12, 20).AlignItems(ui.Center).Gap(12).BorderWidth(1, 0, 0, 0).BorderColor(pal.border).Children(func() {
				if !a.cfg.Simple {
					a.projectPicker(c)
				}
				ui.Spacer(c)
				primaryButton(c, "Save", "", a.save).Disabled(strings.TrimSpace(e.title) == "")
			})
		})
		if c.Shortcut(ui.Cmd, ui.KeyEnter) {
			a.save()
		}
	})
}

// chips are the date, time and priority pickers.
func (a *app) chips(c *ui.Context, today string) {
	e := &a.ed
	// Date
	label, tone := "Date", pal.mutedForeground
	probe := Task{DueDate: nilIfEmpty(e.dueDate), DueWeek: nilIfEmpty(e.dueWeek)}
	switch {
	case e.dueDate != "":
		label = relativeDayLabel(e.dueDate, today)
	case e.dueWeek != "":
		label = relativeWeekLabel(e.dueWeek, today)
	}
	if label != "Date" {
		switch bucketFor(probe, today) {
		case bucketOverdue:
			tone = pal.prioHigh
		case bucketToday:
			tone = pal.dotToday
		case bucketTomorrow:
			tone = pal.dotTomorrow
		case bucketWeek:
			tone = pal.dotLater
		case bucketNextWeek:
			tone = pal.dotNextWeek
		default:
			tone = pal.dotNone
		}
	}
	date := chip(c.Key("date"), label, label != "Date", func() {
		ui.Icon(c, icon("calendar-days")).Size(14, 14).TextColor(tone)
	})
	date.OnClick(func() {
		e.dateOpen = !e.dateOpen
		if d, ok := parseISO(e.dueDate); ok {
			e.pick = d
		} else {
			e.pick, _ = parseISO(today)
		}
	})
	ui.PopoverBase(c, date, &e.dateOpen, func(panel ui.Element) {
		panelStyle(panel).Width(272)
		monday := startOfWeek(today)
		menuRow(c, "Today", e.dueDate == today, nil, func() { a.setDate(today) })
		menuRow(c, "Tomorrow", e.dueDate == addDays(today, 1), nil, func() { a.setDate(addDays(today, 1)) })
		menuRow(c, "This week", e.dueWeek == monday, nil, func() { a.setWeek(monday) })
		menuRow(c, "Next week", e.dueWeek == addDays(monday, 7), nil, func() { a.setWeek(addDays(monday, 7)) })
		if e.dueDate != "" || e.dueWeek != "" {
			menuRow(c, "No date", false, nil, func() { a.setDate("") })
		}
		ui.Box(c).Height(1).Background(pal.border).Margin(6, 0)
		if ui.Calendar(c.Key("cal"), &e.pick).Changed() {
			a.setDate(e.pick.Format(isoDate))
		}
	})

	// Time
	tl := "Time"
	if e.dueTime != "" {
		tl = formatTime(e.dueTime)
	}
	tm := chip(c.Key("time"), tl, e.dueTime != "", func() { ui.Icon(c, icon("clock")).Size(14, 14) })
	tm.OnClick(func() {
		e.timeOpen = !e.timeOpen
		e.clock = time.Date(2000, 1, 1, 9, 0, 0, 0, time.Local)
		if t, err := time.ParseInLocation("15:04", e.dueTime, time.Local); err == nil {
			e.clock = time.Date(2000, 1, 1, t.Hour(), t.Minute(), 0, 0, time.Local)
		}
	})
	ui.PopoverBase(c, tm, &e.timeOpen, func(panel ui.Element) {
		panelStyle(panel).Width(220).Gap(8).Padding(10)
		ui.TimeInput(c.Key("clock"), &e.clock).Label("Time")
		ui.Row(c).Gap(8).Children(func() {
			if e.dueTime != "" {
				ui.Button(c, "Clear").Grow(1).OnClick(func() { e.dueTime, e.timeOpen = "", false })
			}
			ui.PrimaryButton(c, "Set").Grow(1).OnClick(func() {
				e.dueTime, e.timeOpen = e.clock.Format("15:04"), false
				if e.dueDate == "" {
					e.dueDate, e.dueWeek = today, ""
				}
			})
		})
	})

	// Priority
	pl := "Priority"
	prio, hasPrio := pal.priority(e.priority)
	if hasPrio {
		pl = titleCase(e.priority)
	}
	pr := chip(c.Key("prio"), pl, hasPrio, func() {
		if hasPrio {
			ui.Icon(c, icon("flag-fill")).Size(14, 14).TextColor(prio)
		} else {
			ui.Icon(c, icon("flag")).Size(14, 14)
		}
	})
	if hasPrio {
		pr.TextColor(prio)
	}
	pr.OnClick(func() { e.prioOpen = !e.prioOpen })
	ui.PopoverBase(c, pr, &e.prioOpen, func(panel ui.Element) {
		panelStyle(panel).Width(180)
		for _, p := range []string{"high", "medium", "low", "none"} {
			color, ok := pal.priority(p)
			label := titleCase(p)
			if !ok {
				label, color = "No priority", pal.mutedForeground
			}
			menuRow(c, label, e.priority == p, func() {
				name := "flag-fill"
				if !ok {
					name = "flag"
				}
				ui.Icon(c, icon(name)).Size(14, 14).TextColor(color)
			}, func() { e.priority, e.prioOpen = p, false })
		}
	})

	// Tags, while there are none; with some, they get their own row.
	if len(e.tags) == 0 {
		tg := chip(c.Key("tags"), "Tags", false, func() { ui.Icon(c, icon("hash")).Size(14, 14) })
		tg.OnClick(func() { e.tagOpen, e.newTag = !e.tagOpen, "" })
		a.tagPopover(c, tg)
	}

	// Remind me counts back from the due date, so it needs one.
	rl := "Remind me"
	if e.reminder >= 0 && e.dueDate != "" {
		rl = reminderLabel(e.reminder)
	}
	rm := chip(c.Key("remind"), rl, e.reminder >= 0 && e.dueDate != "", func() { ui.Icon(c, icon("bell")).Size(14, 14) })
	if e.dueDate == "" {
		rm.Disabled(true).Opacity(0.5).Tooltip("Set a date first")
	} else {
		rm.OnClick(func() { e.remindOpen = !e.remindOpen })
	}
	ui.PopoverBase(c, rm, &e.remindOpen, func(panel ui.Element) {
		panelStyle(panel).Width(224)
		menuRow(c, "No reminder", e.reminder < 0, nil, func() { e.reminder, e.remindOpen = -1, false })
		for _, p := range reminderPresets {
			menuRow(c, p.label, e.reminder == p.minutes, nil, func() { e.reminder, e.remindOpen = p.minutes, false })
		}
	})
}

// The web's REMINDER_PRESETS (src/lib/reminders.ts).
var reminderPresets = []struct {
	minutes int
	label   string
}{
	{0, "At the time it is due"},
	{10, "10 minutes before"},
	{30, "30 minutes before"},
	{60, "1 hour before"},
	{24 * 60, "1 day before"},
}

// reminderLabel is the chip's short label, as the web's reminderLabel.
func reminderLabel(minutes int) string {
	if minutes == 0 {
		return "On time"
	}
	for _, p := range reminderPresets {
		if p.minutes == minutes {
			return strings.TrimSuffix(p.label, " before")
		}
	}
	return fmt.Sprintf("%d min", minutes)
}

func nilIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// tagRow is the form's tags, each with ×, and "+ Tag".
func (a *app) tagRow(c *ui.Context) {
	e := &a.ed
	for _, name := range e.tags {
		a.tagPill(c, name, func() { a.removeTag(name) })
	}
	add := ui.ButtonBase(c.Key("add-tag")).Label("Add tags").Height(24).PaddingX(6).Gap(4).AlignItems(ui.Center).Radius(6).
		Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
	if add.Hovered() {
		add.TextColor(pal.foreground)
	}
	add.Children(func() {
		ui.Icon(c, icon("plus")).Size(14, 14)
		ui.Text(c, "Tag").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).FontWeight(500)
	})
	add.OnClick(func() { e.tagOpen, e.newTag = !e.tagOpen, "" })
	a.tagPopover(c, add)
}

// tagPopover picks tags: type a new one, or tick one of the account's.
func (a *app) tagPopover(c *ui.Context, anchor ui.Element) {
	e := &a.ed
	ui.PopoverBase(c, anchor, &e.tagOpen, func(panel ui.Element) {
		panelStyle(panel).Width(240).Gap(4)
		in := ui.TextInput(c.Key("new-tag"), &e.newTag).Placeholder("Tag name").Label("Tag name").AutoFocus()
		if in.Submitted() {
			a.addTag(e.newTag)
			e.newTag = ""
		}
		q := strings.ToLower(strings.TrimSpace(e.newTag))
		shown := 0
		for _, t := range a.tags {
			if shown == 8 {
				break
			}
			if q != "" && !strings.Contains(strings.ToLower(t.Name), q) {
				continue
			}
			has := false
			for _, n := range e.tags {
				has = has || strings.EqualFold(n, t.Name)
			}
			shown++
			menuRow(c, "#"+t.Name, has, func() { dot(c, toneOf(t.Color).dot, 8) }, func() {
				if has {
					a.removeTag(t.Name)
				} else {
					a.addTag(t.Name)
				}
			})
		}
	})
}

// listLabel is a section's heading: an icon, a label and an optional count.
func listLabel(c *ui.Context, iconName, label string, done, total int) {
	ui.Row(c).Gap(6).AlignItems(ui.Center).MarginBottom(8).Children(func() {
		ui.Icon(c, icon(iconName)).Size(14, 14).TextColor(pal.mutedForeground)
		ui.Text(c, label).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).FontWeight(600).TextColor(pal.mutedForeground)
		if total > 0 {
			progress(c, done, total)
		}
	})
}

// addRow is a list's last line: "+ Add item", as a field to type into.
func addRow(c *ui.Context, key, label string, value *string, onSubmit func()) {
	ui.Row(c.Key(key)).Gap(10).AlignItems(ui.Center).Height(28).TextColor(pal.mutedForeground).Children(func() {
		ui.Box(c).Size(18, 18).Center().Children(func() { ui.Icon(c, icon("plus")).Size(16, 16) })
		in := ui.TextInputBase(c.Key("in"), value).Label(label).Placeholder(label).FontSize(14).PlaceholderColor(pal.mutedForeground).Grow(1)
		if in.Submitted() {
			onSubmit()
		}
	})
}

// removeButton is a row's ×.
func removeButton(c *ui.Context, label string, onClick func()) {
	x := ui.ButtonBase(c.Key("x")).Label(label).Size(22, 22).Center().Radius(11).Cursor(ui.CursorPointer).TextColor(tint(pal.mutedForeground, 0.7))
	if x.Hovered() {
		x.Background(pal.accent).TextColor(pal.foreground)
	}
	x.Children(func() { ui.Icon(c, icon("x")).Size(13, 13) })
	x.OnClick(onClick)
}

// lists are the editor's lists, in the web's order: Checklist, Sub-tasks,
// Links, Blocked by, Related. One shows once it has something in it or was
// opened; the rest wait behind a row of "+" buttons.
func (a *app) lists(c *ui.Context) {
	e := &a.ed
	t := a.task(e.taskID)
	if t == nil {
		return
	}
	var checklist []ChecklistItem
	if e.detail != nil {
		checklist = e.detail.Subtasks
	}
	kids := a.children(e.taskID)
	shows := map[string]bool{
		"checklist": len(checklist) > 0 || t.SubtaskAll > 0 || e.lists["checklist"],
		"subtasks":  len(kids) > 0 || e.lists["subtasks"],
		"links":     len(t.Links) > 0 || e.lists["links"],
		"blockers":  len(t.BlockedBy) > 0 || e.lists["blockers"],
		"related":   len(t.Related) > 0 || e.lists["related"],
	}
	if shows["checklist"] {
		section(c, func() {
			done := 0
			for _, it := range checklist {
				if it.Completed {
					done++
				}
			}
			listLabel(c, "list-checks", "Checklist", done, len(checklist))
			ui.Column(c).Gap(2).Children(func() {
				for _, it := range checklist {
					ui.Row(c.Key(it.ID)).Gap(10).AlignItems(ui.Center).Height(28).Children(func() {
						done := it.Completed
						cb := ui.CheckboxBase(c.Key("cb"), &done).Label("Tick "+it.Title).Size(18, 18).Radius(9).Center().Cursor(ui.CursorPointer)
						if it.Completed {
							cb.Background(pal.foreground)
						} else {
							cb.Border(2, tint(pal.mutedForeground, 0.35))
						}
						cb.Children(func() {
							if it.Completed {
								ui.Icon(c, icon("check-bold")).Size(10, 10).TextColor(pal.background)
							}
						})
						cb.OnChange(func() { a.toggleChecklistItem(it.ID, done) })
						tx := ui.Text(c, it.Title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).SingleLine().Grow(1)
						if it.Completed {
							tx.TextColor(pal.mutedForeground).Strikethrough()
						}
					})
				}
				if e.detail != nil {
					addRow(c, "add-item", "Add item", &e.itemDraft, a.addChecklistItem)
				} else if !e.detailFailed {
					ui.Text(c, "Loading…").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground)
				}
			})
		})
	}
	if shows["subtasks"] {
		section(c, func() {
			done := 0
			for _, k := range kids {
				if k.Completed {
					done++
				}
			}
			listLabel(c, "list-tree", "Sub-tasks", done, len(kids))
			ui.Column(c).Gap(2).Children(func() {
				for _, k := range kids {
					ui.Row(c.Key(k.ID)).Gap(10).AlignItems(ui.Center).Height(28).Children(func() {
						a.checkbox(c, k, 18)
						tx := ui.Text(c, k.Title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).SingleLine().Grow(1)
						if k.Completed {
							tx.TextColor(pal.mutedForeground).Strikethrough()
						}
					})
				}
				addRow(c, "add-sub", "Add sub-task", &e.subDraft, a.addSubtask)
			})
		})
	}
	if shows["links"] {
		section(c, func() {
			listLabel(c, "link-2", "Links", 0, 0)
			ui.Column(c).Gap(2).Children(func() {
				for _, l := range t.Links {
					lr := ui.Row(c.Key(l.ID)).Gap(10).AlignItems(ui.Center).Height(28)
					lr.Children(func() {
						open := ui.ButtonBase(c.Key("open")).Label("Open " + l.Title).Grow(1).MinWidth(0).Gap(8).AlignItems(ui.Center).Justify(ui.Start).Cursor(ui.CursorPointer)
						open.Children(func() {
							ui.Icon(c, icon("globe")).Size(16, 16).TextColor(pal.prioLow)
							ui.Text(c, l.Title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).SingleLine().MinWidth(0)
							ui.Text(c, serverHost(hostOf(l.URL))).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).SingleLine()
						})
						open.OnClick(func() { c.Services().OpenURL(l.URL) })
						if lr.Hovered() {
							removeButton(c, "Remove "+l.Title, func() { a.deleteLink(l.ID) })
						}
					})
				}
				addRow(c, "add-link", "Add link", &e.linkDraft, a.addLink)
			})
		})
	}
	for _, kind := range []string{"blockers", "related"} {
		if !shows[kind] {
			continue
		}
		ids, iconName, label, add, rel := t.BlockedBy, "lock", "Blocked by", "Add blocker", "blocker"
		if kind == "related" {
			ids, iconName, label, add, rel = t.Related, "arrow-left-right", "Related", "Add related task", "related"
		}
		section(c, func() {
			listLabel(c, iconName, label, 0, 0)
			ui.Column(c.Key(kind)).Gap(2).Children(func() {
				for _, oid := range ids {
					title := "A closed or hidden task"
					if o := a.task(oid); o != nil {
						title = o.Title
					}
					rr := ui.Row(c.Key(oid)).Gap(10).AlignItems(ui.Center).Height(28)
					rr.Children(func() {
						ui.Box(c).Width(5).MarginLeft(1).Center().Children(func() { dot(c, pal.mutedForeground, 5) })
						ui.Text(c, title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).SingleLine().Grow(1)
						if rr.Hovered() {
							removeButton(c, "Remove "+title, func() { a.relate(rel, oid, false) })
						}
					})
				}
				addBtn := ui.ButtonBase(c.Key("add")).Label(add).Gap(10).AlignItems(ui.Center).Justify(ui.Start).Height(28).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
				if addBtn.Hovered() {
					addBtn.TextColor(pal.foreground)
				}
				addBtn.Children(func() {
					ui.Box(c).Size(18, 18).Center().Children(func() { ui.Icon(c, icon("plus")).Size(16, 16) })
					ui.Text(c, add).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14)
				})
				open := e.pickOpen == rel
				addBtn.OnClick(func() {
					if open {
						e.pickOpen = ""
					} else {
						e.pickOpen, e.pickQuery = rel, ""
					}
				})
				a.taskPicker(c, addBtn, rel, ids)
			})
		})
	}
	// The "+" row for the lists not shown yet.
	adds := [][2]string{{"checklist", "Checklist"}, {"subtasks", "Sub-task"}, {"links", "Link"}, {"blockers", "Blocker"}, {"related", "Related task"}}
	var hidden [][2]string
	for _, l := range adds {
		if !shows[l[0]] {
			hidden = append(hidden, l)
		}
	}
	if len(hidden) > 0 {
		section(c, func() {
			ui.Row(c).GapX(20).GapY(4).Wrap().Children(func() {
				for _, l := range hidden {
					b := ui.ButtonBase(c.Key(l[0])).Label(l[1]).Gap(6).AlignItems(ui.Center).Height(28).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
					if b.Hovered() {
						b.TextColor(pal.foreground)
					}
					b.Children(func() {
						ui.Icon(c, icon("plus")).Size(16, 16)
						ui.Text(c, l[1]).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14)
					})
					b.OnClick(func() { e.lists[l[0]] = true })
				}
			})
		})
	}
}

func hostOf(u string) string {
	u = strings.TrimPrefix(strings.TrimPrefix(u, "https://"), "http://")
	if i := strings.IndexByte(u, '/'); i >= 0 {
		u = u[:i]
	}
	return strings.TrimPrefix(u, "www.")
}

// taskPicker is the popover that finds a task to block on or relate to.
func (a *app) taskPicker(c *ui.Context, anchor ui.Element, kind string, already []string) {
	e := &a.ed
	open := e.pickOpen == kind
	ui.PopoverBase(c, anchor, &open, func(panel ui.Element) {
		panelStyle(panel).Width(300).Gap(4)
		ui.TextInput(c.Key("q"), &e.pickQuery).Placeholder("Find a task").Label("Find a task").AutoFocus()
		q := strings.ToLower(strings.TrimSpace(e.pickQuery))
		n := 0
		for _, t := range a.shown() {
			if n == 8 {
				break
			}
			if t.ID == e.taskID || t.Completed || slices.Contains(already, t.ID) || (q != "" && !strings.Contains(strings.ToLower(t.Title), q)) {
				continue
			}
			n++
			menuRow(c, t.Title, false, func() {
				ui.Box(c).Size(14, 14).Radius(7).Border(2, tint(pal.mutedForeground, 0.35)).Shrink(0)
			}, func() { a.relate(kind, t.ID, true) })
		}
		if n == 0 {
			ui.Text(c, "No tasks match").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).Padding(8)
		}
	})
	if !open && e.pickOpen == kind {
		e.pickOpen = ""
	}
}

// projectPicker is the footer's "● Work ⌄".
func (a *app) projectPicker(c *ui.Context) {
	e := &a.ed
	name, color := "Inbox", pal.mutedForeground
	if p := a.project(e.project); p != nil {
		name, color = p.Name, toneOf(p.Color).dot
	}
	locked := e.parentID != ""
	b := ui.ButtonBase(c.Key("project")).Label("Project: " + name).Height(32).PaddingX(8).Gap(8).AlignItems(ui.Center).Radius(8).
		Cursor(ui.CursorPointer).Disabled(locked)
	if b.Hovered() && !locked {
		b.Background(pal.accent)
	}
	b.Children(func() {
		if name == "Inbox" {
			ui.Icon(c, icon("inbox")).Size(14, 14).TextColor(pal.mutedForeground)
		} else {
			dot(c, color, 8)
		}
		ui.Text(c, name).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
		if !locked {
			ui.Icon(c, icon("chevron-down")).Size(14, 14).TextColor(pal.mutedForeground)
		}
	})
	if locked {
		b.Tooltip("A sub-task goes with its parent's project")
		return
	}
	b.OnClick(func() { e.projOpen = !e.projOpen })
	ui.PopoverBase(c, b, &e.projOpen, func(panel ui.Element) {
		panelStyle(panel).Width(240).MaxHeight(320)
		ui.Scroll(c).Shrink(1).Children(func() {
			menuRow(c, "Inbox", e.project == "", func() {
				ui.Icon(c, icon("inbox")).Size(14, 14).TextColor(pal.mutedForeground)
			}, func() { e.project, e.projOpen = "", false })
			for _, r := range a.projectRows() {
				p := r.project
				menuRow(c, strings.Repeat("   ", r.depth)+p.Name, e.project == p.ID, func() {
					dot(c, toneOf(p.Color).dot, 8)
				}, func() { e.project, e.projOpen = p.ID, false })
			}
		})
	})
}

// searchView is the search dialog: type, then pick a task to open it.
func (a *app) searchView(c *ui.Context) {
	if !a.searchOpen {
		return
	}
	today := a.today()
	ui.DialogBase(c, &a.searchOpen, func(backdrop, panel ui.Element) {
		backdrop.Background(ui.RGBA(0, 0, 0, 0.5)).Justify(ui.Start).PaddingTop(96)
		panel.Width(560).Radius(14).Border(1, pal.border).Background(pal.background).Clip().Label("Search")
		ui.Row(c).Gap(10).AlignItems(ui.Center).Padding(0, 16).Height(52).BorderWidth(0, 0, 1, 0).BorderColor(pal.border).Children(func() {
			ui.Icon(c, icon("search")).Size(16, 16).TextColor(pal.mutedForeground)
			in := ui.TextInputBase(c.Key("q"), &a.query).Label("Search tasks").Placeholder("Search tasks…").FontSize(15).
				PlaceholderColor(tint(pal.mutedForeground, 0.7)).Grow(1).AutoFocus()
			results := a.searchResults()
			if in.Submitted() && len(results) > 0 {
				a.searchOpen = false
				a.openTask(results[0].ID)
			}
		})
		results := a.searchResults()
		ui.Scroll(c).MaxHeight(420).Children(func() {
			ui.Column(c).Padding(6).Children(func() {
				if strings.TrimSpace(a.query) != "" && len(results) == 0 {
					ui.Text(c, "No tasks match").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).Padding(16)
				}
				for _, t := range results {
					b := ui.ButtonBase(c.Key(t.ID)).Label(t.Title).Gap(10).AlignItems(ui.Center).Padding(8, 10).Radius(8).Cursor(ui.CursorPointer)
					if b.Hovered() {
						b.Background(pal.accent)
					}
					b.Children(func() {
						ui.Box(c).Size(14, 14).Radius(7).Border(2, tint(pal.mutedForeground, 0.35)).Shrink(0)
						ui.Text(c, t.Title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).SingleLine().Grow(1).MinWidth(0)
						if p := a.project(a.effectiveProject(t)); p != nil {
							ui.Text(c, p.Name).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(toneOf(p.Color).dot).SingleLine()
						}
						if d := str(t.DueDate); d != "" {
							mono(c, relativeDayLabel(d, today), 11).TextColor(pal.mutedForeground)
						}
					})
					b.OnClick(func() {
						a.searchOpen = false
						a.openTask(t.ID)
					})
				}
			})
		})
	})
}
