package main

// Data and actions for the screens beyond the task lists: Completed, Tags,
// Calendar, Focus, Timer, their histories, Notebook and Mindmaps. Each loads
// through its MCP tool when it's shown, and writes go out as on the web.

import (
	"context"

	"fmt"
	"slices"
	"strings"
	"time"
)

const (
	viewCompleted    = "completed"
	viewTags         = "tags"
	tagView          = "tag:"
	viewCalendar     = "calendar"
	viewSettings     = "settings"
	viewFocus        = "focus"
	viewFocusHistory = "focus/history"
	viewTimer        = "timer"
	viewTimerHistory = "timer/history"
	viewNotebooks    = "notebook"
	notebookView     = "notebook:"
	viewMindmaps     = "mindmap"
	mindmapView      = "mindmap:"
)

// FocusSession is a Focus session or break, or a Timer run in the history.
type FocusSession struct {
	ID               string      `json:"id"`
	Tasks            []focusTask `json:"tasks"`
	Label            string      `json:"label"`
	Kind             string      `json:"kind"`
	Mode             string      `json:"mode"`
	Status           string      `json:"status"`
	PlannedSeconds   int         `json:"plannedSeconds"`
	StartedAt        int64       `json:"startedAt"`
	PausedAt         *int64      `json:"pausedAt"`
	PausedSeconds    int         `json:"pausedSeconds"`
	EndedAt          *int64      `json:"endedAt"`
	FocusedSeconds   int         `json:"focusedSeconds"`
	Notes            string      `json:"notes"`
	RemainingSeconds *int        `json:"remainingSeconds"`
	EndsAt           *int64      `json:"endsAt"`
}

type focusTask struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

// elapsed is how long a session has run at now, pauses left out.
func (s *FocusSession) elapsed(now time.Time) int {
	end := now.UnixMilli()
	if s.PausedAt != nil {
		end = *s.PausedAt
	}
	if s.EndedAt != nil {
		end = *s.EndedAt
	}
	return max(0, int((end-s.StartedAt)/1000)-s.PausedSeconds)
}

// Timer is the countdown Timer.
type Timer struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Seconds     int    `json:"seconds"`
	Status      string `json:"status"`
	SecondsLeft int    `json:"secondsLeft"`
	EndsAt      *int64 `json:"endsAt"`
	DoneAt      *int64 `json:"doneAt"`
}

// left is how long the Timer has to go at now.
func (t *Timer) left(now time.Time) int {
	if t.Status == "running" && t.EndsAt != nil {
		return max(0, int((*t.EndsAt-now.UnixMilli()+999)/1000))
	}
	return t.SecondsLeft
}

