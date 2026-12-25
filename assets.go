// Package hotswap holds the game's files so the desktop app is a single .exe.
package hotswap

import "embed"

//go:embed index.html styles.css src fonts
var Files embed.FS
