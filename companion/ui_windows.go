//go:build windows

package main

import (
	_ "embed"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/lxn/walk"
	. "github.com/lxn/walk/declarative"
	"github.com/lxn/win"
)

//go:embed assets/icon.ico
var trayIconData []byte

const (
	hintServer  = "Examples: 192.168.1.10:6969 · rainy.example.com"
	hintAccount = "The password is not saved; the session is encrypted with your Windows account."
)

type windowsUI struct {
	mw           *walk.MainWindow
	notify       *walk.NotifyIcon
	statusAction *walk.Action
	bridgeAction *walk.Action
	pauseAction  *walk.Action
	setupOpen    bool
}

func (a *app) winUI() *windowsUI {
	return a.platformUI.(*windowsUI)
}

func (a *app) runPlatform(forceSetup bool) error {
	ui := &windowsUI{}
	a.platformUI = ui

	if err := a.createWindow(ui); err != nil {
		return err
	}
	if err := a.setupTray(ui); err != nil {
		return err
	}

	a.uiMu.Lock()
	a.onStatus = func(text string) {
		ui.mw.Synchronize(func() {
			if ui.statusAction != nil {
				_ = ui.statusAction.SetText(text)
			}
			if ui.notify != nil {
				_ = ui.notify.SetToolTip(appName + " Companion — " + text)
			}
		})
	}
	a.onBridgeStatus = func(text string) {
		ui.mw.Synchronize(func() {
			if ui.bridgeAction != nil {
				_ = ui.bridgeAction.SetText("BLE Bridge: " + text)
			}
		})
	}
	a.uiMu.Unlock()

	if forceSetup || a.currentClient() == nil {
		ui.mw.Synchronize(a.openSetup)
	}

	ui.mw.Run()
	if ui.notify != nil {
		_ = ui.notify.Dispose()
	}
	return nil
}

func (a *app) createWindow(ui *windowsUI) error {
	return MainWindow{
		AssignTo: &ui.mw,
		Title:    appName + " Companion",
		Visible:  false,
		Layout:   VBox{},
	}.Create()
}

