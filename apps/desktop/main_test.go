package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func newTester(t *testing.T, a *app) *ui.Tester {
	t.Helper()
	tt := ui.NewTester(a.view, 1280, 800)
	tt.Frame()
	return tt
}

func click(t *testing.T, tt *ui.Tester, label string) {
	t.Helper()
	if err := tt.Click(label); err != nil {
		t.Fatalf("click %q: %v (texts %q)", label, err, tt.Texts())
	}
	tt.Frame()
}

func groupLabels(a *app) []string {
	var out []string
	for _, g := range a.groups() {
		out = append(out, g.label)
	}
	return out
}

func TestSignIn(t *testing.T) {
	f := sample()
	a := testApp(t, nil)
	a.connect = func(config) backend { return f }
	tt := newTester(t, a)
	click(t, tt, "Sign in")
	if !tt.HasText("Paste a token first") {
		t.Fatalf("texts %q", tt.Texts())
	}
	click(t, tt, "Token")
	tt.Type("todo_live_abc")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	if a.api == nil {
		t.Fatalf("not signed in, error %q", a.signInErr)
	}
	if got := loadConfig(a.cfgPath); got.Token != "todo_live_abc" || got.Server != defaultServer {
		t.Errorf("saved config %+v", got)
	}
	if !tt.HasText("Ship the release") || !tt.HasText("dev@example.com") {
		t.Errorf("Today shows %q", tt.Texts())
	}
}

func TestSignInRejected(t *testing.T) {
	f := sample()
	f.failNext = ErrUnauthorized
	a := testApp(t, nil)
	a.connect = func(config) backend { return f }
	a.tokenDraft = "todo_live_bad"
	tt := newTester(t, a)
	click(t, tt, "Sign in")
	if a.api != nil || !tt.HasText("That token didn't work") {
		t.Errorf("api %v, texts %q", a.api, tt.Texts())
	}
}

// Today groups as the web does: Overdue, Today, This week, with the web's
// labels, counts and dates.
func TestToday(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	if got := groupLabels(a); !slices.Equal(got, []string{"Overdue", "Today", "This week"}) {
		t.Errorf("groups %q", got)
	}
	for _, want := range []string{"3 December 2026", "Pay the electricity bill", "Tue, Dec 1", "6:00 PM", "Thu, Dec 3", "Nov 30–Dec 6", "Move to today"} {
		if !tt.HasText(want) {
			t.Errorf("Today misses %q: %q", want, tt.Texts())
		}
	}
	if tt.HasText("Dentist appointment") || tt.HasText("Buy milk") {
		t.Errorf("Today shows tasks that aren't due: %q", tt.Texts())
	}
}

func TestUpcoming(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	click(t, tt, "Upcoming")
	want := []string{"This week", "Today", "Tomorrow", "Wednesday", "Sat, Dec 12"}
	if got := groupLabels(a); !slices.Equal(got, want) {
		t.Errorf("groups %q, want %q", got, want)
	}
	if !tt.HasText("What's coming up") || !tt.HasText("10:30 AM") {
		t.Errorf("texts %q", tt.Texts())
	}
}

func TestInbox(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	click(t, tt, "Inbox")
	if got := groupLabels(a); !slices.Equal(got, []string{"Overdue", "Tomorrow", "Someday"}) {
		t.Errorf("groups %q", got)
	}
	if !tt.HasText("Blocked") || !tt.HasText("example.com/bill") {
		t.Errorf("the blocked row's chips are missing: %q", tt.Texts())
	}
}

// A project lists its sub-projects' tasks too, with sub-tasks under their
// parent, and counts only top-level rows.
func TestProjectTree(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	click(t, tt, "Work")
	gs := a.groups()
	if len(gs) != 3 || gs[0].label != "Today" || gs[0].count != 1 || len(gs[0].rows) != 3 {
		t.Fatalf("groups %+v", gs)
	}
	if gs[0].rows[1].depth != 1 || gs[2].rows[0].task.ID != "t9" {
		t.Errorf("rows %+v / %+v", gs[0].rows, gs[2].rows)
	}
	click(t, tt, "Hide sub-tasks of Ship the release")
	if len(a.groups()[0].rows) != 1 {
		t.Errorf("sub-tasks still show after folding")
	}
}

func TestNewTaskOnToday(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	tt.Key(ui.Cmd, ui.KeyN)
	tt.Frame()
	if !a.ed.open || a.ed.taskID != "" {
		t.Fatalf("the editor didn't open for a new task")
	}
	tt.Type("Water the plants")
	click(t, tt, "Save")
	made := f.tasks[len(f.tasks)-1]
	if made.Title != "Water the plants" || str(made.DueDate) != "2026-12-03" || made.ProjectID != nil {
		t.Errorf("created %+v", made)
	}
	if a.ed.open || a.task(made.ID) == nil {
		t.Errorf("open %v, row %v", a.ed.open, a.task(made.ID))
	}
}

