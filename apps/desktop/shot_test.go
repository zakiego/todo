package main

import (
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/egoist/mygo/ui"
)

// TestShot writes screenshots of the main screens when TODO_SHOT_DIR is set,
// to set beside the web app's.
func TestShot(t *testing.T) {
	dir := os.Getenv("TODO_SHOT_DIR")
	if dir == "" {
		t.Skip("set TODO_SHOT_DIR to write screenshots")
	}
	save := func(tt *ui.Tester, name string) {
		tt.Frame()
		f, err := os.Create(filepath.Join(dir, name+".png"))
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		if err := png.Encode(f, tt.Image()); err != nil {
			t.Fatal(err)
		}
	}
	for _, theme := range []string{"light", "dark"} {
		a := testApp(t, sample())
		a.cfg.Theme = theme
		tt := ui.NewTester(a.view, 1280, 800)
		save(tt, "today-"+theme)
		a.show(viewUpcoming)
		save(tt, "upcoming-"+theme)
		a.show(viewInbox)
		save(tt, "inbox-"+theme)
		a.show(projectView + "work")
		save(tt, "work-"+theme)
		a.show(viewToday)
		a.openTask("t1")
		save(tt, "editor-"+theme)
		a.show(viewInbox)
		save(tt, "inbox-blocked-"+theme)
		a.openTask("t4")
		save(tt, "editor-full-"+theme)
		a.ed.open = false
		a.cfg.Rail = true
		save(tt, "rail-"+theme)
	}
	s := testApp(t, nil)
	save(ui.NewTester(s.view, 1280, 800), "signin-light")
}
