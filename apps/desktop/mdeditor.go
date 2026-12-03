package main

// mdEditor is the web's MarkdownEditor (src/components/MarkdownEditor.tsx,
// src/lib/markdown-preview.ts, markdown-edit.ts) for the notebook and the
// Focus pads: it holds the markdown exactly as typed and draws each line as it
// reads, the line being edited raw. A list marker becomes a bullet, a number
// or a round checkbox ticked in place ("[ ]" open, "[x]" done, "[/]" in
// progress, "[-]" cancelled), a heading shows in size, and **bold**, _italic_,
// `code` and ~~strike~~ show as such. Enter carries a list on, an empty item
// steps out, Backspace at a line's start joins it to the one above, and the
// arrows move between lines.

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/egoist/mygo/ui"
)

type mdEditor struct {
	lines []string
	focus int // the line being edited, -1 for none
	caret int // where the caret goes on the line focused next
	sel   int // the focused line's caret, as of the last build
	h     ui.Handle
	ask   bool
	// edited is an edit made in a callback after the build that drew it,
	// reported by the next view.
	edited bool
}

func newMDEditor(text string) *mdEditor {
	return &mdEditor{lines: strings.Split(text, "\n"), focus: -1}
}

func (e *mdEditor) text() string { return strings.Join(e.lines, "\n") }

func (e *mdEditor) setText(text string) {
	if text != e.text() {
		e.lines = strings.Split(text, "\n")
		if e.focus >= len(e.lines) {
			e.focus = -1
		}
	}
}

var (
	mdHeading  = regexp.MustCompile(`^(#{1,6})\s+(.*)$`)
	mdTask     = regexp.MustCompile(`^(\s*)[-*+]\s+\[([ xX/\-])\]\s?(.*)$`)
	mdBullet   = regexp.MustCompile(`^(\s*)[-*+]\s+(.*)$`)
	mdNumbered = regexp.MustCompile(`^(\s*)(\d+)[.)]\s+(.*)$`)
)

// marker is the prefix Enter carries onto the next line, "" for none.
func marker(line string) (prefix, rest string) {
	if m := mdTask.FindStringSubmatch(line); m != nil {
		return m[1] + "- [ ] ", m[3]
	}
	if m := mdNumbered.FindStringSubmatch(line); m != nil {
		n, _ := strconv.Atoi(m[2])
		return m[1] + strconv.Itoa(n+1) + ". ", m[3]
	}
	if m := mdBullet.FindStringSubmatch(line); m != nil {
		return m[1] + "- ", m[2]
	}
	return "", line
}

// view draws the editor; changed reports an edit.
func (e *mdEditor) view(c *ui.Context, key, placeholder string, size float32) (changed bool) {
	changed, e.edited = e.edited, false
	if len(e.lines) == 0 {
		e.lines = []string{""}
	}
	empty := len(e.lines) == 1 && e.lines[0] == "" && e.focus < 0
	ui.Column(c.Key(key)).Gap(0).Children(func() {
		if empty {
			b := ui.ButtonBase(c.Key("ph")).Label(placeholder).Justify(ui.Start).Cursor(ui.CursorText)
			b.Children(func() {
				ui.Text(c, placeholder).FontSize(size).LineHeight(1.6).TextColor(tint(pal.mutedForeground, 0.7))
			})
			b.OnClick(func() { e.focus, e.caret, e.ask = 0, 0, true })
			return
		}
		for i := range e.lines {
			if e.focus == i {
				if e.editLine(c, i, size) {
					changed = true
				}
				continue
			}
			if e.drawLine(c, i, size) {
				changed = true
			}
		}
		// Room below the last line takes a click as the end of the text.
		end := ui.Box(c.Key("end")).Height(48).FillWidth().Cursor(ui.CursorText)
		end.OnClick(func() {
			last := len(e.lines) - 1
			e.focus, e.caret, e.ask = last, len(e.lines[last]), true
		})
	})
	if e.ask {
		e.ask = false
		e.h.Focus(c)
	}
	return changed
}

// editLine is the focused line, raw, with the editor's keys.
func (e *mdEditor) editLine(c *ui.Context, i int, size float32) (changed bool) {
	in := ui.TextInputBase(c.Key("line"), &e.lines[i]).Bind(&e.h).Label("Line").FontSize(size).LineHeight(1.6).FillWidth()
	if e.caret >= 0 {
		in.SetTextSelection(e.caret, e.caret)
		e.caret = -1
	}
	e.sel, _ = in.TextSelection()
	if in.Changed() {
		changed = true
	}
	in.OnTextKey(func(k ui.TextKey) bool {
		text := k.Text()
		switch {
		case k.Key == ui.KeyEnter && k.Mods == 0:
			at := min(e.sel, len(text))
			left, right := text[:at], text[at:]
			prefix, rest := marker(left)
			if prefix != "" && strings.TrimSpace(rest) == "" && right == "" {
				// An empty item steps out of the list.
				k.SetText("")
				e.edited = true
				return true
			}
			k.SetText(left)
			e.lines = append(e.lines[:i+1], append([]string{prefix + right}, e.lines[i+1:]...)...)
			e.focus, e.caret, e.ask = i+1, len(prefix), true
			e.edited = true
			return true
		case k.Key == ui.KeyBackspace && e.sel == 0 && i > 0:
			prev := e.lines[i-1]
			e.lines[i-1] = prev + text
			e.lines = append(e.lines[:i], e.lines[i+1:]...)
			e.focus, e.caret, e.ask = i-1, len(prev), true
			e.edited = true
			return true
		case k.Key == ui.KeyUp && i > 0:
			e.focus, e.caret, e.ask = i-1, min(e.sel, len(e.lines[i-1])), true
			return true
		case k.Key == ui.KeyDown && i < len(e.lines)-1:
			e.focus, e.caret, e.ask = i+1, min(e.sel, len(e.lines[i+1])), true
			return true
		case k.Key == ui.KeyEscape:
			e.focus = -1
			return true
		}
		return false
	})
	if in.FocusLeft() && !e.ask {
		e.focus = -1
	}
	return changed
}

