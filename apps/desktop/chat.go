package main

// The assistant, as the web's panel (src/components/{ChatPanel,ChatMessages,
// ChatComposer,ChatHistory,ChatSettings}.tsx): docked down the right side, a
// reply streamed from /api/chat with the personal token, tool chips that wait
// on a yes, the history, and the permission and model pickers under the box.

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/markdown"
)

// chatState is the panel's state, kept while it's closed so a reply keeps
// streaming, as the web's chat store does.
type chatState struct {
	threadID    string
	title       string
	messages    []ChatMessage
	streaming   bool
	requestID   string
	draft       string
	err         string
	enabled     bool
	checked     bool
	threads     []ChatThread
	historyOpen bool
	md          markdown.Options
	cancel      context.CancelFunc
}

var chatModels = [][2]string{{"claude-fable-5-1", "Fable 5.1"}, {"claude-opus-5-5", "Opus 5.5"}, {"claude-sonnet-5", "Sonnet 5"}, {"claude-haiku-4-5", "Haiku 4.5"}}
var chatEfforts = [][2]string{{"low", "Low"}, {"medium", "Medium"}, {"high", "High"}, {"xhigh", "Extra high"}, {"max", "Max"}}
var chatPermissions = [][3]string{
	{"read", "Read only", "Looks things up, changes nothing"},
	{"ask", "Confirm changes", "Asks before every change"},
	{"deletes", "Confirm deletes", "Asks before deleting anything or attaching a link"},
	{"auto", "Full access", "Changes and deletes without asking"},
}

func newID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func labelOf(list [][2]string, id string) string {
	for _, x := range list {
		if x[0] == id {
			return x[1]
		}
	}
	return id
}

func (a *app) chatSettings() (model, effort, permission string) {
	model, effort, permission = a.cfg.ChatModel, a.cfg.ChatEffort, a.cfg.ChatPermission
	if model == "" {
		model = "claude-opus-5-5"
	}
	if effort == "" {
		effort = "low"
	}
	if permission == "" {
		permission = "auto"
	}
	return
}

func (a *app) toggleChat() {
	a.cfg.ChatOpen = !a.cfg.ChatOpen
	_ = saveConfig(a.cfgPath, a.cfg)
	if a.cfg.ChatOpen && !a.chat.checked {
		a.loadThreads()
	}
}

func (a *app) loadThreads() {
	a.chat.checked = true
	a.run(func(ctx context.Context, api backend) func() {
		var r struct {
			Enabled bool         `json:"enabled"`
			Threads []ChatThread `json:"threads"`
		}
		err := api.REST(ctx, "GET", "chat/threads", nil, &r)
		return func() {
			if err != nil {
				a.chat.err = err.Error()
				return
			}
			a.chat.enabled, a.chat.threads = r.Enabled, r.Threads
		}
	})
}

func (a *app) openThread(id string) {
	ch := &a.chat
	ch.historyOpen = false
	a.run(func(ctx context.Context, api backend) func() {
		var t ChatThread
		err := api.REST(ctx, "GET", "chat/threads/"+id, nil, &t)
		return func() {
			if err != nil {
				a.fail("open the conversation", err)
				return
			}
			ch.threadID, ch.title, ch.messages, ch.err = t.ID, t.Title, t.Messages, ""
		}
	})
}

func (a *app) newChat() {
	if a.chat.streaming {
		return
	}
	a.chat.threadID, a.chat.title, a.chat.messages, a.chat.err = "", "", nil, ""
}

func (a *app) deleteThread(id string) {
	a.chat.threads = slices.DeleteFunc(a.chat.threads, func(t ChatThread) bool { return t.ID == id })
	if a.chat.threadID == id {
		a.newChat()
	}
	a.run(func(ctx context.Context, api backend) func() {
		err := api.REST(ctx, "DELETE", "chat/threads/"+id, nil, nil)
		return func() {
			if err != nil {
				a.fail("delete the conversation", err)
			}
		}
	})
}

