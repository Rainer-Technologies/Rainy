package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"log"
	"runtime"
	"strings"
	"sync"
	"time"
)

// LightshowBridge maintains a persistent SSE link to the Rainy server so
// Rainy can discover and drive Bluetooth LE strips attached to this computer.
type LightshowBridge struct {
	app *app
	ble *BLEManager

	mu     sync.Mutex
	ctx    context.Context
	cancel context.CancelFunc
	credCh chan struct{}
	wg     sync.WaitGroup
}

func NewLightshowBridge(a *app, ble *BLEManager) *LightshowBridge {
	b := &LightshowBridge{
		app:    a,
		ble:    ble,
		credCh: make(chan struct{}, 1),
	}
	ble.SetOnStatusChange(func() {
		b.pushStatusOnly()
	})
	return b
}

func (b *LightshowBridge) Start() {
	b.mu.Lock()
	if b.cancel != nil {
		b.mu.Unlock()
		return
	}
	b.ctx, b.cancel = context.WithCancel(context.Background())
	b.wg.Add(1)
	b.mu.Unlock()

	go b.run()
}

func (b *LightshowBridge) Stop() {
	b.mu.Lock()
	cancel := b.cancel
	b.cancel = nil
	b.mu.Unlock()
	if cancel != nil {
		cancel()
		b.wg.Wait()
	}
}

func (b *LightshowBridge) NotifyCredentialsChanged() {
	select {
	case b.credCh <- struct{}{}:
	default:
	}
}

func (b *LightshowBridge) run() {
	defer b.wg.Done()
	backoff := time.Second
	initialScanDone := false

	for {
		if b.ctx.Err() != nil {
			return
		}
		client := b.app.currentClient()
		if client == nil {
			b.app.setBridgeStatus("Waiting for Rainy sign-in")
			select {
			case <-b.ctx.Done():
				return
			case <-b.credCh:
				backoff = time.Second
			case <-time.After(3 * time.Second):
			}
			continue
		}

		bridgeID, bridgeName := b.app.currentBridgeIdentity()
		streamCtx, streamCancel := context.WithCancel(b.ctx)
		go func() {
			select {
			case <-b.credCh:
				streamCancel()
			case <-streamCtx.Done():
			}
		}()

		resp, err := client.OpenBridgeStream(streamCtx, bridgeID, bridgeName, runtime.GOOS)
		if err != nil {
			streamCancel()
			if errors.Is(err, ErrForbidden) {
				b.app.setBridgeStatus("Disabled (sysadmin role required)")
				select {
				case <-b.ctx.Done():
					return
				case <-b.credCh:
					backoff = time.Second
				case <-time.After(60 * time.Second):
				}
				continue
			}
			if errors.Is(err, ErrUnauthorized) {
				b.app.setBridgeStatus("Session expired — sign in again")
				select {
				case <-b.ctx.Done():
					return
				case <-b.credCh:
					backoff = time.Second
				case <-time.After(15 * time.Second):
				}
				continue
			}
			if b.ctx.Err() != nil {
				return
			}
			b.app.setBridgeStatus("Reconnecting…")
			log.Printf("BLE bridge stream error: %v", err)
			select {
			case <-b.ctx.Done():
				return
			case <-b.credCh:
				backoff = time.Second
			case <-time.After(backoff):
				backoff *= 2
				if backoff > 10*time.Second {
					backoff = 10 * time.Second
				}
			}
			continue
		}

		backoff = time.Second
		b.app.setBridgeStatus("Connected (" + bridgeName + ")")
		go b.sendInitialInventory(streamCtx, client, !initialScanDone)
		initialScanDone = true

		err = b.consumeSSE(streamCtx, client, resp.Body)
		resp.Body.Close()
		streamCancel()

		if b.ctx.Err() != nil {
			return
		}
		if err != nil {
			log.Printf("BLE bridge stream closed: %v", err)
		}
		select {
		case <-b.ctx.Done():
			return
		case <-b.credCh:
		case <-time.After(1500 * time.Millisecond):
		}
	}
}

func (b *LightshowBridge) sendInitialInventory(ctx context.Context, client *ConnectClient, doScan bool) {
	bridgeID, bridgeName := b.app.currentBridgeIdentity()
	ready, bleErr := b.ble.ReadyState()
	rep := BridgeReport{
		BridgeID:  bridgeID,
		Name:      bridgeName,
		OS:        runtime.GOOS,
		BLEReady:  &ready,
		BLEError:  &bleErr,
		BLEStatus: b.ble.StatusSnapshot(),
	}
	_ = client.ReportBridge(ctx, rep)

	if !ready || !doScan {
		return
	}
	scanCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	devs, err := b.ble.Scan(scanCtx, 4*time.Second, false, "")
	if err != nil {
		log.Printf("BLE initial discovery failed: %v", err)
		return
	}
	log.Printf("BLE initial discovery found %d supported strip(s)", len(devs))
	rep.Devices = devs
	rep.BLEStatus = b.ble.StatusSnapshot()
	_ = client.ReportBridge(ctx, rep)
}

func (b *LightshowBridge) pushStatusOnly() {
	client := b.app.currentClient()
	if client == nil {
		return
	}
	bridgeID, bridgeName := b.app.currentBridgeIdentity()
	ready, bleErr := b.ble.ReadyState()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = client.ReportBridge(ctx, BridgeReport{
		BridgeID:  bridgeID,
		Name:      bridgeName,
		OS:        runtime.GOOS,
		BLEReady:  &ready,
		BLEError:  &bleErr,
		BLEStatus: b.ble.StatusSnapshot(),
	})
}

