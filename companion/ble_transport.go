package main

import (
	"context"
	"fmt"
	"log"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"tinygo.org/x/bluetooth"
)

const (
	bleMinFrameInterval = 50 * time.Millisecond // <= 20 Hz
	bleHandshakeDelay   = 80 * time.Millisecond // > 45 ms connection interval
	bleBlackoutDelay    = 60 * time.Millisecond
	bleDeltaThreshold   = 3
	bleIdleDisconnect   = 30 * time.Second
	bleMaxBackoff       = 15 * time.Second
)

// BLEManager drives local Bluetooth LE RGB strips (ELK-BLEDOB & HappyLighting)
// across macOS (CoreBluetooth), Linux (BlueZ), and Windows (WinRT).
type BLEManager struct {
	adapter *bluetooth.Adapter

	mu             sync.Mutex
	ready          bool
	initErr        string
	addrCache      map[string]bluetooth.Address
	sessions       map[string]*bleDeviceWorker
	onStatusChange func()

	scanMu sync.Mutex
}

func NewBLEManager() *BLEManager {
	return &BLEManager{
		adapter:   bluetooth.DefaultAdapter,
		addrCache: make(map[string]bluetooth.Address),
		sessions:  make(map[string]*bleDeviceWorker),
	}
}

func (m *BLEManager) SetOnStatusChange(cb func()) {
	m.mu.Lock()
	m.onStatusChange = cb
	m.mu.Unlock()
}

func (m *BLEManager) notifyStatus() {
	m.mu.Lock()
	cb := m.onStatusChange
	m.mu.Unlock()
	if cb != nil {
		go cb()
	}
}

func (m *BLEManager) Enable() error {
	err := m.adapter.Enable()
	m.mu.Lock()
	if err != nil {
		m.ready = false
		m.initErr = err.Error()
		m.mu.Unlock()
		return err
	}
	m.ready = true
	m.initErr = ""
	m.mu.Unlock()

	m.adapter.SetConnectHandler(func(dev bluetooth.Device, connected bool) {
		if connected {
			return
		}
		addrStr, err := NormalizeBLEAddress(dev.Address.String())
		if err != nil {
			addrStr = strings.ToUpper(strings.TrimSpace(dev.Address.String()))
		}
		m.mu.Lock()
		w := m.sessions[addrStr]
		m.mu.Unlock()
		if w != nil {
			w.handleDisconnected()
		}
	})
	return nil
}

func (m *BLEManager) ReadyState() (bool, string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.ready, m.initErr
}

