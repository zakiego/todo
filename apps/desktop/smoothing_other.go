//go:build !darwin

package main

// Font smoothing is a macOS setting; elsewhere text already draws as a browser
// draws it.
func webTextRendering() {}

// pageGutter is the room a classic scroll bar keeps beside the page, as the
// web app's scrollbar-gutter: stable does on Windows and Linux.
var pageGutter float32 = 15
