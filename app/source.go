package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/egoist/mygo"

	"github.com/WatchPugDao/midsight/app/internal/api"
	"github.com/WatchPugDao/midsight/app/internal/direct"
)

// source is where address profiles and wallet histories come from:
// Midsight's server, or, in local mode, CoinGecko with the user's own key.
type source interface {
	History(ctx context.Context, wallet string, days int) (*api.History, error)
	Address(ctx context.Context, address string) (*api.Profile, error)
	Health(ctx context.Context) error
}

// coinGeckoKey names the user's CoinGecko key in the credential store.
const coinGeckoKey = "coingecko-key"

// errNoKey is local mode without a key: nothing is fetched then, and
// nothing goes to Midsight's server instead.
var errNoKey = errors.New("no CoinGecko key")

type noKey struct{}

func (noKey) History(context.Context, string, int) (*api.History, error) { return nil, errNoKey }
func (noKey) Address(context.Context, string) (*api.Profile, error)      { return nil, errNoKey }
func (noKey) Health(context.Context) error                               { return errNoKey }

func (a *app) local() bool { return a.store.Snapshot().Settings.Local }

func (a *app) source() source {
	if !a.local() {
		return a.api
	}
	if c := a.direct.Load(); c != nil {
		return c
	}
	return noKey{}
}

// loadCoinGeckoKey reads the user's key, if one was saved.
func (a *app) loadCoinGeckoKey() {
	k, err := mygo.Secrets.Get(coinGeckoKey)
	if err != nil {
		if !errors.Is(err, mygo.ErrSecretNotFound) {
			logf("secrets: %v", err)
		}
		return
	}
	if len(k) > 0 {
		a.direct.Store(direct.New(string(k)))
	}
	clear(k)
}

// keyRefused reports whether CoinGecko refused the user's key.
func keyRefused(err error) bool {
	var e *direct.Error
	return errors.As(err, &e) && (e.Status == http.StatusUnauthorized || e.Status == http.StatusForbidden)
}

// keyStatus is what Settings says when a key cannot be saved.
func keyStatus(err error) string {
	switch {
	case errors.Is(err, direct.ErrInvalidKey):
		return "Invalid key"
	case errors.Is(err, direct.ErrProRequired):
		return "Pro key required"
	case errors.Is(err, direct.ErrPlanTooSmall):
		return "Analyst plan or higher required"
	case errors.Is(err, direct.ErrBusy):
		return "CoinGecko is busy, try again"
	case errors.Is(err, context.DeadlineExceeded):
		return "CoinGecko took too long, try again"
	}
	return "Could not reach CoinGecko"
}

// offlineNote is the evidence line for a check made without a profile.
func offlineNote(err error, local bool) string {
	const own = ": checked against your own data only"
	switch {
	case !local:
		return "Midsight's server could not be reached" + own
	case errors.Is(err, errNoKey):
		return "No CoinGecko key" + own
	case keyRefused(err):
		return "CoinGecko refused the key" + own
	}
	return "CoinGecko could not be reached" + own
}