// drawLine draws a line as it reads; a click puts the caret there, and a
// checkbox ticks in place.
func (e *mdEditor) drawLine(c *ui.Context, i int, size float32) (changed bool) {
	line := e.lines[i]
	row := ui.Row(c.Key(i)).Gap(8).AlignItems(ui.Start).MinHeight(size * 1.6).Cursor(ui.CursorText)
	row.OnClick(func() { e.focus, e.caret, e.ask = i, len(e.lines[i]), true })
	row.Children(func() {
		if m := mdHeading.FindStringSubmatch(line); m != nil {
			hs := map[int]float32{1: size * 1.43, 2: size * 1.2, 3: size * 1.07}[len(m[1])]
			if hs == 0 {
				hs = size
			}
			ui.Box(c).PaddingTop(size * 0.8).PaddingBottom(size * 0.3).Grow(1).Children(func() {
				inline(c, m[2], hs, 600, pal.foreground, false)
			})
			return
		}
		if m := mdTask.FindStringSubmatch(line); m != nil {
			indent(c, m[1], size)
			state := m[2]
			b := ui.ButtonBase(c.Key("box")).Label("Tick").Size(size*1.6, size*1.6).Center().Cursor(ui.CursorPointer).Shrink(0)
			b.Children(func() { mdBox(c, state, size*1.15) })
			b.OnClick(func() {
				next := map[string]string{" ": "x", "x": " ", "X": " ", "/": "x", "-": " "}[state]
				e.lines[i] = mdTask.ReplaceAllString(line, "${1}- ["+next+"] ${3}")
				e.edited = true
			})
			done := state == "x" || state == "X" || state == "-"
			color := pal.foreground
			if done {
				color = pal.mutedForeground
			}
			inline(c, m[3], size, 400, color, done)
			return
		}
		if m := mdNumbered.FindStringSubmatch(line); m != nil {
			indent(c, m[1], size)
			ui.Text(c, m[2]+".").FontSize(size).LineHeight(1.6).TextColor(pal.mutedForeground).Width(size * 1.4).TextAlign(ui.End)
			inline(c, m[3], size, 400, pal.foreground, false)
			return
		}
		if m := mdBullet.FindStringSubmatch(line); m != nil {
			indent(c, m[1], size)
			ui.Box(c).Size(size*1.4, size*1.6).Center().Children(func() { dot(c, pal.mutedForeground, 5) })
			inline(c, m[2], size, 400, pal.foreground, false)
			return
		}
		inline(c, line, size, 400, pal.foreground, false)
	})
	return changed
}

func indent(c *ui.Context, lead string, size float32) {
	if n := len(strings.ReplaceAll(lead, "\t", "  ")) / 2; n > 0 {
		ui.Box(c).Width(float32(n) * size * 1.5).Shrink(0)
	}
}

// mdBox is the pad's checkbox, in the TaskCheckbox look.
func mdBox(c *ui.Context, state string, size float32) {
	b := ui.Box(c).Size(size, size).Radius(size / 2).Center()
	switch state {
	case "x", "X":
		b.Background(pal.foreground).Children(func() {
			ui.Icon(c, icon("check-bold")).Size(size*0.6, size*0.6).TextColor(pal.background)
		})
	case "-":
		b.Background(tint(pal.mutedForeground, 0.4)).Children(func() {
			ui.Icon(c, icon("x-bold")).Size(size*0.55, size*0.55).TextColor(pal.background)
		})
	case "/":
		b.Border(1.5, pal.inProgress).Children(func() { dot(c, pal.inProgress, size*0.45) })
	default:
		b.Border(1.5, tint(pal.mutedForeground, 0.5))
	}
}

var mdInline = regexp.MustCompile("(\\*\\*[^*]+\\*\\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\\*[^*]+\\*|_[^_]+_)")

// inline draws a line's text with its **bold**, _italic_, `code` and ~~strike~~.
func inline(c *ui.Context, s string, size float32, weight int, color ui.Color, struck bool) {
	var spans []ui.Span
	last := 0
	for _, m := range mdInline.FindAllStringIndex(s, -1) {
		if m[0] > last {
			spans = append(spans, ui.Span{Text: s[last:m[0]]})
		}
		tok := s[m[0]:m[1]]
		switch {
		case strings.HasPrefix(tok, "**") || strings.HasPrefix(tok, "__"):
			spans = append(spans, ui.Span{Text: tok[2 : len(tok)-2], Weight: 700})
		case strings.HasPrefix(tok, "~~"):
			spans = append(spans, ui.Span{Text: tok[2 : len(tok)-2], Strikethrough: true})
		case strings.HasPrefix(tok, "`"):
			spans = append(spans, ui.Span{Text: tok[1 : len(tok)-1], Font: fontMono, Background: pal.muted})
		default:
			spans = append(spans, ui.Span{Text: tok[1 : len(tok)-1], Italic: true})
		}
		last = m[1]
	}
	if last < len(s) {
		spans = append(spans, ui.Span{Text: s[last:]})
	}
	if len(spans) == 0 {
		spans = []ui.Span{{Text: " "}}
	}
	for j := range spans {
		if spans[j].Weight == 0 {
			spans[j].Weight = weight
		}
		if struck {
			spans[j].Strikethrough = true
		}
		spans[j].Color = color
	}
	ui.RichText(c.Key("t"), spans...).FontSize(size).LineHeight(1.6).Grow(1).MinWidth(0)
}
