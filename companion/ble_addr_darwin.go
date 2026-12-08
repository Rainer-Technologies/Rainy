//go:build darwin

package main

import (
	"fmt"

	"tinygo.org/x/bluetooth"
)

func parseBLEAddress(raw string) (bluetooth.Address, error) {
	u, err := bluetooth.ParseUUID(raw)
	if err != nil {
		return bluetooth.Address{}, fmt.Errorf("macOS requires a CoreBluetooth UUID (scan nearby to discover): %w", err)
	}
	return bluetooth.Address{UUID: u}, nil
}
