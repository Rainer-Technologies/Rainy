//go:build windows

package main

import (
	"errors"
	"fmt"
	"os"
)

// openDiscord busca el pipe discord-ipc-0..9 y hace el handshake.
func openDiscord() (*discordIPC, error) {
	for i := 0; i < 10; i++ {
		f, err := os.OpenFile(fmt.Sprintf(`\\.\pipe\discord-ipc-%d`, i), os.O_RDWR, 0)
		if err != nil {
			continue
		}
		d := &discordIPC{rw: f}
		if err := d.handshake(); err != nil {
			f.Close()
			return nil, err
		}
		return d, nil
	}
	return nil, errors.New("Discord desktop is not running")
}
