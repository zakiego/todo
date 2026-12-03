package main

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

// fakeSound records what would play.
type fakeSound struct {
	chimes []string
	loops  []string
}

func (f *fakeSound) chime(after, kind string) { f.chimes = append(f.chimes, after+":"+kind) }
func (f *fakeSound) running(kind string)      { f.loops = append(f.loops, kind) }

func TestCompletedScreen(t *testing.T) {
	f := sample()
	f.tasks[6].Completed, f.tasks[6].Status, f.tasks[6].CompletedAt = true, "done", time.Now().UnixMilli()
	a := testApp(t, f)
	tt := newTester(t, a)
	click(t, tt, "Completed")
	if !tt.HasText("1 done") || !tt.HasText("Buy milk") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Complete Buy milk") // reopens it
	if f.find("t7").Completed {
		t.Errorf("the task didn't reopen")
	}
}

func TestTagsAndTagPage(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	click(t, tt, "Tags")
	if !tt.HasText("Universal") || !tt.HasText("1 tag") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "#release")
	if a.list != tagView+"tag1" || !tt.HasText("Universal · 1 open") || !tt.HasText("Ship the release") {
		t.Errorf("list %q, texts %q", a.list, tt.Texts())
	}
	a.show(viewTags)
	tt.Frame()
	click(t, tt, "New tag")
	tt.Type("errand")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	if a.tagByName("errand") == nil {
		t.Errorf("the tag wasn't made: %+v", a.tags)
	}
}

func TestCalendar(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	click(t, tt, "Calendar")
	if !tt.HasText("December 2026") || !tt.HasText("Fix the leaking tap") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "2026-12-09")
	if a.x.day != "2026-12-09" || !tt.HasText("Dentist appointment") || tt.HasText("Fix the leaking tap") {
		t.Errorf("day %s, texts %q", a.x.day, tt.Texts())
	}
	click(t, tt, "Next month")
	if a.x.month.Month() != time.January {
		t.Errorf("month %v", a.x.month)
	}
}

func TestFocus(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	a.now = time.Now
	snd := &fakeSound{}
	a.sound = snd
	a.setPrefs(func(p *focusPrefs) { p.Running = "rain" })
	tt := newTester(t, a)
	click(t, tt, "Focus")
	if a.list != viewFocus || !tt.HasText("25:00") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Start focus")
	if f.focus == nil || f.focus.PlannedSeconds != 25*60 {
		t.Fatalf("server session %+v", f.focus)
	}
	if !slices.Contains(snd.loops, "rain") {
		t.Errorf("rain didn't start: %v", snd.loops)
	}
	click(t, tt, "Pause")
	if f.focus.Status != "paused" || !tt.HasText("Resume") {
		t.Errorf("status %s", f.focus.Status)
	}
	click(t, tt, "Cancel") // in its first minute
	if f.focus != nil || a.x.focus != nil {
		t.Errorf("the session is still there")
	}
	if snd.loops[len(snd.loops)-1] != "none" {
		t.Errorf("the sound kept playing: %v", snd.loops)
	}
}

// A focus countdown rings once as it reaches its end, and keeps running as
// overtime.
func TestFocusRingsAtTheEnd(t *testing.T) {
	a := testApp(t, sample())
	snd := &fakeSound{}
	a.sound = snd
	start := time.Now().Add(-26 * time.Minute)
	a.now = time.Now
	f := a.api.(*fakeBackend)
	f.focus = &FocusSession{ID: "f1", Kind: "focus", Mode: "timer", Status: "running", PlannedSeconds: 1500, StartedAt: start.UnixMilli()}
	tt := newTester(t, a)
	a.show(viewFocus)
	tt.Frame()
	tt.Frame()
	if len(snd.chimes) != 1 || snd.chimes[0] != "focus:bell" {
		t.Errorf("chimes %v", snd.chimes)
	}
	if !tt.HasText("+01:00") && !tt.HasText("Overtime") {
		t.Errorf("texts %q", tt.Texts())
	}
}

