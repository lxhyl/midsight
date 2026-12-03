// Midsight is a menu bar app that reads the clipboard (and never writes it)
// and warns when a copied Solana address is a poisoned lookalike.
//
// This is the D1 trial: tray, flyout, clipboard watching with the privacy
// filter, local lookalike and clipper checks, notifications and the alert
// window. The address book, the Worker checks and the token card follow.
package main

import (
	"context"
	_ "embed"
	"fmt"
	"log"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/transfer"

	"github.com/WatchPugDao/midsight/app/internal/addr"
	"github.com/WatchPugDao/midsight/app/internal/guard"
)

//go:embed resources/tray-template.png
var trayIcon []byte

//go:embed resources/tray-red.png
var trayAlertIcon []byte

// debug logs what the clipboard watcher decided, never what it read:
// a category, and for addresses only their short form.
var debug = os.Getenv("MIDSIGHT_DEBUG") != ""

func logf(format string, args ...any) {
	if debug {
		log.Printf(format, args...)
	}
}

// Level is a check's verdict.
type Level string

const (
	LevelOK    Level = "ok"
	LevelInfo  Level = "info"
	LevelBlock Level = "block"
)

// Check is one copied address and what Midsight concluded.
type Check struct {
	Address string    `json:"address"`
	Short   string    `json:"short"`
	Level   Level     `json:"level"`
	Title   string    `json:"title"`
	Detail  string    `json:"detail"`
	Similar string    `json:"similar,omitempty"` // the address it imitates
	Label   string    `json:"label,omitempty"`   // the name of the known address
	At      time.Time `json:"at"`
}

// Known is an address the user trusts. The trial knows one, the test
// wallet; the address book replaces this list.
type Known struct {
	Address string
	Label   string
}

var known = []Known{{Address: "3MRS7MGBz7nuffosoqmFGmJBXXmpyMm8TQKEufZc7MqU", Label: "Test wallet"}}

// Checked tells open pages about each new check.
var Checked = mygo.NewEvent[Check]("checked")

// Midsight is the service the pages call.
type Midsight struct {
	mu      sync.Mutex
	recent  []Check
	paused  bool
	dismiss func()
}

// DismissAlert closes the warning window.
func (m *Midsight) DismissAlert() {
	if m.dismiss != nil {
		m.dismiss()
	}
}

// Recent returns the latest checks, newest first.
func (m *Midsight) Recent() []Check {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.recent)
}

// Latest returns the newest check, or an empty one.
func (m *Midsight) Latest() Check {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.recent) == 0 {
		return Check{}
	}
	return m.recent[0]
}

// SetPaused stops or resumes watching the clipboard.
func (m *Midsight) SetPaused(p bool) {
	m.mu.Lock()
	m.paused = p
	m.mu.Unlock()
}

// Paused reports whether watching is paused.
func (m *Midsight) Paused() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.paused
}

func (m *Midsight) add(c Check) {
	m.mu.Lock()
	m.recent = append([]Check{c}, m.recent...)
	if len(m.recent) > 50 {
		m.recent = m.recent[:50]
	}
	m.mu.Unlock()
}

// judge applies the local rules: R1/R2 known, R3 lookalike, R9 clipper.
func judge(a string, hijack *guard.Hijack, now time.Time) Check {
	c := Check{Address: a, Short: addr.Short(a), At: now}
	if hijack != nil {
		c.Level, c.Similar = LevelBlock, hijack.Copied
		c.Title = "Your clipboard was changed"
		c.Detail = fmt.Sprintf("You copied %s, and %s later the clipboard held %s, which only looks like it. "+
			"Something on this computer may be swapping addresses. Do not paste it.",
			addr.Short(hijack.Copied), hijack.After.Round(10*time.Millisecond), addr.Short(a))
		return c
	}
	for _, k := range known {
		if k.Address == a {
			c.Level, c.Label = LevelOK, k.Label
			c.Title = k.Label
			c.Detail = "Exactly the address you saved."
			return c
		}
	}
	for _, k := range known {
		if addr.Lookalike(a, k.Address, 3) {
			p, s := addr.CommonEnds(a, k.Address)
			c.Level, c.Similar, c.Label = LevelBlock, k.Address, k.Label
			c.Title = "Not " + k.Label
			c.Detail = fmt.Sprintf("Same first %d and last %d characters as %s (%s), but a different middle. "+
				"This is how poisoned addresses look.", p, s, k.Label, addr.Short(k.Address))
			return c
		}
	}
	c.Level = LevelInfo
	c.Title = "First time you see this address"
	c.Detail = "It matches nothing you saved."
	return c
}

type app struct {
	svc     *Midsight
	tray    *mygo.Tray
	panel   *mygo.Window
	alert   *mygo.Window
	clipper guard.Clipper
	alerted bool
}

