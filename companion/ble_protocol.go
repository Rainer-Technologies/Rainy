package main

import (
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"
)

const (
	ProtocolElkBledob     = "elk_bledob"
	ProtocolHappyLighting = "happylighting"

	ElkServiceUUID   = "0000fff0-0000-1000-8000-00805f9b34fb"
	ElkWriteCharUUID = "0000fff3-0000-1000-8000-00805f9b34fb"
)

var (
	HappyServiceUUIDs = []string{
		"0000ffd5-0000-1000-8000-00805f9b34fb",
		"0000ffe5-0000-1000-8000-00805f9b34fb",
	}
	HappyWriteCharUUIDs = []string{
		"0000ffd9-0000-1000-8000-00805f9b34fb",
		"0000ffe9-0000-1000-8000-00805f9b34fb",
	}
	elkNamePrefixes   = []string{"elk-bledob"}
	happyNamePrefixes = []string{"qhm", "triones", "ledblue", "happylighting", "happy lighting", "brglight"}

	bleMACRe  = regexp.MustCompile(`^[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}$`)
	bleUUIDRe = regexp.MustCompile(`^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$`)
)

// DiscoveredBLEDevice matches Rainy's /api/music/lightshow/hardware/ble/scan schema.
type DiscoveredBLEDevice struct {
	Address           string `json:"address"`
	Name              string `json:"name"`
	RSSI              int    `json:"rssi"`
	Supported         bool   `json:"supported"`
	SuggestedProtocol string `json:"suggested_protocol"`
}

// BLEDeviceStatus reports per-device connection health back to Rainy Settings.
type BLEDeviceStatus struct {
	State     string `json:"state"`
	LastError string `json:"last_error,omitempty"`
}

// NormalizeBLEAddress validates and normalizes a Bluetooth MAC or macOS CoreBluetooth UUID.
func NormalizeBLEAddress(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" || len(s) > 64 {
		return "", fmt.Errorf("invalid Bluetooth address")
	}
	if bleMACRe.MatchString(s) {
		return strings.ToUpper(strings.ReplaceAll(s, "-", ":")), nil
	}
	if bleUUIDRe.MatchString(s) {
		return strings.ToUpper(s), nil
	}
	return "", fmt.Errorf("Bluetooth address must be a MAC or UUID: %q", raw)
}

// ReorderRGB remaps RGB bytes for strips with swapped wire orders (grb, bgr, etc.).
func ReorderRGB(r, g, b uint8, order string) (uint8, uint8, uint8) {
	switch strings.ToLower(strings.TrimSpace(order)) {
	case "rbg":
		return r, b, g
	case "grb":
		return g, r, b
	case "gbr":
		return g, b, r
	case "brg":
		return b, r, g
	case "bgr":
		return b, g, r
	default:
		return r, g, b
	}
}

// --- ELK-BLEDOB packet builders (9-byte 7e ... ef protocol) ---

func BuildElkTimeSyncPacket(now time.Time) []byte {
	dow := int(now.Weekday())
	if dow == 0 {
		dow = 7 // ISO weekday: Mon=1..Sun=7
	}
	return []byte{
		0x7E, 0x06, 0x83,
		byte(now.Hour()),
		byte(now.Minute()),
		byte(now.Second()),
		byte(dow),
		0x00, 0xEF,
	}
}

func BuildElkPowerPacket(on bool) []byte {
	if on {
		return []byte{0x7E, 0x07, 0x04, 0xFF, 0x00, 0x01, 0x02, 0x01, 0xEF}
	}
	return []byte{0x7E, 0x07, 0x04, 0x00, 0x00, 0x00, 0x02, 0x01, 0xEF}
}

func BuildElkRGBPacket(r, g, b uint8, order string) []byte {
	c0, c1, c2 := ReorderRGB(r, g, b, order)
	return []byte{0x7E, 0x07, 0x05, 0x03, c0, c1, c2, 0x10, 0xEF}
}

func BuildElkBrightnessPacket(pct int) []byte {
	if pct < 0 {
		pct = 0
	}
	if pct > 100 {
		pct = 100
	}
	return []byte{0x7E, 0x04, 0x01, byte(pct), 0x01, 0xFF, 0x02, 0x01, 0xEF}
}

// --- HappyLighting / QHM / Triones packet builders ---

func BuildHappyPowerPacket(on bool) []byte {
	if on {
		return []byte{0xCC, 0x23, 0x33}
	}
	return []byte{0xCC, 0x24, 0x33}
}

