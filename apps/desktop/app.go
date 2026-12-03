package main

// The app's state and every action on it. Actions change the state at once
// (optimistically) and send one request; the answer replaces the row, and a
// failure puts the row back and raises a toast. State is only touched on the
// main thread: background work hands its result to a.post.

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

type app struct {
	cfgPath string
	cfg     config
	api     backend
	// connect makes the backend for a config; tests swap in a fake.
	connect func(cfg config) backend
	// async runs work off the main thread, post runs a result on it and
	// redraws. Tests run both inline.
	async func(func())
	post  func(func())
	now   func() time.Time

	// The sign-in form.
	serverDraft string
	tokenDraft  string
	signingIn   bool
	signInErr   string
	serverIn    ui.Handle
	tokenIn     ui.Handle

	list     string
	account  Account
	projects []Project
	tags     []Tag
	tasks    []Task
	loading  bool
	loaded   bool
	loadErr  string
	// pending counts writes in flight per task, so a refresh that lands
	// meanwhile keeps the local row.
	pending map[string]int
	// hidden holds tasks deleted behind an Undo toast.
	hidden map[string]bool
	tmpSeq int

	// Folded things: list sections (by list and key), a task's sub-tasks, a
	// sidebar project's sub-projects.
	groupClosed    map[string]bool
	childrenClosed map[string]bool
	projectClosed  map[string]bool

	ed   editor
	x    extras
	chat chatState
	tok  tokensState

	searchOpen bool
	query      string

	simpleDraft string

	newTag      string
	renameOpen  bool
	renameText  string
	newTagOpen  bool
	newTagName  string
	newTagColor string

	sound      soundOut
	newTask    bool // a request to open the editor for a new task
	systemDark bool
	toasts     []ui.Toast
	wasActive  bool
}

// editor is the task dialog's form. Nothing reaches the task until Save, as
// in the web's editor.
type editor struct {
	open     bool
	taskID   string // "" for a new task
	title    string
	notes    string
	dueDate  string
	dueTime  string
	dueWeek  string
	priority string
	project  string
	parentID string
	tags     []string

	// reminder is minutes before the due time, -1 for none.
	reminder int

	dateOpen, timeOpen, prioOpen, projOpen, tagOpen, menuOpen, remindOpen bool
	pickOpen                                                              string // "blocker" or "related" while that picker shows

	// The lists below the chips: which empty ones were opened, and what's
	// being typed into each.
	lists        map[string]bool
	itemDraft    string
	linkDraft    string
	pickQuery    string
	detail       *TaskDetail
	detailFailed bool

	pick     time.Time
	clock    time.Time
	newTag   string
	subDraft string
}

func newApp(cfgPath string) *app {
	a := &app{
		cfgPath:        cfgPath,
		cfg:            loadConfig(cfgPath),
		connect:        func(cfg config) backend { return NewClient(cfg.Server, cfg.Token) },
		async:          func(fn func()) { go fn() },
		post:           func(fn func()) { fn() },
		now:            time.Now,
		list:           viewToday,
		pending:        map[string]int{},
		hidden:         map[string]bool{},
		groupClosed:    map[string]bool{},
		childrenClosed: map[string]bool{},
		projectClosed:  map[string]bool{},
		sound:          realSound{},
	}
	a.x.scratch, a.x.todoPad = newMDEditor(""), newMDEditor("")
	a.serverDraft = a.cfg.Server
	if a.cfg.Token != "" {
		a.api = a.connect(a.cfg)
	}
	return a
}

func (a *app) today() string { return todayISO(a.now()) }

func (a *app) toast(msg string) { a.toasts = append(a.toasts, ui.Toast{Title: msg}) }

func (a *app) fail(what string, err error) {
	if errors.Is(err, ErrUnauthorized) {
		a.toast("Your token stopped working. Sign in again.")
		a.signOut()
		return
	}
	a.toast(fmt.Sprintf("Couldn't %s: %v", what, err))
}

// run does work with the backend off the main thread, then applies its
// result on the main thread.
func (a *app) run(work func(ctx context.Context, api backend) func()) {
	api := a.api
	if api == nil {
		return
	}
	a.async(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		apply := work(ctx, api)
		a.post(func() {
			if a.api != api {
				return // signed out or in again meanwhile
			}
			apply()
		})
	})
}

// webURL is a page of the web app on the signed-in server.
func (a *app) webURL(path string) string {
	return strings.TrimRight(a.cfg.Server, "/") + "/app" + path
}

