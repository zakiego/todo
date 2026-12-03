package main

// What each list shows and how it groups, as the web's screens do
// (src/lib/task-group.ts, src/lib/screen-filters.ts, src/components/TaskList.tsx).

import (
	"fmt"
	"slices"
	"strings"

	"github.com/egoist/mygo/ui"
)

const (
	viewToday    = "today"
	viewUpcoming = "upcoming"
	viewInbox    = "inbox"
	viewAll      = "all"
	projectView  = "p:"
)

// row is one line of a list.
type row struct {
	task     *Task
	depth    int
	last     bool // the last sibling at its depth, where the guide line stops
	parent   *Task
	kids     int  // children shown under it
	showDate bool // the row names its date (Overdue, Later)
}

// group is a section of a list: its heading and its rows.
type group struct {
	key   string
	label string
	meta  string
	alert bool
	count int
	rows  []row
	// dot is a project's, tag's or priority's own color; a date group has none.
	dot    ui.Color
	hasDot bool
	// action is "move-today" on Today's Overdue section.
	action string
}

const maxIndent = 3

// projectRow is a project in sidebar order with its depth.
type projectRow struct {
	project *Project
	depth   int
	kids    int
}

// projectRows walks the projects as a tree, in position order. A project
// whose parent is gone shows at the top level, as on the web.
func (a *app) projectRows() []projectRow {
	byParent := map[string][]*Project{}
	for i := range a.projects {
		p := &a.projects[i]
		if p.Archived {
			continue
		}
		parent := str(p.ParentID)
		if parent != "" && a.project(parent) == nil {
			parent = ""
		}
		byParent[parent] = append(byParent[parent], p)
	}
	var out []projectRow
	seen := map[string]bool{}
	var walk func(parent string, depth int)
	walk = func(parent string, depth int) {
		kids := byParent[parent]
		slices.SortStableFunc(kids, func(x, y *Project) int { return cmpFloat(x.Position, y.Position) })
		for _, p := range kids {
			if seen[p.ID] {
				continue
			}
			seen[p.ID] = true
			out = append(out, projectRow{p, depth, len(byParent[p.ID])})
			walk(p.ID, depth+1)
		}
	}
	walk("", 0)
	return out
}

// visibleProjectRows drops the rows under a folded project.
func (a *app) visibleProjectRows() []projectRow {
	var out []projectRow
	hideBelow := -1
	for _, r := range a.projectRows() {
		if hideBelow >= 0 && r.depth > hideBelow {
			continue
		}
		hideBelow = -1
		out = append(out, r)
		if a.projectClosed[r.project.ID] {
			hideBelow = r.depth
		}
	}
	return out
}

func cmpFloat(x, y float64) int {
	switch {
	case x < y:
		return -1
	case x > y:
		return 1
	}
	return 0
}

// subtree is a project and every project under it.
func (a *app) subtree(id string) map[string]bool {
	out := map[string]bool{id: true}
	for changed := true; changed; {
		changed = false
		for _, p := range a.projects {
			if !out[p.ID] && out[str(p.ParentID)] {
				out[p.ID], changed = true, true
			}
		}
	}
	return out
}

func (a *app) projectByID(id string) *Project { return a.project(id) }

// shown is every task a list may show: not deleted behind a toast.
func (a *app) shown() []*Task {
	out := make([]*Task, 0, len(a.tasks))
	for i := range a.tasks {
		if !a.hidden[a.tasks[i].ID] {
			out = append(out, &a.tasks[i])
		}
	}
	return out
}

// effectiveProject is a task's project: a sub-task shares its top-level
// task's, whatever its own row says.
func (a *app) effectiveProject(t *Task) string {
	seen := map[string]bool{}
	for t != nil && str(t.ParentID) != "" && !seen[t.ID] {
		seen[t.ID] = true
		parent := a.task(str(t.ParentID))
		if parent == nil {
			break
		}
		t = parent
	}
	return str(t.ProjectID)
}

