package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/WatchPugDao/midsight/app/internal/api"
	"github.com/WatchPugDao/midsight/app/internal/direct"
)

func TestFetchError(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want string
	}{
		{&api.Error{Status: 429}, "busy"},
		{fmt.Errorf("post: %w", &api.Error{Status: 503}), "busy"},
		{&api.Error{Status: 502}, "(502)"},
		{fmt.Errorf("get: %w", context.DeadlineExceeded), "too long"},
		{errors.New("dial tcp: connection refused"), "Could not reach"},
	} {
		if got := fetchError(tc.err, false); !strings.Contains(got, tc.want) {
			t.Errorf("fetchError(%v) = %q, want it to say %q", tc.err, got, tc.want)
		}
	}
}

func TestLocalFetchError(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want string
	}{
		{errNoKey, "No CoinGecko key"},
		{fmt.Errorf("get: %w", &direct.Error{Status: 401}), "refused the key"},
		{&direct.Error{Status: 429}, "busy"},
		{&direct.Error{Status: 500}, "(500)"},
		{fmt.Errorf("coingecko: %w", context.DeadlineExceeded), "too long"},
		{errors.New("coingecko: dial tcp: connection refused"), "Could not reach CoinGecko"},
	} {
		got := fetchError(tc.err, true)
		if !strings.Contains(got, tc.want) || strings.Contains(got, "Midsight's server") {
			t.Errorf("fetchError(%v, local) = %q, want it to say %q", tc.err, got, tc.want)
		}
	}
	if n := offlineNote(errNoKey, true); !strings.HasPrefix(n, "No CoinGecko key") {
		t.Errorf("offlineNote = %q", n)
	}
}