// Scan listens for nearby BLE advertisements and returns supported strips sorted by signal strength.
func (m *BLEManager) Scan(ctx context.Context, timeout time.Duration, includeAll bool, protoFilter string) ([]DiscoveredBLEDevice, error) {
	ready, initErr := m.ReadyState()
	if !ready {
		if initErr == "" {
			initErr = "Bluetooth adapter is not ready"
		}
		return nil, fmt.Errorf("%s", initErr)
	}
	if timeout < 2*time.Second {
		timeout = 2 * time.Second
	}
	if timeout > 10*time.Second {
		timeout = 10 * time.Second
	}
	protoFilter = strings.ToLower(strings.TrimSpace(protoFilter))

	m.scanMu.Lock()
	defer m.scanMu.Unlock()

	var foundMu sync.Mutex
	found := make(map[string]DiscoveredBLEDevice)

	done := make(chan struct{})
	go func() {
		select {
		case <-time.After(timeout):
		case <-ctx.Done():
		case <-done:
			return
		}
		_ = m.adapter.StopScan()
	}()

	scanErr := m.adapter.Scan(func(_ *bluetooth.Adapter, res bluetooth.ScanResult) {
		rawAddr := strings.TrimSpace(res.Address.String())
		if rawAddr == "" {
			return
		}
		normAddr, err := NormalizeBLEAddress(rawAddr)
		if err != nil {
			return
		}

		// Copy payload values before returning from callback.
		localName := strings.TrimSpace(res.LocalName())
		uuids := res.ServiceUUIDs()
		uuidStrs := make([]string, 0, len(uuids))
		for _, u := range uuids {
			uuidStrs = append(uuidStrs, u.String())
		}
		rssi := int(res.RSSI)

		m.mu.Lock()
		m.addrCache[normAddr] = res.Address
		m.mu.Unlock()

		detected, supported := DetectBLEProtocol(localName, uuidStrs)
		if !includeAll && !supported {
			return
		}
		if includeAll && !supported && localName == "" {
			return
		}

		displayName := localName
		if displayName == "" {
			displayName = normAddr
		}
		suggested := detected
		if suggested == "" {
			if protoFilter == ProtocolHappyLighting {
				suggested = ProtocolHappyLighting
			} else {
				suggested = ProtocolElkBledob
			}
		}

		foundMu.Lock()
		prev, exists := found[normAddr]
		if !exists {
			found[normAddr] = DiscoveredBLEDevice{
				Address:           normAddr,
				Name:              displayName,
				RSSI:              rssi,
				Supported:         supported,
				SuggestedProtocol: suggested,
			}
		} else {
			if localName != "" && (prev.Name == prev.Address || prev.Name == "") {
				prev.Name = localName
			}
			if rssi > prev.RSSI || prev.RSSI == 0 {
				prev.RSSI = rssi
			}
			if supported && !prev.Supported {
				prev.Supported = true
				prev.SuggestedProtocol = suggested
			}
			found[normAddr] = prev
		}
		foundMu.Unlock()
	})
	close(done)

	if scanErr != nil && ctx.Err() == nil && !strings.Contains(strings.ToLower(scanErr.Error()), "stop") {
		return nil, scanErr
	}

	foundMu.Lock()
	out := make([]DiscoveredBLEDevice, 0, len(found))
	for _, d := range found {
		out = append(out, d)
	}
	foundMu.Unlock()

	sort.Slice(out, func(i, j int) bool {
		rank := func(d DiscoveredBLEDevice) int {
			if protoFilter != "" && d.Supported && d.SuggestedProtocol == protoFilter {
				return 0
			}
			if d.Supported {
				return 1
			}
			return 2
		}
		ri, rj := rank(out[i]), rank(out[j])
		if ri != rj {
			return ri < rj
		}
		if out[i].RSSI != out[j].RSSI {
			return out[i].RSSI > out[j].RSSI
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

func (m *BLEManager) getWorker(rawAddr, proto string) (*bleDeviceWorker, error) {
	norm, err := NormalizeBLEAddress(rawAddr)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	w, ok := m.sessions[norm]
	if !ok {
		w = newBLEDeviceWorker(m, norm, proto)
		m.sessions[norm] = w
	}
	return w, nil
}

func (m *BLEManager) SubmitRGB(addr, proto string, r, g, b uint8, order string, briPct int) {
	ready, _ := m.ReadyState()
	if !ready {
		return
	}
	w, err := m.getWorker(addr, proto)
	if err != nil {
		return
	}
	w.enqueueRGB(proto, r, g, b, order, briPct)
}

func (m *BLEManager) SubmitBlackout(addr, proto, order string, powerOff bool) {
	norm, err := NormalizeBLEAddress(addr)
	if err != nil {
		return
	}
	m.mu.Lock()
	w := m.sessions[norm]
	m.mu.Unlock()
	if w == nil {
		return
	}
	w.enqueueBlackout(proto, order, powerOff)
}

func (m *BLEManager) RunTestSweep(ctx context.Context, addr, proto, order string, briPct int, duration time.Duration) error {
	ready, initErr := m.ReadyState()
	if !ready {
		if initErr == "" {
			initErr = "Bluetooth adapter is not ready on Companion"
		}
		return fmt.Errorf("%s", initErr)
	}
	w, err := m.getWorker(addr, proto)
	if err != nil {
		return err
	}
	return w.runTestSweep(ctx, proto, order, briPct, duration)
}

func (m *BLEManager) SyncActive(addrs []string) {
	keep := make(map[string]bool, len(addrs))
	for _, raw := range addrs {
		if norm, err := NormalizeBLEAddress(raw); err == nil {
			keep[norm] = true
		}
	}
	var toClose []*bleDeviceWorker
	m.mu.Lock()
	for k, w := range m.sessions {
		if !keep[k] {
			toClose = append(toClose, w)
			delete(m.sessions, k)
		}
	}
	m.mu.Unlock()
	for _, w := range toClose {
		go w.close(true)
	}
}

func (m *BLEManager) CloseAll() {
	m.mu.Lock()
	all := make([]*bleDeviceWorker, 0, len(m.sessions))
	for k, w := range m.sessions {
		all = append(all, w)
		delete(m.sessions, k)
	}
	m.mu.Unlock()
	var wg sync.WaitGroup
	for _, w := range all {
		wg.Add(1)
		go func(dw *bleDeviceWorker) {
			defer wg.Done()
			dw.close(true)
		}(w)
	}
	wg.Wait()
}

func (m *BLEManager) StatusSnapshot() map[string]BLEDeviceStatus {
	m.mu.Lock()
	workers := make(map[string]*bleDeviceWorker, len(m.sessions))
	for k, w := range m.sessions {
		workers[k] = w
	}
	m.mu.Unlock()

	out := make(map[string]BLEDeviceStatus, len(workers))
	for k, w := range workers {
		out[k] = w.getStatus()
	}
	return out
}

// --------------------------------------------------------- Per-device worker

type blePendingFrame struct {
	proto    string
	r, g, b  uint8
	order    string
	briPct   int
	blackout bool
	powerOff bool
}

type bleDeviceWorker struct {
	mgr     *BLEManager
	address string

	ioMu          sync.Mutex
	connected     bool
	device        bluetooth.Device
	writeChar     bluetooth.DeviceCharacteristic
	hasWriteChar  bool
	useWriteResp  bool
	proto         string
	poweredOn     bool
	hwBriSent     int
	hasLastRGB    bool
	lastR, lastG  uint8
	lastB         uint8
	lastWriteAt   time.Time
	lastActiveAt  time.Time
	backoffUntil  time.Time
	backoffDur    time.Duration

	stateMu    sync.Mutex
	pending    *blePendingFrame
	pendingSeq uint64
	status     BLEDeviceStatus

	wakeCh chan struct{}
	stopCh chan struct{}
	once   sync.Once
}

func newBLEDeviceWorker(mgr *BLEManager, addr, proto string) *bleDeviceWorker {
	w := &bleDeviceWorker{
		mgr:        mgr,
		address:    addr,
		proto:      proto,
		backoffDur: 2 * time.Second,
		status:     BLEDeviceStatus{State: "disconnected"},
		wakeCh:     make(chan struct{}, 1),
		stopCh:     make(chan struct{}),
	}
	go w.loop()
	return w
}

func (w *bleDeviceWorker) setStatus(state, errMsg string) {
	w.stateMu.Lock()
	changed := w.status.State != state || w.status.LastError != errMsg
	w.status = BLEDeviceStatus{State: state, LastError: errMsg}
	w.stateMu.Unlock()
	if changed {
		w.mgr.notifyStatus()
	}
}

func (w *bleDeviceWorker) getStatus() BLEDeviceStatus {
	w.stateMu.Lock()
	defer w.stateMu.Unlock()
	return w.status
}

func (w *bleDeviceWorker) handleDisconnected() {
	w.ioMu.Lock()
	w.connected = false
	w.hasWriteChar = false
	w.poweredOn = false
	w.hwBriSent = -1
	w.hasLastRGB = false
	w.ioMu.Unlock()
	if w.getStatus().State != "error" {
		w.setStatus("disconnected", "")
	}
}

func (w *bleDeviceWorker) signal() {
	select {
	case w.wakeCh <- struct{}{}:
	default:
	}
}

func (w *bleDeviceWorker) enqueueRGB(proto string, r, g, b uint8, order string, briPct int) {
	if briPct < 1 {
		briPct = 1
	}
	if briPct > 100 {
		briPct = 100
	}
	w.stateMu.Lock()
	w.pending = &blePendingFrame{
		proto:  proto,
		r:      r,
		g:      g,
		b:      b,
		order:  order,
		briPct: briPct,
	}
	w.pendingSeq++
	w.stateMu.Unlock()
	w.signal()
}

func (w *bleDeviceWorker) enqueueBlackout(proto, order string, powerOff bool) {
	w.stateMu.Lock()
	w.pending = &blePendingFrame{
		proto:    proto,
		order:    order,
		blackout: true,
		powerOff: powerOff,
	}
	w.pendingSeq++
	w.stateMu.Unlock()
	w.signal()
}

func (w *bleDeviceWorker) resolveAddressLocked(ctx context.Context) (bluetooth.Address, error) {
	w.mgr.mu.Lock()
	cached, ok := w.mgr.addrCache[w.address]
	w.mgr.mu.Unlock()
	if ok {
		return cached, nil
	}
	if parsed, err := parseBLEAddress(w.address); err == nil {
		return parsed, nil
	}
	// Populate OS BLE cache with a short discovery pass.
	_, _ = w.mgr.Scan(ctx, 4*time.Second, true, "")
	w.mgr.mu.Lock()
	cached, ok = w.mgr.addrCache[w.address]
	w.mgr.mu.Unlock()
	if ok {
		return cached, nil
	}
	return bluetooth.Address{}, fmt.Errorf("device %s not found nearby — check power and close the phone app", w.address)
}

func (w *bleDeviceWorker) connectLocked(ctx context.Context, wantProto string) error {
	wantProto = strings.ToLower(strings.TrimSpace(wantProto))
	if wantProto == "" {
		wantProto = ProtocolElkBledob
	}
	if w.connected && w.hasWriteChar && w.proto == wantProto {
		return nil
	}
	if w.connected && w.proto != wantProto {
		w.disconnectLocked(false)
	}
	w.proto = wantProto
	w.setStatus("connecting", "")

	addr, err := w.resolveAddressLocked(ctx)
	if err != nil {
		w.setStatus("error", err.Error())
		return err
	}

	var dev bluetooth.Device
	var connErr error
	for attempt := 0; attempt < 2; attempt++ {
		dev, connErr = w.mgr.adapter.Connect(addr, bluetooth.ConnectionParams{})
		if connErr == nil {
			break
		}
		if attempt == 0 {
			// Refresh OS advertisement cache once before retrying.
			_, _ = w.mgr.Scan(ctx, 4*time.Second, true, "")
			w.mgr.mu.Lock()
			if c, ok := w.mgr.addrCache[w.address]; ok {
				addr = c
			}
			w.mgr.mu.Unlock()
		}
	}
	if connErr != nil {
		msg := fmt.Sprintf("could not connect to %s (%v) — close the phone app and check range", w.address, connErr)
		w.setStatus("error", msg)
		return fmt.Errorf("%s", msg)
	}

	ch, err := resolveWriteCharacteristic(dev, w.proto)
	if err != nil {
		_ = dev.Disconnect()
		w.setStatus("error", err.Error())
		return err
	}

	w.device = dev
	w.writeChar = ch
	w.hasWriteChar = true
	w.useWriteResp = false
	w.connected = true
	w.poweredOn = false
	w.hwBriSent = -1
	w.hasLastRGB = false
	w.backoffDur = 2 * time.Second
	w.backoffUntil = time.Time{}
	w.lastActiveAt = time.Now()
	w.setStatus("connected", "")

	if w.proto == ProtocolElkBledob {
		if err := w.writeRawLocked(BuildElkTimeSyncPacket(time.Now())); err == nil {
			time.Sleep(bleHandshakeDelay)
		}
	}
	return nil
}

func resolveWriteCharacteristic(dev bluetooth.Device, proto string) (bluetooth.DeviceCharacteristic, error) {
	services, err := dev.DiscoverServices(nil)
	if err != nil {
		return bluetooth.DeviceCharacteristic{}, fmt.Errorf("service discovery failed: %w", err)
	}

	if proto == ProtocolElkBledob {
		targetUUID := strings.ToLower(ElkWriteCharUUID)
		for _, svc := range services {
			chars, err := svc.DiscoverCharacteristics(nil)
			if err != nil {
				continue
			}
			for _, c := range chars {
				if strings.ToLower(c.UUID().String()) == targetUUID {
					return c, nil
				}
			}
		}
		return bluetooth.DeviceCharacteristic{}, fmt.Errorf("device does not expose ELK-BLEDOB write characteristic (0xfff3)")
	}

	// HappyLighting / QHM / Triones: check 0xffd9, then 0xffe9, then first vendor characteristic.
	var fallback bluetooth.DeviceCharacteristic
	hasFallback := false
	for _, svc := range services {
		svcUUID := strings.ToLower(svc.UUID().String())
		chars, err := svc.DiscoverCharacteristics(nil)
		if err != nil {
			continue
		}
		for _, c := range chars {
			cu := strings.ToLower(c.UUID().String())
			for _, known := range HappyWriteCharUUIDs {
				if cu == known {
					return c, nil
				}
			}
			if !hasFallback && !strings.HasPrefix(svcUUID, "0000180") {
				fallback = c
				hasFallback = true
			}
		}
	}
	if hasFallback {
		return fallback, nil
	}
	return bluetooth.DeviceCharacteristic{}, fmt.Errorf("device does not expose a HappyLighting write characteristic (0xffd9/0xffe9)")
}

func (w *bleDeviceWorker) writeRawLocked(data []byte) error {
	if !w.connected || !w.hasWriteChar {
		return fmt.Errorf("not connected")
	}
	var err error
	if !w.useWriteResp {
		_, err = w.writeChar.WriteWithoutResponse(data)
		if err != nil && strings.Contains(strings.ToLower(err.Error()), "not supported") {
			w.useWriteResp = true
			_, err = w.writeChar.Write(data)
		}
	} else {
		_, err = w.writeChar.Write(data)
	}
	if err == nil {
		w.lastActiveAt = time.Now()
	}
	return err
}

func (w *bleDeviceWorker) ensurePoweredOnLocked() error {
	if w.poweredOn {
		return nil
	}
	if err := w.writeRawLocked(BuildPowerPacket(w.proto, true)); err != nil {
		return err
	}
	time.Sleep(bleHandshakeDelay)
	w.poweredOn = true
	w.hwBriSent = -1
	return nil
}

func (w *bleDeviceWorker) syncBrightnessLocked(briPct int) error {
	if !ProtocolUsesHWBrightness(w.proto) {
		w.hwBriSent = 100
		return nil
	}
	if briPct < 1 {
		briPct = 1
	}
	if briPct > 100 {
		briPct = 100
	}
	if w.hwBriSent == briPct {
		return nil
	}
	time.Sleep(bleHandshakeDelay)
	if err := w.writeRawLocked(BuildElkBrightnessPacket(briPct)); err != nil {
		return err
	}
	w.hwBriSent = briPct
	return nil
}

func (w *bleDeviceWorker) disconnectLocked(powerOff bool) {
	if w.connected {
		if powerOff && w.hasWriteChar {
			_ = w.writeRawLocked(BuildRGBPacket(w.proto, 0, 0, 0, "rgb"))
			time.Sleep(bleBlackoutDelay)
			_ = w.writeRawLocked(BuildPowerPacket(w.proto, false))
		}
		_ = w.device.Disconnect()
	}
	w.connected = false
	w.hasWriteChar = false
	w.poweredOn = false
	w.hwBriSent = -1
	w.hasLastRGB = false
	if w.getStatus().State != "error" {
		w.setStatus("disconnected", "")
	}
}

func (w *bleDeviceWorker) close(powerOff bool) {
	w.once.Do(func() { close(w.stopCh) })
	w.ioMu.Lock()
	w.disconnectLocked(powerOff)
	w.ioMu.Unlock()
}

func (w *bleDeviceWorker) runTestSweep(ctx context.Context, proto, order string, briPct int, duration time.Duration) error {
	if duration <= 0 {
		duration = 2 * time.Second
	}
	if briPct < 5 {
		briPct = 5
	}
	if briPct > 100 {
		briPct = 100
	}
	usesHWBr := ProtocolUsesHWBrightness(proto)
	rgbScale := 1.0
	if !usesHWBr {
		rgbScale = float64(briPct) / 100.0
	}

	w.ioMu.Lock()
	defer w.ioMu.Unlock()
	w.backoffUntil = time.Time{}
	w.backoffDur = 2 * time.Second

	if err := w.connectLocked(ctx, proto); err != nil {
		return err
	}
	if err := w.ensurePoweredOnLocked(); err != nil {
		w.disconnectLocked(false)
		w.setStatus("error", err.Error())
		return err
	}

	// Brief Red -> Green -> Blue wire-order check so swapped BGR/GRB strips
	// are immediately obvious, followed by a smooth OKLCH rainbow sweep.
	calColors := [][3]uint8{{255, 0, 0}, {0, 255, 0}, {0, 0, 255}}
	for idx, c := range calColors {
		if ctx.Err() != nil {
			break
		}
		sr := uint8(math.Round(float64(c[0]) * rgbScale))
		sg := uint8(math.Round(float64(c[1]) * rgbScale))
		sb := uint8(math.Round(float64(c[2]) * rgbScale))
		if err := w.writeRawLocked(BuildRGBPacket(w.proto, sr, sg, sb, order)); err != nil {
			w.disconnectLocked(false)
			w.setStatus("error", err.Error())
			return err
		}
		if idx == 0 && usesHWBr {
			if err := w.syncBrightnessLocked(briPct); err != nil {
				w.disconnectLocked(false)
				w.setStatus("error", err.Error())
				return err
			}
		}
		time.Sleep(320 * time.Millisecond)
	}

	rainbowDur := duration - 960*time.Millisecond
	if rainbowDur < 800*time.Millisecond {
		rainbowDur = 800 * time.Millisecond
	}
	steps := int(math.Round(rainbowDur.Seconds() * 15.0))
	if steps < 12 {
		steps = 12
	}
	stepDelay := rainbowDur / time.Duration(steps)
	for i := 0; i < steps; i++ {
		if ctx.Err() != nil {
			break
		}
		u := float64(i) / float64(steps-1)
		hue := math.Mod(u*360.0, 360.0)
		r, g, b := OKLCHToRGB(0.74, 0.26, hue)
		sr := uint8(math.Round(float64(r) * rgbScale))
		sg := uint8(math.Round(float64(g) * rgbScale))
		sb := uint8(math.Round(float64(b) * rgbScale))
		if err := w.writeRawLocked(BuildRGBPacket(w.proto, sr, sg, sb, order)); err != nil {
			w.disconnectLocked(false)
			w.setStatus("error", err.Error())
			return err
		}
		time.Sleep(stepDelay)
	}
	_ = w.writeRawLocked(BuildRGBPacket(w.proto, 0, 0, 0, order))
	time.Sleep(bleBlackoutDelay)
	_ = w.writeRawLocked(BuildPowerPacket(w.proto, false))
	w.poweredOn = false
	w.hwBriSent = -1
	w.hasLastRGB = false
	w.lastActiveAt = time.Now()
	return nil
}

func (w *bleDeviceWorker) loop() {
	var handledSeq uint64
	idleTimer := time.NewTimer(bleIdleDisconnect)
	defer idleTimer.Stop()

	for {
		w.stateMu.Lock()
		seq := w.pendingSeq
		frame := w.pending
		w.stateMu.Unlock()

		if seq == handledSeq || frame == nil {
			idleTimer.Reset(5 * time.Second)
			select {
			case <-w.stopCh:
				return
			case <-w.wakeCh:
				continue
			case <-idleTimer.C:
				w.ioMu.Lock()
				if w.connected && time.Since(w.lastActiveAt) >= bleIdleDisconnect {
					log.Printf("BLE %s: idle disconnect after %v", w.address, bleIdleDisconnect)
					w.disconnectLocked(false)
				}
				w.ioMu.Unlock()
				continue
			}
		}

		now := time.Now()
		w.ioMu.Lock()
		inBackoff := !w.connected && now.Before(w.backoffUntil)
		waitBackoff := time.Until(w.backoffUntil)
		isConn := w.connected
		sinceWrite := now.Sub(w.lastWriteAt)

		// Deduplication check
		skipDup := false
		if !frame.blackout && w.connected && w.poweredOn && w.proto == frame.proto && w.hasLastRGB {
			hwMatch := !ProtocolUsesHWBrightness(frame.proto) || w.hwBriSent == frame.briPct
			if hwMatch {
				dr := absDiffU8(frame.r, w.lastR)
				dg := absDiffU8(frame.g, w.lastG)
				db := absDiffU8(frame.b, w.lastB)
				isZeroEdge := (frame.r == 0 && frame.g == 0 && frame.b == 0) && (w.lastR != 0 || w.lastG != 0 || w.lastB != 0)
				if dr < bleDeltaThreshold && dg < bleDeltaThreshold && db < bleDeltaThreshold && !isZeroEdge {
					skipDup = true
				}
			}
		}
		w.ioMu.Unlock()

		if inBackoff {
			handledSeq = seq
			if frame.blackout {
				continue
			}
			if waitBackoff > 250*time.Millisecond {
				waitBackoff = 250 * time.Millisecond
			}
			select {
			case <-w.stopCh:
				return
			case <-time.After(waitBackoff):
			}
			continue
		}

		if frame.blackout && !isConn {
			handledSeq = seq
			continue
		}
		if skipDup {
			handledSeq = seq
			continue
		}
		if !frame.blackout && sinceWrite < bleMinFrameInterval {
			select {
			case <-w.stopCh:
				return
			case <-time.After(bleMinFrameInterval - sinceWrite):
			}
			continue
		}

		handledSeq = seq
		ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
		w.ioMu.Lock()
		var err error
		if frame.blackout {
			if w.connected {
				err = w.writeRawLocked(BuildRGBPacket(w.proto, 0, 0, 0, frame.order))
				if err == nil && frame.powerOff {
					time.Sleep(bleBlackoutDelay)
					err = w.writeRawLocked(BuildPowerPacket(w.proto, false))
				}
				if err == nil {
					w.poweredOn = false
					w.hwBriSent = -1
					w.hasLastRGB = true
					w.lastR, w.lastG, w.lastB = 0, 0, 0
					w.lastWriteAt = time.Now()
				}
			}
		} else {
			if err = w.connectLocked(ctx, frame.proto); err == nil {
				if err = w.ensurePoweredOnLocked(); err == nil {
					if err = w.writeRawLocked(BuildRGBPacket(w.proto, frame.r, frame.g, frame.b, frame.order)); err == nil {
						err = w.syncBrightnessLocked(frame.briPct)
					}
				}
			}
			if err == nil {
				w.hasLastRGB = true
				w.lastR, w.lastG, w.lastB = frame.r, frame.g, frame.b
				w.lastWriteAt = time.Now()
			}
		}
		if err != nil {
			log.Printf("BLE %s (%s): %v", w.address, frame.proto, err)
			w.setStatus("error", err.Error())
			w.backoffUntil = time.Now().Add(w.backoffDur)
			w.backoffDur *= 2
			if w.backoffDur > bleMaxBackoff {
				w.backoffDur = bleMaxBackoff
			}
			w.disconnectLocked(false)
		}
		w.ioMu.Unlock()
		cancel()
	}
}

func absDiffU8(a, b uint8) int {
	if a >= b {
		return int(a - b)
	}
	return int(b - a)
}
