package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"github.com/WatchPugDao/midsight/app/internal/addr"
	"github.com/WatchPugDao/midsight/app/internal/direct"
	"github.com/WatchPugDao/midsight/app/internal/rules"
	"github.com/WatchPugDao/midsight/app/internal/store"
)

// Midsight is the service the pages call.
type Midsight struct{ a *app }

// Changed tells pages that wallets, contacts, histories or settings changed.
var Changed = mygo.NewEvent[int]("changed")

// Navigate tells the main window which view to show.
var Navigate = mygo.NewEvent[string]("navigate")

// WalletView is one of the user's wallets as pages show it.
type WalletView struct {
	Address     string    `json:"address"`
	Short       string    `json:"short"`
	Name        string    `json:"name"`
	Fingerprint string    `json:"fingerprint"`
	Sync        syncState `json:"sync"`
	Transfers   int       `json:"transfers"`
	Contacts    int       `json:"counterparties"`
	// Partial is set when the wallet had more transfers than were read.
	Partial bool `json:"partial"`
}

// ContactView is a contact as pages show it.
type ContactView struct {
	store.Contact
	Short       string `json:"short"`
	Fingerprint string `json:"fingerprint"`
}

// CheckRecordView is a saved check as pages show it.
type CheckRecordView struct {
	store.CheckRecord
	Short       string `json:"short"`
	Fingerprint string `json:"fingerprint"`
}

// State is what every page needs.
type State struct {
	SetupDone     bool `json:"setupDone"`
	Paused        bool `json:"paused"`
	QuietOK       bool `json:"quietOk"`
	LaunchAtLogin bool `json:"launchAtLogin"`
	// Local is on when fetching from CoinGecko with the user's own key;
	// HasKey when such a key is saved. The key itself never reaches pages.
	Local    bool          `json:"local"`
	HasKey   bool          `json:"hasKey"`
	KeyPlan  string        `json:"keyPlan"`
	Wallets  []WalletView  `json:"wallets"`
	Contacts []ContactView `json:"contacts"`
	Platform string        `json:"platform"`
	API      string        `json:"api"`
	Version  string        `json:"version"`
}

// State returns the current state.
func (m *Midsight) State() State {
	a := m.a
	d := a.store.Snapshot()
	s := State{
		SetupDone:     d.SetupDone,
		Paused:        d.Settings.Paused,
		QuietOK:       d.Settings.QuietOK,
		LaunchAtLogin: mygo.App.OpenAtLogin(),
		Local:         d.Settings.Local,
		HasKey:        a.direct.Load() != nil,
		KeyPlan:       d.Settings.KeyPlan,
		Platform:      platform(),
		API:           a.api.Base,
		Version:       mygo.App.Version(),
		Wallets:       []WalletView{},
		Contacts:      []ContactView{},
	}
	for _, w := range d.Wallets {
		v := WalletView{Address: w.Address, Short: addr.Short(w.Address), Name: w.Name, Fingerprint: a.fingerprint(w.Address), Sync: a.syncStatus(w.Address)}
		if h := a.store.History(w.Address); h != nil {
			v.Transfers, v.Contacts, v.Partial = h.Transfers, len(h.Counterparties), !h.Complete
		}
		s.Wallets = append(s.Wallets, v)
	}
	for _, c := range d.Contacts {
		s.Contacts = append(s.Contacts, ContactView{Contact: c, Short: addr.Short(c.Address), Fingerprint: a.fingerprint(c.Address)})
	}
	slices.SortFunc(s.Contacts, func(x, y ContactView) int {
		return later(y.LastUsed, y.AddedAt).Compare(later(x.LastUsed, x.AddedAt))
	})
	return s
}