// --- Signing in and out

func (a *app) signIn() {
	server := strings.TrimRight(strings.TrimSpace(a.serverDraft), "/")
	token := strings.TrimSpace(a.tokenDraft)
	if server == "" {
		server = defaultServer
	}
	if token == "" {
		a.signInErr = "Paste a token first"
		return
	}
	if a.signingIn {
		return
	}
	cfg := config{Server: server, Token: token, Theme: a.cfg.Theme}
	api := a.connect(cfg)
	a.signingIn, a.signInErr = true, ""
	a.async(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		projects, err := api.ListProjects(ctx)
		a.post(func() {
			a.signingIn = false
			if errors.Is(err, ErrUnauthorized) {
				a.signInErr = "That token didn't work"
				return
			}
			if err != nil {
				a.signInErr = err.Error()
				return
			}
			a.cfg = cfg
			if err := saveConfig(a.cfgPath, cfg); err != nil {
				a.toast("Signed in, but couldn't save the token: " + err.Error())
			}
			a.api, a.projects, a.tokenDraft = api, projects, ""
			a.refresh()
		})
	})
}

func (a *app) signOut() {
	a.cfg.Token = ""
	_ = saveConfig(a.cfgPath, a.cfg)
	a.api = nil
	a.serverDraft = a.cfg.Server
	a.account, a.projects, a.tags, a.tasks = Account{}, nil, nil, nil
	a.loaded, a.loading, a.loadErr = false, false, ""
	a.ed = editor{}
	a.pending, a.hidden = map[string]int{}, map[string]bool{}
}

// toggleTheme flips between light and dark, as the web's sidebar button does.
func (a *app) toggleTheme(systemDark bool) {
	dark := a.isDark(systemDark)
	if dark {
		a.cfg.Theme = "light"
	} else {
		a.cfg.Theme = "dark"
	}
	_ = saveConfig(a.cfgPath, a.cfg)
}

func (a *app) isDark(systemDark bool) bool {
	switch a.cfg.Theme {
	case "dark":
		return true
	case "light":
		return false
	}
	return systemDark
}

// --- Loading

// refresh loads the account, projects, tags and every open task. Rows with a
// write still in flight, and rows made here that the server hasn't answered
// for yet, stay as they are.
func (a *app) refresh() {
	if a.api == nil || a.loading {
		return
	}
	a.loading = true
	a.run(func(ctx context.Context, api backend) func() {
		account, aerr := api.Whoami(ctx)
		projects, perr := api.ListProjects(ctx)
		tags, gerr := api.ListTags(ctx)
		tasks, terr := api.ListOpenTasks(ctx)
		return func() {
			a.loading = false
			if err := errors.Join(perr, terr); err != nil {
				if errors.Is(err, ErrUnauthorized) {
					a.fail("load", err)
					return
				}
				a.loadErr = err.Error()
				return
			}
			if aerr == nil {
				a.account = account
			}
			if gerr == nil {
				a.tags = tags
			}
			a.loaded, a.loadErr, a.projects = true, "", projects
			keep := map[string]Task{}
			for _, t := range a.tasks {
				if a.pending[t.ID] > 0 || strings.HasPrefix(t.ID, "tmp-") {
					keep[t.ID] = t
				}
			}
			next := make([]Task, 0, len(tasks)+len(keep))
			for _, t := range tasks {
				if k, ok := keep[t.ID]; ok {
					t = k
					delete(keep, t.ID)
				}
				next = append(next, t)
			}
			for _, t := range a.tasks {
				if _, ok := keep[t.ID]; ok {
					next = append(next, t)
				}
			}
			a.tasks = next
		}
	})
}

// --- Lookups

func (a *app) task(id string) *Task {
	for i := range a.tasks {
		if a.tasks[i].ID == id {
			return &a.tasks[i]
		}
	}
	return nil
}

func (a *app) project(id string) *Project {
	for i := range a.projects {
		if a.projects[i].ID == id {
			return &a.projects[i]
		}
	}
	return nil
}

func (a *app) replace(t Task) {
	if p := a.task(t.ID); p != nil {
		*p = t
	}
}

func (a *app) children(id string) []*Task {
	var out []*Task
	for _, t := range a.shown() {
		if str(t.ParentID) == id {
			out = append(out, t)
		}
	}
	slices.SortStableFunc(out, compareTasks)
	return out
}

// --- Writes

