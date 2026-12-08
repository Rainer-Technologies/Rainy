//go:build darwin || linux

package main

import (
	"bufio"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"golang.org/x/term"
)

func (a *app) runPlatform(forceSetup bool) error {
	a.uiMu.Lock()
	a.onStatus = func(text string) {
		log.Printf("[Presence] %s", text)
	}
	a.onBridgeStatus = func(text string) {
		log.Printf("[BLE Bridge] %s", text)
	}
	a.uiMu.Unlock()

	if forceSetup || a.currentClient() == nil {
		if err := a.interactiveSetup(); err != nil {
			return err
		}
	}

	id, name := a.currentBridgeIdentity()
	a.cfgMu.Lock()
	srv := a.cfg.Server
	a.cfgMu.Unlock()
	fmt.Printf("\nRainy Companion running (%s)\n", name)
	fmt.Printf("  Server:    %s\n", srv)
	fmt.Printf("  Bridge ID: %s\n", id)
	if a.enableBLE {
		fmt.Println("  BLE Lights: Open Rainy → Settings → Light Show → Physical Lighting Bridge to add & control strips from this machine.")
	}
	fmt.Println("  Press Ctrl+C to quit cleanly.")
	fmt.Println()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	<-sigCh
	fmt.Println("\nShutting down Rainy Companion…")
	return nil
}

func (a *app) interactiveSetup() error {
	reader := bufio.NewReader(os.Stdin)

	a.cfgMu.Lock()
	defaultSrv := a.cfg.Server
	a.cfgMu.Unlock()

	fmt.Println("=== Rainy Companion Setup ===")
	var chosen string
	for {
		if defaultSrv != "" {
			fmt.Printf("Step 1/2 · Rainy server [%s]: ", defaultSrv)
		} else {
			fmt.Print("Step 1/2 · Rainy server (e.g. 192.168.1.10:6969 or rainy.example.com): ")
		}
		line, err := reader.ReadString('\n')
		if err != nil {
			return fmt.Errorf("setup aborted: %w", err)
		}
		raw := strings.TrimSpace(line)
		if raw == "" {
			raw = defaultSrv
		}
		srv := normalizeServer(raw)
		if srv == "" {
			fmt.Println("  Please enter a Rainy server address.")
			continue
		}
		fmt.Printf("  Checking %s…\n", srv)
		if err := NewConnectClient(srv, "").CheckServer(); err != nil {
			fmt.Printf("  Error: %v\n", err)
			continue
		}
		chosen = srv
		break
	}

	warnIfPlainHTTP(chosen)

	for {
		fmt.Print("Step 2/2 · Email: ")
		emailLine, err := reader.ReadString('\n')
		if err != nil {
			return fmt.Errorf("setup aborted: %w", err)
		}
		email := strings.TrimSpace(emailLine)
		if email == "" {
			fmt.Println("  Please enter your Rainy email.")
			continue
		}

		fmt.Print("Step 2/2 · Password: ")
		var password string
		if term.IsTerminal(int(os.Stdin.Fd())) {
			pwBytes, err := term.ReadPassword(int(os.Stdin.Fd()))
			fmt.Println()
			if err != nil {
				return fmt.Errorf("failed reading password: %w", err)
			}
			password = string(pwBytes)
		} else {
			pwLine, err := reader.ReadString('\n')
			if err != nil {
				return fmt.Errorf("setup aborted: %w", err)
			}
			password = strings.TrimRight(pwLine, "\r\n")
		}

		client := NewConnectClient(chosen, "")
		fmt.Println("  Signing in…")
		token, username, err := client.Login(email, password)
		if err != nil {
			fmt.Printf("  Sign-in failed: %v\n", err)
			continue
		}
		client.cookie = token
		if _, err := client.Me(); err != nil {
			fmt.Printf("  Session validation failed: %v\n", err)
			continue
		}
		if err := a.adopt(client, token, chosen); err != nil {
			return fmt.Errorf("could not save session: %w", err)
		}
		fmt.Printf("  Signed in as %s!\n", username)
		return nil
	}
}