func (a *app) setupTray(ui *windowsUI) error {
	iconPath := filepath.Join(configDir(), "tray.ico")
	if err := os.MkdirAll(configDir(), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(iconPath, trayIconData, 0o600); err != nil {
		return err
	}
	icon, err := walk.NewIconFromFile(iconPath)
	if err != nil {
		return err
	}
	ni, err := walk.NewNotifyIcon(ui.mw)
	if err != nil {
		return err
	}
	ui.notify = ni
	if err := ni.SetIcon(icon); err != nil {
		return err
	}
	if err := ni.SetToolTip(appName + " Companion"); err != nil {
		return err
	}

	menu := ni.ContextMenu().Actions()

	ui.statusAction = walk.NewAction()
	_ = ui.statusAction.SetText("Not configured")
	_ = ui.statusAction.SetEnabled(false)
	_ = menu.Add(ui.statusAction)

	if a.enableBLE {
		ui.bridgeAction = walk.NewAction()
		_ = ui.bridgeAction.SetText("BLE Bridge: Waiting…")
		_ = ui.bridgeAction.SetEnabled(false)
		_ = menu.Add(ui.bridgeAction)
	}

	_ = menu.Add(walk.NewSeparatorAction())

	ui.pauseAction = walk.NewAction()
	_ = ui.pauseAction.SetText("Pause publishing")
	ui.pauseAction.Triggered().Attach(a.togglePause)
	_ = menu.Add(ui.pauseAction)

	configure := walk.NewAction()
	_ = configure.SetText("Settings…")
	configure.Triggered().Attach(a.openSetup)
	_ = menu.Add(configure)

	_ = menu.Add(walk.NewSeparatorAction())
	quit := walk.NewAction()
	_ = quit.SetText("Quit")
	quit.Triggered().Attach(func() { ui.mw.Close() })
	_ = menu.Add(quit)

	return ni.SetVisible(true)
}

func (a *app) togglePause() {
	ui := a.winUI()
	paused := !a.paused.Load()
	a.paused.Store(paused)
	if paused {
		_ = ui.pauseAction.SetText("Resume publishing")
	} else {
		_ = ui.pauseAction.SetText("Pause publishing")
	}
}

func (a *app) openSetup() {
	ui := a.winUI()
	if ui.setupOpen {
		return
	}
	ui.setupOpen = true
	defer func() {
		ui.setupOpen = false
		ui.mw.SetVisible(false)
	}()

	a.cfgMu.Lock()
	server := a.cfg.Server
	a.cfgMu.Unlock()

	var dlg *walk.Dialog
	var serverLE, emailLE, passLE *walk.LineEdit
	var msg *walk.TextLabel
	var serverLabel *walk.Label
	var serverPage, accountPage *walk.Composite
	var nextBtn, loginBtn, backBtn, cancelBtn *walk.PushButton
	var chosen string

	decl := Dialog{
		AssignTo:      &dlg,
		Title:         appName + " Companion — settings",
		MinSize:       Size{Width: 460, Height: 230},
		Layout:        VBox{},
		DefaultButton: &nextBtn,
		CancelButton:  &cancelBtn,
		Children: []Widget{
			Composite{
				AssignTo: &serverPage,
				Layout:   VBox{},
				Children: []Widget{
					Label{Text: "Step 1 of 2 · Rainy server address:"},
					LineEdit{AssignTo: &serverLE, Text: server},
					VSpacer{},
					Composite{
						Layout: HBox{},
						Children: []Widget{
							HSpacer{},
							PushButton{
								AssignTo: &nextBtn,
								Text:     "Next",
								OnClicked: func() {
									srv := normalizeServer(serverLE.Text())
									if srv == "" {
										_ = msg.SetText("Enter the server address.")
										return
									}
									nextBtn.SetEnabled(false)
									_ = msg.SetText("Checking the server…")
									go func() {
										err := NewConnectClient(srv, "").CheckServer()
										ui.mw.Synchronize(func() {
											nextBtn.SetEnabled(true)
											if err != nil {
												_ = msg.SetText(err.Error())
												return
											}
											chosen = srv
											_ = serverLabel.SetText("Step 2 of 2 · Server: " + srv)
											serverPage.SetVisible(false)
											accountPage.SetVisible(true)
											_ = dlg.SetDefaultButton(loginBtn)
											_ = msg.SetText(hintAccount)
											emailLE.SetFocus()
										})
									}()
								},
							},
						},
					},
				},
			},
			Composite{
				AssignTo: &accountPage,
				Visible:  false,
				Layout:   VBox{},
				Children: []Widget{
					Label{AssignTo: &serverLabel, Text: "Step 2 of 2"},
					Label{Text: "Email:"},
					LineEdit{AssignTo: &emailLE},
					Label{Text: "Password:"},
					LineEdit{AssignTo: &passLE, PasswordMode: true},
					Composite{
						Layout: HBox{},
						Children: []Widget{
							PushButton{
								AssignTo: &backBtn,
								Text:     "Back",
								OnClicked: func() {
									accountPage.SetVisible(false)
									serverPage.SetVisible(true)
									_ = dlg.SetDefaultButton(nextBtn)
									_ = msg.SetText(hintServer)
									serverLE.SetFocus()
								},
							},
							HSpacer{},
							PushButton{
								AssignTo: &loginBtn,
								Text:     "Sign in",
								OnClicked: func() {
									email := strings.TrimSpace(emailLE.Text())
									password := passLE.Text()
									if email == "" || password == "" {
										_ = msg.SetText("Enter your email and password.")
										return
									}
									loginBtn.SetEnabled(false)
									backBtn.SetEnabled(false)
									go a.login(ui, chosen, email, password, msg, func(ok bool) {
										loginBtn.SetEnabled(true)
										backBtn.SetEnabled(true)
										if ok {
											dlg.Accept()
										}
									})
								},
							},
						},
					},
				},
			},
			TextLabel{AssignTo: &msg, Text: hintServer},
			Composite{
				Layout: HBox{},
				Children: []Widget{
					HSpacer{},
					PushButton{
						AssignTo:  &cancelBtn,
						Text:      "Cancel",
						OnClicked: func() { dlg.Cancel() },
					},
				},
			},
		},
	}

	if err := decl.Create(nil); err != nil {
		log.Printf("could not open settings: %v", err)
		return
	}
	dlg.Show()
	centerWindow(dlg)
	dlg.Run()
}

func centerWindow(w walk.Window) {
	b := w.BoundsPixels()
	sw := int(win.GetSystemMetrics(win.SM_CXSCREEN))
	sh := int(win.GetSystemMetrics(win.SM_CYSCREEN))
	_ = w.SetBoundsPixels(walk.Rectangle{
		X:      (sw - b.Width) / 2,
		Y:      (sh - b.Height) / 2,
		Width:  b.Width,
		Height: b.Height,
	})
}

func (a *app) login(ui *windowsUI, srv, email, password string, msg *walk.TextLabel, done func(ok bool)) {
	say := func(text string) {
		ui.mw.Synchronize(func() { _ = msg.SetText(text) })
	}
	fail := func(err error) {
		ui.mw.Synchronize(func() {
			_ = msg.SetText(err.Error())
			done(false)
		})
	}

	client := NewConnectClient(srv, "")
	say("Signing in…")
	token, username, err := client.Login(email, password)
	if err != nil {
		fail(err)
		return
	}

	say("Validating the session…")
	client.cookie = token
	if _, err := client.Me(); err != nil {
		fail(fmt.Errorf("sign-in worked, but the session could not be validated: %w", err))
		return
	}

	ui.mw.Synchronize(func() {
		if err := a.adopt(client, token, srv); err != nil {
			_ = msg.SetText("Could not save the session: " + err.Error())
			done(false)
			return
		}
		a.setStatus("Connected as " + username)
		done(true)
	})
}