// create adds a task: a temporary row at once, the server's row once it
// answers, nothing (and a toast) if it fails.
func (a *app) create(args map[string]any, tmp Task) {
	a.tmpSeq++
	tmp.ID = fmt.Sprintf("tmp-%d", a.tmpSeq)
	if tmp.Status == "" {
		tmp.Status = "open"
	}
	if tmp.Priority == "" {
		tmp.Priority = "none"
	}
	tmp.CreatedAt = a.now().UnixMilli()
	a.tasks = append(a.tasks, tmp)
	a.run(func(ctx context.Context, api backend) func() {
		made, err := api.CreateTask(ctx, args)
		return func() {
			i := slices.IndexFunc(a.tasks, func(t Task) bool { return t.ID == tmp.ID })
			if err != nil {
				if i >= 0 {
					a.tasks = slices.Delete(a.tasks, i, i+1)
				}
				a.fail("add the task", err)
				return
			}
			if i >= 0 {
				a.tasks[i] = made
			}
		}
	})
}

// write sends one change to a task: the row takes `change` at once, and the
// server's answer (or the old row, on failure) replaces it.
func (a *app) write(id, what string, change func(*Task), send func(ctx context.Context, api backend) (Task, error)) {
	t := a.task(id)
	if t == nil || strings.HasPrefix(id, "tmp-") {
		return
	}
	before := *t
	change(t)
	a.pending[id]++
	a.run(func(ctx context.Context, api backend) func() {
		got, err := send(ctx, api)
		return func() {
			a.pending[id]--
			if a.pending[id] <= 0 {
				delete(a.pending, id)
			}
			if err != nil {
				a.replace(before)
				a.fail(what, err)
				return
			}
			a.replace(got)
		}
	})
}

// ensure puts a completed task the Completed screen loaded among the
// tasks, so it can be opened and reopened like any other.
func (a *app) ensure(id string) {
	if a.task(id) != nil {
		return
	}
	for _, t := range a.x.completed {
		if t.ID == id {
			a.tasks = append(a.tasks, t)
			return
		}
	}
}

func (a *app) setDone(id string, done bool) {
	a.ensure(id)
	if !done {
		a.x.completed = slices.DeleteFunc(a.x.completed, func(t Task) bool { return t.ID == id })
	}
	status := "open"
	if done {
		status = "done"
	}
	a.write(id, "update the task", func(t *Task) {
		t.Completed, t.Status = done, status
	}, func(ctx context.Context, api backend) (Task, error) {
		return api.SetDone(ctx, id, done)
	})
}

func (a *app) update(id string, fields map[string]any, change func(*Task)) {
	a.write(id, "save the task", change, func(ctx context.Context, api backend) (Task, error) {
		return api.UpdateTask(ctx, id, fields)
	})
}

// deleteTask hides the task behind an Undo toast and only deletes it on the
// server once the toast closes.
func (a *app) deleteTask(id string) {
	t := a.task(id)
	if t == nil {
		return
	}
	title := t.Title
	a.hidden[id] = true
	if a.ed.taskID == id {
		a.ed.open = false
	}
	a.toasts = append(a.toasts, ui.Toast{
		ID:       "delete-" + id,
		Title:    fmt.Sprintf("Deleted “%s”", title),
		Action:   "Undo",
		OnAction: func() { delete(a.hidden, id) },
		OnClose: func() {
			if !a.hidden[id] {
				return
			}
			a.run(func(ctx context.Context, api backend) func() {
				err := api.DeleteTask(ctx, id)
				return func() {
					delete(a.hidden, id)
					if err != nil {
						a.fail("delete the task", err)
						return
					}
					a.tasks = slices.DeleteFunc(a.tasks, func(t Task) bool { return t.ID == id })
					// The server moves direct sub-tasks to the top level.
					for i := range a.tasks {
						if str(a.tasks[i].ParentID) == id {
							a.tasks[i].ParentID = nil
						}
					}
				}
			})
		},
	})
}

// --- The editor

// openTask opens the editor on a task.
func (a *app) openTask(id string) {
	a.ensure(id)
	t := a.task(id)
	if t == nil {
		return
	}
	a.ed = editor{
		open:     true,
		taskID:   id,
		title:    t.Title,
		notes:    t.Notes,
		dueDate:  str(t.DueDate),
		dueTime:  str(t.DueTime),
		dueWeek:  str(t.DueWeek),
		priority: t.Priority,
		project:  str(t.ProjectID),
		parentID: str(t.ParentID),
		tags:     slices.Clone(t.Tags),
		reminder: reminderOf(t.Reminders),
		lists:    map[string]bool{},
	}
	a.loadDetail(id)
}