func BuildHappyRGBPacket(r, g, b uint8, order string) []byte {
	c0, c1, c2 := ReorderRGB(r, g, b, order)
	return []byte{0x56, c0, c1, c2, 0x00, 0xF0, 0xAA}
}

func BuildHappyModePacket(modeID, speed uint8) []byte {
	if speed == 0 {
		speed = 1
	}
	return []byte{0xBB, modeID, speed, 0x44}
}

// --- Protocol dispatch ---

func ProtocolUsesHWBrightness(proto string) bool {
	return strings.ToLower(strings.TrimSpace(proto)) == ProtocolElkBledob
}

func BuildPowerPacket(proto string, on bool) []byte {
	if strings.ToLower(strings.TrimSpace(proto)) == ProtocolHappyLighting {
		return BuildHappyPowerPacket(on)
	}
	return BuildElkPowerPacket(on)
}

func BuildRGBPacket(proto string, r, g, b uint8, order string) []byte {
	if strings.ToLower(strings.TrimSpace(proto)) == ProtocolHappyLighting {
		return BuildHappyRGBPacket(r, g, b, order)
	}
	return BuildElkRGBPacket(r, g, b, order)
}

// DetectBLEProtocol inspects an advertisement's name and service UUIDs.
func DetectBLEProtocol(name string, serviceUUIDs []string) (string, bool) {
	low := strings.ToLower(strings.TrimSpace(name))
	for _, p := range elkNamePrefixes {
		if strings.HasPrefix(low, p) {
			return ProtocolElkBledob, true
		}
	}
	for _, p := range happyNamePrefixes {
		if strings.HasPrefix(low, p) {
			return ProtocolHappyLighting, true
		}
	}
	for _, raw := range serviceUUIDs {
		u := strings.ToLower(strings.TrimSpace(raw))
		if u == ElkServiceUUID || u == "fff0" || u == "0xfff0" {
			return ProtocolElkBledob, true
		}
		for _, hs := range HappyServiceUUIDs {
			if u == hs || u == "ffd5" || u == "0xffd5" || u == "ffe5" || u == "0xffe5" {
				return ProtocolHappyLighting, true
			}
		}
	}
	return "", false
}

// OKLCHToRGB converts perceptual OKLCH color coordinates to sRGB bytes for test sweeps.
func OKLCHToRGB(L, C, H float64) (uint8, uint8, uint8) {
	clamp := func(v, lo, hi float64) float64 {
		if v < lo {
			return lo
		}
		if v > hi {
			return hi
		}
		return v
	}
	oklabToLin := func(lVal, aVal, bVal float64) (float64, float64, float64) {
		l_ := lVal + 0.3963377774*aVal + 0.2158037573*bVal
		m_ := lVal - 0.1055613458*aVal - 0.0638541728*bVal
		s_ := lVal - 0.0894841775*aVal - 1.2914855480*bVal
		l := l_ * l_ * l_
		m := m_ * m_ * m_
		s := s_ * s_ * s_
		return +4.0767416621*l - 3.3077115913*m + 0.2309699292*s,
			-1.2684380046*l + 2.6097574011*m - 0.3413193965*s,
			-0.0041960863*l - 0.7034186147*m + 1.7076147010*s
	}
	inGamut := func(r, g, b float64) bool {
		return r >= -1e-6 && r <= 1+1e-6 && g >= -1e-6 && g <= 1+1e-6 && b >= -1e-6 && b <= 1+1e-6
	}
	linToSRGB := func(c float64) uint8 {
		c = clamp(c, 0, 1)
		var v float64
		if c <= 0.0031308 {
			v = 12.92 * c
		} else {
			v = 1.055*math.Pow(c, 1.0/2.4) - 0.055
		}
		return uint8(math.Round(clamp(v, 0, 1) * 255))
	}

	L = clamp(L, 0, 1)
	if C < 0 {
		C = 0
	}
	rad := math.Mod(math.Mod(H, 360)+360, 360) * math.Pi / 180.0
	ch, sh := math.Cos(rad), math.Sin(rad)
	r, g, b := oklabToLin(L, C*ch, C*sh)
	if !inGamut(r, g, b) {
		lo, hi := 0.0, C
		for i := 0; i < 12; i++ {
			mid := 0.5 * (lo + hi)
			mr, mg, mb := oklabToLin(L, mid*ch, mid*sh)
			if inGamut(mr, mg, mb) {
				lo = mid
			} else {
				hi = mid
			}
		}
		r, g, b = oklabToLin(L, lo*ch, lo*sh)
	}
	return linToSRGB(r), linToSRGB(g), linToSRGB(b)
}