func (b *LightshowBridge) consumeSSE(ctx context.Context, client *ConnectClient, body interface{ Read([]byte) (int, error) }) error {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 0, 16*1024), 256*1024)

	var eventName string
	var dataLines []string

	flush := func() {
		if len(dataLines) == 0 {
			eventName = ""
			return
		}
		payload := strings.Join(dataLines, "\n")
		ev := eventName
		eventName = ""
		dataLines = dataLines[:0]
		b.handleEvent(ctx, client, ev, payload)
	}

	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			flush()
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if strings.HasPrefix(line, "event:") {
			eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		} else if strings.HasPrefix(line, "data:") {
			dataLines = append(dataLines, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	flush()
	return scanner.Err()
}

func (b *LightshowBridge) handleEvent(ctx context.Context, client *ConnectClient, eventName, data string) {
	switch eventName {
	case "open":
		return

	case "rgb":
		var msg struct {
			Addr  string `json:"a"`
			Proto string `json:"p"`
			R     uint8  `json:"r"`
			G     uint8  `json:"g"`
			B     uint8  `json:"b"`
			Order string `json:"o"`
			Br    int    `json:"br"`
		}
		if err := json.Unmarshal([]byte(data), &msg); err != nil {
			return
		}
		b.ble.SubmitRGB(msg.Addr, msg.Proto, msg.R, msg.G, msg.B, msg.Order, msg.Br)

	case "blackout":
		var msg struct {
			Addr  string `json:"a"`
			Proto string `json:"p"`
			Order string `json:"o"`
			Off   bool   `json:"off"`
		}
		if err := json.Unmarshal([]byte(data), &msg); err != nil {
			return
		}
		b.ble.SubmitBlackout(msg.Addr, msg.Proto, msg.Order, msg.Off)

	case "sync_targets":
		var msg struct {
			Addresses []string `json:"addresses"`
		}
		if err := json.Unmarshal([]byte(data), &msg); err != nil {
			return
		}
		b.ble.SyncActive(msg.Addresses)

	case "scan":
		var msg struct {
			ReqID      string  `json:"req_id"`
			Timeout    float64 `json:"timeout"`
			IncludeAll bool    `json:"include_all"`
			Protocol   string  `json:"protocol"`
		}
		if err := json.Unmarshal([]byte(data), &msg); err != nil {
			return
		}
		go b.handleScanRPC(ctx, client, msg.ReqID, msg.Timeout, msg.IncludeAll, msg.Protocol)

	case "test":
		var msg struct {
			ReqID string  `json:"req_id"`
			Addr  string  `json:"a"`
			Proto string  `json:"p"`
			Order string  `json:"o"`
			Br    int     `json:"br"`
			Dur   float64 `json:"dur"`
		}
		if err := json.Unmarshal([]byte(data), &msg); err != nil {
			return
		}
		go b.handleTestRPC(ctx, client, msg.ReqID, msg.Addr, msg.Proto, msg.Order, msg.Br, msg.Dur)
	}
}

func (b *LightshowBridge) handleScanRPC(ctx context.Context, client *ConnectClient, reqID string, timeoutSec float64, includeAll bool, proto string) {
	if timeoutSec <= 0 {
		timeoutSec = 5.0
	}
	dur := time.Duration(timeoutSec * float64(time.Second))
	scanCtx, cancel := context.WithTimeout(ctx, dur+5*time.Second)
	defer cancel()

	bridgeID, bridgeName := b.app.currentBridgeIdentity()
	ready, bleErr := b.ble.ReadyState()
	rep := BridgeReport{
		BridgeID:  bridgeID,
		Name:      bridgeName,
		OS:        runtime.GOOS,
		BLEReady:  &ready,
		BLEError:  &bleErr,
		BLEStatus: b.ble.StatusSnapshot(),
		ReqID:     reqID,
	}

	devs, err := b.ble.Scan(scanCtx, dur, includeAll, proto)
	if err != nil {
		rep.Error = err.Error()
		ok := false
		rep.OK = &ok
	} else {
		ok := true
		rep.OK = &ok
		if devs == nil {
			devs = []DiscoveredBLEDevice{}
		}
		rep.Devices = devs
	}
	repCtx, repCancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer repCancel()
	_ = client.ReportBridge(repCtx, rep)
}

func (b *LightshowBridge) handleTestRPC(ctx context.Context, client *ConnectClient, reqID, addr, proto, order string, briPct int, durSec float64) {
	if durSec <= 0 {
		durSec = 2.0
	}
	testCtx, cancel := context.WithTimeout(ctx, 16*time.Second)
	defer cancel()

	err := b.ble.RunTestSweep(testCtx, addr, proto, order, briPct, time.Duration(durSec*float64(time.Second)))
	bridgeID, bridgeName := b.app.currentBridgeIdentity()
	ready, bleErr := b.ble.ReadyState()
	ok := err == nil
	rep := BridgeReport{
		BridgeID:  bridgeID,
		Name:      bridgeName,
		OS:        runtime.GOOS,
		BLEReady:  &ready,
		BLEError:  &bleErr,
		BLEStatus: b.ble.StatusSnapshot(),
		ReqID:     reqID,
		OK:        &ok,
	}
	if err != nil {
		rep.Error = err.Error()
	}
	repCtx, repCancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer repCancel()
	_ = client.ReportBridge(repCtx, rep)
}
