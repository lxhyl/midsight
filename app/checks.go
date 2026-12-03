package main

import (
	"context"
	"fmt"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"

	"github.com/WatchPugDao/midsight/app/internal/addr"
	"github.com/WatchPugDao/midsight/app/internal/api"
	"github.com/WatchPugDao/midsight/app/internal/guard"
	"github.com/WatchPugDao/midsight/app/internal/rules"
	"github.com/WatchPugDao/midsight/app/internal/store"
)

// Check is one copied (or typed) address and what Midsight says about it.
type Check struct {
	ID          string `json:"id"`
	Address     string `json:"address"`
	Short       string `json:"short"`
	Fingerprint string `json:"fingerprint"`
	// Verdict is the rules' answer.
	Verdict rules.Verdict `json:"verdict"`
	// SimilarShort and SimilarFingerprint describe Verdict.Similar.
	SimilarShort       string `json:"similarShort,omitempty"`
	SimilarFingerprint string `json:"similarFingerprint,omitempty"`
	// Kind is the account type from the profile, when there is one.
	Kind  string         `json:"kind,omitempty"`
	Token *api.TokenCard `json:"token,omitempty"`
	// Pending is true while the profile is being fetched.
	Pending bool `json:"pending"`
	// Offline is true when the profile could not be had.
	Offline bool `json:"offline"`
	// Manual is true for an address typed into the app, not copied.
	Manual bool `json:"manual"`
	// Saved is true when the address is in the address book.
	Saved bool      `json:"saved"`
	At    time.Time `json:"at"`
}

// Checked tells pages about a new check, or a better verdict for one.
var Checked = mygo.NewEvent[Check]("checked")

var checkIDs atomic.Int64

func (a *app) input(address string, hijack *guard.Hijack, profile *api.Profile) rules.Input {
	d := a.store.Snapshot()
	in := rules.Input{Address: address, Histories: a.store.Histories(), Profile: profile, Hijack: hijack, Now: time.Now()}
	for _, w := range d.Wallets {
		in.Wallets = append(in.Wallets, rules.Entry{Address: w.Address, Name: w.Name})
	}
	for _, c := range d.Contacts {
		in.Contacts = append(in.Contacts, rules.Entry{Address: c.Address, Name: c.Name})
	}
	return in
}

func (a *app) view(c Check) Check {
	c.Short = addr.Short(c.Address)
	c.Fingerprint = a.fingerprint(c.Address)
	if s := c.Verdict.Similar; s != "" {
		c.SimilarShort = addr.Short(s)
		c.SimilarFingerprint = a.fingerprint(s)
	}
	for _, ct := range a.store.Snapshot().Contacts {
		if ct.Address == c.Address {
			c.Saved = true
		}
	}
	return c
}

// check judges an address: at once with what is on this computer, then,
// if the rules want more, again with its profile from the Worker, or from
// CoinGecko in local mode. publish is called with each verdict, on the
// main thread.
func (a *app) check(address string, hijack *guard.Hijack, manual bool, publish func(Check)) {
	c := Check{ID: strconv.FormatInt(checkIDs.Add(1), 10), Address: address, Manual: manual, At: time.Now()}
	c.Verdict = rules.Judge(a.input(address, hijack, nil))
	c.Pending = !c.Verdict.Final
	publish(a.view(c))
	if c.Verdict.Final {
		return
	}
	// Only this one address leaves the computer.
	src, local := a.source(), a.local()
	go func() {
		// Slow networks spend seconds on the TLS handshake alone.
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		p, err := src.Address(ctx, address)
		mygo.RunOnMain(func() {
			c.Pending = false
			if err != nil {
				logf("profile: %v", err)
				c.Offline = true
				c.Verdict = rules.Judge(a.input(address, hijack, nil))
				c.Verdict.Final = true
				c.Verdict.Evidence = append(c.Verdict.Evidence, offlineNote(err, local))
			} else {
				c.Verdict = rules.Judge(a.input(address, hijack, p))
				if p.Account != nil {
					c.Kind = p.Account.Kind
				}
				c.Token = p.Token
			}
			publish(a.view(c))
		})
	}()
}

