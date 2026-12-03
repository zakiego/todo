package main

// The Simple interface (Settings → Interface → Simple), as the web's
// src/screens/SimpleList.tsx: a top bar, a field to add a to-do, and every
// open to-do as a checkbox and its title. Opening one edits its words.

import (
	"slices"
	"strings"

	"github.com/egoist/mygo/ui"
)

func (a *app) simpleScreen(c *ui.Context) {
	if a.list == viewSettings {
		ui.Column(c).Fill().Background(pal.background).Children(func() {
			a.simpleBar(c, "Settings")
			ui.Scroll(c).Grow(1).Children(func() {
				ui.Column(c).FillWidth().MaxWidth(672).Margin(0, ui.Auto).Padding(24, 32, 32, 32).Children(func() { a.settingsScreen(c) })
			})
		})
		return
	}
	var open []*Task
	for _, t := range a.shown() {
		if !t.Completed || a.pending[t.ID] > 0 {
			open = append(open, t)
		}
	}
	slices.SortStableFunc(open, compareTasks)
	ui.Column(c).Fill().Background(pal.background).Children(func() {
		a.simpleBar(c, "To-do")
		ui.Scroll(c).Grow(1).Children(func() {
			ui.Column(c).FillWidth().MaxWidth(672).Margin(0, ui.Auto).Padding(24, 32, 32, 32).Children(func() {
				ui.Row(c).Height(44).PaddingX(14).Gap(8).AlignItems(ui.Center).Radius(8).Border(1, pal.input).Background(pal.background).
					MarginBottom(16).Children(func() {
					ui.Icon(c, icon("plus")).Size(16, 16).TextColor(pal.mutedForeground)
					in := ui.TextInputBase(c.Key("add"), &a.simpleDraft).Label("Add a to-do").Placeholder("Add a to-do").FontSize(14).
						PlaceholderColor(pal.mutedForeground).Grow(1)
					if in.Submitted() {
						a.simpleAdd()
					}
				})
				if len(open) == 0 && a.loaded {
					emptyBlock(c, "All done", "Add a to-do above.")
				}
				today := a.today()
				for i, t := range open {
					a.taskRow(c, row{task: t}, i == 0, today)
				}
			})
		})
	})
}

// simpleBar is the top bar the Simple interface keeps on a computer.
func (a *app) simpleBar(c *ui.Context, title string) {
	ui.Row(c).Height(52).PaddingX(24).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(pal.border).Children(func() {
		ui.Row(c).Grow(1).Basis(0).Children(func() {
			home := ui.ButtonBase(c).Label("Todo").Gap(10).AlignItems(ui.Center).Cursor(ui.CursorPointer)
			home.Children(func() {
				dot(c, pal.brand, 14)
				ui.Text(c, "Todo").FontSize(18).Top(cssBaseline(18, 28.0/18)).LineHeight(28.0 / 18).FontWeight(700).LetterSpacing(-0.36)
			})
			home.OnClick(func() { a.list = viewToday })
		})
		ui.Text(c, title).FontSize(15).Top(cssBaseline(15, 1.5)).LineHeight(1.5).FontWeight(600)
		ui.Row(c).Grow(1).Basis(0).Justify(ui.End).Children(func() {
			iconButton(c, "settings", "Settings", 36, func() { a.list = viewSettings }).Tooltip("Settings")
		})
	})
}

func (a *app) simpleAdd() {
	title := strings.TrimSpace(a.simpleDraft)
	if title == "" {
		return
	}
	a.simpleDraft = ""
	a.create(map[string]any{"title": title, "projectId": nil}, Task{Title: title})
}
