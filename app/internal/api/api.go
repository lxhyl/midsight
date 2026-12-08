// Package api talks to midsight-api, the Worker that serves CoinGecko and
// Solana data. It sends only what Midsight's privacy rules allow: the
// user's own wallet addresses, and an address the user copied.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// DefaultBase is the Worker's address. A build for your own Worker sets it:
//
//	MYGO_LDFLAGS="-X github.com/WatchPugDao/midsight/app/internal/api.DefaultBase=https://…" bunx mygo build …
//
// MIDSIGHT_API overrides it when set in the environment, for a local
// `wrangler dev`.
var DefaultBase = "https://api.midsight.app"

// allowed is true for an https address, or an http one on this computer.
// Addresses go to the Worker; they never travel in the clear.
func allowed(base string) bool {
	u, err := url.Parse(base)
	return err == nil && u.Host != "" && (u.Scheme == "https" || u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost")
}

// Client calls the Worker.
type Client struct {
	Base string
	HTTP *http.Client
}

// New returns a client for the Worker, or for MIDSIGHT_API when it is set
// to an https address or a local one.
func New() *Client {
	base := strings.TrimSuffix(DefaultBase, "/")
	if v := os.Getenv("MIDSIGHT_API"); v != "" && allowed(v) {
		base = strings.TrimSuffix(v, "/")
	}
	return &Client{Base: base, HTTP: &http.Client{
		// Each call sets its own deadline; this only stops a stuck connection.
		Timeout: 90 * time.Second,
		// A redirect would carry the addresses in the body somewhere else.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

// Error is an answer other than 200.
type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string { return fmt.Sprintf("midsight-api %d: %s", e.Status, e.Message) }

func (c *Client) post(ctx context.Context, path string, body, out any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.Base+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("user-agent", "Midsight")
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		var e struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(res.Body).Decode(&e)
		return &Error{Status: res.StatusCode, Message: e.Error}
	}
	return json.NewDecoder(res.Body).Decode(out)
}

// Health reports whether the Worker answers.
func (c *Client) Health(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.Base+"/v1/health", nil)
	if err != nil {
		return err
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return &Error{Status: res.StatusCode}
	}
	return nil
}

// History returns a wallet's counterparties over the last 30 or 90 days.
func (c *Client) History(ctx context.Context, wallet string, days int) (*History, error) {
	var h History
	if err := c.post(ctx, "/v1/wallet/history", map[string]any{"wallet": wallet, "days": days}, &h); err != nil {
		return nil, err
	}
	return &h, nil
}

// Address returns what an address is, and its token card when it is a mint.
func (c *Client) Address(ctx context.Context, address string) (*Profile, error) {
	var p Profile
	if err := c.post(ctx, "/v1/address", map[string]any{"address": address}, &p); err != nil {
		return nil, err
	}
	return &p, nil
}

// Token returns the quick-check card for a mint.
func (c *Client) Token(ctx context.Context, mint string) (*TokenCard, error) {
	var t TokenCard
	if err := c.post(ctx, "/v1/token", map[string]any{"mint": mint}, &t); err != nil {
		return nil, err
	}
	return &t, nil
}

// History is a wallet's counterparties, as /v1/wallet/history gives them.
type History struct {
	Wallet         string         `json:"wallet"`
	From           string         `json:"from"`
	To             string         `json:"to"`
	Transfers      int            `json:"transfers"`
	Complete       bool           `json:"complete"`
	Counterparties []Counterparty `json:"counterparties"`
	Unavailable    []string       `json:"unavailable,omitempty"`
}

// Counterparty is one address the wallet exchanged transfers with.
type Counterparty struct {
	Address string `json:"address"`
	First   struct {
		At        time.Time `json:"at"`
		Direction string    `json:"direction"` // "in" or "out"
		USD       *float64  `json:"usd"`
		Dust      bool      `json:"dust"`
		Tx        string    `json:"tx"`
	} `json:"first"`
	LastAt time.Time `json:"lastAt"`
	In     struct {
		Count int     `json:"count"`
		Dust  int     `json:"dust"`
		USD   float64 `json:"usd"`
	} `json:"in"`
	Out struct {
		Count         int            `json:"count"`
		USD           float64        `json:"usd"`
		UnknownToken  int            `json:"unknownToken"`
		UnknownTxs    []string       `json:"unknownTxs"`
		UnknownTokens []UnknownToken `json:"unknownTokens"`
		Delegated     int            `json:"delegated"`
	} `json:"out"`
}

// Paid is how many payments to the counterparty were in tokens with a
// price: real transfers the wallet signed, unlike forged entries in
// worthless tokens.
func (c Counterparty) Paid() int { return c.Out.Count - c.Out.UnknownToken }

// UnknownToken is a token without a price used in payments.
type UnknownToken struct {
	Mint              string  `json:"mint"`
	Count             int     `json:"count"`
	Symbol            *string `json:"symbol"`
	PermanentDelegate *string `json:"permanentDelegate"`
}

// Profile is what /v1/address says about an address.
type Profile struct {
	Address     string     `json:"address"`
	OnCurve     bool       `json:"onCurve"`
	Account     *Account   `json:"account"`
	Activity    *Activity  `json:"activity"`
	Pool        *Pool      `json:"pool"`
	Token       *TokenCard `json:"token"`
	Unavailable []string   `json:"unavailable"`
}

// Account is an address on chain. Kind is wallet, empty, mint,
// token_account, program or other.
type Account struct {
	Kind         string        `json:"kind"`
	Owner        string        `json:"owner"`
	Lamports     int64         `json:"lamports"`
	TokenProgram string        `json:"tokenProgram"`
	TokenAccount *TokenAccount `json:"tokenAccount"`
}

// TokenAccount is what a token account holds, and whose it is.
type TokenAccount struct {
	Mint  string `json:"mint"`
	Owner string `json:"owner"`
}

// Activity is an address's transfers over a recent window.
type Activity struct {
	Days           int        `json:"days"`
	Transfers      int        `json:"transfers"`
	FirstAt        *time.Time `json:"firstAt"`
	LastAt         *time.Time `json:"lastAt"`
	In             int        `json:"in"`
	Out            int        `json:"out"`
	DustOut        int        `json:"dustOut"`
	DustRecipients int        `json:"dustRecipients"`
	Complete       bool       `json:"complete"`
}

// Pool is a liquidity pool CoinGecko knows.
type Pool struct {
	Name       string   `json:"name"`
	Dex        *string  `json:"dex"`
	ReserveUSD *float64 `json:"reserveUsd"`
	CreatedAt  *string  `json:"createdAt"`
}

// TokenCard is the token quick-check card.
type TokenCard struct {
	Mint              string        `json:"mint"`
	Listed            bool          `json:"listed"`
	Name              *string       `json:"name"`
	Symbol            *string       `json:"symbol"`
	CoingeckoID       *string       `json:"coingeckoId"`
	PriceUSD          *float64      `json:"priceUsd"`
	FdvUSD            *float64      `json:"fdvUsd"`
	MarketCapUSD      *float64      `json:"marketCapUsd"`
	LiquidityUSD      *float64      `json:"liquidityUsd"`
	Volume24hUSD      *float64      `json:"volume24hUsd"`
	GtScore           *float64      `json:"gtScore"`
	GtVerified        *bool         `json:"gtVerified"`
	Holders           *TokenHolders `json:"holders"`
	Honeypot          string        `json:"honeypot"`
	MintAuthority     *string       `json:"mintAuthority"`
	FreezeAuthority   *string       `json:"freezeAuthority"`
	PermanentDelegate *string       `json:"permanentDelegate"`
	TokenProgram      *string       `json:"tokenProgram"`
	Extensions        []string      `json:"extensions"`
	Pools             []TokenPool   `json:"pools"`
	Links             int           `json:"links"`
}

// TokenHolders is how a token's supply is spread.
type TokenHolders struct {
	Count    *float64 `json:"count"`
	Top10Pct *float64 `json:"top10Pct"`
}

// TokenPool is one of a token's top pools.
type TokenPool struct {
	Name       string   `json:"name"`
	Dex        *string  `json:"dex"`
	CreatedAt  *string  `json:"createdAt"`
	ReserveUSD *float64 `json:"reserveUsd"`
}
