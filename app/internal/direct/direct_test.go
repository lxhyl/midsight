package direct

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// The same answers as the server's isOnCurve (worker/src/solana.ts).
func TestOnCurve(t *testing.T) {
	for _, c := range []struct {
		addr string
		on   bool
	}{
		{"11111111111111111111111111111111", true},
		{"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", true},
		{"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", true},
		{"5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", false},
		{"4VzCckjPUUk8GHvXhcGaGrQXU7mQzZRH3mYbj6Gn3Mwu", true},
		{"111119ehitKgzdRPSAby88sNemrsQZT3CReWGUtFQB", true},
		{"11DpoB5up8ssPia5NDNjEsoxqmQGvyokdpMD6wqLc5u", false},
		{"11DpnWktLeoGXTcMUQiULsBiSLfH3q8YBazhfgWQu2o", false},
		{"111119ehHEa8ZYzpbSRHhPn4AUipY2PrugsCeKMvwq", false},
		{"9fazV1vN6rubjmigevYL6QNyDQ9mAYYHktgs6TjZHZbD", true},
		{"5Jq6NhSYrCxviQrrJQJ3tKag9N9r3XoyHptxSBVm94PR", false},
		{"1111fBQjsdKvsEFqTHeDLLvaCfGDTaByPKvgzfTbmq", false},
		{"1rXYmM5hLfuZNTuEhqjn6KStH7Wxrzsh5A7VcveM2j9", true},
		{"5JqHbWWhvtv2pakH6QbtcN81j7tStM2KKABiyJsRJAEb", false},
		{"not an address", false},
	} {
		if got := onCurve(c.addr); got != c.on {
			t.Errorf("onCurve(%s) = %v, want %v", c.addr, got, c.on)
		}
	}
}

func strp(s string) *string { return &s }

const (
	wallet = "WaLLet1111111111111111111111111111111111111"
	payee  = "PayeeAAA11111111111111111111111111111111111"
	dusty  = "PayeeAAA22222222222222222222222222222222222"
	usdc   = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
	fake   = "FakeUSDC1111111111111111111111111111111111"
)

func transfer(at, dir, token, amount, from, to, tx string) rawTransfer {
	d := 6
	return rawTransfer{TxHash: tx, Direction: dir, TokenAddress: token, Amount: strp(amount), Decimals: &d, BlockTimestamp: at, FromAddress: from, ToAddress: to, Symbol: strp("USDC")}
}

func TestShapeHistory(t *testing.T) {
	ts := []rawTransfer{
		transfer("2026-11-03T10:00:00Z", "out", usdc, "250", wallet, payee, "t1"),
		transfer("2026-11-20T10:00:00Z", "in", fake, "0.000001", dusty, wallet, "t2"),
		transfer("2026-11-21T10:00:00Z", "out", fake, "5", wallet, dusty, "t3"),
		transfer("2026-11-02T10:00:00Z", "out", nativeSOL, "1", wallet, payee, "t0"),
		transfer("2026-11-04T10:00:00Z", "in", usdc, "3", payee, wallet, "t4"),
	}
	p := prices{usdc: 1, wrappedSOL: 200}
	from, to := time.Date(2026, 9, 4, 0, 0, 0, 0, time.UTC), time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	h := shapeHistory(wallet, ts, p, from, to, true)
	if h.Transfers != 5 || len(h.Counterparties) != 2 || h.To != "2026-12-03T00:00:00Z" {
		t.Fatalf("history = %+v", h)
	}
	d, c := h.Counterparties[0], h.Counterparties[1] // latest first
	if d.Address != dusty || c.Address != payee {
		t.Fatalf("order: %s, %s", d.Address, c.Address)
	}
	if c.First.Tx != "t0" || c.First.Direction != "out" || c.First.Dust || *c.First.USD != 200 {
		t.Errorf("payee first = %+v", c.First)
	}
	if c.Out.Count != 2 || c.Out.USD != 450 || c.Paid() != 2 || c.In.Count != 1 || c.In.USD != 3 || c.In.Dust != 0 {
		t.Errorf("payee = %+v %+v", c.Out, c.In)
	}
	if !d.First.Dust || d.First.USD != nil || d.In.Dust != 1 {
		t.Errorf("dust sender first = %+v", d.First)
	}
	if d.Out.Count != 1 || d.Out.UnknownToken != 1 || d.Paid() != 0 || len(d.Out.UnknownTokens) != 1 || d.Out.UnknownTokens[0].Mint != fake || d.Out.UnknownTxs[0] != "t3" {
		t.Errorf("dust sender out = %+v", d.Out)
	}

	if got := unknownPaymentTokens(h, 10); len(got) != 1 || got[0] != fake {
		t.Errorf("unknownPaymentTokens = %v", got)
	}
	describeTokens(h, map[string]tokenFacts{fake: {Symbol: strp("USDC"), PermanentDelegate: strp(dusty)}})
	if d := h.Counterparties[0]; d.Out.Delegated != 1 || *d.Out.UnknownTokens[0].PermanentDelegate != dusty {
		t.Errorf("described = %+v", d.Out)
	}
	// The wallet's own delegate is not someone else's.
	describeTokens(h, map[string]tokenFacts{fake: {PermanentDelegate: strp(wallet)}})
	if h.Counterparties[0].Out.Delegated != 0 {
		t.Error("own delegate counted")
	}
}