// onClipboard runs on the main thread after each clipboard change.
func (a *app) onClipboard() {
	if a.svc.Paused() {
		return
	}
	if !guard.MayRead(mygo.Clipboard.AvailableFormats()) {
		logf("clipboard: skipped (private marker or no text)")
		a.clipper.Forget()
		return
	}
	start := time.Now()
	text, err := mygo.Clipboard.ReadFormat(transfer.Text)
	if d := time.Since(start); d > 500*time.Millisecond {
		logf("clipboard: read took %s (a privacy prompt?)", d.Round(time.Millisecond))
	}
	if err != nil {
		logf("clipboard: read failed: %v", err)
		return
	}
	a1, ok := guard.Address(text)
	clear(text)
	if !ok {
		logf("clipboard: not an address")
		a.clipper.Forget()
		return
	}
	now := time.Now()
	var hijack *guard.Hijack
	switch seen, h := a.clipper.Observe(a1, now); seen {
	case guard.Repeat:
		logf("clipboard: same copy reported again")
		return
	case guard.Hijacked:
		hijack = &h
	}
	c := judge(a1, hijack, now)
	logf("clipboard: %s %s", c.Level, c.Short)
	a.svc.add(c)
	_ = Checked.Broadcast(c)
	a.notify(c)
}

func (a *app) notify(c Check) {
	n := mygo.NewNotification(mygo.NotificationOptions{
		Title:  map[Level]string{LevelOK: "✅ ", LevelInfo: "", LevelBlock: "⛔ "}[c.Level] + c.Title,
		Body:   c.Short + " · " + c.Detail,
		Group:  "checks",
		Silent: c.Level != LevelBlock,
	})
	n.OnClick(func() { mygo.RunOnMain(a.openPanel) })
	// Show waits for the user's answer the first time on macOS: never on
	// the main thread, which must keep watching the clipboard.
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		if err := n.ShowContext(ctx); err != nil {
			logf("notification: %v", err)
		}
	}()
	if c.Level == LevelBlock {
		a.setAlert(true)
		a.showAlert()
	}
}

func (a *app) setAlert(on bool) {
	if a.alerted == on {
		return
	}
	a.alerted = on
	icon, template := trayIcon, true
	if on {
		icon, template = trayAlertIcon, false
	}
	if err := a.tray.SetIcon(icon, template); err != nil {
		logf("tray: set icon (alert %v): %v", on, err)
	} else {
		logf("tray: alert %v", on)
	}
}

// showAlert opens the very prominent warning: a window above all others in
// the middle of the screen.
func (a *app) showAlert() {
	if a.alert != nil {
		a.alert.Close()
	}
	a.alert = mygo.NewWindow(mygo.WindowOptions{
		Title:             "Midsight warning",
		URL:               "/?view=alert",
		Width:             560,
		Height:            420,
		AlwaysOnTop:       true,
		DisableResize:     true,
		DisableMinimize:   true,
		DisableMaximize:   true,
		DisableFullScreen: true,
		BackgroundColor:   "light-dark(#ffffff, #1c1c1e)",
	})
	a.alert.Center()
	a.alert.Focus()
	w := a.alert
	w.OnClosed(func() {
		logf("alert: closed")
		if a.alert == w {
			a.alert = nil
			a.setAlert(false)
		}
	})
}

// openPanel opens the flyout below the menu bar icon, or closes it.
func (a *app) openPanel() {
	if a.panel != nil {
		a.panel.Close()
		return
	}
	a.panel = mygo.NewFlyout(mygo.FlyoutOptions{
		Tray:      a.tray,
		Placement: mygo.PlacementBottom,
		Gap:       4,
		Width:     360,
		Height:    440,
		Focusable: true,
		Shadow:    true,
		URL:       "/?view=panel",
	})
	a.panel.OnClosed(func() { a.panel = nil })
}

func (a *app) ready() {
	var err error
	a.tray, err = mygo.NewTray(mygo.TrayOptions{
		Icon:           trayIcon,
		IconIsTemplate: true,
		ToolTip:        "Midsight: watching copied addresses",
	})
	if err != nil {
		log.Fatal("tray: ", err)
	}
	pause := &mygo.MenuItem{Label: "Pause watching", Type: mygo.MenuItemCheckbox}
	pause.Click = func(it *mygo.MenuItem, _ *mygo.Window) { a.svc.SetPaused(it.Checked) }
	menu := mygo.NewMenu([]*mygo.MenuItem{
		{Label: "Open Midsight", Click: func(*mygo.MenuItem, *mygo.Window) { a.openPanel() }},
		pause,
		mygo.Separator(),
		{Role: mygo.RoleQuit},
	})
	a.tray.OnClick(a.openPanel)
	a.tray.OnRightClick(func() {
		if a.panel != nil {
			a.panel.Close()
		}
		a.tray.SetMenu(menu)
		defer a.tray.SetMenu(nil)
		a.tray.PopUpMenu()
	})
	mygo.Clipboard.OnChanged(a.onClipboard)
	mygo.App.OnWillQuit(func(*mygo.QuitEvent) { a.tray.Destroy() })
	logf("midsight: watching the clipboard")
}

func main() {
	svc := &Midsight{}
	mygo.Bind(svc)
	a := &app{svc: svc}
	svc.dismiss = func() {
		mygo.RunOnMain(func() { // a.alert belongs to the main thread
			if a.alert != nil {
				a.alert.Close()
			}
		})
	}
	mygo.App.SetActivationPolicy(mygo.ActivationPolicyAccessory)
	mygo.App.OnWindowAllClosed(func() {}) // a menu bar app keeps running
	mygo.App.WhenReady(a.ready)
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
