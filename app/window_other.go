//go:build !windows

package main

import (
	"os/exec"
	"runtime"
)

func appBrowsers() []string {
	if runtime.GOOS == "darwin" {
		return []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
		}
	}
	return []string{"/usr/bin/google-chrome", "/usr/bin/microsoft-edge", "/usr/bin/chromium"}
}

func openDefault(url string) error {
	if runtime.GOOS == "darwin" {
		return exec.Command("open", url).Start()
	}
	return exec.Command("xdg-open", url).Start()
}

func showError(string) {}
