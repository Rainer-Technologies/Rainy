package main

import (
	"errors"
	"log"
	"sync"
	"sync/atomic"
	"time"
)

const (
	pollEvery = 3 * time.Second
	appName   = "Rainy"
)

// app coordinates Discord Presence, the remote BLE lighting bridge, and platform UI.
type app struct {
	covers *coverCache

	// Shared config & authenticated client (protected by cfgMu).
	cfgMu  sync.Mutex
	cfg    config
	client *ConnectClient // nil until signed in

	// Feature toggles
	enableDiscord bool
	enableBLE     bool

	paused atomic.Bool
	// coverBroken: Discord rejected a cover URL; fall back to logo asset.
	coverBroken bool

	// Platform UI callbacks (set by ui_windows.go or ui_unix.go).
	uiMu           sync.Mutex
	onStatus       func(string)
	onBridgeStatus func(string)
	platformUI     any

	// Discord IPC state (protected by mu).
	mu         sync.Mutex
	discord    *discordIPC
	snd        sender
	lastStatus string

	// Cross-platform BLE lighting bridge.
	ble    *BLEManager
	bridge *LightshowBridge
}

func (a *app) currentClient() *ConnectClient {
	a.cfgMu.Lock()
	defer a.cfgMu.Unlock()
	return a.client
}

func (a *app) currentBridgeIdentity() (id, name string) {
	a.cfgMu.Lock()
	defer a.cfgMu.Unlock()
	return a.cfg.BridgeID, a.cfg.BridgeName
}

// adopt persists the session cookie and starts/restarts the lighting bridge.
func (a *app) adopt(client *ConnectClient, token, server string) error {
	a.cfgMu.Lock()
	a.cfg.Server = server
	a.cfg.ensureBridgeIdentity()
	if err := a.cfg.setSessionToken(token); err != nil {
		a.cfgMu.Unlock()
		return err
	}
	if err := saveConfig(a.cfg); err != nil {
		a.cfgMu.Unlock()
		return err
	}
	client.cookie = token
	a.client = client
	a.cfgMu.Unlock()

	if a.bridge != nil {
		a.bridge.NotifyCredentialsChanged()
	}
	return nil
}

// tick reads Rainy Connect and publishes Discord Rich Presence when enabled.
func (a *app) tick() {
	if !a.enableDiscord {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()

	client := a.currentClient()
	if client == nil {
		a.setStatus("No session: open Settings…")
		return
	}
	devs, err := client.Devices()
	if errors.Is(err, ErrUnauthorized) {
		a.setStatus("Session expired: sign in again")
		return
	}
	if err != nil {
		a.setStatus("Cannot reach Rainy")
		log.Printf("Connect: %v", err)
		return
	}

	var want *Presence
	if !a.paused.Load() {
		want = presenceFor(pickPlaying(devs))
	}
	if want != nil && !a.coverBroken {
		want.Cover = a.covers.Get(want.Title, want.Artist, want.Album)
	}

	now := time.Now()
	if !a.snd.due(want, now) {
		return
	}

	if a.discord == nil {
		d, err := openDiscord()
		if err != nil {
			a.setStatus("Discord is not running")
			return
		}
		a.discord = d
	}

	err = a.discord.SetActivity(activityFor(want))
	if err != nil && want != nil && want.Cover != "" {
		log.Printf("Discord rejected the cover (%v): publishing with the logo", err)
		a.coverBroken = true
		want.Cover = ""
		err = a.discord.SetActivity(activityFor(want))
	}
	if err != nil {
		log.Printf("Discord: %v", err)
		a.setStatus("Discord rejected the update; retrying")
		a.discord.Close()
		a.discord = nil
		return
	}

	a.snd.mark(want, now)
	log.Printf("published: %v", describe(want))
	a.setStatus(describe(want))
}

// onExit cleans up Discord Rich Presence and powers off/disconnects BLE strips.
func (a *app) onExit() {
	if a.bridge != nil {
		a.bridge.Stop()
	}
	if a.ble != nil {
		a.ble.CloseAll()
	}
	a.mu.Lock()
	if a.discord != nil {
		_ = a.discord.SetActivity(nil)
		a.discord.Close()
		a.discord = nil
	}
	a.mu.Unlock()
}

func (a *app) setStatus(text string) {
	if a.paused.Load() {
		text = "Paused"
	}
	a.uiMu.Lock()
	if text == a.lastStatus {
		a.uiMu.Unlock()
		return
	}
	a.lastStatus = text
	cb := a.onStatus
	a.uiMu.Unlock()
	if cb != nil {
		cb(text)
	}
}

func (a *app) setBridgeStatus(text string) {
	a.uiMu.Lock()
	cb := a.onBridgeStatus
	a.uiMu.Unlock()
	if cb != nil {
		cb(text)
	}
}

func describe(p *Presence) string {
	if p == nil {
		return "Nothing playing"
	}
	return p.Title + " — " + p.Artist
}

func activityFor(p *Presence) *discordActivity {
	if p == nil {
		return nil
	}
	return toActivity(p)
}

func toActivity(p *Presence) *discordActivity {
	title := fit(p.Title)
	if title == "" {
		title = "Unknown title"
	}
	act := &discordActivity{
		Type:    2, // Listening
		Details: title,
		State:   fit(p.Artist),
		Buttons: []button{{Label: siteLabel, URL: siteURL}},
	}
	if p.Cover != "" {
		act.Assets = &assets{LargeImage: p.Cover, LargeText: fit(p.Album), SmallImage: logoAssetKey, SmallText: appName}
	} else {
		act.Assets = &assets{LargeImage: logoAssetKey, LargeText: fit(p.Album)}
	}
	if p.Start > 0 {
		act.Timestamps = &timestamps{Start: p.Start}
		if p.End > p.Start {
			act.Timestamps.End = p.End
		}
	}
	return act
}