func reminderOf(rs []Reminder) int {
	if len(rs) > 0 && rs[0].Type == "relative" && rs[0].MinutesBefore != nil {
		return *rs[0].MinutesBefore
	}
	return -1
}

// loadDetail fetches the task's checklist and links for the editor.
func (a *app) loadDetail(id string) {
	if strings.HasPrefix(id, "tmp-") {
		return
	}
	a.run(func(ctx context.Context, api backend) func() {
		var d TaskDetail
		err := api.Call(ctx, "get_task", map[string]any{"id": id}, &d)
		return func() {
			if a.ed.taskID != id {
				return
			}
			if err != nil {
				a.ed.detailFailed = true
				return
			}
			a.ed.detail = &d
		}
	})
}

// openNew opens the editor on a new task for the list shown: today on Today,
// the project on a project's page.
func (a *app) openNew() {
	a.ed = editor{open: true, priority: "none", reminder: -1, lists: map[string]bool{}}
	switch {
	case a.list == viewToday:
		a.ed.dueDate = a.today()
	case strings.HasPrefix(a.list, projectView):
		a.ed.project = strings.TrimPrefix(a.list, projectView)
	}
}

// save writes the editor's form: one create_task, or one update_task with
// only what changed.
func (a *app) save() {
	e := &a.ed
	title := strings.TrimSpace(e.title)
	if title == "" {
		return
	}
	nullable := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	ptr := func(s string) *string {
		if s == "" {
			return nil
		}
		return &s
	}
	if e.taskID == "" {
		args := map[string]any{"title": title, "projectId": nullable(e.project), "priority": e.priority}
		if e.notes != "" {
			args["notes"] = e.notes
		}
		if e.dueDate != "" {
			args["dueDate"] = e.dueDate
		}
		if e.dueTime != "" {
			args["dueTime"] = e.dueTime
		}
		if e.dueWeek != "" {
			args["dueWeek"] = e.dueWeek
		}
		if len(e.tags) > 0 {
			args["tags"] = e.tags
		}
		if e.reminder >= 0 && e.dueDate != "" {
			args["reminders"] = reminderArgs(e.reminder)
		}
		a.create(args, Task{Title: title, Notes: e.notes, ProjectID: ptr(e.project), DueDate: ptr(e.dueDate),
			DueTime: ptr(e.dueTime), DueWeek: ptr(e.dueWeek), Priority: e.priority, Tags: slices.Clone(e.tags)})
		e.open = false
		return
	}
	t := a.task(e.taskID)
	if t == nil {
		e.open = false
		return
	}
	fields := map[string]any{}
	if title != t.Title {
		fields["title"] = title
	}
	if e.notes != t.Notes {
		fields["notes"] = e.notes
	}
	dateChanged := e.dueDate != str(t.DueDate) || e.dueWeek != str(t.DueWeek)
	if e.dueWeek != "" && dateChanged {
		fields["dueWeek"] = e.dueWeek
	} else if dateChanged {
		fields["dueDate"] = nullable(e.dueDate)
	}
	if e.dueTime != str(t.DueTime) || (dateChanged && e.dueTime != "") {
		fields["dueTime"] = nullable(e.dueTime)
	}
	if e.priority != t.Priority {
		fields["priority"] = e.priority
	}
	if e.project != str(t.ProjectID) && e.parentID == "" {
		fields["projectId"] = nullable(e.project)
	}
	if !slices.Equal(e.tags, t.Tags) {
		fields["tags"] = slices.Clone(e.tags)
	}
	if e.dueDate == "" {
		e.reminder = -1
	}
	if e.reminder != reminderOf(t.Reminders) {
		fields["reminders"] = reminderArgs(e.reminder)
	}
	e.open = false
	if len(fields) == 0 {
		return
	}
	snap := *e
	a.update(t.ID, fields, func(t *Task) {
		t.Title, t.Notes, t.Priority = title, snap.notes, snap.priority
		t.DueDate, t.DueTime, t.DueWeek = ptr(snap.dueDate), ptr(snap.dueTime), ptr(snap.dueWeek)
		if snap.parentID == "" {
			t.ProjectID = ptr(snap.project)
		}
		t.Tags = slices.Clone(snap.tags)
		t.Reminders = remindersOf(snap.reminder)
	})
}

