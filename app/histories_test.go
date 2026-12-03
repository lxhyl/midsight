package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/WatchPugDao/midsight/app/internal/api"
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
		if got := fetchError(tc.err); !strings.Contains(got, tc.want) {
			t.Errorf("fetchError(%v) = %q, want it to say %q", tc.err, got, tc.want)
		}
	}
}
