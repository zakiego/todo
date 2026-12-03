package main

import (
	"context"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"
)

// TestLive reads a real server when TODO_LIVE_URL and TODO_LIVE_TOKEN are
// set, to check the client against what the server really sends.
func TestLive(t *testing.T) {
	url, token := os.Getenv("TODO_LIVE_URL"), os.Getenv("TODO_LIVE_TOKEN")
	if url == "" || token == "" {
		t.Skip("set TODO_LIVE_URL and TODO_LIVE_TOKEN")
	}
	c := NewClient(url, token)
	ctx := context.Background()
	acct, err := c.Whoami(ctx)
	if err != nil || acct.Email == "" {
		t.Fatalf("whoami %+v %v", acct, err)
	}
	projects, err := c.ListProjects(ctx)
	if err != nil {
		t.Fatal(err)
	}
	tags, err := c.ListTags(ctx)
	if err != nil {
		t.Fatal(err)
	}
	tasks, err := c.ListOpenTasks(ctx)
	if err != nil || len(tasks) == 0 {
		t.Fatalf("tasks %d %v", len(tasks), err)
	}
	var d TaskDetail
	if err := c.Call(ctx, "get_task", map[string]any{"id": tasks[0].ID}, &d); err != nil {
		t.Fatal(err)
	}
	t.Logf("%s: %d projects, %d tags, %d open tasks; %q has %d checklist items, %d links",
		acct.Email, len(projects), len(tags), len(tasks), d.Title, len(d.Subtasks), len(d.Links))
}

// TestLiveShot draws Today from a real server's data, to set beside the web
// app's own screenshot of the same account.
func TestLiveShot(t *testing.T) {
	url, token, dir := os.Getenv("TODO_LIVE_URL"), os.Getenv("TODO_LIVE_TOKEN"), os.Getenv("TODO_SHOT_DIR")
	if url == "" || token == "" || dir == "" {
		t.Skip("set TODO_LIVE_URL, TODO_LIVE_TOKEN and TODO_SHOT_DIR")
	}
	a := newApp(filepath.Join(t.TempDir(), "config.json"))
	a.cfg = config{Server: url, Token: token}
	a.api = NewClient(url, token)
	a.async = func(fn func()) { fn() }
	a.sound = nil
	tt := ui.NewTester(a.view, 1280, 800)
	tt.Frame()
	tt.Frame()
	for _, list := range []string{viewToday, viewUpcoming, viewTokens, viewInbox, viewAll, viewCompleted, viewTags, viewCalendar, viewSettings,
		viewFocus, viewTimer, viewFocusHistory, viewTimerHistory, viewNotebooks, viewMindmaps} {
		a.show(list)
		if list == viewFocusHistory {
			a.loadHistory()
		}
		if list == viewTimerHistory {
			a.loadRuns()
		}
		if list == viewTokens {
			a.loadTokens()
		}
		tt.Frame()
		tt.Frame()
		f, err := os.Create(filepath.Join(dir, "live-"+strings.ReplaceAll(list, "/", "-")+".png"))
		if err != nil {
			t.Fatal(err)
		}
		png.Encode(f, tt.Image())
		f.Close()
	}
	shot := func(name string) {
		tt.Frame()
		tt.Frame()
		f, _ := os.Create(filepath.Join(dir, "live-"+name+".png"))
		png.Encode(f, tt.Image())
		f.Close()
	}
	if len(a.x.notebooks) > 0 {
		for _, n := range a.x.notebooks {
			if n.Title == "Launch plan" {
				a.openNotebook(n.ID)
			}
		}
		shot("notebook-page")
	}
	if len(a.x.mindmaps) > 0 {
		a.openMindmap(a.x.mindmaps[0].ID)
		shot("mindmap-page")
	}
	if len(a.tags) > 0 {
		a.show(tagView + a.tags[0].ID)
		shot("tag-page")
	}
	for _, p := range a.projects {
		if p.Name == "Work" {
			a.show(projectView + p.ID)
			shot("work")
		}
	}
	a.sound = nil
	a.show(viewFocus)
	a.cfg.Focus.PadOpen = true
	shot("focus-pad")
	a.cfg.Focus.PadOpen = false
	a.x.settingsOpen = true
	shot("focus-settings")
	a.x.settingsOpen = false
}

// TestLiveAssistant runs one assistant turn against a real server (its
// scripted dev model) and draws the panel and the token page.
func TestLiveAssistant(t *testing.T) {
	url, token, dir := os.Getenv("TODO_LIVE_URL"), os.Getenv("TODO_LIVE_TOKEN"), os.Getenv("TODO_SHOT_DIR")
	if url == "" || token == "" || dir == "" {
		t.Skip("set TODO_LIVE_URL, TODO_LIVE_TOKEN and TODO_SHOT_DIR")
	}
	a := newApp(filepath.Join(t.TempDir(), "config.json"))
	a.cfg = config{Server: url, Token: token, Theme: "light", ChatOpen: true}
	a.api = NewClient(url, token)
	a.async = func(fn func()) { fn() }
	a.sound = nil
	tt := ui.NewTester(a.view, 1280, 800)
	tt.Frame()
	a.loadThreads()
	a.sendChat("What's due today?", nil, false)
	tt.Frame()
	a.sendChat("add Buy bread", nil, false)
	tt.Frame()
	tt.Frame()
	if a.chat.err != "" {
		t.Fatalf("chat error: %s", a.chat.err)
	}
	if !tt.HasText("Buy bread") {
		t.Errorf("texts %q", tt.Texts())
	}
	shot := func(name string) {
		tt.Frame()
		f, _ := os.Create(filepath.Join(dir, "live-"+name+".png"))
		png.Encode(f, tt.Image())
		f.Close()
	}
	shot("chat")
	a.cfg.ChatOpen = false
	a.show(viewTokens)
	a.loadTokens()
	shot("tokens")
}