func TestTimer(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	a.now = time.Now
	tt := newTester(t, a)
	click(t, tt, "Timer")
	click(t, tt, "3 min")
	click(t, tt, "Start timer")
	if f.timer == nil || f.timer.Seconds != 180 {
		t.Fatalf("timer %+v", f.timer)
	}
	if !tt.HasText("03:00") && !tt.HasText("02:59") {
		t.Errorf("texts %q", tt.Texts())
	}
	click(t, tt, "Cancel")
	if f.timer != nil || a.x.timer != nil {
		t.Errorf("the timer is still there")
	}
}

func TestFocusSettingsAndFaces(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	a.show(viewFocus)
	tt.Frame()
	click(t, tt, "Focus settings")
	click(t, tt, "More focus")
	if a.prefs().FocusMinutes != 30 || !tt.HasText("30:00") {
		t.Errorf("focus minutes %d", a.prefs().FocusMinutes)
	}
	click(t, tt, "Digits")
	if a.prefs().Face != "digits" {
		t.Errorf("face %q", a.prefs().Face)
	}
	if loadConfig(a.cfgPath).Focus.FocusMinutes != 30 {
		t.Errorf("prefs weren't kept")
	}
}

func TestScratchpadDock(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	a.show(viewFocus)
	tt.Frame()
	click(t, tt, "Scratchpad")
	if !a.prefs().PadOpen || !tt.HasText("Park stray thoughts here") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Todo")
	if !tt.HasText("Reply to Budi") {
		t.Errorf("the Todo pad didn't load: %q", tt.Texts())
	}
}

func TestNotebook(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	click(t, tt, "Notebook")
	click(t, tt, "Launch plan")
	if !tt.HasText("Pick a date") || tt.HasText("[x]") {
		t.Fatalf("the page isn't drawn as it reads: %q", tt.Texts())
	}
	// Ticking a box changes the markdown, and the save goes out after a pause.
	boxes := 0
	for _, info := range tt.AccessAll() {
		if info.Name == "Tick" {
			boxes++
		}
	}
	if boxes != 2 {
		t.Fatalf("%d checkboxes", boxes)
	}
	click(t, tt, "Tick")
	tt.Frame()
	if !strings.Contains(a.x.page.text, "- [ ] Pick a date") {
		t.Errorf("text %q", a.x.page.text)
	}
	a.saveNotebook(true)
	if !strings.Contains(f.notebooks[0].Text, "- [ ] Pick a date") {
		t.Errorf("saved %q", f.notebooks[0].Text)
	}
}

func TestMarkdownEditorKeys(t *testing.T) {
	e := newMDEditor("- [ ] one")
	tt := ui.NewTester(func(c *ui.Context) {
		pal = &lightPalette
		e.view(c, "md", "Write", 14)
	}, 600, 400)
	tt.Frame()
	click(t, tt, "one")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	tt.Type("two")
	tt.Frame()
	if got := e.text(); got != "- [ ] one\n- [ ] two" {
		t.Errorf("after Enter: %q", got)
	}
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	tt.Key(0, ui.KeyEnter) // an empty item steps out
	tt.Frame()
	if got := e.text(); got != "- [ ] one\n- [ ] two\n" {
		t.Errorf("after stepping out: %q", got)
	}
}

func TestMindmap(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	click(t, tt, "Mindmaps")
	click(t, tt, "Q1 goals")
	if !tt.HasText("Desktop app") || !tt.HasText("Mindmaps · 4 ideas") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Growth")
	tt.Key(0, ui.KeyTab)
	tt.Frame()
	tt.Type("Blog")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	a.saveMindmap(true)
	if !strings.Contains(f.mapOutline, "- Growth\n  - Blog") {
		t.Errorf("outline %q", f.mapOutline)
	}
}

func TestSimpleInterface(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	a.show(viewSettings)
	tt.Frame()
	click(t, tt, "Simple")
	if !a.cfg.Simple || tt.HasText("PROJECTS") {
		t.Fatalf("simple %v, texts %q", a.cfg.Simple, tt.Texts())
	}
	click(t, tt, "Add a to-do")
	tt.Type("Water plants")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	if !tt.HasText("Water plants") || f.tasks[len(f.tasks)-1].Title != "Water plants" {
		t.Errorf("texts %q", tt.Texts())
	}
	click(t, tt, "Settings")
	click(t, tt, "Standard")
	if a.cfg.Simple {
		t.Errorf("still simple")
	}
}