// The editor saves nothing until Save, then one update with what changed.
func TestEditAndSave(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	click(t, tt, "Ship the release")
	if !a.ed.open || a.ed.taskID != "t1" {
		t.Fatalf("editor %+v", a.ed)
	}
	click(t, tt, "Title")
	tt.Key(ui.Cmd, ui.KeyA)
	tt.Type("Ship v2")
	click(t, tt, "High")
	click(t, tt, "Low")
	if f.find("t1").Title != "Ship the release" {
		t.Errorf("a change went out before Save")
	}
	click(t, tt, "Save")
	got := f.find("t1")
	if got.Title != "Ship v2" || got.Priority != "low" {
		t.Errorf("saved %+v", got)
	}
	if n := strings.Count(strings.Join(f.calls, " "), "update_task"); n != 1 {
		t.Errorf("%d update_task calls: %v", n, f.calls)
	}
}

func TestComplete(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	click(t, tt, "Complete Pay the electricity bill")
	if !f.find("t4").Completed || !a.task("t4").Completed {
		t.Errorf("server %+v, local %+v", f.find("t4"), a.task("t4"))
	}
	a.refresh()
	if a.task("t4") != nil {
		t.Errorf("a refresh kept the completed task")
	}
}

func TestCompleteFailureRollsBack(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	f.failNext = fmt.Errorf("offline")
	click(t, tt, "Complete Pay the electricity bill")
	if a.task("t4").Completed {
		t.Errorf("the row stayed done after a failure")
	}
}

func TestMoveToToday(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	click(t, tt, "Move to today")
	if str(f.find("t4").DueDate) != "2026-12-03" || !slices.Contains(f.calls, "bulk_update_tasks") {
		t.Errorf("t4 %+v, calls %v", f.find("t4"), f.calls)
	}
	if slices.Contains(groupLabels(a), "Overdue") {
		t.Errorf("Overdue still shows: %q", groupLabels(a))
	}
}

func TestDeleteWithUndo(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	a.openTask("t4")
	a.deleteTask("t4")
	tt.Frame()
	if a.ed.open || slices.ContainsFunc(a.groups(), func(g group) bool {
		return slices.ContainsFunc(g.rows, func(r row) bool { return r.task.ID == "t4" })
	}) {
		t.Errorf("the row still shows")
	}
	click(t, tt, "Undo")
	if a.hidden["t4"] || slices.Contains(f.calls, "delete_task") {
		t.Errorf("Undo didn't bring it back: calls %v", f.calls)
	}
	a.deleteTask("t4")
	tt.Frame()
	tt.Move(5, 5) // a pointer resting on a toast holds its time
	tt.Advance(10 * time.Second)
	tt.Frame()
	if f.find("t4") != nil || a.task("t4") != nil {
		t.Errorf("the delete wasn't sent once the toast closed: calls %v", f.calls)
	}
}

func TestChecklistAndBlocker(t *testing.T) {
	f := sample()
	a := testApp(t, f)
	tt := newTester(t, a)
	click(t, tt, "Pay the electricity bill")
	if !tt.HasText("Find the invoice") || !tt.HasText("Blocked by") || !tt.HasText("Related") {
		t.Fatalf("editor shows %q", tt.Texts())
	}
	click(t, tt, "Add item")
	tt.Type("Pay online")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	if items := f.checklist["t4"]; len(items) != 2 || items[1].Title != "Pay online" {
		t.Errorf("checklist %+v", items)
	}
	click(t, tt, "Tick Find the invoice")
	if !f.checklist["t4"][0].Completed {
		t.Errorf("the item wasn't ticked")
	}
	click(t, tt, "Add blocker")
	click(t, tt, "Call mum")
	if !slices.Contains(f.find("t4").BlockedBy, "t8") || !slices.Contains(a.task("t4").BlockedBy, "t8") {
		t.Errorf("blockers %v", f.find("t4").BlockedBy)
	}
}

func TestViewMenuGroupsByPriority(t *testing.T) {
	a := testApp(t, sample())
	newTester(t, a)
	a.setPref(func(p *viewPref) { p.Group = "priority" })
	if got := groupLabels(a); !slices.Equal(got, []string{"High", "Low", "No priority"}) {
		t.Errorf("groups %q", got)
	}
	if loadConfig(a.cfgPath).Views[viewToday].Group != "priority" {
		t.Errorf("the choice wasn't kept")
	}
	a.setPref(func(p *viewPref) { *p = viewPref{} })
	if got := groupLabels(a); got[0] != "Overdue" {
		t.Errorf("reset groups %q", got)
	}
}

