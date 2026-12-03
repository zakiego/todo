package main

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// fakeBackend is an in-memory server.
type fakeBackend struct {
	account    Account
	projects   []Project
	tags       []Tag
	tasks      []Task
	calls      []string
	failNext   error
	seq        int
	checklist  map[string][]ChecklistItem
	focus      *FocusSession
	sessions   []FocusSession
	timer      *Timer
	pads       map[string]string
	notebooks  []Notebook
	mindmaps   []Mindmap
	mapOutline string
	tokens     []PersonalToken
	threads    []ChatThread
	chatBodies []map[string]any
}

func (f *fakeBackend) err() error {
	err := f.failNext
	f.failNext = nil
	return err
}

func (f *fakeBackend) find(id string) *Task {
	for i := range f.tasks {
		if f.tasks[i].ID == id {
			return &f.tasks[i]
		}
	}
	return nil
}

func (f *fakeBackend) Whoami(context.Context) (Account, error) { return f.account, nil }

func (f *fakeBackend) ListProjects(context.Context) ([]Project, error) {
	f.calls = append(f.calls, "list_projects")
	return slices.Clone(f.projects), f.err()
}

func (f *fakeBackend) ListTags(context.Context) ([]Tag, error) { return slices.Clone(f.tags), nil }

// withCounts fills in a task's sub-task counts, as the server does.
func (f *fakeBackend) withCounts(t Task) Task {
	t.ChildTotal, t.ChildDone = 0, 0
	for _, k := range f.tasks {
		if str(k.ParentID) == t.ID {
			t.ChildTotal++
			if k.Completed {
				t.ChildDone++
			}
		}
	}
	return t
}

func (f *fakeBackend) ListOpenTasks(context.Context) ([]Task, error) {
	f.calls = append(f.calls, "list_tasks")
	var out []Task
	for _, t := range f.tasks {
		if !t.Completed {
			out = append(out, f.withCounts(t))
		}
	}
	return out, f.err()
}

func (f *fakeBackend) CreateTask(_ context.Context, args map[string]any) (Task, error) {
	f.calls = append(f.calls, "create_task")
	if err := f.err(); err != nil {
		return Task{}, err
	}
	f.seq++
	t := Task{ID: fmt.Sprintf("t%d", 100+f.seq), Title: args["title"].(string), Status: "open", Priority: "none"}
	if p, ok := args["projectId"].(string); ok {
		t.ProjectID = &p
	}
	if p, ok := args["parentId"].(string); ok {
		t.ParentID = &p
	}
	if d, ok := args["dueDate"].(string); ok {
		t.DueDate = &d
	}
	if p, ok := args["priority"].(string); ok {
		t.Priority = p
	}
	if tags, ok := args["tags"].([]string); ok {
		t.Tags = tags
	}
	f.tasks = append(f.tasks, t)
	return t, nil
}

func (f *fakeBackend) UpdateTask(_ context.Context, id string, fields map[string]any) (Task, error) {
	f.calls = append(f.calls, "update_task")
	if err := f.err(); err != nil {
		return Task{}, err
	}
	t := f.find(id)
	opt := func(v any) *string {
		if s, ok := v.(string); ok {
			return &s
		}
		return nil
	}
	for k, v := range fields {
		switch k {
		case "title":
			t.Title = v.(string)
		case "notes":
			t.Notes = v.(string)
		case "priority":
			t.Priority = v.(string)
		case "dueDate":
			t.DueDate, t.DueWeek = opt(v), nil
			if t.DueDate == nil {
				t.DueTime = nil
			}
		case "dueWeek":
			t.DueWeek, t.DueDate, t.DueTime = opt(v), nil, nil
		case "dueTime":
			t.DueTime = opt(v)
		case "projectId":
			t.ProjectID = opt(v)
		case "tags":
			t.Tags = v.([]string)
		}
	}
	return f.withCounts(*t), nil
}

func (f *fakeBackend) SetDone(_ context.Context, id string, done bool) (Task, error) {
	f.calls = append(f.calls, "complete_task")
	if err := f.err(); err != nil {
		return Task{}, err
	}
	t := f.find(id)
	t.Completed = done
	t.Status = map[bool]string{true: "done", false: "open"}[done]
	return f.withCounts(*t), nil
}