// groups is what the current list shows.
func (a *app) groups() []group {
	today := a.today()
	var in []*Task
	tree := true
	match := func(*Task) bool { return true }
	switch {
	case a.list == viewToday:
		tree = false
		match = func(t *Task) bool { return onToday(*t, today) }
	case a.list == viewUpcoming:
		tree = false
		match = func(t *Task) bool { return dueFrom(*t, today) }
	case a.list == viewInbox:
		match = func(t *Task) bool { return a.effectiveProject(t) == "" }
	case strings.HasPrefix(a.list, tagView):
		tag := a.tagByID(strings.TrimPrefix(a.list, tagView))
		tree = false
		match = func(t *Task) bool {
			return tag != nil && slices.ContainsFunc(t.Tags, func(s string) bool { return strings.EqualFold(s, tag.Name) })
		}
	case strings.HasPrefix(a.list, projectView):
		ids := a.subtree(strings.TrimPrefix(a.list, projectView))
		match = func(t *Task) bool { return ids[a.effectiveProject(t)] }
	}
	for _, t := range a.shown() {
		if match(t) {
			in = append(in, t)
		}
	}
	pref := a.pref()
	slices.SortStableFunc(in, sorter(pref.Sort))

	mode := pref.Group
	if mode == "default" {
		mode = "bucket"
		if a.list == viewUpcoming {
			mode = "date"
		}
	}
	switch mode {
	case "date":
		return a.dateGroups(in, today)
	case "none":
		roots, kids := in, map[string][]*Task{}
		if tree {
			roots, kids = splitTree(in)
		}
		g := group{key: "all"}
		g.rows = a.treeRows(roots, kids, a.alwaysDate(), tree)
		g.count = len(roots)
		return []group{g}
	case "project", "priority", "tag":
		return a.keyedGroups(in, mode, tree)
	}
	roots, kids := in, map[string][]*Task{}
	if tree {
		roots, kids = splitTree(in)
	}
	byBucket := map[bucket][]*Task{}
	for _, t := range roots {
		b := bucketFor(*t, today)
		byBucket[b] = append(byBucket[b], t)
	}
	var out []group
	for _, b := range bucketOrder {
		list := byBucket[b]
		if len(list) == 0 {
			continue
		}
		g := group{key: bucketLabel[b], label: bucketLabel[b], meta: bucketMeta(b, today), alert: b == bucketOverdue}
		if b == bucketOverdue && a.list == viewToday {
			g.action = "move-today"
		}
		showDate := b == bucketOverdue || b == bucketLater || a.alwaysDate()
		g.rows = a.treeRows(list, kids, showDate, tree)
		g.count = len(list) // the web counts a section's top-level tasks
		out = append(out, g)
	}
	return out
}

// sorter is the View menu's Sort by: Smart (the agenda order), or a key with
// its default direction, in-progress first and closed last either way.
func sorter(key string) func(a, b *Task) int {
	rank := map[string]int{"high": 3, "medium": 2, "low": 1}
	return func(x, y *Task) int {
		if x.Completed != y.Completed || (x.Status == "in_progress") != (y.Status == "in_progress") {
			return compareTasks(x, y)
		}
		switch key {
		case "dueDate":
			dx, dy := dueAnchor(x), dueAnchor(y)
			if (dx == "") != (dy == "") {
				if dx == "" {
					return 1
				}
				return -1
			}
		case "priority":
			if d := rank[y.Priority] - rank[x.Priority]; d != 0 {
				return d
			}
		case "title":
			if d := strings.Compare(strings.ToLower(x.Title), strings.ToLower(y.Title)); d != 0 {
				return d
			}
		case "created":
			if x.CreatedAt != y.CreatedAt {
				if x.CreatedAt > y.CreatedAt {
					return -1
				}
				return 1
			}
		}
		return compareTasks(x, y)
	}
}

