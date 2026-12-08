package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/WatchPugDao/midsight/app/internal/addr"
	"github.com/WatchPugDao/midsight/app/internal/api"
	"github.com/WatchPugDao/midsight/app/internal/direct"
	"github.com/WatchPugDao/midsight/app/internal/rules"
	"github.com/WatchPugDao/midsight/app/internal/store"
)

// HistoryDays is how far back a wallet's history goes.
const HistoryDays = 90

// RefreshEvery is how often histories are refetched. Each refetch reads
// 90 days from CoinGecko, so an app left running all day costs about 300
// calls a wallet.
const RefreshEvery = 15 * time.Minute

// syncState is how a wallet's history fetch is going.
type syncState struct {
	Loading   bool      `json:"loading"`
	Error     string    `json:"error,omitempty"`
	UpdatedAt time.Time `json:"updatedAt,omitzero"`
}

type syncer struct {
	mu     sync.Mutex
	states map[string]syncState
	kick   chan struct{}
}

func (a *app) syncStatus(wallet string) syncState {
	a.sync.mu.Lock()
	defer a.sync.mu.Unlock()
	s := a.sync.states[wallet]
	if s.UpdatedAt.IsZero() {
		if h := a.store.History(wallet); h != nil {
			if t, err := time.Parse(time.RFC3339, h.To); err == nil {
				s.UpdatedAt = t
			}
		}
	}
	return s
}

func (a *app) setSync(wallet string, s syncState) {
	a.sync.mu.Lock()
	a.sync.states[wallet] = s
	a.sync.mu.Unlock()
	a.changed()
}

// refreshNow asks the refresher to fetch every wallet's history now.
func (a *app) refreshNow() {
	select {
	case a.sync.kick <- struct{}{}:
	default:
	}
}

// RetryFirst is how soon a failed fetch is tried again; each failure in a
// row doubles it, up to RefreshEvery.
const RetryFirst = 15 * time.Second

// refresher keeps the wallets' histories fresh: at start, every
// RefreshEvery, and when asked. A failed fetch is retried sooner.
func (a *app) refresher() {
	retry := RetryFirst
	for {
		failed := false
		for _, w := range a.store.Snapshot().Wallets {
			if !a.refresh(w.Address) {
				failed = true
			}
		}
		wait := RefreshEvery
		if failed {
			wait, retry = retry, min(retry*2, RefreshEvery)
		} else {
			retry = RetryFirst
		}
		t := time.NewTimer(wait)
		select {
		case <-t.C:
		case <-a.sync.kick:
			t.Stop()
		}
	}
}

// refresh fetches one wallet's history, and reports whether it worked.
func (a *app) refresh(wallet string) bool {
	prev := a.syncStatus(wallet)
	a.setSync(wallet, syncState{Loading: true, UpdatedAt: prev.UpdatedAt})
	ctx, cancel := context.WithTimeout(context.Background(), 75*time.Second)
	defer cancel()
	src, local := a.source(), a.local()
	h, err := src.History(ctx, wallet, HistoryDays)
	if err != nil {
		logf("history: %v", err)
		a.setSync(wallet, syncState{Error: fetchError(err, local), UpdatedAt: prev.UpdatedAt})
		return false
	}
	a.store.SetHistory(h)
	a.setSync(wallet, syncState{UpdatedAt: time.Now()})
	return true
}

// fetchError says why a fetch failed, in words for the user.
func fetchError(err error, local bool) string {
	if local {
		return localFetchError(err)
	}
	var e *api.Error
	switch {
	case errors.As(err, &e) && (e.Status == 429 || e.Status == 503):
		return "Midsight's server is busy. Trying again shortly."
	case errors.As(err, &e):
		return fmt.Sprintf("Midsight's server had a problem (%d). Trying again shortly.", e.Status)
	case errors.Is(err, context.DeadlineExceeded):
		return "Midsight's server took too long to answer. Trying again shortly."
	default:
		return "Could not reach Midsight's server. Trying again shortly."
	}
}