func (f *fakeBackend) DeleteTask(_ context.Context, id string) error {
	f.calls = append(f.calls, "delete_task")
	f.tasks = slices.DeleteFunc(f.tasks, func(t Task) bool { return t.ID == id })
	return f.err()
}

func (f *fakeBackend) BulkUpdate(ctx context.Context, patches []map[string]any) (map[int]string, error) {
	f.calls = append(f.calls, "bulk_update_tasks")
	if err := f.err(); err != nil {
		return nil, err
	}
	for _, p := range patches {
		fields := map[string]any{}
		for k, v := range p {
			if k != "id" {
				fields[k] = v
			}
		}
		if _, err := f.UpdateTask(ctx, p["id"].(string), fields); err != nil {
			return nil, err
		}
		f.calls = f.calls[:len(f.calls)-1]
	}
	return map[int]string{}, nil
}

// Call stands in for the tools the editor's lists use.
func (f *fakeBackend) Call(_ context.Context, tool string, args map[string]any, out any) error {
	f.calls = append(f.calls, tool)
	if err := f.err(); err != nil {
		return err
	}
	str := func(k string) string { s, _ := args[k].(string); return s }
	var res any
	switch tool {
	case "get_task":
		t := f.find(str("id"))
		res = TaskDetail{Task: f.withCounts(*t), Subtasks: f.checklist[t.ID]}
	case "add_subtask":
		f.seq++
		item := ChecklistItem{ID: fmt.Sprintf("sub%d", f.seq), Title: str("title")}
		if f.checklist == nil {
			f.checklist = map[string][]ChecklistItem{}
		}
		f.checklist[str("taskId")] = append(f.checklist[str("taskId")], item)
		res = item
	case "complete_subtask":
		for id, items := range f.checklist {
			for i := range items {
				if items[i].ID == str("id") {
					f.checklist[id][i].Completed = args["completed"].(bool)
				}
			}
		}
	case "add_task_link":
		f.seq++
		l := Link{ID: fmt.Sprintf("link%d", f.seq), URL: str("url"), Title: str("url")}
		t := f.find(str("taskId"))
		t.Links = append(t.Links, l)
		res = l
	case "delete_task_link":
	case "add_dependency", "remove_dependency", "add_related", "remove_related":
		t := f.find(str("taskId"))
		other := str("blockedById") + str("relatedId")
		list := &t.BlockedBy
		if strings.HasSuffix(tool, "related") {
			list = &t.Related
		}
		*list = slices.DeleteFunc(*list, func(s string) bool { return s == other })
		if strings.HasPrefix(tool, "add_") {
			*list = append(*list, other)
		}
		res = f.withCounts(*t)
	case "list_tasks":
		var done []Task
		for _, t := range f.tasks {
			if t.Completed {
				done = append(done, t)
			}
		}
		res = done
	case "get_focus":
		res = map[string]any{"session": f.focus}
	case "start_focus":
		now := time.Now().UnixMilli()
		mins, _ := args["minutes"].(int)
		f.focus = &FocusSession{ID: "focus1", Kind: str("kind"), Mode: "timer", Status: "running", Label: str("label"), PlannedSeconds: mins * 60, StartedAt: now}
		if m := str("mode"); m != "" {
			f.focus.Mode = m
		}
		res = map[string]any{"session": f.focus}
	case "focus_action":
		if f.focus != nil {
			switch str("action") {
			case "pause":
				f.focus.Status = "paused"
			case "resume":
				f.focus.Status = "running"
			case "stop":
				f.sessions = append(f.sessions, *f.focus)
				f.focus = nil
			}
		}
		res = map[string]any{"session": f.focus}
	case "delete_focus_session":
		f.focus = nil
	case "list_focus_sessions":
		res = map[string]any{"sessions": f.sessions}
	case "list_timer_runs":
		res = map[string]any{"runs": []FocusSession{}}
	case "get_timer":
		res = map[string]any{"timer": f.timer}
	case "start_timer":
		secs, _ := args["seconds"].(int)
		end := time.Now().UnixMilli() + int64(secs)*1000
		f.timer = &Timer{ID: "timer1", Label: str("label"), Seconds: secs, Status: "running", SecondsLeft: secs, EndsAt: &end}
		res = map[string]any{"timer": f.timer}
	case "timer_action":
		switch str("action") {
		case "cancel", "done":
			f.timer = nil
		case "pause":
			f.timer.Status = "paused"
		}
		res = map[string]any{"timer": f.timer}
	case "get_scratchpad":
		res = map[string]any{"text": f.pads["scratchpad"]}
	case "get_todo_pad":
		res = map[string]any{"text": f.pads["todo"]}
	case "update_scratchpad":
		f.pads["scratchpad"] = str("text")
	case "update_todo_pad":
		f.pads["todo"] = str("text")
	case "list_notebooks":
		res = f.notebooks
	case "get_notebook":
		for _, n := range f.notebooks {
			if n.ID == str("id") {
				res = n
			}
		}
	case "update_notebook":
		for i := range f.notebooks {
			if f.notebooks[i].ID == str("id") {
				f.notebooks[i].Title, f.notebooks[i].Text = str("title"), str("text")
				res = f.notebooks[i]
			}
		}
	case "create_notebook":
		n := Notebook{ID: fmt.Sprintf("nb_new%d", len(f.notebooks)), Title: str("title")}
		f.notebooks = append(f.notebooks, n)
		res = n
	case "delete_notebook":
		f.notebooks = slices.DeleteFunc(f.notebooks, func(n Notebook) bool { return n.ID == str("id") })
	case "list_mindmaps":
		res = f.mindmaps
	case "get_mindmap":
		for _, m := range f.mindmaps {
			if m.ID == str("id") {
				res = m
			}
		}
	case "update_mindmap":
		f.mapOutline = str("outline")
	case "create_tag":
		t := Tag{ID: "tag_new", Name: str("name"), Color: str("color")}
		f.tags = append(f.tags, t)
		res = t
	case "rename_tag", "update_tag", "delete_tag":
	default:
		return fmt.Errorf("fake: no tool %s", tool)
	}
	if out == nil || res == nil {
		return nil
	}
	b, _ := json.Marshal(res)
	return json.Unmarshal(b, out)
}