func TestShapeActivity(t *testing.T) {
	var ts []rawTransfer
	for i := range 12 {
		to := fmt.Sprintf("Victim%02d11111111111111111111111111111111111", i)
		ts = append(ts, transfer(fmt.Sprintf("2026-11-%02dT10:00:00Z", 10+i), "out", fake, "0.0001", dusty, to, fmt.Sprint(i)))
	}
	ts = append(ts, transfer("2026-11-09T10:00:00Z", "in", usdc, "100", payee, dusty, "in"))
	a := shapeActivity(dusty, ts, prices{usdc: 1}, 30, true)
	if a.Transfers != 13 || a.In != 1 || a.Out != 12 || a.DustOut != 12 || a.DustRecipients != 12 || !a.Complete {
		t.Errorf("activity = %+v", a)
	}
	if a.FirstAt.Format(time.RFC3339) != "2026-11-09T10:00:00Z" || a.LastAt.Format(time.RFC3339) != "2026-11-21T10:00:00Z" {
		t.Errorf("first %v last %v", a.FirstAt, a.LastAt)
	}
}

func raw(t *testing.T, s string) *rawAccount {
	t.Helper()
	var r rawAccount
	if err := json.Unmarshal([]byte(s), &r); err != nil {
		t.Fatal(err)
	}
	return &r
}

func TestClassify(t *testing.T) {
	mint := raw(t, `{"lamports":1,"owner":"TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb","executable":false,"space":500,
		"data":{"program":"spl-token-2022","parsed":{"type":"mint","info":{"decimals":6,"mintAuthority":null,"freezeAuthority":"Frz111111111111111111111111111111111111111",
		"extensions":[{"extension":"permanentDelegate","state":{"delegate":"De1egate11111111111111111111111111111111111"}},
		{"extension":"tokenMetadata","state":{"name":"USD Coin","symbol":"USDС"}}]}}}}`)
	a := classify(mint)
	if a.Kind != "mint" || a.TokenProgram != "token-2022" || a.Mint.MintAuthority != nil || *a.Mint.FreezeAuthority == "" ||
		*a.Mint.PermanentDelegate != "De1egate11111111111111111111111111111111111" || *a.Mint.Symbol != "USDС" || len(a.Mint.Extensions) != 2 {
		t.Errorf("mint = %+v %+v", a, a.Mint)
	}
	acct := classify(raw(t, `{"lamports":1,"owner":"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA","space":165,
		"data":{"program":"spl-token","parsed":{"type":"account","info":{"mint":"M","owner":"O","state":"initialized"}}}}`))
	if acct.Kind != "token_account" || acct.TokenAccount.Mint != "M" || acct.TokenAccount.Owner != "O" {
		t.Errorf("token account = %+v", acct)
	}
	for want, s := range map[string]string{
		"wallet":  `{"lamports":5,"owner":"11111111111111111111111111111111","space":0,"data":["","base64"]}`,
		"program": `{"lamports":5,"owner":"BPFLoaderUpgradeab1e11111111111111111111111","executable":true,"data":["","base64"]}`,
		"other":   `{"lamports":5,"owner":"675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8","space":752,"data":["AAA=","base64"]}`,
	} {
		if got := classify(raw(t, s)).Kind; got != want {
			t.Errorf("classify = %s, want %s", got, want)
		}
	}
	if classify(nil).Kind != "empty" {
		t.Error("nil is not empty")
	}
}

