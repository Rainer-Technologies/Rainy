//go:build linux || windows

package main

import (
	"fmt"

	"tinygo.org/x/bluetooth"
)

func parseBLEAddress(raw string) (bluetooth.Address, error) {
	mac, err := bluetooth.ParseMAC(raw)
	if err != nil {
		return bluetooth.Address{}, fmt.Errorf("invalid Bluetooth MAC address %q: %w", raw, err)
	}
	return bluetooth.Address{
		MACAddress: bluetooth.MACAddress{MAC: mac},
	}, nil
}
