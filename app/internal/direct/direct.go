// Package direct gets what Midsight's server gives, without the server:
// from CoinGecko's Pro API with the user's own key, and from Solana RPC
// for what only the chain knows (what an account is, and a token's
// permanent delegate). The key goes to CoinGecko and nowhere else; RPC
// is sent addresses only. History comes from CoinGecko alone.
package direct

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/WatchPugDao/midsight/app/internal/api"
)

const (
	day = 24 * time.Hour
	// activityDays is how much of an address's history its profile reads.
	activityDays = 30
	// maxTokenFacts is how many unpriced payment tokens one history
	// refresh looks up on chain (one RPC call).
	maxTokenFacts = 100
)

// Client answers what the server would, from CoinGecko and Solana RPC.
type Client struct {
	cg  *coinGecko
	rpc *rpc
}

// New returns a client that calls CoinGecko with key.
func New(key string) *Client {
	h := &http.Client{
		Timeout: 90 * time.Second,
		// A redirect would carry the key, or the addresses, somewhere else.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return &Client{cg: &coinGecko{key: key, base: ProBase, http: h}, rpc: &rpc{url: RPCURL, http: h}}
}

// Health reports whether CoinGecko answers to the key.
func (c *Client) Health(ctx context.Context) error {
	var out map[string]any
	return c.cg.get(ctx, "/ping", nil, &out)
}

// History returns a wallet's counterparties over the last days (a
// multiple of 30), with the tokens of possibly forged payments looked up
// on chain.
func (c *Client) History(ctx context.Context, wallet string, days int) (*api.History, error) {
	to := time.Now()
	n := max(days/30, 1)
	type part struct {
		ts       []rawTransfer
		complete bool
		err      error
	}
	parts := make([]part, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			from, until := to.Add(-time.Duration(i+1)*30*day), to.Add(-time.Duration(i)*30*day)
			p := &parts[i]
			p.ts, p.complete, p.err = c.cg.walletTransfers(ctx, wallet, from, until, 3)
		})
	}
	wg.Wait()
	var ts []rawTransfer
	complete := true
	seen := map[string]bool{} // neighbouring windows share their boundary minute
	for _, p := range parts {
		if p.err != nil {
			return nil, p.err
		}
		for _, t := range p.ts {
			k := t.TxHash + "|" + t.TokenAddress + "|" + t.FromAddress + "|" + t.ToAddress + "|" + t.AmountRaw
			if !seen[k] {
				seen[k] = true
				ts = append(ts, t)
			}
		}
		complete = complete && p.complete
	}
	p := prices{}
	if len(ts) > 0 {
		var err error
		if p, err = c.cg.tokenPrices(ctx, tokensToPrice(ts)); err != nil {
			return nil, err
		}
	}
	h := shapeHistory(wallet, ts, p, to.Add(-time.Duration(n)*30*day), to, complete)
	// The chain's word on tokens without a price that were used in
	// payments. A failure leaves them undescribed, and says so.
	if mints := unknownPaymentTokens(h, maxTokenFacts); len(mints) > 0 {
		raws, err := c.rpc.accounts(ctx, mints)
		if err != nil {
			h.Unavailable = append(h.Unavailable, "rpc")
		} else {
			facts := map[string]tokenFacts{}
			for i, raw := range raws {
				if i < len(mints) {
					if m := classify(raw).Mint; m != nil {
						facts[mints[i]] = tokenFacts{Symbol: m.Symbol, PermanentDelegate: m.PermanentDelegate}
					}
				}
			}
			describeTokens(h, facts)
		}
	}
	return h, nil
}

