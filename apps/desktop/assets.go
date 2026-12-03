package main

// The web app's fonts (Inter and JetBrains Mono, from @fontsource-variable,
// OFL-1.1) and its Lucide icons, embedded so the desktop app draws the same.
// fonts/ holds the latin subsets converted from the web's woff2 files; icons/
// holds the Lucide SVGs the web imports from lucide-react.

import (
	"embed"
	"log"

	"github.com/egoist/mygo/ui"
)

const (
	fontSans = "Inter"
	fontMono = "JetBrains Mono"
)

//go:embed fonts/Inter.ttf
var interTTF []byte

//go:embed fonts/JetBrainsMono.ttf
var monoTTF []byte

//go:embed icons/*.svg
var iconFiles embed.FS

func init() {
	// Before anything sets up text: the engine reads the smoothing setting once.
	webTextRendering()
	if err := ui.RegisterFont(interTTF, fontSans); err != nil {
		log.Printf("couldn't load Inter: %v", err)
	}
	if err := ui.RegisterFont(monoTTF, fontMono); err != nil {
		log.Printf("couldn't load JetBrains Mono: %v", err)
	}
}

var icons = map[string]*ui.SVG{}

// icon returns the Lucide icon of that name, as icons/<name>.svg.
func icon(name string) *ui.SVG {
	if s, ok := icons[name]; ok {
		return s
	}
	b, err := iconFiles.ReadFile("icons/" + name + ".svg")
	if err != nil {
		panic("no icon " + name)
	}
	s := ui.MustParseSVG(b)
	icons[name] = s
	return s
}