// keyedGroups groups by project (Inbox first, then the sidebar's order), by
// priority, or by tag (a task under each of its tags, then No tag).
func (a *app) keyedGroups(tasks []*Task, mode string, tree bool) []group {
	roots, kids := tasks, map[string][]*Task{}
	if tree {
		roots, kids = splitTree(tasks)
	}
	type bin struct {
		g    group
		list []*Task
	}
	var bins []*bin
	index := map[string]*bin{}
	get := func(key string, make func() group) *bin {
		if b, ok := index[key]; ok {
			return b
		}
		b := &bin{g: make()}
		index[key] = b
		bins = append(bins, b)
		return b
	}
	switch mode {
	case "project":
		get("inbox", func() group { return group{key: "inbox", label: "Inbox"} })
		for _, r := range a.projectRows() {
			p := r.project
			get(p.ID, func() group { return group{key: p.ID, label: p.Name, dot: toneOf(p.Color).dot, hasDot: true} })
		}
		for _, t := range roots {
			key := a.effectiveProject(t)
			if key == "" || index[key] == nil {
				key = "inbox"
			}
			index[key].list = append(index[key].list, t)
		}
	case "priority":
		for _, p := range []string{"high", "medium", "low", "none"} {
			color, ok := pal.priority(p)
			label := map[string]string{"high": "High", "medium": "Medium", "low": "Low", "none": "No priority"}[p]
			get(p, func() group { return group{key: p, label: label, dot: color, hasDot: ok} })
		}
		for _, t := range roots {
			p := t.Priority
			if index[p] == nil {
				p = "none"
			}
			index[p].list = append(index[p].list, t)
		}
	case "tag":
		for _, t := range roots {
			if len(t.Tags) == 0 {
				continue
			}
			for _, name := range t.Tags {
				b := get("#"+strings.ToLower(name), func() group {
					g := group{key: "#" + strings.ToLower(name), label: "#" + name}
					if tg := a.tagByName(name); tg != nil {
						g.dot, g.hasDot = toneOf(tg.Color).dot, true
					}
					return g
				})
				b.list = append(b.list, t)
			}
		}
		slices.SortStableFunc(bins, func(x, y *bin) int { return strings.Compare(x.g.label, y.g.label) })
		none := get("untagged", func() group { return group{key: "untagged", label: "No tag"} })
		for _, t := range roots {
			if len(t.Tags) == 0 {
				none.list = append(none.list, t)
			}
		}
	}
	var out []group
	for _, b := range bins {
		if len(b.list) == 0 {
			continue
		}
		b.g.rows = a.treeRows(b.list, kids, true, tree)
		b.g.count = len(b.list)
		out = append(out, b.g)
	}
	return out
}

// dateGroups groups by day, a planned week heading the days it covers, then
// Someday, as the web's "date" grouping.
func (a *app) dateGroups(tasks []*Task, today string) []group {
	type keyed struct {
		sort string
		g    group
	}
	idx := map[string]int{}
	var list []keyed
	var someday []*Task
	add := func(key, sort string, make func() group, t *Task) {
		i, ok := idx[key]
		if !ok {
			i = len(list)
			idx[key] = i
			list = append(list, keyed{sort, make()})
		}
		list[i].g.rows = append(list[i].g.rows, row{task: t, parent: a.parentOf(t)})
	}
	for _, t := range tasks {
		if d := str(t.DueDate); d != "" {
			add(d, d+":1", func() group {
				label, short := relativeDayLabel(d, today), formatDayShort(d, today)
				g := group{key: d, label: label, alert: diffDays(today, d) < 0}
				if label != short {
					g.meta = short
				}
				return g
			}, t)
		} else if w := str(t.DueWeek); w != "" {
			add("week:"+w, w+":0", func() group {
				return group{key: "week:" + w, label: relativeWeekLabel(w, today), meta: formatWeekRange(w, today),
					alert: bucketFor(Task{DueWeek: &w}, today) == bucketOverdue}
			}, t)
		} else {
			someday = append(someday, t)
		}
	}
	slices.SortStableFunc(list, func(x, y keyed) int { return strings.Compare(x.sort, y.sort) })
	var out []group
	for _, k := range list {
		k.g.count = len(k.g.rows)
		out = append(out, k.g)
	}
	if len(someday) > 0 {
		g := group{key: "none", label: "Someday"}
		for _, t := range someday {
			g.rows = append(g.rows, row{task: t, parent: a.parentOf(t)})
		}
		g.count = len(g.rows)
		out = append(out, g)
	}
	return out
}