// screenLine tells the assistant what's on screen, so "add it here" works.
func (a *app) screenLine() string {
	title, _ := a.header()
	switch {
	case strings.HasPrefix(a.list, notebookView) && a.x.page != nil:
		return "The notebook “" + a.x.page.title + "” (" + a.x.page.id + ")"
	case strings.HasPrefix(a.list, projectView):
		return "The project " + title + " (" + strings.TrimPrefix(a.list, projectView) + ")"
	}
	return "The " + title + " screen"
}

// send starts a turn: a new message, answers to calls waiting on a yes, or a
// retry of the last one.
func (a *app) sendChat(text string, approvals map[string]bool, regenerate bool) {
	ch := &a.chat
	if ch.streaming || a.api == nil {
		return
	}
	if ch.threadID == "" {
		ch.threadID = "thr_" + newID()
	}
	ch.requestID = "req_" + newID()
	ch.err = ""
	if text != "" {
		ch.messages = append(ch.messages, ChatMessage{ID: "u_" + newID(), Role: "user", Parts: []ChatPart{{Type: "text", Text: text}}})
		if ch.title == "" {
			ch.title = text
		}
	}
	if regenerate && len(ch.messages) > 0 && ch.messages[len(ch.messages)-1].Role == "assistant" {
		ch.messages = ch.messages[:len(ch.messages)-1]
	}
	ch.messages = append(ch.messages, ChatMessage{ID: "a_" + newID(), Role: "assistant"})
	ch.streaming = true
	model, effort, permission := a.chatSettings()
	now := a.now()
	body := map[string]any{
		"threadId": ch.threadID, "requestId": ch.requestID,
		"clock":  map[string]string{"date": now.Format(isoDate), "time": now.Format("15:04"), "timeZone": localZone()},
		"screen": a.screenLine(), "model": model, "effort": effort, "permission": permission,
	}
	if text != "" {
		body["text"] = text
	}
	if approvals != nil {
		body["approvals"] = approvals
	}
	if regenerate {
		body["regenerate"] = true
	}
	api := a.api
	ctx, cancel := context.WithCancel(context.Background())
	ch.cancel = cancel
	changed := false
	a.async(func() {
		err := api.Chat(ctx, body, func(ev ChatEvent) {
			a.post(func() {
				a.applyChatEvent(ev)
				if ev.Part != nil && ev.Part.Changed {
					changed = true
				}
			})
		})
		a.post(func() {
			ch.streaming, ch.cancel = false, nil
			if err != nil && !errors.Is(err, context.Canceled) {
				ch.err = err.Error()
				if errors.Is(err, ErrUnauthorized) {
					a.fail("reach the assistant", err)
				}
			}
			if changed {
				// The assistant changed tasks: pull the lists, as the web's panel does.
				a.refresh()
				a.refreshExtras()
			}
			a.loadThreads()
		})
	})
}

func localZone() string {
	if z := time.Local.String(); z != "" && z != "Local" {
		return z
	}
	return "UTC"
}

func (a *app) applyChatEvent(ev ChatEvent) {
	ch := &a.chat
	if len(ch.messages) == 0 {
		return
	}
	m := &ch.messages[len(ch.messages)-1]
	switch ev.Type {
	case "text":
		if n := len(m.Parts); n > 0 && m.Parts[n-1].Type == "text" {
			m.Parts[n-1].Text += ev.Delta
		} else {
			m.Parts = append(m.Parts, ChatPart{Type: "text", Text: ev.Delta})
		}
	case "tool":
		if ev.Part == nil {
			return
		}
		for i := range m.Parts {
			if m.Parts[i].Type == "tool" && m.Parts[i].ID == ev.Part.ID {
				m.Parts[i] = *ev.Part
				return
			}
		}
		m.Parts = append(m.Parts, *ev.Part)
	case "end":
		if ev.Reason != "done" && ev.Reason != "approval" {
			m.Ended = ev.Reason
		}
	case "error":
		ch.err = ev.Message
	}
}