func TestSidebarLiveCountdown(t *testing.T) {
	a := testApp(t, sample())
	a.now = time.Now
	a.api.(*fakeBackend).focus = &FocusSession{ID: "f1", Kind: "focus", Mode: "timer", Status: "running", PlannedSeconds: 1500, StartedAt: time.Now().Add(-61 * time.Second).UnixMilli()}
	tt := newTester(t, a)
	if !tt.HasText("23:59") && !tt.HasText("23:58") {
		t.Errorf("texts %q", tt.Texts())
	}
}

func TestSounds(t *testing.T) {
	for _, k := range []string{"tick", "rain", "waves", "brown"} {
		s := renderLoop(k)
		peak := float32(0)
		for _, v := range s {
			peak = max(peak, v, -v)
		}
		if len(s) == 0 || peak < 0.5 || peak > 0.91 {
			t.Errorf("%s: %d samples, peak %v", k, len(s), peak)
		}
	}
	for _, k := range []string{"bell", "gong", "beeps"} {
		if s := chime("focus", k); len(s) == 0 {
			t.Errorf("%s is silent", k)
		}
	}
}

func TestAssistant(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	tt.Key(ui.Cmd, ui.KeyJ)
	tt.Frame()
	if !a.cfg.ChatOpen || !tt.HasText("How can I help?") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Message")
	tt.Type("add Buy eggs")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	tt.Frame()
	if !tt.HasText("Added “Buy eggs”") || !tt.HasText("Anything else?") {
		t.Fatalf("texts %q", tt.Texts())
	}
	body := f.chatBodies[0]
	if body["text"] != "add Buy eggs" || body["permission"] != "auto" || body["model"] != "claude-opus-5-5" {
		t.Errorf("request %v", body)
	}
	// The assistant changed data, so the lists were pulled again.
	if a.task("t_chat") == nil {
		t.Errorf("the new task didn't reach the list")
	}
	click(t, tt, "Added “Buy eggs”")
	if !a.ed.open || a.ed.taskID != "t_chat" {
		t.Errorf("the chip didn't open the task")
	}
}

func TestTokensPage(t *testing.T) {
	f := sample()
	f.tokens = []PersonalToken{{ID: "tok_old", Label: "CLI", Scope: "full", CreatedAt: 1}}
	a := testApp(t, f)
	tt := ui.NewTester(a.view, 1280, 1400)
	tt.Frame()
	a.show(viewSettings)
	tt.Frame()
	click(t, tt, "Personal tokens")
	if a.list != viewTokens || !tt.HasText("CLI") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Create token")
	tt.Type("Laptop")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	if !tt.HasText("todo_live_secret") || len(f.tokens) != 2 {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Copy token")
	if tt.Clipboard() != "todo_live_secret" {
		t.Errorf("clipboard %q", tt.Clipboard())
	}
	click(t, tt, "Done")
	a.revokeTokenLater(a.tok.list[1])
	tt.Frame()
	tt.Move(5, 5)
	tt.Advance(10 * time.Second)
	tt.Frame()
	if len(f.tokens) != 1 || f.tokens[0].Label != "Laptop" {
		t.Errorf("tokens %+v", f.tokens)
	}
}

// A focus session that just ended shows the web's finished card until Skip.
func TestFocusFinishedCard(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	a.now = time.Now
	tt := newTester(t, a)
	a.show(viewFocus)
	tt.Frame()
	click(t, tt, "Start focus")
	a.x.focus.StartedAt = time.Now().Add(-70 * time.Minute).UnixMilli()
	tt.Frame()
	click(t, tt, "Stop")
	if !tt.HasText("Focus done") || !tt.HasText("1h 10m of focus") || !tt.HasText("Start short break") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Skip")
	if tt.HasText("Focus done") || !tt.HasText("Start focus") {
		t.Errorf("the card stayed: %q", tt.Texts())
	}
}
