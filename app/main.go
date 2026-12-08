// Midsight is a menu bar app that reads the clipboard (and never writes it)
// and warns when a copied Solana address is a poisoned lookalike, a forged
// one, or not a wallet at all.
package main

import (
	_ "embed"
	"errors"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"

	"github.com/egoist/mygo"

	"github.com/WatchPugDao/midsight/app/internal/api"
	"github.com/WatchPugDao/midsight/app/internal/direct"
	"github.com/WatchPugDao/midsight/app/internal/fingerprint"
	"github.com/WatchPugDao/midsight/app/internal/guard"
	"github.com/WatchPugDao/midsight/app/internal/store"
)

//go:embed resources/tray-template.png
var trayIcon []byte

//go:embed resources/tray-red.png
var trayAlertIcon []byte

// debug logs what Midsight decided, never what it read: a category, and
// for addresses only their short form.
var debug = os.Getenv("MIDSIGHT_DEBUG") != ""

func logf(format string, args ...any) {
	if debug {
		log.Printf(format, args...)
	}
}

func platform() string { return runtime.GOOS }

// testHooks, set by test builds only, binds what tests drive the app with.
var testHooks func(*app)

type app struct {
	store *store.Store
	api   *api.Client
	key   []byte
	sync  syncer
	// direct is set while the user's own CoinGecko key is saved.
	direct atomic.Pointer[direct.Client]

	mu     sync.Mutex
	recent []Check

	// Main thread only.
	tray        *mygo.Tray
	pause       *mygo.MenuItem
	menu        *mygo.Menu
	panel       *mygo.Window
	alert       *mygo.Window
	main        *mygo.Window
	clipper     guard.Clipper
	alerted     bool
	latestAlert Check
}

func (a *app) fingerprint(address string) string { return fingerprint.Of(a.key, address) }

func (a *app) changed() {
	if err := Changed.Broadcast(0); err != nil {
		logf("broadcast: %v", err)
	}
}

// loadKey returns the fingerprint key: from the system's credential store,
// or a file in the app's data folder where there is none.
func loadKey(dir string) []byte {
	const name = "fingerprint-key"
	k, err := mygo.Secrets.Get(name)
	if err == nil && len(k) == 32 {
		return k
	}
	path := filepath.Join(dir, name)
	if k, err := os.ReadFile(path); err == nil && len(k) == 32 {
		return k
	}
	if err != nil && !errors.Is(err, mygo.ErrSecretNotFound) {
		// The store holds a key but would not give it (locked, or access
		// denied). A new one saved over it would change every fingerprint
		// the user knows, so this session gets a key of its own.
		logf("secrets: %v; fingerprints are for this session only", err)
		return fingerprint.NewKey()
	}
	k = fingerprint.NewKey()
	if err := mygo.Secrets.Set(name, k); err != nil {
		logf("secrets: %v; keeping the key in a file", err)
		_ = os.WriteFile(path, k, 0o600)
	}
	return k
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
	}
}

// Window sizes. A page that needs more height asks for it (Midsight.Fit):
// a window only grows, up to its max, which fits a 13-inch screen.
const (
	alertWidth     = 600
	alertHeight    = 520
	alertMaxHeight = 800
	panelWidth     = 380
	panelHeight    = 560
	panelMaxHeight = 760
	mainHeight     = 640
	mainMaxHeight  = 780
	screenMargin   = 24 // room Fit leaves between a grown window and the screen's edges
)

// showAlert opens the very prominent warning: a window above all others in
// the middle of the screen. Pages read the check it shows from Alert().
func (a *app) showAlert() {
	// The old window's close handler runs inside Close; with a.alert cleared
	// first, it leaves the tray red for the new warning.
	if old := a.alert; old != nil {
		a.alert = nil
		old.Close()
	}
	a.alert = mygo.NewWindow(mygo.WindowOptions{
		Title:             "Midsight warning",
		URL:               "/?view=alert",
		Width:             alertWidth,
		Height:            alertHeight,
		AlwaysOnTop:       true,
		DisableResize:     true,
		DisableMinimize:   true,
		DisableMaximize:   true,
		DisableFullScreen: true,
		TitleBarStyle:     mygo.TitleBarHiddenInset,
		BackgroundColor:   "light-dark(#fffafa, #1d1414)",
	})
	a.alert.Center()
	a.alert.Focus()
	w := a.alert
	w.OnClosed(func() {
		if a.alert == w {
			a.alert = nil
			a.setAlert(false)
		}
	})
}

// openPanel opens the panel under the menu bar icon, or closes it.
func (a *app) openPanel() {
	if a.panel != nil {
		a.panel.Close()
		return
	}
	opts := mygo.FlyoutOptions{
		Tray:         a.tray,
		Placement:    mygo.PlacementBottom,
		Gap:          6,
		Width:        panelWidth,
		Height:       panelHeight,
		Focusable:    true,
		Shadow:       true,
		CornerRadius: 16,
		URL:          "/?view=panel",
	}
	if runtime.GOOS == "darwin" {
		opts.Vibrancy = mygo.VibrancyGlass
	} else {
		opts.BackgroundColor = "light-dark(#f6f7f9, #1b1c20)"
	}
	a.panel = mygo.NewFlyout(opts)
	w := a.panel
	w.OnClosed(func() {
		if a.panel == w {
			a.panel = nil
		}
	})
}