// Notebook is a notebook: a title and one page of markdown.
type Notebook struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Preview   string `json:"preview"`
	Text      string `json:"text"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

// Mindmap is a map: the idea in the centre and the tree around it.
type Mindmap struct {
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	Preview   string     `json:"preview"`
	NodeCount int        `json:"nodeCount"`
	Nodes     []*mapNode `json:"nodes"`
	UpdatedAt int64      `json:"updatedAt"`
}

type mapNode struct {
	ID        string     `json:"id"`
	Text      string     `json:"text"`
	Children  []*mapNode `json:"children"`
	Collapsed bool       `json:"collapsed,omitempty"`
}

// extras is the state of those screens.
type extras struct {
	completed     []Task
	completedLoad bool
	focus         *FocusSession
	focusLoaded   bool
	timer         *Timer
	sessions      []FocusSession
	runs          []FocusSession
	notebooks     []Notebook
	notebooksLoad bool
	mindmaps      []Mindmap
	mindmapsLoad  bool

	tagQuery string

	month time.Time // the Calendar's month
	day   string    // the Calendar's chosen day

	settingsOpen  bool
	historyLoaded bool
	justEnded     *FocusSession
	noteFor       string
	note          string
	bare          bool
	padsLoaded    bool
	padDirty      bool
	padEdited     time.Time
	scratch       *mdEditor
	todoPad       *mdEditor
	soundPlaying  string
	rang          string
	alarmAck      string
	lastRing      time.Time
	focusMinutes  int
	focusLabel    string
	timerSetH     int
	timerSetM     int
	timerSetS     int
	timerLabel    string

	page     *notebookPage
	md       *mdEditor
	docFor   string
	mapFor   string
	mapDoc   *Mindmap
	mapSel   string
	mapEdit  string
	mapText  string
	mapZoom  float32
	mapDirty bool
	mapSaved time.Time
}

// call runs a tool and hands the decoded result to apply on the main thread.
func callInto[T any](a *app, tool string, args map[string]any, what string, apply func(T)) {
	a.run(func(ctx context.Context, api backend) func() {
		var out T
		err := api.Call(ctx, tool, args, &out)
		return func() {
			if err != nil {
				a.fail(what, err)
				return
			}
			apply(out)
		}
	})
}

// loadScreen fetches what the shown screen needs, once per visit.
func (a *app) loadScreen() {
	x := &a.x
	switch {
	case a.list == viewCompleted && !x.completedLoad:
		x.completedLoad = true
		callInto(a, "list_tasks", map[string]any{"completed": true, "limit": 200}, "load completed tasks", func(ts []Task) {
			x.completed = ts
		})
	case (a.list == viewNotebooks || strings.HasPrefix(a.list, notebookView)) && !x.notebooksLoad:
		x.notebooksLoad = true
		callInto(a, "list_notebooks", nil, "load notebooks", func(ns []Notebook) { x.notebooks = ns })
	case (a.list == viewMindmaps || strings.HasPrefix(a.list, mindmapView)) && !x.mindmapsLoad:
		x.mindmapsLoad = true
		callInto(a, "list_mindmaps", nil, "load mindmaps", func(ms []Mindmap) { x.mindmaps = ms })
	}
}

// refreshExtras pulls what the sidebar and the shown screen show live: the
// Focus session and the Timer, and the shown screen's own data.
func (a *app) refreshExtras() {
	x := &a.x
	callInto(a, "get_focus", nil, "load Focus", func(r struct {
		Session *FocusSession `json:"session"`
	}) {
		x.focus, x.focusLoaded = r.Session, true
	})
	callInto(a, "get_timer", nil, "load the Timer", func(r struct {
		Timer *Timer `json:"timer"`
	}) {
		x.timer = r.Timer
	})
	x.completedLoad, x.notebooksLoad, x.mindmapsLoad = false, false, false
	switch a.list {
	case viewFocusHistory:
		a.loadHistory()
	case viewTimerHistory:
		a.loadRuns()
	}
}

func (a *app) loadHistory() {
	from := addDays(a.today(), -59)
	callInto(a, "list_focus_sessions", map[string]any{"from": from, "to": a.today(), "limit": 200}, "load the history", func(r struct {
		Sessions []FocusSession `json:"sessions"`
	}) {
		a.x.sessions = r.Sessions
	})
}

func (a *app) loadRuns() {
	from := addDays(a.today(), -59)
	callInto(a, "list_timer_runs", map[string]any{"from": from, "to": a.today(), "limit": 200}, "load the history", func(r struct {
		Runs []FocusSession `json:"runs"`
	}) {
		a.x.runs = r.Runs
	})
}

// --- Focus

func (a *app) startFocus(kind string, minutes int, label string) {
	args := map[string]any{"kind": kind, "minutes": minutes}
	mode := "timer"
	if kind == "focus" && a.prefs().Mode == "stopwatch" {
		mode = "stopwatch"
		args["mode"] = mode
		delete(args, "minutes")
	}
	if label != "" && kind == "focus" {
		args["label"] = label
	}
	now := a.now().UnixMilli()
	left := minutes * 60
	end := now + int64(left)*1000
	planned := minutes * 60
	if mode == "stopwatch" {
		planned = 0
	}
	a.x.focus = &FocusSession{ID: "tmp", Kind: kind, Mode: mode, Status: "running", Label: label,
		PlannedSeconds: planned, StartedAt: now, RemainingSeconds: &left, EndsAt: &end}
	callInto(a, "start_focus", args, "start the session", func(r struct {
		Session *FocusSession `json:"session"`
	}) {
		a.x.focus = r.Session
	})
}

func (a *app) focusAction(action string) {
	s := a.x.focus
	if s == nil {
		return
	}
	now := a.now().UnixMilli()
	switch action {
	case "pause":
		s.Status, s.PausedAt = "paused", &now
	case "resume":
		if s.PausedAt != nil {
			s.PausedSeconds += int((now - *s.PausedAt) / 1000)
			if s.EndsAt != nil {
				e := *s.EndsAt + (now - *s.PausedAt)
				s.EndsAt = &e
			}
		}
		s.Status, s.PausedAt = "running", nil
	case "stop":
		if s.Kind == "focus" {
			ended := *s
			e := now
			ended.EndedAt, ended.FocusedSeconds, ended.Status = &e, s.elapsed(a.now()), "ended"
			a.x.justEnded = &ended
		}
		a.x.focus = nil
	}
	callInto(a, "focus_action", map[string]any{"action": action}, "update the session", func(r struct {
		Session *FocusSession `json:"session"`
	}) {
		if r.Session != nil && r.Session.EndedAt == nil {
			a.x.focus = r.Session
		} else {
			a.x.focus = nil
		}
	})
}

// focusClock is what the Focus ring shows: the countdown, or "+mm:ss" of
// overtime past it, or a stopwatch's count up; and how far round it is.
func (a *app) focusClock() (text string, frac float64, over bool) {
	s := a.x.focus
	if s == nil {
		return clock(a.focusMinutes() * 60), 0, false
	}
	el := s.elapsed(a.now())
	if s.Mode == "stopwatch" || s.PlannedSeconds == 0 {
		return clock(el), float64(el%3600) / 3600, false
	}
	left := s.PlannedSeconds - el
	if left < 0 {
		return "+" + clock(-left), 1, true
	}
	return clock(left), float64(el) / float64(s.PlannedSeconds), false
}

func (a *app) focusMinutes() int { return a.prefs().FocusMinutes }

// clock is "24:29", or "1:02:03" past an hour.
func clock(sec int) string {
	if sec >= 3600 {
		return fmt.Sprintf("%d:%02d:%02d", sec/3600, sec%3600/60, sec%60)
	}
	return fmt.Sprintf("%02d:%02d", sec/60, sec%60)
}

// --- Timer

func (a *app) startTimer() {
	secs := a.x.timerSetH*3600 + a.x.timerSetM*60 + a.x.timerSetS
	if secs <= 0 {
		return
	}
	end := a.now().UnixMilli() + int64(secs)*1000
	a.x.timer = &Timer{ID: "tmp", Label: a.x.timerLabel, Seconds: secs, Status: "running", SecondsLeft: secs, EndsAt: &end}
	args := map[string]any{"seconds": secs, "replace": true}
	if a.x.timerLabel != "" {
		args["label"] = a.x.timerLabel
	}
	callInto(a, "start_timer", args, "start the timer", func(r struct {
		Timer *Timer `json:"timer"`
	}) {
		a.x.timer = r.Timer
	})
}

func (a *app) timerAction(action string) {
	t := a.x.timer
	if t == nil {
		return
	}
	now := a.now()
	switch action {
	case "pause":
		t.SecondsLeft, t.Status, t.EndsAt = t.left(now), "paused", nil
	case "resume":
		e := now.UnixMilli() + int64(t.SecondsLeft)*1000
		t.Status, t.EndsAt = "running", &e
	case "add_minute":
		t.SecondsLeft = t.left(now) + 60
		if t.EndsAt != nil {
			e := *t.EndsAt + 60000
			t.EndsAt = &e
		}
	case "cancel", "done":
		a.x.timer = nil
	}
	callInto(a, "timer_action", map[string]any{"action": action}, "update the timer", func(r struct {
		Timer *Timer `json:"timer"`
	}) {
		a.x.timer = r.Timer
	})
}

// --- Completed

// completedGroups groups finished tasks by the day they closed, newest first.
func (a *app) completedGroups() []group {
	today := a.today()
	list := slices.Clone(a.x.completed)
	for i := range a.tasks {
		if a.tasks[i].Completed && !slices.ContainsFunc(list, func(t Task) bool { return t.ID == a.tasks[i].ID }) {
			list = append(list, a.tasks[i])
		}
	}
	slices.SortStableFunc(list, func(x, y Task) int { return int(y.CompletedAt - x.CompletedAt) })
	var out []group
	idx := map[string]int{}
	for i := range list {
		t := &list[i]
		day := today
		if t.CompletedAt > 0 {
			day = time.UnixMilli(t.CompletedAt).Format(isoDate)
		}
		j, ok := idx[day]
		if !ok {
			j = len(out)
			idx[day] = j
			label := relativeDayLabel(day, today)
			g := group{key: day, label: label}
			if short := formatDayShort(day, today); short != label {
				g.meta = short
			}
			out = append(out, g)
		}
		out[j].rows = append(out[j].rows, row{task: t})
		out[j].count++
	}
	return out
}

// --- Tags

// tagGroups lists tags under Universal and then under each project.
func (a *app) tagGroups() []tagGroup {
	q := strings.ToLower(strings.TrimSpace(a.x.tagQuery))
	var out []tagGroup
	add := func(label, projectID string) {
		g := tagGroup{label: label}
		for i := range a.tags {
			t := &a.tags[i]
			if str(t.ProjectID) != projectID || (q != "" && !strings.Contains(strings.ToLower(t.Name), q)) {
				continue
			}
			g.tags = append(g.tags, t)
		}
		slices.SortStableFunc(g.tags, func(x, y *Tag) int { return strings.Compare(strings.ToLower(x.Name), strings.ToLower(y.Name)) })
		if len(g.tags) > 0 {
			out = append(out, g)
		}
	}
	add("Universal", "")
	for _, r := range a.projectRows() {
		add(r.project.Name, r.project.ID)
	}
	return out
}

type tagGroup struct {
	label string
	tags  []*Tag
}

func (a *app) tagCount(name string) int {
	n := 0
	for _, t := range a.shown() {
		if !t.Completed && slices.ContainsFunc(t.Tags, func(s string) bool { return strings.EqualFold(s, name) }) {
			n++
		}
	}
	return n
}

// --- Notebook

type notebookPage struct {
	id     string
	title  string
	text   string // the markdown as saved
	loaded bool
	dirty  bool
	edited time.Time
}

func (a *app) openNotebook(id string) {
	a.show(notebookView + id)
	a.x.page = &notebookPage{id: id}
	for _, n := range a.x.notebooks {
		if n.ID == id {
			a.x.page.title = n.Title
		}
	}
	callInto(a, "get_notebook", map[string]any{"id": id}, "open the notebook", func(n Notebook) {
		if p := a.x.page; p != nil && p.id == id {
			p.title, p.text, p.loaded = n.Title, n.Text, true
		}
	})
}

// saveNotebook sends the page once typing has paused for a second.
func (a *app) saveNotebook(force bool) {
	p := a.x.page
	if p == nil || !p.dirty || (!force && a.now().Sub(p.edited) < time.Second) {
		return
	}
	p.dirty = false
	id, title, text := p.id, p.title, p.text
	callInto(a, "update_notebook", map[string]any{"id": id, "title": title, "text": text}, "save the notebook", func(n Notebook) {
		for i := range a.x.notebooks {
			if a.x.notebooks[i].ID == id {
				a.x.notebooks[i].Title, a.x.notebooks[i].UpdatedAt = n.Title, n.UpdatedAt
			}
		}
	})
}

func (a *app) newNotebook() {
	callInto(a, "create_notebook", map[string]any{"title": "", "text": ""}, "make a notebook", func(n Notebook) {
		a.x.notebooks = append([]Notebook{n}, a.x.notebooks...)
		a.openNotebook(n.ID)
	})
}

func (a *app) deleteNotebook(id string) {
	a.x.notebooks = slices.DeleteFunc(a.x.notebooks, func(n Notebook) bool { return n.ID == id })
	a.show(viewNotebooks)
	callInto(a, "delete_notebook", map[string]any{"id": id}, "delete the notebook", func(any) {})
}

// --- Mindmaps

func (a *app) openMindmap(id string) {
	a.show(mindmapView + id)
	a.x.mapDoc, a.x.mapSel, a.x.mapEdit, a.x.mapZoom = nil, "", "", 1
	callInto(a, "get_mindmap", map[string]any{"id": id}, "open the map", func(m Mindmap) {
		if a.list == mindmapView+id {
			a.x.mapDoc = &m
		}
	})
}

func (a *app) newMindmap() {
	callInto(a, "create_mindmap", map[string]any{"title": ""}, "make a map", func(m Mindmap) {
		a.x.mindmaps = append([]Mindmap{m}, a.x.mindmaps...)
		a.openMindmap(m.ID)
	})
}

func (a *app) deleteMindmap(id string) {
	a.x.mindmaps = slices.DeleteFunc(a.x.mindmaps, func(m Mindmap) bool { return m.ID == id })
	a.show(viewMindmaps)
	callInto(a, "delete_mindmap", map[string]any{"id": id}, "delete the map", func(any) {})
}

// outline writes a map's ideas as the indented list update_mindmap reads.
func outline(nodes []*mapNode, depth int, b *strings.Builder) {
	for _, n := range nodes {
		b.WriteString(strings.Repeat("  ", depth) + "- " + strings.ReplaceAll(n.Text, "\n", " ") + "\n")
		outline(n.Children, depth+1, b)
	}
}

// saveMindmap sends the whole map once editing has paused, last save wins.
func (a *app) saveMindmap(force bool) {
	m := a.x.mapDoc
	if m == nil || !a.x.mapDirty || (!force && a.now().Sub(a.x.mapSaved) < time.Second) {
		return
	}
	a.x.mapDirty = false
	var b strings.Builder
	outline(m.Nodes, 0, &b)
	id := m.ID
	callInto(a, "update_mindmap", map[string]any{"id": id, "title": m.Title, "outline": b.String()}, "save the map", func(any) {})
	for i := range a.x.mindmaps {
		if a.x.mindmaps[i].ID == id {
			a.x.mindmaps[i].Title = m.Title
			a.x.mindmaps[i].NodeCount = countNodes(m.Nodes)
		}
	}
}

func countNodes(ns []*mapNode) int {
	n := 0
	for _, c := range ns {
		n += 1 + countNodes(c.Children)
	}
	return n
}

// findNode finds an idea and its parent's child list.
func findNode(list *[]*mapNode, id string) (*mapNode, *[]*mapNode, int) {
	for i, n := range *list {
		if n.ID == id {
			return n, list, i
		}
		if f, l, j := findNode(&n.Children, id); f != nil {
			return f, l, j
		}
	}
	return nil, nil, -1
}

var nodeSeq int

func (a *app) newNodeID() string {
	nodeSeq++
	return fmt.Sprintf("n_local%d_%d", a.now().UnixNano()%1e6, nodeSeq)
}

// addIdea adds an idea under the selected one (child) or beside it.
func (a *app) addIdea(child bool) {
	m := a.x.mapDoc
	if m == nil {
		return
	}
	n := &mapNode{ID: a.newNodeID(), Text: ""}
	sel := a.x.mapSel
	switch {
	case sel == "root" || sel == "":
		m.Nodes = append(m.Nodes, n)
	case child:
		p, _, _ := findNode(&m.Nodes, sel)
		if p == nil {
			return
		}
		p.Collapsed = false
		p.Children = append(p.Children, n)
	default:
		_, list, i := findNode(&m.Nodes, sel)
		if list == nil {
			return
		}
		*list = slices.Insert(*list, i+1, n)
	}
	a.x.mapSel, a.x.mapEdit, a.x.mapText = n.ID, n.ID, ""
	a.markMap()
}

func (a *app) removeIdea() {
	m := a.x.mapDoc
	if m == nil || a.x.mapSel == "root" {
		return
	}
	_, list, i := findNode(&m.Nodes, a.x.mapSel)
	if list == nil {
		return
	}
	*list = slices.Delete(*list, i, i+1)
	a.x.mapSel = "root"
	a.markMap()
}

func (a *app) commitIdea() {
	m := a.x.mapDoc
	if m == nil || a.x.mapEdit == "" {
		return
	}
	text := strings.TrimSpace(a.x.mapText)
	if a.x.mapEdit == "root" {
		m.Title = text
	} else if n, list, i := findNode(&m.Nodes, a.x.mapEdit); n != nil {
		if text == "" {
			*list = slices.Delete(*list, i, i+1)
			a.x.mapSel = "root"
		} else {
			n.Text = text
		}
	}
	a.x.mapEdit = ""
	a.markMap()
}

func (a *app) markMap() {
	a.x.mapDirty, a.x.mapSaved = true, a.now()
}
