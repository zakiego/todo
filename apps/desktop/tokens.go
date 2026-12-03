package main

// Settings → Personal tokens, as the web's src/screens/Tokens.tsx: the
// account's tokens, a dialog that makes one and shows it once to copy, and a
// revoke behind an Undo toast. It reads and writes /api/v1/tokens.

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

const viewTokens = "settings/tokens"

// PersonalToken is a token row; its secret is only in a create's answer.
type PersonalToken struct {
	ID         string `json:"id"`
	Label      string `json:"label"`
	Scope      string `json:"scope"`
	CreatedAt  int64  `json:"createdAt"`
	LastUsedAt *int64 `json:"lastUsedAt"`
}

type tokensState struct {
	list     []PersonalToken
	loaded   bool
	open     bool
	label    string
	scope    string
	made     string
	copied   bool
	creating bool
	err      string
	hidden   map[string]bool
}

func (a *app) loadTokens() {
	a.tok.loaded = true
	a.run(func(ctx context.Context, api backend) func() {
		var list []PersonalToken
		err := api.REST(ctx, "GET", "tokens", nil, &list)
		return func() {
			if err != nil {
				a.fail("load your tokens", err)
				return
			}
			a.tok.list = list
		}
	})
}

func (a *app) createPersonalToken() {
	t := &a.tok
	label := strings.TrimSpace(t.label)
	if label == "" || t.creating {
		return
	}
	scope := t.scope
	if scope == "" {
		scope = "full"
	}
	t.creating, t.err = true, ""
	a.run(func(ctx context.Context, api backend) func() {
		var r struct {
			Token string        `json:"token"`
			Row   PersonalToken `json:"row"`
		}
		err := api.REST(ctx, "POST", "tokens", map[string]string{"label": label, "scope": scope}, &r)
		return func() {
			t.creating = false
			if err != nil {
				t.err = err.Error()
				return
			}
			t.made, t.list = r.Token, append([]PersonalToken{r.Row}, t.list...)
		}
	})
}

func (a *app) revokeTokenLater(tok PersonalToken) {
	t := &a.tok
	if t.hidden == nil {
		t.hidden = map[string]bool{}
	}
	t.hidden[tok.ID] = true
	a.toasts = append(a.toasts, ui.Toast{
		ID:       "revoke-" + tok.ID,
		Title:    "Revoked " + tok.Label,
		Action:   "Undo",
		OnAction: func() { delete(t.hidden, tok.ID) },
		OnClose: func() {
			if !t.hidden[tok.ID] {
				return
			}
			a.run(func(ctx context.Context, api backend) func() {
				err := api.REST(ctx, "DELETE", "tokens/"+tok.ID, nil, nil)
				return func() {
					delete(t.hidden, tok.ID)
					if err != nil {
						a.fail("revoke "+tok.Label, err)
						return
					}
					t.list = slices.DeleteFunc(t.list, func(x PersonalToken) bool { return x.ID == tok.ID })
				}
			})
		},
	})
}

func shortDate(ms int64) string { return time.UnixMilli(ms).Format("Jan 2, 2006") }

func (a *app) tokensScreen(c *ui.Context) {
	t := &a.tok
	if !t.loaded {
		a.loadTokens()
	}
	back := ui.ButtonBase(c.Key("back")).Label("Settings").Height(32).PaddingLeft(6).PaddingRight(10).Gap(2).MarginLeft(-8).MarginBottom(8).
		AlignItems(ui.Center).Justify(ui.Start).Radius(8).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
	if back.Hovered() {
		back.TextColor(pal.foreground)
	}
	back.Children(func() {
		ui.Icon(c, icon("chevron-left")).Size(16, 16)
		ui.Text(c, "Settings").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
	})
	back.OnClick(func() { a.show(viewSettings) })
	ui.Row(c).Children(func() { /* keeps the link from stretching */ })
	screenHeader(c, "Personal tokens", "Settings", nil, func() {
		primaryButton(c, "Create token", "plus", func() {
			t.open, t.label, t.scope, t.made, t.copied, t.err = true, "", "full", "", false, ""
		})
	})
	ui.Text(c, "A token signs in the desktop app, the CLI, or another MCP client, with everything this account can do. Anyone holding one can read and change your tasks, so keep it secret and revoke the ones you no longer use.").
		FontSize(14).LineHeight(1.43).TextColor(pal.mutedForeground).MarginTop(-1).MarginBottom(24)
	var shown []PersonalToken
	for _, x := range t.list {
		if !t.hidden[x.ID] {
			shown = append(shown, x)
		}
	}
	if len(shown) == 0 {
		if t.loaded {
			ui.Box(c).PaddingY(40).Radius(14).Border(1, pal.border).BorderStyle(ui.BorderDashed).Center().Children(func() {
				ui.Text(c, "No tokens yet.").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground)
			})
		}
	} else {
		ui.Column(c).Gap(8).Children(func() {
			for _, x := range shown {
				ui.Row(c.Key(x.ID)).Padding(12, 16).Gap(10).AlignItems(ui.Center).Radius(11.4).Border(1, pal.border).Children(func() {
					ui.Box(c).Size(32, 32).Radius(8.4).Center().Border(1, pal.border).Background(pal.muted).Children(func() {
						ui.Icon(c, icon("key-round")).Size(16, 16)
					})
					ui.Column(c).Grow(1).MinWidth(0).Children(func() {
						label := x.Label
						if label == "" {
							label = "Untitled"
						}
						ui.Text(c, label).FontSize(14).Top(cssBaseline(14, 1.375)).FontWeight(500).LineHeight(1.375).SingleLine()
						scope := "Full access"
						if x.Scope == "changes:read" {
							scope = "Changes feed only"
						}
						used := "Never used"
						if x.LastUsedAt != nil {
							used = "Last used " + shortDate(*x.LastUsedAt)
						}
						ui.Text(c, fmt.Sprintf("%s · Made %s · %s", scope, shortDate(x.CreatedAt), used)).FontSize(14).Top(cssBaseline(14, 1.5)).LineHeight(1.5).
							MarginTop(4).TextColor(pal.mutedForeground).SingleLine()
					})
					more := iconButton(c, "ellipsis", "More for "+x.Label, 32, nil)
					more.PopoverMenuButton(func(m *ui.Menu) {
						if m.Item("Revoke").Danger().Chosen() {
							a.revokeTokenLater(x)
						}
					})
				})
			}
		})
	}
	a.createTokenDialog(c)
}