func (a *app) stopChat() {
	ch := &a.chat
	if !ch.streaming {
		return
	}
	thread, req := ch.threadID, ch.requestID
	if ch.cancel != nil {
		ch.cancel()
	}
	a.async(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = a.api.StopChat(ctx, thread, req)
	})
}

// waiting is the calls of the last reply waiting on a yes.
func (a *app) waiting() []ChatPart {
	ch := &a.chat
	if len(ch.messages) == 0 {
		return nil
	}
	var out []ChatPart
	for _, p := range ch.messages[len(ch.messages)-1].Parts {
		if p.Type == "tool" && p.Status == "approval" {
			out = append(out, p)
		}
	}
	return out
}

func (a *app) answerAll(yes bool) {
	answers := map[string]bool{}
	for _, p := range a.waiting() {
		answers[p.ID] = yes
	}
	if len(answers) > 0 {
		a.sendChat("", answers, false)
	}
}

// --- The panel

// chatWidth is clamp(20rem, 30vw, 27rem), as the web's dock.
func chatWidth(window float32) float32 { return min(432, max(320, window*0.3)) }

func (a *app) chatPanel(c *ui.Context, width float32) {
	ch := &a.chat
	ui.Column(c.Key("chat")).Width(width).Shrink(0).BorderWidth(0, 0, 0, 1).BorderColor(pal.border).Background(pal.background).Children(func() {
		ui.Row(c).Height(56).PaddingX(16).Gap(4).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(pal.border).Children(func() {
			title := "Assistant"
			if ch.title != "" && len(ch.messages) > 0 {
				title = ch.title
			}
			ui.Text(c, title).FontSize(15).Top(cssBaseline(15, 1.5)).LineHeight(1.5).FontWeight(600).SingleLine().Grow(1).MinWidth(0)
			hist := iconButton(c, "rotate-ccw-clock", "History", 32, func() {
				ch.historyOpen = !ch.historyOpen
				if ch.historyOpen {
					a.loadThreads()
				}
			}).Tooltip("History")
			a.historyPopover(c, hist)
			iconButton(c, "square-pen", "New chat", 32, a.newChat).Tooltip("New chat").Disabled(ch.streaming)
			iconButton(c, "x", "Close assistant", 32, a.toggleChat).Tooltip("Close (⌘J)")
		})
		ui.Scroll(c.Key("msgs")).Grow(1).MinHeight(0).Children(func() {
			ui.Column(c).Padding(16).Gap(16).Children(func() {
				if len(ch.messages) == 0 {
					a.chatEmpty(c)
					return
				}
				for i, m := range ch.messages {
					last := i == len(ch.messages)-1
					a.chatMessage(c, m, last)
				}
				if ch.err != "" {
					ui.Row(c).Gap(8).AlignItems(ui.Center).Padding(10, 12).Radius(12).Background(tint(pal.destructive, 0.1)).Children(func() {
						ui.Text(c, ch.err).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.destructive).Grow(1).MinWidth(0)
						ghostSmall(c, "Retry", func() { a.sendChat("", nil, true) })
					})
				}
			})
		})
		if w := a.waiting(); len(w) > 0 && !ch.streaming {
			ui.Row(c).Padding(0, 16, 8, 16).Gap(8).Justify(ui.End).Children(func() {
				outlineButton(c, "Don't", "", 32, func() { a.answerAll(false) })
				primaryButton(c, "Go ahead", "", func() { a.answerAll(true) }).Height(32)
			})
		}
		a.composer(c)
	})
}

func ghostSmall(c *ui.Context, label string, onClick func()) {
	b := ui.ButtonBase(c.Key(label)).Label(label).Height(28).PaddingX(10).Radius(8).Center().Cursor(ui.CursorPointer)
	if b.Hovered() {
		b.Background(pal.accent)
	}
	b.Children(func() { ui.Text(c, label).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500) })
	b.OnClick(onClick)
}

