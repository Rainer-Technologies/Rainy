package main

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestBLEProtocolPacketsMatchSpec(t *testing.T) {
	// ELK-BLEDOB exact byte parity with 8none1/elk-bledob
	if got := hex.EncodeToString(BuildElkPowerPacket(true)); got != "7e0704ff00010201ef" {
		t.Fatalf("elk power on = %s", got)
	}
	if got := hex.EncodeToString(BuildElkPowerPacket(false)); got != "7e07040000000201ef" {
		t.Fatalf("elk power off = %s", got)
	}
	if got := hex.EncodeToString(BuildElkRGBPacket(0xAA, 0xBB, 0xCC, "grb")); got != "7e070503bbaacc10ef" {
		t.Fatalf("elk rgb grb = %s", got)
	}
	if got := hex.EncodeToString(BuildElkBrightnessPacket(85)); got != "7e04015501ff0201ef" {
		t.Fatalf("elk brightness 85 = %s", got)
	}
	ts := time.Date(2026, 5, 23, 15, 32, 12, 0, time.UTC) // Saturday = ISO weekday 6
	if got := hex.EncodeToString(BuildElkTimeSyncPacket(ts)); got != "7e06830f200c0600ef" {
		t.Fatalf("elk time sync = %s", got)
	}

	// HappyLighting / QHM / Triones exact byte parity with MikeCoder96/HappyLighting-py
	if got := hex.EncodeToString(BuildHappyPowerPacket(true)); got != "cc2333" {
		t.Fatalf("happy power on = %s", got)
	}
	if got := hex.EncodeToString(BuildHappyPowerPacket(false)); got != "cc2433" {
		t.Fatalf("happy power off = %s", got)
	}
	if got := hex.EncodeToString(BuildHappyRGBPacket(255, 16, 128, "rgb")); got != "56ff108000f0aa" {
		t.Fatalf("happy rgb = %s", got)
	}
	if got := hex.EncodeToString(BuildHappyRGBPacket(255, 16, 128, "grb")); got != "5610ff8000f0aa" {
		t.Fatalf("happy rgb grb = %s", got)
	}
	if got := hex.EncodeToString(BuildHappyModePacket(37, 5)); got != "bb250544" {
		t.Fatalf("happy mode = %s", got)
	}

	if !ProtocolUsesHWBrightness(ProtocolElkBledob) {
		t.Fatal("ELK-BLEDOB should use hardware brightness register")
	}
	if ProtocolUsesHWBrightness(ProtocolHappyLighting) {
		t.Fatal("HappyLighting encodes brightness in RGB, no separate hardware register")
	}
}

func TestDetectBLEProtocolAndNormalizeAddress(t *testing.T) {
	if proto, ok := DetectBLEProtocol("QHM-78A1", nil); !ok || proto != ProtocolHappyLighting {
		t.Fatalf("QHM detection = (%q, %v)", proto, ok)
	}
	if proto, ok := DetectBLEProtocol("Triones-F123", nil); !ok || proto != ProtocolHappyLighting {
		t.Fatalf("Triones detection = (%q, %v)", proto, ok)
	}
	if proto, ok := DetectBLEProtocol("Unknown Strip", []string{"0000ffd5-0000-1000-8000-00805f9b34fb"}); !ok || proto != ProtocolHappyLighting {
		t.Fatalf("0xffd5 detection = (%q, %v)", proto, ok)
	}
	if proto, ok := DetectBLEProtocol("ELK-BLEDOB", nil); !ok || proto != ProtocolElkBledob {
		t.Fatalf("ELK-BLEDOB detection = (%q, %v)", proto, ok)
	}
	if _, ok := DetectBLEProtocol("AirPods Pro", nil); ok {
		t.Fatal("AirPods Pro should not match supported LED strip")
	}

	if got, err := NormalizeBLEAddress("be-32-1a-2b-3c-4d"); err != nil || got != "BE:32:1A:2B:3C:4D" {
		t.Fatalf("mac normalize = (%q, %v)", got, err)
	}
	if got, err := NormalizeBLEAddress("12345678-1234-5678-9abc-def012345678"); err != nil || got != "12345678-1234-5678-9ABC-DEF012345678" {
		t.Fatalf("uuid normalize = (%q, %v)", got, err)
	}
	if _, err := NormalizeBLEAddress("192.168.1.50"); err == nil {
		t.Fatal("LAN IP should be rejected as BLE address")
	}

	r, g, b := OKLCHToRGB(0.74, 0.24, 30)
	if r == 0 && g == 0 && b == 0 {
		t.Fatal("OKLCHToRGB returned black for vivid hue")
	}
}

func TestConnectClientBridgeStreamAndReport(t *testing.T) {
	var gotReport BridgeReport
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/music/lightshow/hardware/bridge/stream":
			if r.URL.Query().Get("bridge_id") != "mac-1234" {
				t.Errorf("bridge_id = %q", r.URL.Query().Get("bridge_id"))
			}
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("event: open\ndata: {\"bridge_id\":\"mac-1234\"}\n\n"))
		case "/api/music/lightshow/hardware/bridge/report":
			if err := json.NewDecoder(r.Body).Decode(&gotReport); err != nil {
				t.Errorf("decode report: %v", err)
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"success":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := NewConnectClient(srv.URL, "ok")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	resp, err := c.OpenBridgeStream(ctx, "mac-1234", "MacBook", "darwin")
	if err != nil {
		t.Fatalf("OpenBridgeStream: %v", err)
	}
	resp.Body.Close()

	ready := true
	err = c.ReportBridge(ctx, BridgeReport{
		BridgeID: "mac-1234",
		Name:     "MacBook",
		OS:       "darwin",
		BLEReady: &ready,
		Devices: []DiscoveredBLEDevice{
			{Address: "AA:BB:CC:DD:EE:FF", Name: "QHM-1234", RSSI: -52, Supported: true, SuggestedProtocol: ProtocolHappyLighting},
		},
	})
	if err != nil {
		t.Fatalf("ReportBridge: %v", err)
	}
	if gotReport.BridgeID != "mac-1234" || len(gotReport.Devices) != 1 || gotReport.Devices[0].SuggestedProtocol != ProtocolHappyLighting {
		t.Fatalf("gotReport = %+v", gotReport)
	}
}