func (a *app) createTokenDialog(c *ui.Context) {
	t := &a.tok
	if !t.open {
		return
	}
	ui.DialogBase(c, &t.open, func(backdrop, panel ui.Element) {
		backdrop.Background(ui.RGBA(0, 0, 0, 0.5))
		panel.Width(448).Padding(24).Gap(16).Radius(14).Border(1, pal.border).Background(pal.background).
			Shadow(0, 12, 32, 0, ui.RGBA(0, 0, 0, 0.1)).Label("Create token")
		if t.made != "" {
			ui.Column(c).Gap(4).Children(func() {
				ui.Text(c, "Copy your token").FontSize(16).Top(cssBaseline(16, 24.0/16)).LineHeight(24.0 / 16).FontWeight(600)
				ui.Text(c, "It won't be shown again. Paste it into the desktop app or your MCP client.").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground)
			})
			ui.Row(c).Gap(8).AlignItems(ui.Center).Children(func() {
				ui.Box(c).Grow(1).MinWidth(0).Padding(10, 12).Radius(8).Background(pal.muted).Children(func() {
					mono(c, t.made, 12).SingleLine().Selectable()
				})
				label, name := "Copy", "copy"
				if t.copied {
					label, name = "Copied", "check-bold"
				}
				outlineButton(c, label, name, 36, func() {
					c.Services().WriteClipboard(t.made)
					t.copied = true
				}).Label("Copy token")
			})
			ui.Row(c).Justify(ui.End).Children(func() { primaryButton(c, "Done", "", func() { t.open = false }) })
			return
		}
		ui.Text(c, "Create token").FontSize(16).Top(cssBaseline(16, 24.0/16)).LineHeight(24.0 / 16).FontWeight(600)
		ui.Column(c).Gap(6).Children(func() {
			ui.Text(c, "Name").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
			in := ui.TextInput(c.Key("label"), &t.label).Placeholder("Desktop app").Label("Name").AutoFocus().MaxLength(60)
			if in.Submitted() {
				a.createPersonalToken()
			}
		})
		ui.Column(c).Gap(6).Children(func() {
			ui.Text(c, "Access").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
			ui.Row(c).Gap(8).Children(func() {
				for _, s := range [][2]string{{"full", "Full access"}, {"changes:read", "Changes feed only"}} {
					b := ui.ButtonBase(c.Key(s[0])).Label(s[1]).Grow(1).Basis(0).Height(36).Radius(8).Center().Border(1, pal.border).Cursor(ui.CursorPointer)
					if t.scope == s[0] {
						b.Background(pal.accent).Border(1, tint(pal.foreground, 0.8))
					}
					b.Children(func() {
						ui.Text(c, s[1]).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(500)
					})
					b.OnClick(func() { t.scope = s[0] })
				}
			})
		})
		if t.err != "" {
			ui.Text(c, t.err).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.destructive)
		}
		ui.Row(c).Justify(ui.End).Children(func() {
			label := "Create token"
			if t.creating {
				label = "Creating…"
			}
			primaryButton(c, label, "", a.createPersonalToken).Disabled(strings.TrimSpace(t.label) == "" || t.creating)
		})
	})
}