func (a *app) chatEmpty(c *ui.Context) {
	ch := &a.chat
	ui.Column(c).PaddingY(140).Gap(8).AlignItems(ui.Center).Children(func() {
		ui.Box(c).Size(40, 40).Radius(20).Center().Background(tint(pal.brand, 0.15)).TextColor(pal.brand).Children(func() {
			ui.Icon(c, icon("sparkles")).Size(20, 20)
		})
		ui.Text(c, "How can I help?").FontSize(18).Top(cssBaseline(18, 28.0/18)).LineHeight(28.0 / 18).FontWeight(600).MarginTop(8)
		if a.chat.checked && !ch.enabled {
			ui.Text(c, "The assistant isn't set up on this server: it needs GATEWAY_KEY.").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).
				TextColor(pal.mutedForeground).TextAlign(ui.Center).MaxWidth(240)
			return
		}
		ui.Text(c, "Ask about your tasks, or tell me what to add, move or finish.").FontSize(14).Top(cssBaseline(14, 1.6)).LineHeight(1.6).
			TextColor(pal.mutedForeground).TextAlign(ui.Center).MaxWidth(240)
		ui.Row(c).Gap(8).Wrap().Justify(ui.Center).MarginTop(16).MaxWidth(320).Children(func() {
			for _, s := range []string{"What's due today?", "What's overdue?", "Plan my week", "What did I finish this week?"} {
				b := ui.ButtonBase(c.Key(s)).Label(s).Height(32).PaddingX(12).Radius(16).Border(1, pal.border).Background(pal.background).
					Center().Cursor(ui.CursorPointer)
				if b.Hovered() {
					b.Background(pal.accent)
				}
				b.Children(func() { ui.Text(c, s).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14) })
				b.OnClick(func() { a.sendChat(s, nil, false) })
			}
		})
	})
}

func (a *app) chatMessage(c *ui.Context, m ChatMessage, last bool) {
	ch := &a.chat
	if m.Role == "user" {
		ui.Row(c.Key(m.ID)).Justify(ui.End).Children(func() {
			text := ""
			for _, p := range m.Parts {
				text += p.Text
			}
			ui.Box(c).MaxWidthPercent(85).Padding(8, 14).Radius(18).Background(pal.muted).Children(func() {
				ui.Text(c, text).FontSize(14).Top(cssBaseline(14, 1.5)).LineHeight(1.5).Selectable()
			})
		})
		return
	}
	ui.Column(c.Key(m.ID)).Gap(8).Children(func() {
		for i, p := range m.Parts {
			if p.Type == "tool" {
				a.toolChip(c.Key(i), p)
				continue
			}
			if strings.TrimSpace(p.Text) == "" {
				continue
			}
			ui.Box(c.Key(i)).Children(func() {
				if last && ch.streaming {
					markdown.Stream(c, p.Text, &ch.md)
				} else {
					markdown.View(c, p.Text, &ch.md)
				}
			})
		}
		if last && ch.streaming && len(m.Parts) == 0 {
			ui.Row(c).Gap(4).Children(func() {
				for i := 0; i < 3; i++ {
					dot(c.Key(i), tint(pal.mutedForeground, 0.5), 6)
				}
			})
		}
		switch m.Ended {
		case "stopped":
			ui.Text(c, "Stopped").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground)
		case "refused":
			ui.Text(c, "Claude declined to answer that.").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground)
		case "limit":
			ui.Text(c, "The reply hit its length limit.").FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground)
		}
		if !(last && ch.streaming) {
			ui.Row(c).Gap(2).Children(func() {
				text := ""
				for _, p := range m.Parts {
					text += p.Text
				}
				iconButton(c, "copy", "Copy", 28, func() { c.Services().WriteClipboard(text) }).Tooltip("Copy")
				if last {
					iconButton(c, "rotate-ccw", "Regenerate", 28, func() { a.sendChat("", nil, true) }).Tooltip("Regenerate")
				}
			})
		}
	})
}

