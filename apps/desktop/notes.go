package main

// Notebook and Mindmaps, as the web's src/screens/{Notebook,Mindmap}.tsx: a
// list of each, a notebook's page as rich text over its markdown, and a map
// laid out both sides of its title (src/lib/mindmap-layout.ts).

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// updatedLabel is a list row's time: the clock today, else the date.
func (a *app) updatedLabel(ms int64) string {
	t := time.UnixMilli(ms)
	if t.Format(isoDate) == a.today() {
		return t.Format("15:04")
	}
	return formatDayShort(t.Format(isoDate), a.today())
}

// listCard is the list of notebooks or maps: a title, a preview, a time.
func (a *app) listCard(c *ui.Context, items []listItem) {
	card(c).Children(func() {
		for i, it := range items {
			b := ui.ButtonBase(c.Key(it.id)).Label(it.title).PaddingX(16).PaddingY(14).Gap(12).AlignItems(ui.Center).Cursor(ui.CursorPointer)
			if i > 0 {
				b.BorderWidth(1, 0, 0, 0).BorderColor(pal.border)
			}
			if b.Hovered() {
				b.Background(tint(pal.accent, 0.6))
			}
			b.Children(func() {
				ui.Column(c).Grow(1).MinWidth(0).Children(func() {
					ui.Text(c, it.title).FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).FontWeight(600).SingleLine()
					if it.preview != "" {
						ui.Text(c, it.preview).FontSize(12).Top(cssBaseline(12, 16.0/12)).LineHeight(16.0 / 12).TextColor(pal.mutedForeground).SingleLine().MarginTop(2)
					}
				})
				mono(c, a.updatedLabel(it.updated), 12).TextColor(pal.mutedForeground)
			})
			b.OnClick(it.open)
		}
	})
}

type listItem struct {
	id, title, preview string
	updated            int64
	open               func()
}

func ghostAdd(c *ui.Context, label string, onClick func()) {
	b := ui.ButtonBase(c.Key(label)).Label(label).Height(32).PaddingX(10).Gap(6).AlignItems(ui.Center).Radius(8).Cursor(ui.CursorPointer)
	if b.Hovered() {
		b.Background(pal.accent)
	}
	b.Children(func() {
		ui.Icon(c, icon("plus")).Size(16, 16)
		ui.Text(c, label).FontSize(13).Top(cssBaseline(13, 1.5)).LineHeight(1.5).FontWeight(500)
	})
	b.OnClick(onClick)
}

// --- Notebook

func (a *app) notebooksScreen(c *ui.Context) {
	ns := a.x.notebooks
	screenHeader(c, "Notebook", plural(len(ns), "notebook", "notebooks"), nil, func() { ghostAdd(c, "New", a.newNotebook) })
	if len(ns) == 0 {
		emptyBlock(c, "No notebooks yet", "A notebook is a page of notes. Nothing in it makes a task.")
		return
	}
	var items []listItem
	for _, n := range ns {
		title := n.Title
		if title == "" {
			title = "Untitled"
		}
		items = append(items, listItem{n.ID, title, n.Preview, n.UpdatedAt, func() { a.openNotebook(n.ID) }})
	}
	a.listCard(c, items)
}

