package main

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
)

func isClosed(err error) bool { return errors.Is(err, net.ErrClosed) }

// openWindow shows the game in a browser window without tabs or an address bar,
// using a profile of its own. Without such a browser it opens the default one.
func openWindow(url string) error {
	args := []string{
		"--app=" + url, "--window-size=1296,820", "--no-first-run", "--no-default-browser-check",
		"--autoplay-policy=no-user-gesture-required",
		// Keep the match running for the other player when a window covers this one.
		"--disable-features=CalculateNativeWinOcclusion", "--disable-background-timer-throttling",
	}
	if dir, err := os.UserCacheDir(); err == nil {
		args = append(args, "--user-data-dir="+filepath.Join(dir, "HotSwap", "window"))
	}
	for _, path := range appBrowsers() {
		if _, err := os.Stat(path); err == nil && exec.Command(path, args...).Start() == nil {
			return nil
		}
	}
	return openDefault(url)
}