// addSubtask adds a sub-task to the task being edited, at once.
func (a *app) addSubtask() {
	title := strings.TrimSpace(a.ed.subDraft)
	parent := a.task(a.ed.taskID)
	if title == "" || parent == nil {
		return
	}
	a.ed.subDraft = ""
	pid := a.effectiveProject(parent)
	var project any
	var pptr *string
	if pid != "" {
		project, pptr = pid, &pid
	}
	parentID := parent.ID
	a.create(map[string]any{"title": title, "projectId": project, "parentId": parentID},
		Task{Title: title, ProjectID: pptr, ParentID: &parentID})
}

// setDate sets the form's day, dropping a planned week.
func (a *app) setDate(iso string) {
	a.ed.dueDate, a.ed.dueWeek = iso, ""
	if iso == "" {
		a.ed.dueTime = ""
	}
	a.ed.dateOpen = false
}

// setWeek plans the form's task for a week instead of a day.
func (a *app) setWeek(monday string) {
	a.ed.dueWeek, a.ed.dueDate, a.ed.dueTime = monday, "", ""
	a.ed.dateOpen = false
}

func (a *app) removeTag(name string) {
	a.ed.tags = slices.DeleteFunc(a.ed.tags, func(t string) bool { return t == name })
}

func (a *app) addTag(name string) {
	name = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(name), "#"))
	if name == "" || slices.ContainsFunc(a.ed.tags, func(t string) bool { return strings.EqualFold(t, name) }) {
		return
	}
	a.ed.tags = append(a.ed.tags, name)
}

// show switches to a list.
func (a *app) show(list string) {
	a.list = list
	a.searchOpen = false
}

