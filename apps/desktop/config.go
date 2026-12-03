package main

import (
	"encoding/json"
	"os"
	"path/filepath"
)

const defaultServer = "https://todo.zakiego.com"

// config is what the app keeps between launches: the server and the token.
type config struct {
	Server string `json:"server"`
	Token  string `json:"token"`
	// Theme is "light" or "dark" once picked in the sidebar, "" to follow
	// the system.
	Theme string `json:"theme,omitempty"`
	// Rail folds the sidebar down to its icons.
	Rail bool `json:"rail,omitempty"`
	// Simple is the Simple interface: one list of to-dos.
	Simple bool `json:"simple,omitempty"`
	// Focus holds the Focus and Timer prefs, per device as on the web.
	Focus focusPrefs `json:"focus,omitempty"`
	// The assistant panel: open or not, and who answers how.
	// FocusSeen is the finished session whose card was put away on this device.
	FocusSeen      string `json:"focusSeen,omitempty"`
	ChatOpen       bool   `json:"chatOpen,omitempty"`
	ChatModel      string `json:"chatModel,omitempty"`
	ChatEffort     string `json:"chatEffort,omitempty"`
	ChatPermission string `json:"chatPermission,omitempty"`
	// Views holds each list's Group by and Sort by, as the web keeps them
	// per screen.
	Views map[string]viewPref `json:"views,omitempty"`
}

// configPath is the file the config lives in, readable only by this user.
func configPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "Todo Desktop", "config.json")
}

func loadConfig(path string) config {
	cfg := config{Server: defaultServer}
	if path == "" {
		return cfg
	}
	if b, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(b, &cfg)
	}
	if cfg.Server == "" {
		cfg.Server = defaultServer
	}
	return cfg
}

func saveConfig(path string, cfg config) error {
	if path == "" {
		return nil
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o600)
}

// viewPref is one list's View menu: "default" (Smart) or another choice.
type viewPref struct {
	Group string `json:"group,omitempty"`
	Sort  string `json:"sort,omitempty"`
}
