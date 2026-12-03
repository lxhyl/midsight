package direct

// What Midsight's server does with CoinGecko's answers, done here: one
// entry per counterparty of a wallet, an address's recent activity, and
// the token card. The rules themselves run in package rules.

import (
	"cmp"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/WatchPugDao/midsight/app/internal/api"
)

const (
	// nativeSOL is native SOL as CoinGecko lists transfers of it, and
	// wrappedSOL the mint its price is quoted under.
	nativeSOL  = "11111111111111111111111111111111"
	wrappedSOL = "So11111111111111111111111111111111111111112"
	// dustUSD: inbound transfers worth less, or in a token without a
	// price, are dust.
	dustUSD = 0.01
	// maxTxs is how many unknown-token payments are kept per counterparty.
	maxTxs = 5
)

func amountOf(t rawTransfer) float64 {
	if t.Amount != nil {
		if v, err := strconv.ParseFloat(*t.Amount, 64); err == nil {
			return v
		}
	}
	raw, err := strconv.ParseFloat(t.AmountRaw, 64)
	if err != nil {
		return 0
	}
	d := 0
	if t.Decimals != nil {
		d = *t.Decimals
	}
	return raw / math.Pow10(d)
}

func priceKey(token string) string {
	if token == nativeSOL {
		return wrappedSOL
	}
	return token
}

func usdOf(t rawTransfer, p prices) *float64 {
	price, ok := p[priceKey(t.TokenAddress)]
	if !ok {
		return nil
	}
	v := amountOf(t) * price
	return &v
}

// tokensToPrice lists the tokens whose prices shapeHistory needs.
func tokensToPrice(ts []rawTransfer) []string {
	var out []string
	for _, t := range ts {
		if k := priceKey(t.TokenAddress); !slices.Contains(out, k) {
			out = append(out, k)
		}
	}
	return out
}

func timeOf(t rawTransfer) time.Time {
	v, _ := time.Parse(time.RFC3339, t.BlockTimestamp)
	return v
}

// shapeHistory turns a wallet's transfers into its counterparties: how
// each first appeared, what was paid to it, and how much dust it sent.
func shapeHistory(wallet string, ts []rawTransfer, p prices, from, to time.Time, complete bool) *api.History {
	sorted := slices.Clone(ts)
	slices.SortStableFunc(sorted, func(a, b rawTransfer) int { return timeOf(a).Compare(timeOf(b)) })
	byAddress := map[string]*api.Counterparty{}
	var order []*api.Counterparty
	for _, t := range sorted {
		other := t.ToAddress
		if t.Direction == "in" {
			other = t.FromAddress
		}
		if other == "" || other == wallet {
			continue
		}
		usd := usdOf(t, p)
		dust := usd == nil || *usd < dustUSD
		at := timeOf(t)
		c := byAddress[other]
		if c == nil {
			c = &api.Counterparty{Address: other}
			c.First.At, c.First.Direction, c.First.USD, c.First.Dust, c.First.Tx = at, t.Direction, usd, dust, t.TxHash
			c.Out.UnknownTxs, c.Out.UnknownTokens = []string{}, []api.UnknownToken{}
			byAddress[other] = c
			order = append(order, c)
		}
		c.LastAt = at
		if t.Direction == "in" {
			c.In.Count++
			if dust {
				c.In.Dust++
			}
			if usd != nil {
				c.In.USD += *usd
			}
			continue
		}
		c.Out.Count++
		if usd != nil {
			c.Out.USD += *usd
			continue
		}
		c.Out.UnknownToken++
		if len(c.Out.UnknownTxs) < maxTxs && !slices.Contains(c.Out.UnknownTxs, t.TxHash) {
			c.Out.UnknownTxs = append(c.Out.UnknownTxs, t.TxHash)
		}
		if i := slices.IndexFunc(c.Out.UnknownTokens, func(u api.UnknownToken) bool { return u.Mint == t.TokenAddress }); i >= 0 {
			c.Out.UnknownTokens[i].Count++
		} else if len(c.Out.UnknownTokens) < maxTxs {
			var sym *string
			if t.Symbol != nil && *t.Symbol != "" {
				sym = t.Symbol
			}
			c.Out.UnknownTokens = append(c.Out.UnknownTokens, api.UnknownToken{Mint: t.TokenAddress, Count: 1, Symbol: sym})
		}
	}
	h := &api.History{
		Wallet:         wallet,
		From:           from.UTC().Format(time.RFC3339),
		To:             to.UTC().Format(time.RFC3339),
		Transfers:      len(ts),
		Complete:       complete,
		Counterparties: []api.Counterparty{},
	}
	for _, c := range order {
		h.Counterparties = append(h.Counterparties, *c)
	}
	slices.SortStableFunc(h.Counterparties, func(a, b api.Counterparty) int { return b.LastAt.Compare(a.LastAt) })
	return h
}