// toolChip is a tool call: "✓ Added “Buy eggs” ›", a spinner while it runs,
// and what it would do while it waits on a yes.
func (a *app) toolChip(c *ui.Context, p ChatPart) {
	ui.Column(c).Gap(4).Children(func() {
		b := ui.ButtonBase(c.Key("chip")).Label(p.Label).Gap(8).AlignItems(ui.Center).Justify(ui.Start).Cursor(ui.CursorPointer)
		b.Children(func() {
			switch p.Status {
			case "running":
				ui.Spinner(c).Size(14, 14)
			case "error":
				ui.Icon(c, icon("x")).Size(14, 14).TextColor(pal.destructive)
			case "approval":
				ui.Icon(c, icon("lock")).Size(14, 14).TextColor(pal.prioMedium)
			case "declined":
				ui.Icon(c, icon("x")).Size(14, 14).TextColor(pal.mutedForeground)
			default:
				ui.Icon(c, icon("check-bold")).Size(14, 14)
			}
			t := ui.Text(c, p.Label).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).SingleLine().MinWidth(0)
			if p.Status == "declined" {
				t.TextColor(pal.mutedForeground).Strikethrough()
			}
			if len(p.TaskIDs) > 0 {
				ui.Icon(c, icon("chevron-right")).Size(14, 14).TextColor(pal.mutedForeground)
			}
		})
		if len(p.TaskIDs) > 0 {
			id := p.TaskIDs[0]
			b.OnClick(func() { a.openTask(id) })
		}
		if p.Status == "approval" {
			for _, it := range p.Items {
				ui.Text(c.Key(it), "· "+it).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).PaddingLeft(22)
			}
		}
	})
}

func (a *app) historyPopover(c *ui.Context, anchor ui.Element) {
	ch := &a.chat
	ui.PopoverBase(c, anchor, &ch.historyOpen, func(panel ui.Element) {
		panelStyle(panel).AttachTo(anchor, ui.AnchorBottomRight, ui.AnchorTopRight).Width(300).MaxHeight(420)
		ui.Scroll(c).Shrink(1).Children(func() {
			if len(ch.threads) == 0 {
				ui.Text(c, "No conversations yet").FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground).Padding(10)
			}
			for _, t := range ch.threads {
				row := ui.Row(c.Key(t.ID)).Gap(4).AlignItems(ui.Center)
				row.Children(func() {
					b := ui.ButtonBase(c.Key("open")).Label(t.Title).Grow(1).MinWidth(0).Padding(6, 8).Radius(8).Justify(ui.Start).Cursor(ui.CursorPointer)
					if b.Hovered() || t.ID == ch.threadID {
						b.Background(pal.accent)
					}
					b.Children(func() {
						ui.Column(c).MinWidth(0).Children(func() {
							title := t.Title
							if title == "" {
								title = "New chat"
							}
							ui.Text(c, title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).SingleLine()
							ui.Text(c, a.updatedLabel(t.UpdatedAt)).FontSize(11).Top(cssBaseline(11, 1.5)).LineHeight(1.5).TextColor(pal.mutedForeground)
						})
					})
					b.OnClick(func() { a.openThread(t.ID) })
					if row.Hovered() {
						removeButton(c, "Delete "+t.Title, func() { a.deleteThread(t.ID) })
					}
				})
			}
		})
	})
}