func later(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

// Recent returns this session's checks, newest first.
func (m *Midsight) Recent() []Check {
	m.a.mu.Lock()
	defer m.a.mu.Unlock()
	return slices.Clone(m.a.recent)
}

// Alert returns the check the warning window shows.
func (m *Midsight) Alert() Check {
	m.a.mu.Lock()
	defer m.a.mu.Unlock()
	return m.a.latestAlert
}

// History returns the saved checks, newest first.
func (m *Midsight) History() []CheckRecordView {
	out := []CheckRecordView{}
	for _, r := range m.a.store.Snapshot().Checks {
		out = append(out, CheckRecordView{CheckRecord: r, Short: addr.Short(r.Address), Fingerprint: m.a.fingerprint(r.Address)})
	}
	return out
}

// ClearHistory forgets the saved checks.
func (m *Midsight) ClearHistory() error {
	err := m.a.store.ClearChecks()
	m.a.mu.Lock()
	m.a.recent = nil
	m.a.mu.Unlock()
	m.a.changed()
	return err
}

// Check checks an address the user typed or pasted into the app, and
// returns the final verdict.
func (m *Midsight) Check(address string) (Check, error) {
	a, ok := addr.Parse(address)
	if !ok {
		return Check{}, store.ErrNotAddress
	}
	done := make(chan Check, 2)
	mygo.RunOnMain(func() {
		m.a.check(a, nil, true, func(c Check) {
			m.a.record(c)
			if !c.Pending {
				done <- c
			}
		})
	})
	select {
	case c := <-done:
		return c, nil
	case <-time.After(30 * time.Second):
		return Check{}, errors.New("the check took too long")
	}
}

// imitation refuses a new address that looks like one the user already
// knows: saved, it would show green, and the genuine one red.
func (a *app) imitation(address string) error {
	in := a.input(strings.TrimSpace(address), nil, nil)
	for _, e := range slices.Concat(in.Wallets, in.Contacts) {
		if e.Address == in.Address {
			return nil
		}
	}
	if name, p, s, ok := rules.Imitates(in); ok {
		return fmt.Errorf("it looks like %s: same first %d and last %d characters", name, p, s)
	}
	return nil
}

// AddWallet adds one of the user's wallets and fetches its history.
func (m *Midsight) AddWallet(address, name string) (WalletView, error) {
	if err := m.a.imitation(address); err != nil {
		return WalletView{}, err
	}
	w, err := m.a.store.AddWallet(address, name)
	if err != nil {
		return WalletView{}, err
	}
	m.a.changed()
	// Through the refresher, so a failure is retried soon, and never two
	// fetches of one wallet at once.
	m.a.refreshNow()
	return WalletView{Address: w.Address, Short: addr.Short(w.Address), Name: w.Name, Fingerprint: m.a.fingerprint(w.Address)}, nil
}

// RemoveWallet removes a wallet; one must remain.
func (m *Midsight) RemoveWallet(address string) error {
	err := m.a.store.RemoveWallet(address)
	m.a.changed()
	return err
}

// RenameWallet renames a wallet.
func (m *Midsight) RenameWallet(address, name string) error {
	err := m.a.store.RenameWallet(address, name)
	m.a.changed()
	return err
}

// SaveContact adds an address to the address book, or renames it.
func (m *Midsight) SaveContact(address, name, source string) (ContactView, error) {
	if source == "" {
		source = "manual"
	}
	if err := m.a.imitation(address); err != nil {
		return ContactView{}, err
	}
	c, err := m.a.store.SaveContact(address, name, source)
	if err != nil {
		return ContactView{}, err
	}
	m.a.changed()
	return ContactView{Contact: c, Short: addr.Short(c.Address), Fingerprint: m.a.fingerprint(c.Address)}, nil
}

// NewContact is an address to import, with its name.
type NewContact struct {
	Address string `json:"address"`
	Name    string `json:"name"`
}

// ImportContacts saves addresses found in the wallets' histories.
func (m *Midsight) ImportContacts(list []NewContact) error {
	var errs []error
	for _, c := range list {
		if err := m.a.imitation(c.Address); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", addr.Short(c.Address), err))
			continue
		}
		if _, err := m.a.store.SaveContact(c.Address, c.Name, "history"); err != nil && !errors.Is(err, store.ErrExists) {
			errs = append(errs, err)
		}
	}
	m.a.changed()
	return errors.Join(errs...)
}

// RemoveContact removes an address from the address book.
func (m *Midsight) RemoveContact(address string) error {
	err := m.a.store.RemoveContact(address)
	m.a.changed()
	return err
}

// Scan returns what the wallets' histories show.
func (m *Midsight) Scan() Scan { return m.a.scan() }

// Refresh fetches the wallets' histories again.
func (m *Midsight) Refresh() { m.a.refreshNow() }

// SetPaused turns checks of copied addresses off or on. Paused, Midsight
// reads nothing that is copied.
func (m *Midsight) SetPaused(p bool) error {
	s := m.a.store.Snapshot().Settings
	s.Paused = p
	err := m.a.store.SetSettings(s)
	mygo.RunOnMain(m.a.updateMenu)
	m.a.changed()
	return err
}

// SetQuietOK turns notifications for known addresses off or on.
func (m *Midsight) SetQuietOK(q bool) error {
	s := m.a.store.Snapshot().Settings
	s.QuietOK = q
	err := m.a.store.SetSettings(s)
	m.a.changed()
	return err
}

// SetLaunchAtLogin opens Midsight when the user logs in, or stops it.
func (m *Midsight) SetLaunchAtLogin(on bool) error {
	err := mygo.App.SetOpenAtLogin(on)
	m.a.changed()
	return err
}

// TestNotification shows a sample notification. The first one asks the
// user for permission on macOS.
func (m *Midsight) TestNotification() {
	show(mygo.NewNotification(mygo.NotificationOptions{
		Title: "Midsight is on",
		Body:  "Copy a Solana address anywhere, and Midsight checks it here.",
		Group: "setup",
	}))
}

// FinishSetup ends first-run setup.
func (m *Midsight) FinishSetup() error {
	if len(m.a.store.Snapshot().Wallets) == 0 {
		return store.ErrLastWallet
	}
	err := m.a.store.FinishSetup()
	m.a.changed()
	return err
}