// unknownPaymentTokens lists the tokens without a price used in payments,
// most used first.
func unknownPaymentTokens(h *api.History, max int) []string {
	uses := map[string]int{}
	var mints []string
	for _, c := range h.Counterparties {
		for _, u := range c.Out.UnknownTokens {
			if _, ok := uses[u.Mint]; !ok {
				mints = append(mints, u.Mint)
			}
			uses[u.Mint] += u.Count
		}
	}
	slices.SortStableFunc(mints, func(a, b string) int { return cmp.Compare(uses[b], uses[a]) })
	return mints[:min(len(mints), max)]
}

// tokenFacts is what the chain says about a token without a price.
type tokenFacts struct {
	Symbol            *string
	PermanentDelegate *string
}

// describeTokens fills in the chain's facts about unknown tokens, and
// counts payments the wallet need not have signed: in a token whose
// permanent delegate is someone else, who can move it without the
// wallet's signature.
func describeTokens(h *api.History, facts map[string]tokenFacts) {
	for i := range h.Counterparties {
		c := &h.Counterparties[i]
		c.Out.Delegated = 0
		for j := range c.Out.UnknownTokens {
			u := &c.Out.UnknownTokens[j]
			f, ok := facts[u.Mint]
			if !ok {
				continue
			}
			if f.Symbol != nil && *f.Symbol != "" {
				u.Symbol = f.Symbol
			}
			u.PermanentDelegate = f.PermanentDelegate
			if f.PermanentDelegate != nil && *f.PermanentDelegate != h.Wallet {
				c.Out.Delegated += u.Count
			}
		}
	}
}

// shapeActivity is an address's transfers over a recent window: when it
// started, and whether it has been sending dust to many wallets.
func shapeActivity(address string, ts []rawTransfer, p prices, days int, complete bool) *api.Activity {
	act := &api.Activity{Days: days, Transfers: len(ts), Complete: complete}
	recipients := map[string]bool{}
	for _, t := range ts {
		at := timeOf(t)
		if act.FirstAt == nil || at.Before(*act.FirstAt) {
			act.FirstAt = &at
		}
		if act.LastAt == nil || at.After(*act.LastAt) {
			act.LastAt = &at
		}
		if t.Direction == "in" {
			act.In++
		}
		if t.Direction != "out" || t.FromAddress != address || t.ToAddress == address {
			continue
		}
		act.Out++
		if usd := usdOf(t, p); usd == nil || *usd < dustUSD {
			act.DustOut++
			recipients[t.ToAddress] = true
		}
	}
	act.DustRecipients = len(recipients)
	return act
}

// num reads a number CoinGecko may give as a number or a string.
func num(v any) *float64 {
	var n float64
	switch x := v.(type) {
	case float64:
		n = x
	case string:
		f, err := strconv.ParseFloat(x, 64)
		if err != nil {
			return nil
		}
		n = f
	default:
		return nil
	}
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return nil
	}
	return &n
}

// str reads a string, treating "" and "None" as missing.
func str(v any) *string {
	s, ok := v.(string)
	if !ok || s == "" || s == "None" {
		return nil
	}
	return &s
}