func TestSearch(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	tt.Key(ui.Cmd, ui.KeyK)
	tt.Frame()
	tt.Type("milk")
	tt.Frame()
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	if !a.ed.open || a.ed.taskID != "t7" {
		t.Errorf("search opened %+v", a.ed.taskID)
	}
}

func TestRailAndTheme(t *testing.T) {
	a := testApp(t, sample())
	tt := newTester(t, a)
	click(t, tt, "Collapse sidebar")
	if !a.cfg.Rail || tt.HasText("PROJECTS") {
		t.Errorf("rail %v, texts %q", a.cfg.Rail, tt.Texts())
	}
	click(t, tt, "Expand sidebar")
	click(t, tt, "Light or dark")
	if a.cfg.Theme != "dark" || pal != &darkPalette {
		t.Errorf("theme %q", a.cfg.Theme)
	}
}

func TestDates(t *testing.T) {
	today := "2026-12-03"
	for in, want := range map[string]string{"2026-12-03": "Today", "2026-12-04": "Tomorrow", "2026-12-02": "Yesterday", "2026-12-09": "Wednesday", "2026-12-12": "Sat, Dec 12", "2027-01-05": "Tue, Jan 5, 2027"} {
		if got := relativeDayLabel(in, today); got != want {
			t.Errorf("relativeDayLabel(%s) = %q, want %q", in, got, want)
		}
	}
	if got := formatWeekRange("2026-11-30", today); got != "Nov 30–Dec 6" {
		t.Errorf("formatWeekRange = %q", got)
	}
	if got := formatWeekRange("2026-12-07", today); got != "Dec 7–13" {
		t.Errorf("formatWeekRange = %q", got)
	}
	if got := formatTime("18:00"); got != "6:00 PM" {
		t.Errorf("formatTime = %q", got)
	}
	if !onToday(Task{DueWeek: ptr("2026-11-30")}, today) || onToday(Task{DueDate: ptr("2026-12-04")}, today) {
		t.Errorf("onToday is off")
	}
	if got := startOfWeek("2026-12-06"); got != "2026-11-30" {
		t.Errorf("startOfWeek(Sunday) = %s", got)
	}
}

func TestPalette(t *testing.T) {
	// oklch(98.8% 0.005 85), the light background, is rgb(253,251,247) in
	// Chrome (sampled from a screenshot of the web app).
	if c := lightPalette.background; c.R != 253 || c.G != 251 || c.B != 247 {
		t.Errorf("background %v", c)
	}
}

// The client speaks JSON-RPC to /api/mcp and unwraps content[0].text.
func TestClient(t *testing.T) {
	var gotAuth, gotTool string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		body, _ := io.ReadAll(r.Body)
		var req struct {
			Params struct {
				Name string `json:"name"`
			} `json:"params"`
		}
		_ = json.Unmarshal(body, &req)
		gotTool = req.Params.Name
		switch req.Params.Name {
		case "list_projects":
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"[{\"id\":\"p1\",\"name\":\"Work\",\"parentId\":null}]"}]}}`)
		case "update_task":
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"Error: title: Too small"}],"isError":true}}`)
		case "bulk_update_tasks":
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\"updated\":[{\"index\":0,\"id\":\"a\"}],\"errors\":[{\"index\":1,\"error\":\"nope\"}]}"}]}}`)
		default:
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	defer srv.Close()
	c := NewClient(srv.URL+"/", "todo_live_x")
	ps, err := c.ListProjects(context.Background())
	if err != nil || len(ps) != 1 || ps[0].Name != "Work" {
		t.Fatalf("projects %+v, err %v", ps, err)
	}
	if gotAuth != "Bearer todo_live_x" || gotTool != "list_projects" {
		t.Errorf("auth %q tool %q", gotAuth, gotTool)
	}
	if _, err := c.UpdateTask(context.Background(), "t1", map[string]any{"title": ""}); err == nil || !strings.Contains(err.Error(), "Too small") || strings.HasPrefix(err.Error(), "Error:") {
		t.Errorf("tool error %v", err)
	}
	failed, err := c.BulkUpdate(context.Background(), []map[string]any{{"id": "a"}, {"id": "b"}})
	if err != nil || len(failed) != 1 || failed[1] != "nope" {
		t.Errorf("bulk %v %v", failed, err)
	}
	if _, err := c.ListOpenTasks(context.Background()); err != ErrUnauthorized {
		t.Errorf("401 gave %v", err)
	}
}