// onCopied handles an address found on the clipboard.
func (a *app) onCopied(address string, hijack *guard.Hijack) {
	a.store.Used(address)
	var shown *Check
	a.check(address, hijack, false, func(c Check) {
		a.record(c)
		// Notify once a verdict is final, or at once when it already blocks.
		if c.Verdict.Level == rules.Block || !c.Pending {
			if shown == nil || shown.Verdict.Level != c.Verdict.Level || shown.Verdict.Title != c.Verdict.Title {
				a.notify(c)
				shown = &c
			}
		}
	})
}

// record keeps a check: in the session list, in the saved history once it
// is final, and on open pages.
func (a *app) record(c Check) {
	a.mu.Lock()
	replaced := false
	for i := range a.recent {
		if a.recent[i].ID == c.ID {
			a.recent[i] = c
			replaced = true
		}
	}
	if !replaced {
		a.recent = append([]Check{c}, a.recent...)
		if len(a.recent) > 50 {
			a.recent = a.recent[:50]
		}
	}
	a.mu.Unlock()
	if !c.Pending {
		a.store.AddCheck(store.CheckRecord{Address: c.Address, Level: string(c.Verdict.Level), Title: c.Verdict.Title, At: c.At})
	}
	if err := Checked.Broadcast(c); err != nil {
		logf("broadcast: %v", err)
	}
	logf("check: %s %s %s pending=%v", c.Verdict.Rule, c.Verdict.Level, c.Short, c.Pending)
}

func (a *app) notify(c Check) {
	if c.Verdict.Level == rules.OK && a.store.Snapshot().Settings.QuietOK {
		return
	}
	icon := map[rules.Level]string{rules.OK: "✅ ", rules.Warn: "⚠️ ", rules.Block: "⛔ "}[c.Verdict.Level]
	body := c.Short + " " + c.Fingerprint
	if c.Verdict.Detail != "" {
		body += "\n" + c.Verdict.Detail
	}
	n := mygo.NewNotification(mygo.NotificationOptions{
		Title:  icon + c.Verdict.Title,
		Body:   body,
		Group:  "checks",
		Silent: c.Verdict.Level != rules.Block,
	})
	n.OnClick(func() { mygo.RunOnMain(a.openPanel) })
	show(n)
	if c.Verdict.Level == rules.Block {
		a.mu.Lock()
		a.latestAlert = c
		a.mu.Unlock()
		a.setAlert(true)
		a.showAlert()
	}
}

// show displays a notification off the main thread: the first one waits
// for the user's answer to the permission prompt on macOS.
func show(n *mygo.Notification) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		if err := n.ShowContext(ctx); err != nil {
			logf("notification: %v", err)
		}
	}()
}

// onClipboard reads the clipboard under Midsight's privacy rules: formats
// first, then plain text only if allowed, then only an exact address.
func (a *app) onClipboard() {
	if a.store.Snapshot().Settings.Paused {
		return
	}
	if !guard.MayRead(mygo.Clipboard.AvailableFormats()) {
		logf("clipboard: skipped (private marker or no text)")
		a.clipper.Forget()
		return
	}
	text, err := mygo.Clipboard.ReadFormat("text/plain")
	if err != nil {
		logf("clipboard: read failed: %v", err)
		return
	}
	address, ok := guard.Address(text)
	clear(text)
	if !ok {
		logf("clipboard: not an address")
		a.clipper.Forget()
		return
	}
	a.observe(address)
}

// observe handles an exact address read from the clipboard.
func (a *app) observe(address string) {
	var hijack *guard.Hijack
	switch seen, h := a.clipper.Observe(address, time.Now()); seen {
	case guard.Repeat:
		logf("clipboard: same copy reported again")
		return
	case guard.Hijacked:
		hijack = &h
	}
	a.onCopied(address, hijack)
}

func plural(n int, one, many string) string {
	if n == 1 {
		return fmt.Sprintf("1 %s", one)
	}
	return fmt.Sprintf("%d %s", n, many)
}