// Address returns what an address is: its account on chain, its recent
// activity and dust sending, the pool it is, or its token card.
func (c *Client) Address(ctx context.Context, address string) (*api.Profile, error) {
	p := &api.Profile{Address: address, OnCurve: onCurve(address), Unavailable: []string{}}
	unavailable := map[string]bool{}
	var acct *account
	if raw, err := c.rpc.accountInfo(ctx, address); err != nil {
		unavailable["rpc"] = true
	} else {
		a := classify(raw)
		acct = &a
		p.Account = &acct.Account
	}
	// CoinGecko failures other than "unknown" leave a part out, as the
	// server does, unless the key itself is refused.
	failed := func(err error) error {
		var e *Error
		if errors.As(err, &e) && (e.Status == http.StatusUnauthorized || e.Status == http.StatusForbidden) {
			return err
		}
		unavailable["coingecko"] = true
		return nil
	}
	var refused error
	note := func(err error) {
		if err != nil {
			if e := failed(err); e != nil && refused == nil {
				refused = e
			}
		}
	}
	switch {
	case acct != nil && acct.Kind == "mint":
		p.Token = c.tokenCard(ctx, address, acct, note)
	default:
		// Activity and dust sending are read for what could be someone's
		// wallet; a pool is looked for in data a program owns.
		personal := acct == nil || acct.Kind == "wallet" || acct.Kind == "empty"
		other := acct == nil || acct.Kind == "other"
		var wg sync.WaitGroup
		var actErr, poolErr error
		var pool *resource
		if personal {
			wg.Go(func() { p.Activity, actErr = c.activity(ctx, address) })
		}
		if other {
			wg.Go(func() { pool, poolErr = c.cg.pool(ctx, address) })
		}
		wg.Wait()
		note(actErr)
		note(poolErr)
		if pool != nil {
			at := pool.Attributes
			p.Pool = &api.Pool{Name: deref(str(at["name"])), ReserveUSD: num(at["reserve_in_usd"]), CreatedAt: str(at["pool_created_at"])}
			if id := pool.Relationships.Dex.Data.ID; id != "" {
				p.Pool.Dex = &id
			}
		}
		// Without the chain, a token CoinGecko knows still shows as one.
		if acct == nil && pool == nil {
			if card := c.tokenCard(ctx, address, nil, note); card.Listed {
				p.Token = card
				p.Activity = nil
			}
		}
	}
	if refused != nil {
		return nil, refused
	}
	for _, s := range []string{"rpc", "coingecko"} {
		if unavailable[s] {
			p.Unavailable = append(p.Unavailable, s)
		}
	}
	return p, nil
}

func (c *Client) activity(ctx context.Context, address string) (*api.Activity, error) {
	to := time.Now()
	ts, complete, err := c.cg.walletTransfers(ctx, address, to.Add(-activityDays*day), to, 1)
	if err != nil {
		return nil, err
	}
	var outs []rawTransfer
	for _, t := range ts {
		if t.Direction == "out" {
			outs = append(outs, t)
		}
	}
	p := prices{}
	if len(outs) > 0 {
		if p, err = c.cg.tokenPrices(ctx, tokensToPrice(outs)); err != nil {
			return nil, err
		}
	}
	return shapeActivity(address, ts, p, activityDays, complete), nil
}

func (c *Client) tokenCard(ctx context.Context, mint string, acct *account, note func(error)) *api.TokenCard {
	var (
		wg     sync.WaitGroup
		token  *tokenResponse
		info   attrs
		e1, e2 error
	)
	wg.Go(func() { token, e1 = c.cg.token(ctx, mint) })
	wg.Go(func() { info, e2 = c.cg.tokenInfo(ctx, mint) })
	wg.Wait()
	note(e1)
	note(e2)
	return shapeToken(mint, acct, token, info)
}

// The ways a key can fail Verify.
var (
	ErrInvalidKey   = errors.New("invalid key")
	ErrProRequired  = errors.New("pro key required")
	ErrPlanTooSmall = errors.New("plan has no wallet transfers")
	ErrBusy         = errors.New("coingecko is busy")
)

// demoKeyOnPro is CoinGecko's error_code for a Demo key sent to the Pro API.
const demoKeyOnPro = 10011

// Verify checks that key is a Pro key whose plan includes wallet
// transfers, which history needs, and returns the plan's name. It asks
// about the System Program's last minutes, so no user address is sent.
func Verify(ctx context.Context, key string) (plan string, err error) {
	return verify(ctx, New(key).cg)
}

func verify(ctx context.Context, c *coinGecko) (string, error) {
	var k struct {
		Plan string `json:"plan"`
	}
	if err := c.get(ctx, "/key", nil, &k); err != nil {
		return "", keyError(err, ErrInvalidKey)
	}
	to := time.Now()
	var out map[string]any
	params := url.Values{"from": {to.Add(-5 * time.Minute).UTC().Format("2006-01-02T15:04")}, "to": {to.UTC().Format("2006-01-02T15:04")}, "per_page": {"1"}}
	if err := c.get(ctx, "/onchain/networks/solana/wallets/"+systemProgram+"/transfers", params, &out); err != nil {
		return "", keyError(err, ErrPlanTooSmall)
	}
	return k.Plan, nil
}

// keyError says why CoinGecko refused a request in Verify: refused is
// the answer for a 4xx that is not about the key being a Demo key.
func keyError(err error, refused error) error {
	var e *Error
	switch {
	case !errors.As(err, &e):
		return err
	case e.Code == demoKeyOnPro:
		return ErrProRequired
	case e.Status == http.StatusTooManyRequests:
		return ErrBusy
	case e.Status >= 400 && e.Status < 500:
		return refused
	}
	return err
}