// showMain brings the main window forward as it is, or opens it.
func (a *app) showMain() {
	if a.main != nil {
		a.main.Show()
		a.main.Focus()
		return
	}
	a.openMain("check")
}

// openMain shows the main window at a view.
func (a *app) openMain(view string) {
	if a.panel != nil {
		a.panel.Close()
	}
	if a.main != nil {
		_ = Navigate.Emit(a.main, view)
		a.main.Show()
		a.main.Focus()
		return
	}
	opts := mygo.WindowOptions{
		Title:         "Midsight",
		URL:           "/?view=main#" + view,
		Width:         920,
		Height:        mainHeight,
		MinWidth:      760,
		MinHeight:     520,
		TitleBarStyle: mygo.TitleBarHiddenInset,
	}
	if runtime.GOOS == "darwin" {
		opts.Vibrancy = mygo.VibrancySidebar
	} else {
		opts.Vibrancy = mygo.VibrancyMica
	}
	a.main = mygo.NewWindow(opts)
	a.main.Center()
	a.main.Focus()
	w := a.main
	w.OnClosed(func() {
		if a.main == w {
			a.main = nil
		}
	})
}

func (a *app) updateMenu() {
	if a.pause != nil {
		a.pause.Checked = a.store.Snapshot().Settings.Paused
	}
}

func (a *app) ready() {
	var err error
	a.tray, err = mygo.NewTray(mygo.TrayOptions{
		Icon:           trayIcon,
		IconIsTemplate: true,
		ToolTip:        "Midsight: checks the addresses you copy",
	})
	if err != nil {
		log.Fatal("tray: ", err)
	}
	a.pause = &mygo.MenuItem{Label: "Pause checks", Type: mygo.MenuItemCheckbox}
	a.pause.Click = func(it *mygo.MenuItem, _ *mygo.Window) {
		s := a.store.Snapshot().Settings
		s.Paused = it.Checked
		_ = a.store.SetSettings(s)
		a.changed()
	}
	a.updateMenu()
	open := func(view string) func(*mygo.MenuItem, *mygo.Window) {
		return func(*mygo.MenuItem, *mygo.Window) { a.openMain(view) }
	}
	a.menu = mygo.NewMenu([]*mygo.MenuItem{
		{Label: "Open Midsight", Click: func(*mygo.MenuItem, *mygo.Window) { a.openPanel() }},
		{Label: "Check an address…", Click: open("check")},
		{Label: "Address book", Click: open("contacts")},
		{Label: "Settings…", Click: open("settings")},
		mygo.Separator(),
		a.pause,
		mygo.Separator(),
		{Role: mygo.RoleQuit},
	})
	a.tray.OnClick(a.openPanel)
	a.tray.OnRightClick(func() {
		if a.panel != nil {
			a.panel.Close()
		}
		a.updateMenu()
		a.tray.SetMenu(a.menu)
		defer a.tray.SetMenu(nil)
		a.tray.PopUpMenu()
	})
	mygo.Clipboard.OnChanged(a.onClipboard)
	mygo.App.OnWillQuit(func(*mygo.QuitEvent) { a.tray.Destroy() })
	go a.refresher()
	if !a.store.Snapshot().SetupDone {
		a.openMain("setup")
	}
	logf("midsight: started")
}

func main() {
	// One Midsight at a time: opening it again, from the Start menu or a
	// shortcut, hands over to the running one, which shows its window.
	if !mygo.App.RequestSingleInstanceLock() {
		return
	}
	a := &app{api: api.New(), sync: syncer{states: map[string]syncState{}, kick: make(chan struct{}, 1)}}
	mygo.Bind(&Midsight{a: a})
	if testHooks != nil {
		testHooks(a)
	}
	// Midsight shows in the Dock (and the taskbar while a window is open on
	// Windows) as well as in the menu bar, and keeps running when its
	// windows close.
	mygo.App.OnWindowAllClosed(func() {})
	mygo.App.WhenReady(func() {
		dir, err := mygo.App.Path(mygo.PathUserData)
		if v := os.Getenv("MIDSIGHT_DATA"); v != "" {
			dir, err = v, os.MkdirAll(v, 0o700) // a separate profile, for testing
		}
		if err != nil {
			log.Fatal("data folder: ", err)
		}
		if a.store, err = store.Open(dir); err != nil {
			log.Fatal("data: ", err)
		}
		a.key = loadKey(dir)
		a.loadCoinGeckoKey()
		a.ready()
		// A click on the Dock icon, or opening the app again from
		// Launchpad, brings back the main window when none is showing.
		mygo.App.OnActivate(func(visible bool) {
			if !visible {
				a.showMain()
			}
		})
		mygo.App.OnSecondInstance(func([]string, string) { mygo.RunOnMain(a.showMain) })
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
