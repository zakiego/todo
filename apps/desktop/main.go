// Todo for the desktop: a native window onto a Todo server, drawn by MyGo,
// talking to the server's MCP endpoint with a personal token.
package main

import (
	"log"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func main() {
	a := newApp(configPath())
	mygo.App.WhenReady(func() {
		var win *mygo.Window
		onMain := func(fn func()) func(*mygo.MenuItem, *mygo.Window) {
			return func(*mygo.MenuItem, *mygo.Window) {
				if win != nil {
					win.Update(fn)
				}
			}
		}
		mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
			{Role: mygo.RoleAppMenu},
			{Label: "File", Submenu: []*mygo.MenuItem{
				{Label: "New Task", Accelerator: "CmdOrCtrl+N", Click: onMain(func() { a.newTask = true })},
				mygo.Separator(),
				{Role: mygo.RoleClose},
			}},
			{Role: mygo.RoleEditMenu},
			{Label: "View", Submenu: []*mygo.MenuItem{
				{Label: "Inbox", Accelerator: "CmdOrCtrl+1", Click: onMain(func() { a.show(viewInbox) })},
				{Label: "Today", Accelerator: "CmdOrCtrl+2", Click: onMain(func() { a.show(viewToday) })},
				{Label: "Upcoming", Accelerator: "CmdOrCtrl+3", Click: onMain(func() { a.show(viewUpcoming) })},
				{Label: "All tasks", Accelerator: "CmdOrCtrl+4", Click: onMain(func() { a.show(viewAll) })},
				{Label: "Search", Accelerator: "CmdOrCtrl+K", Click: onMain(func() { a.searchOpen, a.query = true, "" })},
				mygo.Separator(),
				{Label: "Refresh", Accelerator: "CmdOrCtrl+R", Click: onMain(a.refresh)},
				{Label: "Assistant", Accelerator: "CmdOrCtrl+J", Click: onMain(a.toggleChat)},
				mygo.Separator(),
				{Role: mygo.RoleToggleFullScreen},
			}},
			{Role: mygo.RoleWindowMenu},
		}))
		win = mygo.NewWindow(mygo.WindowOptions{
			Title:     "Todo",
			Width:     1280,
			Height:    800,
			MinWidth:  900,
			MinHeight: 560,
			StateKey:  "main",
			Content:   ui.View(a.view),
		})
		a.post = win.Update
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
