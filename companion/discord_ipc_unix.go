//go:build darwin || linux

package main

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"time"
)

// openDiscord dials Discord's Unix domain socket (discord-ipc-0..9) on macOS & Linux.
func openDiscord() (*discordIPC, error) {
	seen := map[string]bool{}
	var dirs []string
	addDir := func(d string) {
		if d == "" || seen[d] {
			return
		}
		seen[d] = true
		dirs = append(dirs, d)
	}
	for _, env := range []string{"XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"} {
		base := os.Getenv(env)
		if base == "" {
			continue
		}
		addDir(base)
		addDir(filepath.Join(base, "app", "com.discordapp.Discord"))
		addDir(filepath.Join(base, "snap.discord"))
	}
	addDir("/tmp")

	for _, dir := range dirs {
		for i := 0; i < 10; i++ {
			sock := filepath.Join(dir, fmt.Sprintf("discord-ipc-%d", i))
			conn, err := net.DialTimeout("unix", sock, 500*time.Millisecond)
			if err != nil {
				continue
			}
			d := &discordIPC{rw: conn}
			if err := d.handshake(); err != nil {
				_ = conn.Close()
				return nil, err
			}
			return d, nil
		}
	}
	return nil, errors.New("Discord desktop is not running")
}