// composer is the message box, with the permission and model under it.
func (a *app) composer(c *ui.Context) {
	ch := &a.chat
	model, effort, permission := a.chatSettings()
	ui.Column(c).Padding(0, 12, 12, 12).Children(func() {
		box := ui.Column(c).Radius(20).Border(1, pal.input).Background(pal.background).Padding(10, 14, 8, 14).Gap(8)
		box.Children(func() {
			in := ui.TextAreaBase(c.Key("draft"), &ch.draft).Label("Message").Placeholder("Ask about your tasks…").FontSize(14).
				PlaceholderColor(pal.mutedForeground).Lines(1, 8)
			if in.Focused() {
				box.BorderColor(pal.ring)
			}
			in.OnTextKey(func(k ui.TextKey) bool {
				if k.Key == ui.KeyEnter && k.Mods == 0 {
					text := strings.TrimSpace(k.Text())
					if text != "" && !ch.streaming {
						k.SetText("")
						a.sendChat(text, nil, false)
					}
					return true
				}
				return false
			})
			ui.Row(c).Gap(4).AlignItems(ui.Center).Children(func() {
				perm := ui.ButtonBase(c.Key("perm")).Label("Permission: " + labelOfPerm(permission)).Height(28).PaddingX(6).Gap(6).
					AlignItems(ui.Center).Radius(8).Cursor(ui.CursorPointer).TextColor(pal.mutedForeground)
				if perm.Hovered() {
					perm.Background(pal.accent)
				}
				perm.Children(func() {
					ui.Icon(c, icon("zap")).Size(14, 14).TextColor(pal.brand)
					ui.Text(c, labelOfPerm(permission)).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).TextColor(pal.foreground)
					ui.Icon(c, icon("chevron-down")).Size(12, 12)
				})
				perm.PopoverMenuButton(func(m *ui.Menu) {
					for _, p := range chatPermissions {
						if m.Item(p[1]).Subtitle(p[2]).ID("perm:" + p[0]).Radio(permission == p[0]).Chosen() {
							a.cfg.ChatPermission = p[0]
							_ = saveConfig(a.cfgPath, a.cfg)
						}
					}
				})
				mlabel := labelOf(chatModels, model)
				if model != "claude-haiku-4-5" && effort != "low" {
					mlabel += " · " + labelOf(chatEfforts, effort)
				}
				mb := ui.ButtonBase(c.Key("model")).Label("Model: " + mlabel).Height(28).PaddingX(6).Gap(6).AlignItems(ui.Center).
					Radius(8).Cursor(ui.CursorPointer)
				if mb.Hovered() {
					mb.Background(pal.accent)
				}
				mb.Children(func() {
					ui.Text(c, mlabel).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5)
					ui.Icon(c, icon("chevron-down")).Size(12, 12).TextColor(pal.mutedForeground)
				})
				mb.PopoverMenuButton(func(m *ui.Menu) {
					m.Item("Model").Disabled(true)
					for _, x := range chatModels {
						if m.Item(x[1]).ID("model:" + x[0]).Radio(model == x[0]).Chosen() {
							a.cfg.ChatModel = x[0]
							_ = saveConfig(a.cfgPath, a.cfg)
						}
					}
					if model != "claude-haiku-4-5" {
						m.Separator()
						m.Item("Effort").Disabled(true)
						for _, x := range chatEfforts {
							if m.Item(x[1]).ID("effort:" + x[0]).Radio(effort == x[0]).Chosen() {
								a.cfg.ChatEffort = x[0]
								_ = saveConfig(a.cfgPath, a.cfg)
							}
						}
					}
				})
				ui.Spacer(c)
				if ch.streaming {
					b := ui.ButtonBase(c.Key("stop")).Label("Stop").Size(32, 32).Radius(16).Center().Background(pal.primary).
						TextColor(pal.primaryForeground).Cursor(ui.CursorPointer)
					b.Children(func() { ui.Icon(c, icon("square-fill")).Size(12, 12) })
					b.OnClick(a.stopChat)
					return
				}
				ready := strings.TrimSpace(ch.draft) != ""
				b := ui.ButtonBase(c.Key("send")).Label("Send").Size(32, 32).Radius(16).Center().Cursor(ui.CursorPointer)
				if ready {
					b.Background(pal.primary).TextColor(pal.primaryForeground)
				} else {
					b.Background(tint(pal.mutedForeground, 0.7)).TextColor(pal.background)
				}
				b.Children(func() { ui.Icon(c, icon("arrow-up")).Size(16, 16) })
				b.OnClick(func() {
					text := strings.TrimSpace(ch.draft)
					if text != "" {
						ch.draft = ""
						a.sendChat(text, nil, false)
					}
				})
			})
		})
	})
}

func labelOfPerm(id string) string {
	for _, p := range chatPermissions {
		if p[0] == id {
			return p[1]
		}
	}
	return id
}