func titleCase(s string) string {
	if s == "" {
		return ""
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// searchResults are the open tasks whose title, notes or tags hold the query.
func (a *app) searchResults() []*Task {
	q := strings.ToLower(strings.TrimSpace(a.query))
	if q == "" {
		return nil
	}
	var out []*Task
	for _, t := range a.shown() {
		hay := strings.ToLower(t.Title + " " + t.Notes + " #" + strings.Join(t.Tags, " #"))
		if strings.Contains(hay, q) {
			out = append(out, t)
		}
	}
	slices.SortStableFunc(out, compareTasks)
	if len(out) > 30 {
		out = out[:30]
	}
	return out
}

// pref is the current list's View menu.
func (a *app) pref() viewPref {
	p := a.cfg.Views[a.listKey()]
	if p.Group == "" {
		p.Group = "default"
	}
	if p.Sort == "" {
		p.Sort = "default"
	}
	return p
}

// listKey files a project's View menu under "project", as the web shares
// one setup across projects unless one is changed.
func (a *app) listKey() string { return a.list }

func (a *app) setPref(change func(*viewPref)) {
	p := a.pref()
	change(&p)
	if a.cfg.Views == nil {
		a.cfg.Views = map[string]viewPref{}
	}
	if p.Group == "default" && p.Sort == "default" {
		delete(a.cfg.Views, a.listKey())
	} else {
		a.cfg.Views[a.listKey()] = p
	}
	_ = saveConfig(a.cfgPath, a.cfg)
}

// moveToToday moves every overdue task to today in one request, as the web's
// "Move to today" does.
func (a *app) moveToToday(tasks []*Task) {
	today := a.today()
	type undo struct {
		id   string
		prev Task
	}
	var patches []map[string]any
	var olds []undo
	for _, t := range tasks {
		if t.Completed || strings.HasPrefix(t.ID, "tmp-") {
			continue
		}
		olds = append(olds, undo{t.ID, *t})
		patches = append(patches, map[string]any{"id": t.ID, "dueDate": today})
		d := today
		t.DueDate, t.DueWeek = &d, nil
		a.pending[t.ID]++
	}
	if len(patches) == 0 {
		return
	}
	a.run(func(ctx context.Context, api backend) func() {
		failed, err := api.BulkUpdate(ctx, patches)
		return func() {
			for i, o := range olds {
				a.pending[o.id]--
				if a.pending[o.id] <= 0 {
					delete(a.pending, o.id)
				}
				if _, bad := failed[i]; err != nil || bad {
					a.replace(o.prev)
				}
			}
			if err != nil {
				a.fail("move the tasks", err)
			} else if len(failed) > 0 {
				a.toast(fmt.Sprintf("Couldn't move %d of the tasks", len(failed)))
			}
		}
	})
}

func reminderArgs(minutes int) []map[string]any {
	if minutes < 0 {
		return []map[string]any{}
	}
	return []map[string]any{{"type": "relative", "minutesBefore": minutes}}
}

func remindersOf(minutes int) []Reminder {
	if minutes < 0 {
		return nil
	}
	m := minutes
	return []Reminder{{Type: "relative", MinutesBefore: &m}}
}

// --- The editor's lists. Each change goes out at once, as on the web.

func (a *app) addChecklistItem() {
	title := strings.TrimSpace(a.ed.itemDraft)
	id := a.ed.taskID
	if title == "" || a.ed.detail == nil {
		return
	}
	a.ed.itemDraft = ""
	a.run(func(ctx context.Context, api backend) func() {
		var item ChecklistItem
		err := api.Call(ctx, "add_subtask", map[string]any{"taskId": id, "title": title}, &item)
		return func() {
			if err != nil {
				a.fail("add the item", err)
				return
			}
			if a.ed.taskID == id && a.ed.detail != nil {
				a.ed.detail.Subtasks = append(a.ed.detail.Subtasks, item)
			}
			if t := a.task(id); t != nil {
				t.SubtaskAll++
			}
		}
	})
}

func (a *app) toggleChecklistItem(itemID string, done bool) {
	id := a.ed.taskID
	if a.ed.detail != nil {
		for i := range a.ed.detail.Subtasks {
			if a.ed.detail.Subtasks[i].ID == itemID {
				a.ed.detail.Subtasks[i].Completed = done
			}
		}
	}
	if t := a.task(id); t != nil {
		if done {
			t.SubtaskDone++
		} else {
			t.SubtaskDone--
		}
	}
	a.run(func(ctx context.Context, api backend) func() {
		err := api.Call(ctx, "complete_subtask", map[string]any{"id": itemID, "completed": done}, nil)
		return func() {
			if err == nil {
				return
			}
			a.fail("tick the item", err)
			if a.ed.detail != nil {
				for i := range a.ed.detail.Subtasks {
					if a.ed.detail.Subtasks[i].ID == itemID {
						a.ed.detail.Subtasks[i].Completed = !done
					}
				}
			}
		}
	})
}

func (a *app) addLink() {
	url := strings.TrimSpace(a.ed.linkDraft)
	id := a.ed.taskID
	if url == "" {
		return
	}
	a.ed.linkDraft = ""
	a.run(func(ctx context.Context, api backend) func() {
		var l Link
		err := api.Call(ctx, "add_task_link", map[string]any{"taskId": id, "url": url}, &l)
		return func() {
			if err != nil {
				a.fail("add the link", err)
				return
			}
			if t := a.task(id); t != nil {
				t.Links = append(t.Links, l)
			}
		}
	})
}

func (a *app) deleteLink(linkID string) {
	id := a.ed.taskID
	t := a.task(id)
	if t == nil {
		return
	}
	before := slices.Clone(t.Links)
	t.Links = slices.DeleteFunc(t.Links, func(l Link) bool { return l.ID == linkID })
	a.run(func(ctx context.Context, api backend) func() {
		err := api.Call(ctx, "delete_task_link", map[string]any{"id": linkID}, nil)
		return func() {
			if err != nil {
				if t := a.task(id); t != nil {
					t.Links = before
				}
				a.fail("remove the link", err)
			}
		}
	})
}

// relate adds or removes a blocker ("blocker") or a related task ("related").
func (a *app) relate(kind, otherID string, add bool) {
	id := a.ed.taskID
	tool, key := "add_dependency", "blockedById"
	if kind == "related" {
		tool, key = "add_related", "relatedId"
	}
	if !add {
		tool = "remove_" + strings.TrimPrefix(tool, "add_")
	}
	change := func(t *Task) {
		list := &t.BlockedBy
		if kind == "related" {
			list = &t.Related
		}
		*list = slices.DeleteFunc(*list, func(s string) bool { return s == otherID })
		if add {
			*list = append(*list, otherID)
		}
	}
	a.ed.pickOpen = ""
	a.write(id, "change the task's links", change, func(ctx context.Context, api backend) (Task, error) {
		var t Task
		err := api.Call(ctx, tool, map[string]any{"taskId": id, key: otherID}, &t)
		return t, err
	})
	if kind == "related" {
		// A related link is two-way: the other task names this one too.
		if o := a.task(otherID); o != nil {
			o.Related = slices.DeleteFunc(o.Related, func(s string) bool { return s == id })
			if add {
				o.Related = append(o.Related, id)
			}
		}
	}
}