func localFetchError(err error) string {
	var e *direct.Error
	switch {
	case errors.Is(err, errNoKey):
		return "No CoinGecko key."
	case keyRefused(err):
		return "CoinGecko refused the key."
	case errors.As(err, &e) && e.Status == 429:
		return "CoinGecko is busy. Trying again shortly."
	case errors.As(err, &e):
		return fmt.Sprintf("CoinGecko had a problem (%d). Trying again shortly.", e.Status)
	case errors.Is(err, context.DeadlineExceeded):
		return "CoinGecko took too long to answer. Trying again shortly."
	}
	return "Could not reach CoinGecko. Trying again shortly."
}

// Suggestion is an address the user paid, offered for the address book.
type Suggestion struct {
	Address     string    `json:"address"`
	Short       string    `json:"short"`
	Fingerprint string    `json:"fingerprint"`
	Payments    int       `json:"payments"`
	USD         float64   `json:"usd"`
	LastAt      time.Time `json:"lastAt"`
	Saved       bool      `json:"saved"`
}

// Attempt is a poisoning attempt found in a wallet's history.
type Attempt struct {
	Address     string    `json:"address"`
	Short       string    `json:"short"`
	Rule        string    `json:"rule"`
	Title       string    `json:"title"`
	Similar     string    `json:"similar,omitempty"`
	SimilarName string    `json:"similarName,omitempty"`
	At          time.Time `json:"at"`
}

// Scan is what the wallets' histories show: who was paid, and who tried
// to poison them.
type Scan struct {
	Loading     bool         `json:"loading"`
	Ready       bool         `json:"ready"`
	Error       string       `json:"error,omitempty"`
	Transfers   int          `json:"transfers"`
	Paid        []Suggestion `json:"paid"`
	Attempts    []Attempt    `json:"attempts"`
	DustSenders int          `json:"dustSenders"`
}

func (a *app) scan() Scan {
	var s Scan
	d := a.store.Snapshot()
	saved := map[string]bool{}
	for _, c := range d.Contacts {
		saved[c.Address] = true
	}
	for _, w := range d.Wallets {
		st := a.syncStatus(w.Address)
		s.Loading = s.Loading || st.Loading
		if st.Error != "" {
			s.Error = st.Error
		}
	}
	histories := a.store.Histories()
	s.Ready = len(histories) > 0
	byAddr := map[string]*Suggestion{}
	for _, h := range histories {
		s.Transfers += h.Transfers
		for _, c := range h.Counterparties {
			if c.First.Direction == "in" && c.First.Dust {
				s.DustSenders++
			}
			// Judge each counterparty as if it had been copied.
			v := rules.Judge(a.input(c.Address, nil, nil))
			if v.Level == rules.Block {
				s.Attempts = append(s.Attempts, Attempt{
					Address: c.Address, Short: addr.Short(c.Address), Rule: v.Rule, Title: v.Title,
					Similar: v.Similar, SimilarName: v.SimilarName, At: c.First.At,
				})
				continue
			}
			if c.Paid() == 0 || isWallet(d.Wallets, c.Address) {
				continue
			}
			g := byAddr[c.Address]
			if g == nil {
				g = &Suggestion{Address: c.Address, Short: addr.Short(c.Address), Fingerprint: a.fingerprint(c.Address), Saved: saved[c.Address]}
				byAddr[c.Address] = g
			}
			g.Payments += c.Paid()
			g.USD += c.Out.USD
			if c.LastAt.After(g.LastAt) {
				g.LastAt = c.LastAt
			}
		}
	}
	for _, g := range byAddr {
		s.Paid = append(s.Paid, *g)
	}
	slices.SortFunc(s.Paid, func(x, y Suggestion) int {
		if x.Payments != y.Payments {
			return y.Payments - x.Payments
		}
		return y.LastAt.Compare(x.LastAt)
	})
	// Lookalikes of addresses the user uses first: they are the ones to fear.
	slices.SortFunc(s.Attempts, func(x, y Attempt) int {
		if (x.Similar == "") != (y.Similar == "") {
			if x.Similar != "" {
				return -1
			}
			return 1
		}
		return y.At.Compare(x.At)
	})
	return s
}

func isWallet(ws []store.Wallet, a string) bool {
	return slices.ContainsFunc(ws, func(w store.Wallet) bool { return w.Address == a })
}