func (f *fakeBackend) REST(_ context.Context, method, path string, body, out any) error {
	f.calls = append(f.calls, method+" "+path)
	var res any
	switch {
	case method == "GET" && path == "tokens":
		res = f.tokens
	case method == "POST" && path == "tokens":
		b := body.(map[string]string)
		row := PersonalToken{ID: fmt.Sprintf("tok%d", len(f.tokens)+1), Label: b["label"], Scope: b["scope"], CreatedAt: 1}
		f.tokens = append([]PersonalToken{row}, f.tokens...)
		res = map[string]any{"token": "todo_live_secret", "row": row}
	case method == "DELETE" && strings.HasPrefix(path, "tokens/"):
		id := strings.TrimPrefix(path, "tokens/")
		f.tokens = slices.DeleteFunc(f.tokens, func(t PersonalToken) bool { return t.ID == id })
	case method == "GET" && path == "chat/threads":
		res = map[string]any{"enabled": true, "threads": f.threads}
	case method == "GET" && strings.HasPrefix(path, "chat/threads/"):
		for _, t := range f.threads {
			if t.ID == strings.TrimPrefix(path, "chat/threads/") {
				res = t
			}
		}
	case method == "DELETE" && strings.HasPrefix(path, "chat/threads/"):
	default:
		return fmt.Errorf("fake: no endpoint %s %s", method, path)
	}
	if out == nil || res == nil {
		return nil
	}
	b, _ := json.Marshal(res)
	return json.Unmarshal(b, out)
}

// Chat plays a scripted reply: "add X" calls a tool that changes data.
func (f *fakeBackend) Chat(_ context.Context, body map[string]any, emit func(ChatEvent)) error {
	f.chatBodies = append(f.chatBodies, body)
	text, _ := body["text"].(string)
	if title, ok := strings.CutPrefix(text, "add "); ok {
		emit(ChatEvent{Type: "tool", Part: &ChatPart{Type: "tool", ID: "c1", Name: "create_task", Status: "running", Label: "Adding “" + title + "”"}})
		f.tasks = append(f.tasks, Task{ID: "t_chat", Title: title, Status: "open", Priority: "none"})
		emit(ChatEvent{Type: "tool", Part: &ChatPart{Type: "tool", ID: "c1", Name: "create_task", Status: "done", Label: "Added “" + title + "”", Changed: true, TaskIDs: []string{"t_chat"}}})
		emit(ChatEvent{Type: "text", Delta: "Done. "})
		emit(ChatEvent{Type: "text", Delta: "Anything else?"})
	} else {
		emit(ChatEvent{Type: "text", Delta: "You said: " + text})
	}
	emit(ChatEvent{Type: "end", Reason: "done"})
	return nil
}