func (a *app) parentOf(t *Task) *Task {
	if p := str(t.ParentID); p != "" {
		return a.task(p)
	}
	return nil
}

// splitTree finds the tasks whose parent is in the list, which show under it.
func splitTree(tasks []*Task) (roots []*Task, kids map[string][]*Task) {
	in := map[string]bool{}
	for _, t := range tasks {
		in[t.ID] = true
	}
	kids = map[string][]*Task{}
	for _, t := range tasks {
		if p := str(t.ParentID); p != "" && in[p] && p != t.ID {
			kids[p] = append(kids[p], t)
		} else {
			roots = append(roots, t)
		}
	}
	return roots, kids
}

// treeRows lists tasks with their children under them, folded children
// left out.
func (a *app) treeRows(list []*Task, kids map[string][]*Task, showDate, tree bool) []row {
	var out []row
	seen := map[string]bool{}
	var walk func(list []*Task, depth int)
	walk = func(list []*Task, depth int) {
		for i, t := range list {
			if seen[t.ID] {
				continue
			}
			seen[t.ID] = true
			r := row{task: t, depth: min(depth, maxIndent), last: i == len(list)-1, kids: len(kids[t.ID]), showDate: showDate && depth == 0}
			if !tree || depth > maxIndent-1 {
				r.parent = a.parentOf(t)
			}
			out = append(out, r)
			if !a.childrenClosed[t.ID] {
				walk(kids[t.ID], depth+1)
			}
		}
	}
	walk(list, 0)
	return out
}

// projectCounts are the sidebar's badges: open tasks in each project and the
// projects under it.
func (a *app) projectCounts() map[string]int {
	own := map[string]int{}
	for _, t := range a.shown() {
		if !t.Completed {
			own[a.effectiveProject(t)]++
		}
	}
	out := map[string]int{}
	for _, p := range a.projects {
		n := 0
		for id := range a.subtree(p.ID) {
			n += own[id]
		}
		out[p.ID] = n
	}
	return out
}

// dueTodayCount is how many open tasks are due by today.
func (a *app) dueTodayCount() int {
	n, day := 0, a.today()
	for _, t := range a.shown() {
		if !t.Completed && dueByToday(*t, day) {
			n++
		}
	}
	return n
}

// header is the current list's title and the line above it.
func (a *app) header() (title, subtitle string) {
	switch a.list {
	case viewToday:
		return "Today", formatDayFull(a.today())
	case viewUpcoming:
		return "Upcoming", "What's coming up"
	case viewInbox:
		return "Inbox", "Not in a project yet"
	case viewAll:
		return "All tasks", "Everything open"
	}
	if t := a.tagByID(strings.TrimPrefix(a.list, tagView)); t != nil {
		scope := "Universal"
		if p := a.project(str(t.ProjectID)); p != nil {
			scope = p.Name
		}
		return "#" + t.Name, fmt.Sprintf("%s · %d open", scope, a.tagCount(t.Name))
	}
	if p := a.project(strings.TrimPrefix(a.list, projectView)); p != nil {
		return p.Name, ""
	}
	return "Todo", ""
}

// subProjects are the projects right under the one shown, for its chips.
func (a *app) subProjects() []*Project {
	pid, ok := strings.CutPrefix(a.list, projectView)
	if !ok {
		return nil
	}
	var out []*Project
	for i := range a.projects {
		p := &a.projects[i]
		if str(p.ParentID) == pid && !p.Archived {
			out = append(out, p)
		}
	}
	slices.SortStableFunc(out, func(x, y *Project) int { return cmpFloat(x.Position, y.Position) })
	return out
}

func (a *app) tagByName(name string) *Tag {
	for i := range a.tags {
		if strings.EqualFold(a.tags[i].Name, name) {
			return &a.tags[i]
		}
	}
	return nil
}

// alwaysDate is true on the lists whose rows always name their date, as the
// web's All tasks and tag pages do.
func (a *app) alwaysDate() bool {
	return a.list == viewAll || strings.HasPrefix(a.list, tagView)
}

func (a *app) tagByID(id string) *Tag {
	for i := range a.tags {
		if a.tags[i].ID == id {
			return &a.tags[i]
		}
	}
	return nil
}