func (a *app) notebookScreen(c *ui.Context) {
	p := a.x.page
	if p == nil {
		a.openNotebook(strings.TrimPrefix(a.list, notebookView))
		p = a.x.page
	}
	a.saveNotebook(false)
	if p.dirty {
		c.After(time.Second)
	}
	order := slices.Clone(a.x.notebooks)
	slices.SortStableFunc(order, func(x, y Notebook) int {
		if x.CreatedAt != y.CreatedAt {
			return int(x.CreatedAt - y.CreatedAt)
		}
		return strings.Compare(x.ID, y.ID)
	})
	idx := slices.IndexFunc(order, func(n Notebook) bool { return n.ID == p.id })
	sub := "Notebooks"
	if idx >= 0 {
		sub = fmt.Sprintf("Notebooks · %d of %d", idx+1, len(order))
	}
	ui.Row(c).MarginBottom(24).AlignItems(ui.End).Gap(16).Children(func() {
		ui.Column(c).Grow(1).MinWidth(0).Children(func() {
			lb := ui.ButtonBase(c.Key("sub")).Label("All notebooks").Justify(ui.Start).Cursor(ui.CursorPointer)
			lb.Children(func() { mono(c, sub, 13).FontWeight(500).TextColor(pal.mutedForeground) })
			lb.OnClick(func() { a.saveNotebook(true); a.show(viewNotebooks) })
			if ui.TextInputBase(c.Key("title"), &p.title).Label("Notebook title").Placeholder("Untitled").FontSize(30).FontWeight(800).
				LetterSpacing(-0.75).PlaceholderColor(tint(pal.mutedForeground, 0.6)).MarginTop(2).Changed() {
				p.dirty, p.edited = true, a.now()
			}
		})
		ui.Row(c).Gap(4).AlignItems(ui.Center).Children(func() {
			turn := func(name, label string, to int) {
				b := iconButton(c, name, label, 32, nil).Disabled(to < 0 || to >= len(order))
				b.OnClick(func() {
					a.saveNotebook(true)
					a.openNotebook(order[to].ID)
				})
			}
			turn("chevron-left", "Previous notebook", idx-1)
			turn("chevron-right", "Next notebook", idx+1)
			more := iconButton(c, "ellipsis", "More", 32, nil)
			more.PopoverMenuButton(func(m *ui.Menu) {
				if m.Item("New").Chosen() {
					a.saveNotebook(true)
					a.newNotebook()
				}
				if m.Item("Open in browser").Chosen() {
					c.Services().OpenURL(a.webURL("/notebook/" + p.id))
				}
				m.Separator()
				if m.Item("Delete").Danger().Chosen() {
					a.deleteNotebook(p.id)
				}
			})
		})
	})
	if !p.loaded {
		ui.Text(c, "Loading…").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0 / 14).TextColor(pal.mutedForeground)
		return
	}
	if a.x.md == nil || a.x.docFor != p.id {
		a.x.md, a.x.docFor = newMDEditor(p.text), p.id
	}
	if a.x.md.view(c, "page:"+p.id, "Write something…", 14) {
		p.text, p.dirty, p.edited = a.x.md.text(), true, a.now()
	}
}

// --- Mindmaps

func (a *app) mindmapsScreen(c *ui.Context) {
	ms := a.x.mindmaps
	screenHeader(c, "Mindmaps", plural(len(ms), "map", "maps"), nil, func() { ghostAdd(c, "New", a.newMindmap) })
	if len(ms) == 0 {
		emptyBlock(c, "No maps yet", "A map is an idea in the centre and the ideas around it.")
		return
	}
	var items []listItem
	for _, m := range ms {
		title := m.Title
		if title == "" {
			title = "Untitled map"
		}
		items = append(items, listItem{m.ID, title, m.Preview, m.UpdatedAt, func() { a.openMindmap(m.ID) }})
	}
	a.listCard(c, items)
}

// placed is an idea where the layout put it: its centre, size, side and
// branch.
type placed struct {
	node         *mapNode
	id, text     string
	x, y, w, h   float32
	side, depth  int
	branch       int
	parent       *placed
	childrenOpen bool
}

const (
	mapHGap      = 56
	mapVGap      = 10
	mapBranchGap = 22
)

var branchKeys = []string{"blue", "rose", "emerald", "amber", "violet", "cyan", "orange", "lime"}

// nodeSize measures an idea as the web draws it at each depth.
func nodeSize(text string, depth int) (float32, float32) {
	size, padX, padY, minW := float32(13), float32(10), float32(4), float32(48)
	weight := 400
	switch depth {
	case 0:
		size, padX, padY, weight = 15, 16, 10, 600
	case 1:
		size, padX, padY, weight = 14, 12, 6, 500
	}
	if text == "" {
		text = "Idea"
	}
	w, h := ui.ShapeText(text, ui.Font{Size: size, Family: fontSans, Weight: weight}, 240-2*padX).Size()
	bw := float32(0)
	if depth == 1 {
		bw = 2
	} else if depth > 1 {
		bw = 1
	}
	return max(minW, w+2*padX+2*bw), float32(math.Ceil(float64(h*1.375/1.2))) + 2*padY + 2*bw
}

