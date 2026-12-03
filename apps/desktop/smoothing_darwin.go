package main

// The web app sets -webkit-font-smoothing: antialiased on <body>, so on macOS
// browsers draw its text without Core Text's font smoothing: thinner than a
// native app's. MyGo smooths text unless AppleFontSmoothing is 0, which it
// reads from NSUserDefaults, so the app registers 0 for itself before any
// text is set up. registerDefaults: lives in memory only: nothing is written,
// and a value the user sets for the app still wins.

import (
	"unsafe"

	"github.com/ebitengine/purego/objc"
)

func cstr(s string) unsafe.Pointer {
	b := append([]byte(s), 0)
	return unsafe.Pointer(&b[0])
}

func webTextRendering() {
	str := objc.ID(objc.GetClass("NSString")).Send(objc.RegisterName("stringWithUTF8String:"), cstr("AppleFontSmoothing"))
	zero := objc.ID(objc.GetClass("NSNumber")).Send(objc.RegisterName("numberWithInt:"), int32(0))
	dict := objc.ID(objc.GetClass("NSDictionary")).Send(objc.RegisterName("dictionaryWithObject:forKey:"), zero, str)
	defaults := objc.ID(objc.GetClass("NSUserDefaults")).Send(objc.RegisterName("standardUserDefaults"))
	defaults.Send(objc.RegisterName("registerDefaults:"), dict)
}

// pageGutter is the room the web app's `html { scrollbar-gutter: stable }`
// keeps on the right of every page: a classic scroll bar's 15px when macOS
// shows scroll bars always (a mouse, or the setting), none when they overlay.
var pageGutter = func() float32 {
	style := objc.Send[int](objc.ID(objc.GetClass("NSScroller")), objc.RegisterName("preferredScrollerStyle"))
	if style == 0 { // NSScrollerStyleLegacy
		return 15
	}
	return 0
}()
