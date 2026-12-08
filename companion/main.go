package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// version is stamped by release builds with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	serverFlag := flag.String("server", "", "Rainy server URL, e.g. 192.168.1.10:6969 or your-domain.com")
	nameFlag := flag.String("name", "", "Friendly name for this Bluetooth bridge in Rainy Settings")
	setupFlag := flag.Bool("setup", false, "Re-run server and account setup before starting")
	noDiscordFlag := flag.Bool("no-discord", false, "Disable Discord Rich Presence")
	noBLEFlag := flag.Bool("no-ble", false, "Disable Bluetooth LE lighting bridge")
	scanOnlyFlag := flag.Bool("scan", false, "Scan nearby Bluetooth LE light strips and exit")
	scanAllFlag := flag.Bool("scan-all", false, "With -scan, show all named Bluetooth LE devices")
	flag.Parse()

	closeLog := setupLog()
	defer closeLog()
	log.Printf("Rainy Companion %s (%s/%s)", version, runtime.GOOS, runtime.GOARCH)

	if *scanOnlyFlag {
		runScanCLI(*scanAllFlag)
		return
	}

	cfg := loadConfig()
	changed := cfg.ensureBridgeIdentity()
	if *serverFlag != "" {
		cfg.Server = normalizeServer(*serverFlag)
		changed = true
	}
	if strings.TrimSpace(*nameFlag) != "" {
		cfg.BridgeName = strings.TrimSpace(*nameFlag)
		changed = true
	}
	if changed {
		_ = saveConfig(cfg)
	}

	a := &app{
		cfg:           cfg,
		covers:        newCoverCache(),
		enableDiscord: !*noDiscordFlag,
		enableBLE:     !*noBLEFlag,
	}

	if token, err := a.cfg.sessionToken(); err != nil {
		log.Printf("saved session could not be loaded (%v): sign in again", err)
	} else if token != "" && a.cfg.Server != "" {
		a.client = NewConnectClient(a.cfg.Server, token)
	}
	warnIfPlainHTTP(a.cfg.Server)

	if a.enableBLE {
		a.ble = NewBLEManager()
		if err := a.ble.Enable(); err != nil {
			log.Printf("BLE adapter unavailable: %v", err)
		} else {
			log.Printf("BLE adapter ready (ELK-BLEDOB & HappyLighting supported)")
		}
		a.bridge = NewLightshowBridge(a, a.ble)
		a.bridge.Start()
	}

	if a.enableDiscord {
		go func() {
			for range time.Tick(pollEvery) {
				a.tick()
			}
		}()
	}

	if err := a.runPlatform(*setupFlag); err != nil {
		log.Fatal(err)
	}
	a.onExit()
}

func runScanCLI(includeAll bool) {
	mgr := NewBLEManager()
	if err := mgr.Enable(); err != nil {
		fmt.Fprintf(os.Stderr, "Bluetooth unavailable: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("Scanning nearby Bluetooth LE lights for 6 seconds…")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	devs, err := mgr.Scan(ctx, 6*time.Second, includeAll, "")
	if err != nil {
		fmt.Fprintf(os.Stderr, "Scan failed: %v\n", err)
		os.Exit(1)
	}
	if len(devs) == 0 {
		fmt.Println("No supported LED strips found. Make sure your strip is powered on and disconnected from the phone app, or retry with -scan -scan-all.")
		return
	}
	for _, d := range devs {
		tag := "other"
		if d.Supported {
			tag = d.SuggestedProtocol
		}
		fmt.Printf("  %-24s  %-38s  %4d dBm  [%s]\n", d.Name, d.Address, d.RSSI, tag)
	}
}

func setupLog() func() {
	if err := os.MkdirAll(configDir(), 0o700); err != nil {
		return func() {}
	}
	f, err := os.OpenFile(filepath.Join(configDir(), "presence.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return func() {}
	}
	log.SetOutput(io.MultiWriter(f, os.Stderr))
	return func() { f.Close() }
}

// normalizeServer: "192.168.1.10:6969" → http://…; "tu-dominio.com" → https://…
func normalizeServer(raw string) string {
	s := strings.TrimRight(strings.TrimSpace(raw), "/")
	if s == "" || strings.Contains(s, "://") {
		return s
	}
	host := s
	if h, _, err := net.SplitHostPort(s); err == nil {
		host = h
	}
	if net.ParseIP(host) != nil || host == "localhost" {
		return "http://" + s
	}
	return "https://" + s
}

func warnIfPlainHTTP(base string) {
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "http" {
		return
	}
	host := u.Hostname()
	if host == "localhost" || host == "127.0.0.1" || host == "::1" {
		return
	}
	log.Printf("WARNING: %s uses http://; the password is sent unencrypted on the first sign-in", base)
}