func boolOf(v any) *bool {
	var b bool
	switch x := v.(type) {
	case bool:
		b = x
	case string:
		switch strings.ToLower(x) {
		case "true":
			b = true
		case "false":
		default:
			return nil
		}
	default:
		return nil
	}
	return &b
}

func honeypot(v any) string {
	switch strings.ToLower(strings.TrimSpace(anyString(v))) {
	case "true", "yes":
		return "yes"
	case "false", "no":
		return "no"
	}
	return "unknown"
}

func anyString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case bool:
		return strconv.FormatBool(x)
	}
	return ""
}

func first(vs ...*string) *string {
	for _, v := range vs {
		if v != nil {
			return v
		}
	}
	return nil
}

// shapeToken makes the token card from CoinGecko's token and info and,
// when it was read, the mint on chain.
func shapeToken(mint string, acct *account, token *tokenResponse, info attrs) *api.TokenCard {
	var t attrs
	if token != nil {
		t = token.Data.Attributes
	}
	var m *mintInfo
	if acct != nil {
		m = acct.Mint
	}
	card := &api.TokenCard{
		Mint:         mint,
		Listed:       token != nil,
		CoingeckoID:  first(str(t["coingecko_coin_id"]), str(info["coingecko_coin_id"])),
		PriceUSD:     num(t["price_usd"]),
		FdvUSD:       num(t["fdv_usd"]),
		MarketCapUSD: num(t["market_cap_usd"]),
		LiquidityUSD: num(t["total_reserve_in_usd"]),
		GtScore:      num(info["gt_score"]),
		GtVerified:   boolOf(info["gt_verified"]),
		Honeypot:     honeypot(info["is_honeypot"]),
		Extensions:   []string{},
		Pools:        []api.TokenPool{},
	}
	var chainName, chainSymbol *string
	if m != nil {
		chainName, chainSymbol = m.Name, m.Symbol
	}
	card.Name = first(str(t["name"]), str(info["name"]), chainName)
	card.Symbol = first(str(t["symbol"]), str(info["symbol"]), chainSymbol)
	if vol, ok := t["volume_usd"].(map[string]any); ok {
		card.Volume24hUSD = num(vol["h24"])
	}
	if h, ok := info["holders"].(map[string]any); ok {
		card.Holders = &api.TokenHolders{Count: num(h["count"])}
		if d, ok := h["distribution_percentage"].(map[string]any); ok {
			card.Holders.Top10Pct = num(d["top_10"])
		}
	}
	// The chain is the authority on authorities when it was read;
	// otherwise CoinGecko's "yes" means one is set, by someone unknown.
	authority := func(chain *string, cg any) *string {
		if m != nil {
			return chain
		}
		if strings.EqualFold(anyString(cg), "yes") {
			s := "unknown"
			return &s
		}
		return nil
	}
	if m != nil {
		card.MintAuthority = authority(m.MintAuthority, nil)
		card.FreezeAuthority = authority(m.FreezeAuthority, nil)
		card.PermanentDelegate = m.PermanentDelegate
		card.Extensions = m.Extensions
		tp := acct.TokenProgram
		card.TokenProgram = &tp
	} else {
		card.MintAuthority = authority(nil, info["mint_authority"])
		card.FreezeAuthority = authority(nil, info["freeze_authority"])
	}
	if token != nil {
		for _, p := range token.Included {
			if p.Type != "pool" {
				continue
			}
			pool := api.TokenPool{Name: deref(str(p.Attributes["name"])), CreatedAt: str(p.Attributes["pool_created_at"]), ReserveUSD: num(p.Attributes["reserve_in_usd"])}
			if id := p.Relationships.Dex.Data.ID; id != "" {
				pool.Dex = &id
			}
			card.Pools = append(card.Pools, pool)
		}
	}
	if w, ok := info["websites"].([]any); ok {
		card.Links = len(w)
	}
	for _, k := range []string{"twitter_handle", "telegram_handle", "discord_url"} {
		if str(info[k]) != nil {
			card.Links++
		}
	}
	return card
}