func TestShapeToken(t *testing.T) {
	tok := &tokenResponse{Data: resource{Attributes: attrs{"name": "Coin", "symbol": "CN", "price_usd": "1.5", "total_reserve_in_usd": "9000", "volume_usd": map[string]any{"h24": "12"}}},
		Included: []resource{{Type: "pool", Attributes: attrs{"name": "CN / SOL", "reserve_in_usd": "9000"}}}}
	info := attrs{"mint_authority": "yes", "freeze_authority": "no", "is_honeypot": "unknown", "gt_verified": true,
		"holders": map[string]any{"count": 10.0, "distribution_percentage": map[string]any{"top_10": "91.5"}}, "websites": []any{"a"}, "twitter_handle": "cn"}
	c := shapeToken("Mint", nil, tok, info)
	if !c.Listed || *c.Symbol != "CN" || *c.PriceUSD != 1.5 || *c.LiquidityUSD != 9000 || *c.Volume24hUSD != 12 || len(c.Pools) != 1 || c.Links != 2 {
		t.Errorf("card = %+v", c)
	}
	// Without the chain, CoinGecko's "yes" stands for an authority of
	// unknown holder.
	if c.MintAuthority == nil || *c.MintAuthority != "unknown" || c.FreezeAuthority != nil || *c.Holders.Top10Pct != 91.5 || c.Honeypot != "unknown" || !*c.GtVerified {
		t.Errorf("authorities = %v %v", c.MintAuthority, c.FreezeAuthority)
	}
	// The chain wins when it was read.
	a := account{Mint: &mintInfo{FreezeAuthority: strp("F"), PermanentDelegate: strp("D"), Extensions: []string{"permanentDelegate"}}}
	a.TokenProgram = "token-2022"
	c = shapeToken("Mint", &a, nil, info)
	if c.Listed || c.MintAuthority != nil || *c.FreezeAuthority != "F" || *c.PermanentDelegate != "D" || *c.TokenProgram != "token-2022" {
		t.Errorf("chain card = %+v", c)
	}
}

const testKey = "CG-test-key-not-real"

func fakeCoinGecko(t *testing.T, handle func(w http.ResponseWriter, r *http.Request)) *coinGecko {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-cg-pro-api-key") != testKey || strings.Contains(r.URL.String(), testKey) {
			t.Errorf("key not in the header alone: %s", r.URL)
		}
		handle(w, r)
	}))
	t.Cleanup(srv.Close)
	return &coinGecko{key: testKey, base: srv.URL, http: srv.Client()}
}

func fail(w http.ResponseWriter, status, code int) {
	w.WriteHeader(status)
	fmt.Fprintf(w, `{"status":{"error_code":%d,"error_message":"no"}}`, code)
}

func TestVerify(t *testing.T) {
	for _, c := range []struct {
		name      string
		key, xfer func(http.ResponseWriter)
		plan      string
		err       error
	}{
		{"analyst", func(w http.ResponseWriter) { fmt.Fprint(w, `{"plan":"Analyst"}`) }, func(w http.ResponseWriter) { fmt.Fprint(w, `{"data":[]}`) }, "Analyst", nil},
		{"demo", func(w http.ResponseWriter) { fail(w, 400, demoKeyOnPro) }, nil, "", ErrProRequired},
		{"invalid", func(w http.ResponseWriter) { fail(w, 401, 10002) }, nil, "", ErrInvalidKey},
		{"basic", func(w http.ResponseWriter) { fmt.Fprint(w, `{"plan":"Basic"}`) }, func(w http.ResponseWriter) { fail(w, 401, 10005) }, "", ErrPlanTooSmall},
		{"busy", func(w http.ResponseWriter) { fail(w, 429, 429) }, nil, "", ErrBusy},
	} {
		cg := fakeCoinGecko(t, func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.URL.Path == "/key":
				c.key(w)
			case strings.HasSuffix(r.URL.Path, "/wallets/"+systemProgram+"/transfers") && c.xfer != nil:
				c.xfer(w)
			default:
				t.Errorf("%s: unexpected %s", c.name, r.URL.Path)
				fail(w, 500, 0)
			}
		})
		plan, err := verify(context.Background(), cg)
		if plan != c.plan || !errors.Is(err, c.err) {
			t.Errorf("%s: verify = %q, %v; want %q, %v", c.name, plan, err, c.plan, c.err)
		}
	}
}

// Errors never carry the URL, which names the address asked about.
func TestErrorsHideAddress(t *testing.T) {
	cg := &coinGecko{key: testKey, base: "http://127.0.0.1:1", http: http.DefaultClient}
	_, err := cg.token(context.Background(), usdc)
	if err == nil || strings.Contains(err.Error(), usdc) || strings.Contains(err.Error(), testKey) {
		t.Errorf("err = %v", err)
	}
	cg = fakeCoinGecko(t, func(w http.ResponseWriter, r *http.Request) { fail(w, 500, 0) })
	_, err = cg.token(context.Background(), usdc)
	var e *Error
	if !errors.As(err, &e) || e.Status != 500 || strings.Contains(err.Error(), usdc) {
		t.Errorf("err = %v", err)
	}
	// A token CoinGecko does not know is not an error.
	cg = fakeCoinGecko(t, func(w http.ResponseWriter, r *http.Request) { fail(w, 404, 404) })
	if tok, err := cg.token(context.Background(), usdc); tok != nil || err != nil {
		t.Errorf("404: %v, %v", tok, err)
	}
}