// layoutMap places every idea, as the web's layoutMindmap: the first ideas
// go right until they hold about half the leaves, the rest left.
func layoutMap(m *Mindmap) []*placed {
	title := m.Title
	if title == "" {
		title = "Untitled map"
	}
	rw, rh := nodeSize(title, 0)
	root := &placed{id: "root", text: m.Title, w: rw, h: rh, branch: -1, childrenOpen: true}
	out := []*placed{root}
	heights := map[*mapNode]float32{}
	var height func(n *mapNode, depth int) float32
	height = func(n *mapNode, depth int) float32 {
		_, h := nodeSize(n.Text, depth)
		if !n.Collapsed && len(n.Children) > 0 {
			kids := float32(mapVGap * (len(n.Children) - 1))
			for _, k := range n.Children {
				kids += height(k, depth+1)
			}
			h = max(h, kids)
		}
		heights[n] = h
		return h
	}
	var place func(n *mapNode, side int, edge, y float32, depth, branch int, parent *placed)
	place = func(n *mapNode, side int, edge, y float32, depth, branch int, parent *placed) {
		w, h := nodeSize(n.Text, depth)
		p := &placed{node: n, id: n.ID, text: n.Text, x: edge + float32(side)*w/2, y: y, w: w, h: h, side: side,
			depth: depth, branch: branch, parent: parent, childrenOpen: !n.Collapsed}
		out = append(out, p)
		if n.Collapsed || len(n.Children) == 0 {
			return
		}
		total := float32(mapVGap * (len(n.Children) - 1))
		for _, k := range n.Children {
			total += heights[k]
		}
		top := y - total/2
		for _, k := range n.Children {
			place(k, side, edge+float32(side)*(w+mapHGap), top+heights[k]/2, depth+1, branch, p)
			top += heights[k] + mapVGap
		}
	}
	leaves := func(n *mapNode) int {
		var f func(n *mapNode) int
		f = func(n *mapNode) int {
			if n.Collapsed || len(n.Children) == 0 {
				return 1
			}
			s := 0
			for _, k := range n.Children {
				s += f(k)
			}
			return s
		}
		return f(n)
	}
	cut := len(m.Nodes)
	if cut >= 2 {
		total := 0
		for _, n := range m.Nodes {
			total += leaves(n)
		}
		sum := 0
		cut = len(m.Nodes) - 1
		for i, n := range m.Nodes {
			sum += leaves(n)
			if float64(sum) >= float64(total)/2 {
				cut = min(i+1, len(m.Nodes)-1)
				break
			}
		}
	}
	type entry struct {
		n      *mapNode
		branch int
	}
	var right, left []entry
	for i, n := range m.Nodes {
		if i < cut {
			right = append(right, entry{n, i})
		} else {
			left = append([]entry{{n, i}}, left...)
		}
	}
	for _, side := range []int{1, -1} {
		list := right
		if side < 0 {
			list = left
		}
		if len(list) == 0 {
			continue
		}
		total := float32(mapBranchGap * (len(list) - 1))
		for _, e := range list {
			total += height(e.n, 1)
		}
		top := -total / 2
		for _, e := range list {
			h := heights[e.n]
			place(e.n, side, float32(side)*root.w/2+float32(side)*mapHGap, top+h/2, 1, e.branch, root)
			top += h + mapBranchGap
		}
	}
	return out
}