func (f *fakeBackend) StopChat(context.Context, string, string) error { return nil }

func ptr(s string) *string { return &s }

var fixedNow = time.Date(2026, 12, 3, 9, 0, 0, 0, time.Local) // a Thursday

func testApp(t *testing.T, f *fakeBackend) *app {
	t.Helper()
	a := newApp(filepath.Join(t.TempDir(), "config.json"))
	a.connect = func(config) backend { return f }
	a.async = func(fn func()) { fn() }
	a.now = func() time.Time { return fixedNow }
	a.cfg.Theme = "light"
	a.sound = nil
	if f != nil {
		a.cfg.Token = "todo_live_test"
		a.api = f
	}
	return a
}

// sample is the same data the web screenshots were taken with.
func sample() *fakeBackend {
	return &fakeBackend{
		account: Account{Name: "Dev", Email: "dev@example.com"},
		projects: []Project{
			{ID: "work", Name: "Work", Color: "blue", Position: 1},
			{ID: "home", Name: "Home", Color: "emerald", Position: 2},
			{ID: "launch", Name: "Launch", Color: "amber", ParentID: ptr("work"), Position: 1},
		},
		tags:      []Tag{{ID: "tag1", Name: "release", Color: "emerald"}},
		checklist: map[string][]ChecklistItem{"t4": {{ID: "s1", Title: "Find the invoice"}}},
		pads:      map[string]string{"scratchpad": "", "todo": "- [ ] Reply to Budi"},
		notebooks: []Notebook{{ID: "nb_1", Title: "Launch plan", Text: "# Launch plan\n\n- [x] Pick a date\n- [ ] Write the post", CreatedAt: 1}},
		mindmaps: []Mindmap{{ID: "mm_1", Title: "Q1 goals", Nodes: []*mapNode{
			{ID: "n1", Text: "Product", Children: []*mapNode{{ID: "n2", Text: "Desktop app"}}},
			{ID: "n3", Text: "Growth"},
			{ID: "n4", Text: "Health"},
		}}},
		tasks: []Task{
			{ID: "t1", Title: "Ship the release", Status: "open", Priority: "high", ProjectID: ptr("work"), DueDate: ptr("2026-12-03"), Tags: []string{"release"}, CreatedAt: 1},
			{ID: "t2", Title: "Write release notes", Status: "open", Priority: "none", ProjectID: ptr("work"), ParentID: ptr("t1"), CreatedAt: 2},
			{ID: "t3", Title: "Update the changelog", Status: "open", Priority: "medium", ProjectID: ptr("work"), ParentID: ptr("t1"), CreatedAt: 3},
			{ID: "t4", Title: "Pay the electricity bill", Status: "open", Priority: "none", DueDate: ptr("2026-12-01"), Notes: "Due on the 1st", CreatedAt: 4,
				SubtaskAll: 1, Links: []Link{{ID: "l1", URL: "https://example.com/bill", Title: "example.com/bill"}}, BlockedBy: []string{"t7"}, Related: []string{"t7"}, Blocked: true},
			{ID: "t5", Title: "Plan Q1 roadmap", Status: "open", Priority: "low", ProjectID: ptr("work"), DueWeek: ptr("2026-11-30"), CreatedAt: 5},
			{ID: "t6", Title: "Dentist appointment", Status: "open", Priority: "none", ProjectID: ptr("home"), DueDate: ptr("2026-12-09"), DueTime: ptr("10:30"), CreatedAt: 6},
			{ID: "t7", Title: "Buy milk", Status: "open", Priority: "none", CreatedAt: 7},
			{ID: "t8", Title: "Call mum", Status: "open", Priority: "none", DueDate: ptr("2026-12-04"), CreatedAt: 8},
			{ID: "t9", Title: "Book venue for launch party", Status: "open", Priority: "none", ProjectID: ptr("launch"), DueDate: ptr("2026-12-12"), CreatedAt: 9},
			{ID: "t10", Title: "Fix the leaking tap", Status: "open", Priority: "none", ProjectID: ptr("home"), DueDate: ptr("2026-12-03"), DueTime: ptr("18:00"), CreatedAt: 10},
		},
	}
}