// EraseAll forgets every wallet, contact, check and history, and the
// CoinGecko key, and starts setup again.
func (m *Midsight) EraseAll() error {
	err := errors.Join(m.a.store.Reset(), m.a.forgetCoinGeckoKey())
	m.a.mu.Lock()
	m.a.recent = nil
	m.a.mu.Unlock()
	m.a.changed()
	return err
}

// Open shows the main window at a view: check, contacts, wallets,
// history, settings or setup.
func (m *Midsight) Open(view string) { mygo.RunOnMain(func() { m.a.openMain(view) }) }

// ClosePanel closes the menu bar panel.
func (m *Midsight) ClosePanel() {
	mygo.RunOnMain(func() {
		if m.a.panel != nil {
			m.a.panel.Close()
		}
	})
}

// DismissAlert closes the warning window.
func (m *Midsight) DismissAlert() {
	mygo.RunOnMain(func() {
		if m.a.alert != nil {
			m.a.alert.Close()
		}
	})
}

// Fit makes a window tall enough for its page, which needs height pixels:
// view is "alert", "panel" or "main". A window only grows, up to its max
// and never past the screen it is on (the page scrolls instead); the
// warning and the main window stay centered, the panel stays at the tray.
func (m *Midsight) Fit(view string, height int) {
	mygo.RunOnMain(func() {
		var w *mygo.Window
		var low, high int
		switch view {
		case "alert":
			w, low, high = m.a.alert, alertHeight, alertMaxHeight
		case "panel":
			w, low, high = m.a.panel, panelHeight, panelMaxHeight
		case "main":
			w, low, high = m.a.main, mainHeight, mainMaxHeight
		}
		if w == nil {
			return
		}
		h := min(max(height, low), high)
		if b, c := w.Bounds(), w.ContentBounds(); b.Height > 0 {
			if wa := mygo.Screen.DisplayMatching(b).WorkArea; wa.Height > 0 {
				h = min(h, wa.Height-(b.Height-c.Height)-screenMargin)
			}
		}
		width, cur := w.ContentSize()
		if cur >= h {
			return
		}
		w.SetContentSize(width, h)
		if view != "panel" {
			w.Center()
		}
	})
}

// OpenExplorer shows an address on Solscan, in the browser.
func (m *Midsight) OpenExplorer(address string) error {
	a, ok := addr.Parse(address)
	if !ok {
		return store.ErrNotAddress
	}
	return mygo.Shell.OpenExternal("https://solscan.io/account/" + a)
}

// OpenLink opens one of Midsight's own pages in the browser.
func (m *Midsight) OpenLink(which string) error {
	links := map[string]string{
		"site":      "https://midsight.app",
		"coingecko": "https://www.coingecko.com/en/api?utm_source=midsight&utm_medium=referral",
		"privacy":   "https://midsight.app/#privacy",
	}
	u, ok := links[which]
	if !ok {
		return errors.New("unknown link")
	}
	return mygo.Shell.OpenExternal(u)
}

// Ping reports whether Midsight's server answers, or in local mode
// CoinGecko.
func (m *Midsight) Ping() bool {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return m.a.source().Health(ctx) == nil
}

// SetCoinGeckoKey checks the user's own CoinGecko key and, when it can
// fetch histories, saves it in the system's credential store and turns
// local mode on. The error says why a key was refused, in a few words.
func (m *Midsight) SetCoinGeckoKey(key string) error {
	key = strings.TrimSpace(key)
	if key == "" {
		return errors.New("Enter a key")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	plan, err := direct.Verify(ctx, key)
	if err != nil {
		logf("coingecko key: %v", err)
		return errors.New(keyStatus(err))
	}
	if err := mygo.Secrets.Set(coinGeckoKey, []byte(key)); err != nil {
		logf("secrets: %v", err)
		return errors.New("Could not save the key")
	}
	m.a.direct.Store(direct.New(key))
	s := m.a.store.Snapshot().Settings
	s.Local, s.KeyPlan = true, plan
	err = m.a.store.SetSettings(s)
	m.a.refreshNow()
	m.a.changed()
	return err
}

// SetLocal turns local mode on, with the saved key, or off.
func (m *Midsight) SetLocal(on bool) error {
	if on && m.a.direct.Load() == nil {
		return errors.New("Enter a key")
	}
	s := m.a.store.Snapshot().Settings
	s.Local = on
	err := m.a.store.SetSettings(s)
	m.a.refreshNow()
	m.a.changed()
	return err
}

// RemoveCoinGeckoKey deletes the saved key and turns local mode off.
func (m *Midsight) RemoveCoinGeckoKey() error {
	err := m.a.forgetCoinGeckoKey()
	m.a.refreshNow()
	m.a.changed()
	return err
}

func (a *app) forgetCoinGeckoKey() error {
	a.direct.Store(nil)
	s := a.store.Snapshot().Settings
	s.Local, s.KeyPlan = false, ""
	return errors.Join(mygo.Secrets.Delete(coinGeckoKey), a.store.SetSettings(s))
}