func (a *app) mindmapScreen(c *ui.Context) {
	x := &a.x
	m := x.mapDoc
	if m == nil && x.mapFor != a.list {
		x.mapFor = a.list
		a.openMindmap(strings.TrimPrefix(a.list, mindmapView))
	}
	a.saveMindmap(false)
	if x.mapDirty {
		c.After(time.Second)
	}
	title, n := "Mindmap", 0
	if m != nil {
		title, n = m.Title, countNodes(m.Nodes)
		if title == "" {
			title = "Untitled map"
		}
	}
	ui.Row(c).MarginBottom(16).AlignItems(ui.End).Gap(16).Children(func() {
		ui.Column(c).Grow(1).MinWidth(0).Children(func() {
			lb := ui.ButtonBase(c.Key("sub")).Label("All maps").Justify(ui.Start).Cursor(ui.CursorPointer)
			lb.Children(func() {
				mono(c, "Mindmaps · "+plural(n, "idea", "ideas"), 13).FontWeight(500).TextColor(pal.mutedForeground)
			})
			lb.OnClick(func() { a.saveMindmap(true); a.show(viewMindmaps) })
			ui.Text(c, title).FontSize(30).Top(cssBaseline(30, 1.25)).FontWeight(800).LetterSpacing(-0.75).LineHeight(1.25).MarginTop(2).SingleLine()
		})
		more := iconButton(c, "ellipsis", "More", 32, nil)
		more.PopoverMenuButton(func(mm *ui.Menu) {
			if mm.Item("New").Chosen() {
				a.saveMindmap(true)
				a.newMindmap()
			}
			if m != nil && mm.Item("Open in browser").Chosen() {
				c.Services().OpenURL(a.webURL("/mindmap/" + m.ID))
			}
			if m != nil {
				mm.Separator()
				if mm.Item("Delete").Danger().Chosen() {
					a.deleteMindmap(m.ID)
				}
			}
		})
	})
	canvas := ui.Box(c.Key("canvas")).Grow(1).MinHeight(400).Radius(18).Border(1, pal.border).Background(pal.card).Clip().Focusable().Label("Map")
	zoom := x.mapZoom
	if zoom == 0 {
		zoom = 1
	}
	var nodes []*placed
	if m != nil {
		nodes = layoutMap(m)
		minX, maxX, minY, maxY := float32(math.Inf(1)), float32(math.Inf(-1)), float32(math.Inf(1)), float32(math.Inf(-1))
		for _, n := range nodes {
			minX, maxX = min(minX, n.x-n.w/2), max(maxX, n.x+n.w/2)
			minY, maxY = min(minY, n.y-n.h/2), max(maxY, n.y+n.h/2)
		}
		offX, offY := -(minX+maxX)/2, -(minY+maxY)/2
		for _, n := range nodes {
			n.x, n.y = n.x+offX, n.y+offY
		}
	}
	canvas.Draw(func(p *ui.Painter, r ui.Rect) {
		grid := 22 * zoom
		for gy := r.Y + float32(math.Mod(float64(r.H/2), float64(grid))); gy < r.Y+r.H; gy += grid {
			for gx := r.X + float32(math.Mod(float64(r.W/2), float64(grid))); gx < r.X+r.W; gx += grid {
				p.Fill(ui.Rect{X: gx - 1, Y: gy - 1, W: 2, H: 2}, pal.border, 1)
			}
		}
		cx, cy := r.X+r.W/2, r.Y+r.H/2
		for _, n := range nodes {
			if n.parent == nil {
				continue
			}
			par := n.parent
			side := float32(n.side)
			x1, y1 := cx+(par.x+side*par.w/2)*zoom, cy+par.y*zoom
			x2, y2 := cx+(n.x-side*n.w/2)*zoom, cy+n.y*zoom
			mid := (x1 + x2) / 2
			var path ui.Path
			path.MoveTo(x1, y1)
			path.CubeTo(mid, y1, mid, y2, x2, y2)
			w := float32(1.75)
			if n.depth == 1 {
				w = 2.5
			}
			p.StrokePath(&path, w*zoom, toneOf(branchKeys[n.branch%len(branchKeys)]).dot)
		}
	})
	canvas.Children(func() {
		for _, n := range nodes {
			a.mapNodeView(c, n, zoom)
		}
		// Zoom: − fit +
		ui.Row(c).Absolute().Top(8).Right(8).Gap(4).Padding(4).Radius(999).Border(1, pal.border).Background(pal.card).
			Shadow(0, 1, 2, 0, ui.RGBA(0, 0, 0, 0.05)).Children(func() {
			iconButton(c, "minus", "Zoom out", 32, func() { x.mapZoom = max(0.4, zoom-0.1) }).Radius(16).TextColor(pal.foreground)
			iconButton(c, "maximize", "Fit", 32, func() { x.mapZoom = 1 }).Radius(16).TextColor(pal.foreground)
			iconButton(c, "plus", "Zoom in", 32, func() { x.mapZoom = min(2, zoom+0.1) }).Radius(16).TextColor(pal.foreground)
		})
		if m == nil {
			ui.Text(c, "Loading…").FontSize(14).Top(cssBaseline(14, 20.0/14)).LineHeight(20.0/14).TextColor(pal.mutedForeground).Attach(ui.AnchorCenter, ui.AnchorCenter)
		}
	})
	if m == nil || x.mapEdit != "" {
		return
	}
	// The web's keys: Tab a subtopic, Enter a topic, F2 or Space edit,
	// Delete remove.
	if c.Shortcut(0, ui.KeyTab) {
		a.addIdea(true)
	}
	if c.Shortcut(0, ui.KeyEnter) {
		a.addIdea(x.mapSel == "root")
	}
	if c.Shortcut(0, ui.KeyF2) || c.Shortcut(0, ui.KeySpace) {
		a.editIdea(x.mapSel)
	}
	if c.Shortcut(0, ui.KeyBackspace) || c.Shortcut(0, ui.KeyDelete) {
		a.removeIdea()
	}
}

func (a *app) editIdea(id string) {
	x := &a.x
	if x.mapDoc == nil {
		return
	}
	x.mapEdit = id
	if id == "root" {
		x.mapText = x.mapDoc.Title
	} else if n, _, _ := findNode(&x.mapDoc.Nodes, id); n != nil {
		x.mapText = n.Text
	}
}

func (a *app) mapNodeView(c *ui.Context, n *placed, zoom float32) {
	x := &a.x
	color := pal.foreground
	if n.branch >= 0 {
		color = toneOf(branchKeys[n.branch%len(branchKeys)]).dot
	}
	b := ui.ButtonBase(c.Key(n.id)).Label(n.text).Absolute().LeftPercent(50).TopPercent(50).
		Translate((n.x-n.w/2)*zoom, (n.y-n.h/2)*zoom).Size(n.w*zoom, n.h*zoom).Center().Cursor(ui.CursorPointer)
	size := float32(13)
	weight := 400
	switch n.depth {
	case 0:
		b.Radius(18 * zoom).Background(pal.foreground).TextColor(pal.background)
		size, weight = 15, 600
	case 1:
		b.Radius(16*zoom).Border(2*zoom, color).Background(pal.card)
		size, weight = 14, 500
	default:
		b.Radius(8*zoom).Border(zoom, pal.border).Background(pal.card)
	}
	if x.mapSel == n.id {
		b.Shadow(0, 0, 0, 2, pal.card).Shadow(0, 0, 0, 4, pal.brand)
	}
	b.OnClick(func() {
		if x.mapEdit != "" && x.mapEdit != n.id {
			a.commitIdea()
		}
		if x.mapSel == n.id && x.mapEdit == "" {
			a.editIdea(n.id)
			return
		}
		x.mapSel = n.id
	})
	b.Children(func() {
		if x.mapEdit == n.id {
			in := ui.TextInputBase(c.Key("edit"), &x.mapText).Label("Idea").FontSize(size * zoom).FontWeight(weight).
				TextAlign(ui.Center).AutoFocus().Grow(1).PaddingX(6 * zoom)
			if n.depth == 0 {
				in.TextColor(pal.background)
			}
			if in.Submitted() || in.FocusLeft() {
				a.commitIdea()
			}
			if c.Shortcut(0, ui.KeyEscape) {
				x.mapEdit = ""
			}
			return
		}
		text := n.text
		muted := false
		if text == "" {
			text, muted = "Idea", true
			if n.depth == 0 {
				text = "Untitled map"
			}
		}
		t := ui.Text(c, text).FontSize(size * zoom).FontWeight(weight).TextAlign(ui.Center).MaxLines(3)
		if muted {
			t.TextColor(tint(pal.mutedForeground, 0.7))
		}
	})
}
