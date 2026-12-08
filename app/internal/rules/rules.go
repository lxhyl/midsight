// Package rules decides what Midsight says about a copied address. It is
// pure: everything it knows comes in Input, so every rule can be tested,
// and the app can judge first with what it has locally, then again when
// the address's profile arrives from the Worker.
package rules

import (
	"fmt"
	"strings"
	"time"
	"unicode"

	"github.com/WatchPugDao/midsight/app/internal/addr"
	"github.com/WatchPugDao/midsight/app/internal/api"
	"github.com/WatchPugDao/midsight/app/internal/guard"
)

// Level is how a verdict is shown: ok quietly, warn as a notification,
// block as the warning window above everything.
type Level string

const (
	OK    Level = "ok"
	Warn  Level = "warn"
	Block Level = "block"
)

// Lookalike is how many leading and trailing characters two addresses must
// share to count as lookalikes: what wallets show of an address, and what
// poisoners grind for. Real cases matched 4 or more at each end.
const Lookalike = 3

// Entry is a named address: one of the user's wallets or a contact.
type Entry struct {
	Address string
	Name    string
}

// Input is everything a verdict may use.
type Input struct {
	Address  string
	Wallets  []Entry
	Contacts []Entry
	// Histories are the wallets' counterparties, from the Worker or, in
	// local mode, from CoinGecko.
	Histories []*api.History
	// Profile is the address's profile, from the Worker or, in local
	// mode, from CoinGecko and Solana; nil until it arrives or when it
	// could not be had.
	Profile *api.Profile
	Hijack  *guard.Hijack
	Now     time.Time
}

// Verdict is what Midsight says.
type Verdict struct {
	Level Level  `json:"level"`
	Rule  string `json:"rule"`
	Title string `json:"title"`
	// Detail is one or two sentences under the title.
	Detail string `json:"detail"`
	// Evidence lists the facts behind the verdict.
	Evidence []string `json:"evidence,omitempty"`
	// Name is the known name of the address, for R1 and R2.
	Name string `json:"name,omitempty"`
	// Similar is the address this one imitates, and its name.
	Similar     string `json:"similar,omitempty"`
	SimilarName string `json:"similarName,omitempty"`
	// Final is false while a profile could still change the verdict.
	Final bool `json:"final"`
}

// seen is what the histories say about one address.
type seen struct {
	wallet string // whose history
	c      api.Counterparty
}

func find(in Input, a string) []seen {
	var out []seen
	for _, h := range in.Histories {
		if h == nil {
			continue
		}
		for _, c := range h.Counterparties {
			if c.Address == a {
				out = append(out, seen{h.Wallet, c})
			}
		}
	}
	return out
}

// ReceivedFloor is how much an address that only ever sent the wallet
// money must have sent, in USD, before its lookalikes count as suspect.
// Below it, a poisoner could send a few cents instead of dust and make
// the address the user really pays look like the imitation.
const ReceivedFloor = 1.0

// real reports whether a counterparty is genuine: the wallet paid it in
// a token with a price, or it first sent the wallet more than dust and at
// least ReceivedFloor in all. A lookalike of a genuine counterparty is
// suspect.
func real(c api.Counterparty) bool {
	if c.Paid() > 0 && !(c.First.Direction == "in" && c.First.Dust) {
		return true
	}
	return c.First.Direction == "in" && !c.First.Dust && c.In.USD >= ReceivedFloor
}

func isContact(in Input, a string) bool {
	for _, c := range in.Contacts {
		if c.Address == a {
			return true
		}
	}
	return false
}

func usd(v float64) string {
	switch {
	case v >= 1000:
		return fmt.Sprintf("$%s", commas(int64(v+0.5)))
	case v >= 1:
		return fmt.Sprintf("$%.2f", v)
	case v > 0:
		return "less than $1"
	}
	return "$0"
}

func commas(n int64) string {
	s := fmt.Sprint(n)
	var b strings.Builder
	for i, r := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(r)
	}
	return b.String()
}

func day(t time.Time) string { return t.UTC().Format("Jan 2, 2006") }

func times(n int) string {
	if n == 1 {
		return "once"
	}
	return fmt.Sprintf("%d times", n)
}

// candidate is an address a lookalike could imitate. name labels it in
// the warning; not is the warning's title.
type candidate struct {
	address string
	name    string
	not     string
}

func candidates(in Input) []candidate {
	var out []candidate
	have := map[string]bool{}
	add := func(a, name, not string) {
		if !have[a] {
			have[a] = true
			out = append(out, candidate{a, name, not})
		}
	}
	for _, w := range in.Wallets {
		add(w.Address, "Your wallet "+w.Name, "Not your wallet "+w.Name)
	}
	for _, c := range in.Contacts {
		add(c.Address, c.Name, "Not "+c.Name)
	}
	for _, h := range in.Histories {
		if h == nil {
			continue
		}
		for _, c := range h.Counterparties {
			if !real(c) {
				continue
			}
			if c.Paid() > 0 {
				add(c.Address, fmt.Sprintf("The address you paid %s", times(c.Paid())), "Not the address you paid")
			} else {
				add(c.Address, fmt.Sprintf("The address that sent you %s", usd(c.In.USD)), "Not the address that paid you")
			}
		}
	}
	return out
}

// lookalike returns the candidate a looks most like, if any.
func lookalike(in Input, a string) (candidate, int, int, bool) {
	var best candidate
	bp, bs := 0, 0
	for _, c := range candidates(in) {
		if !addr.Lookalike(a, c.address, Lookalike) {
			continue
		}
		p, s := addr.CommonEnds(a, c.address)
		if p+s > bp+bs {
			best, bp, bs = c, p, s
		}
	}
	return best, bp, bs, bp > 0
}

// Imitates returns what in.Address looks like among the addresses the
// user knows, other than itself: the name it would be blocked as, and how
// many characters match at each end.
func Imitates(in Input) (name string, prefix, suffix int, ok bool) {
	c, p, s, ok := lookalike(in, in.Address)
	return lowerFirst(c.name), p, s, ok
}

func sameEnds(p, s int) string {
	return fmt.Sprintf("Same first %d and last %d characters, different middle", p, s)
}

// Judge applies the rules in order of how much they prove.
func Judge(in Input) Verdict {
	a := in.Address

	// R9: the clipboard was changed under the user.
	if h := in.Hijack; h != nil {
		return Verdict{
			Level: Block, Rule: "R9", Final: true,
			Title:   "Your clipboard was changed",
			Detail:  fmt.Sprintf("You copied one address, and %s later the clipboard held another that only looks like it. Something on this computer may be swapping addresses.", h.After.Round(10*time.Millisecond)),
			Similar: h.Copied, SimilarName: "what you copied",
			Evidence: []string{
				sameEnds(addr.CommonEnds(h.Copied, h.Replaced)),
				"Do not paste it. Scan this computer for malware before you send anything.",
			},
		}
	}

	// R1: one of the user's wallets.
	for _, w := range in.Wallets {
		if w.Address == a {
			return Verdict{Level: OK, Rule: "R1", Final: true, Name: w.Name, Title: w.Name, Detail: "Your own wallet."}
		}
	}

	look, p, s, isLook := lookalike(in, a)
	lookEvidence := func() []string {
		if !isLook {
			return nil
		}
		return []string{fmt.Sprintf("Imitates %s: same first %d and last %d characters", lowerFirst(look.name), p, s)}
	}

	// R4 and R5: what the history says about this very address.
	for _, sn := range find(in, a) {
		c := sn.c
		// R4: it first reached the wallet as dust. Saving it in the address
		// book overrides that, unless it imitates another address.
		if c.First.Direction == "in" && c.First.Dust && (isLook || !isContact(in, a)) {
			ev := []string{fmt.Sprintf("First seen %s, sending you dust (%s)", day(c.First.At), dustAmount(c.First.USD))}
			ev = append(ev, lookEvidence()...)
			ev = append(ev, forgedEvidence(c)...)
			if c.Paid() > 0 {
				ev = append(ev, fmt.Sprintf("You have paid it %s since, %s in all", times(c.Paid()), usd(c.Out.USD)))
			}
			v := Verdict{
				Level: Block, Rule: "R4", Final: true,
				Title:    "This address poisoned your history",
				Detail:   "It first reached your wallet as a tiny transfer, the way poisoners plant a lookalike in your history for you to copy later.",
				Evidence: ev,
			}
			if isLook {
				v.Similar, v.SimilarName = look.address, look.name
				v.Title = look.not
			}
			return v
		}
		// R5: every "payment" to it was in a token someone else can move.
		if c.Out.Count > 0 && c.Paid() == 0 && c.Out.Delegated > 0 {
			ev := append(forgedEvidence(c), lookEvidence()...)
			v := Verdict{
				Level: Block, Rule: "R5", Final: true,
				Title:    "Fake payments in your history",
				Detail:   "Your history shows payments to this address that you never made. They were forged to make it look like an address you use.",
				Evidence: ev,
			}
			if isLook {
				v.Similar, v.SimilarName = look.address, look.name
			}
			return v
		}
	}

	// A saved contact.
	for _, c := range in.Contacts {
		if c.Address == a {
			return Verdict{Level: OK, Rule: "R2", Final: true, Name: c.Name, Title: c.Name, Detail: "Exactly the address in your address book."}
		}
	}

	// R3: a lookalike of an address the user knows.
	if isLook {
		return Verdict{
			Level: Block, Rule: "R3", Final: true,
			Title:   look.not,
			Detail:  "It shares its first and last characters with " + lowerFirst(look.name) + ", but the middle is different. This is how poisoned addresses look.",
			Similar: look.address, SimilarName: look.name,
			Evidence: []string{sameEnds(p, s)},
		}
	}

	// R2: an address the wallet paid.
	for _, sn := range find(in, a) {
		if c := sn.c; c.Paid() > 0 {
			return Verdict{
				Level: OK, Rule: "R2", Final: true,
				Title:    "You've paid this address",
				Detail:   fmt.Sprintf("Paid %s, %s in all, last on %s.", times(c.Paid()), usd(c.Out.USD), day(c.LastAt)),
				Evidence: []string{"From your wallet's last 90 days, by CoinGecko"},
			}
		}
	}

	return judgeProfile(in)
}

// forgedEvidence describes "payments" in tokens someone else can move.
func forgedEvidence(c api.Counterparty) []string {
	if c.Out.Delegated == 0 {
		return nil
	}
	payments := fmt.Sprintf("%d \"payments\"", c.Out.Delegated)
	if c.Out.Delegated == 1 {
		payments = `A "payment"`
	}
	ev := []string{fmt.Sprintf("%s to it in %s, a token whose delegate can move it out of your wallet without your signature", payments, tokenNames(c))}
	if odd := oddSymbols(c); odd != "" {
		ev = append(ev, fmt.Sprintf("The token's symbol %q uses lookalike letters", odd))
	}
	return ev
}

func lowerFirst(s string) string {
	if strings.HasPrefix(s, "Your ") || strings.HasPrefix(s, "The ") {
		return strings.ToLower(s[:1]) + s[1:]
	}
	return s
}

func dustAmount(v *float64) string {
	if v == nil {
		return "a token with no price"
	}
	if *v < 0.0001 {
		return "worth almost nothing"
	}
	return fmt.Sprintf("worth $%.4f", *v)
}

func tokenNames(c api.Counterparty) string {
	var names []string
	for _, u := range c.Out.UnknownTokens {
		if u.PermanentDelegate == nil {
			continue
		}
		if u.Symbol != nil && *u.Symbol != "" {
			names = append(names, fmt.Sprintf("%q", *u.Symbol))
		} else {
			names = append(names, addr.Short(u.Mint))
		}
	}
	if len(names) == 0 {
		return "an unknown token"
	}
	return strings.Join(names, ", ")
}

// oddSymbols returns a token symbol that mixes in non-ASCII letters, as
// "SՕԼ" passes for "SOL".
func oddSymbols(c api.Counterparty) string {
	for _, u := range c.Out.UnknownTokens {
		if u.Symbol == nil {
			continue
		}
		for _, r := range *u.Symbol {
			if r > unicode.MaxASCII && unicode.IsLetter(r) {
				return *u.Symbol
			}
		}
	}
	return ""
}

// What a profile adds: R6 tokens, R7 accounts that are not wallets, dust
// senders, and R8 for the rest.
func judgeProfile(in Input) Verdict {
	p := in.Profile
	if p == nil {
		return Verdict{
			Level: Warn, Rule: "R8", Final: false,
			Title:  "First time you see this address",
			Detail: "It matches nothing in your wallets, address book or history.",
		}
	}
	kind := ""
	if p.Account != nil {
		kind = p.Account.Kind
	}
	if p.Token != nil || kind == "mint" {
		return judgeToken(p)
	}
	switch {
	case p.Pool != nil:
		return Verdict{
			Level: Warn, Rule: "R7", Final: true,
			Title:  "A liquidity pool, not a wallet",
			Detail: fmt.Sprintf("This is the %s pool. Sending tokens here directly may lose them.", p.Pool.Name),
		}
	case kind == "token_account":
		ev := []string{}
		if ta := p.Account.TokenAccount; ta != nil {
			ev = append(ev, "Owned by "+addr.Short(ta.Owner), "Holds "+addr.Short(ta.Mint))
		}
		return Verdict{
			Level: Warn, Rule: "R7", Final: true,
			Title:    "A token account, not a wallet",
			Detail:   "Many wallets treat a pasted address as a wallet and send to a new account of it, which no one can reach. Ask for the owner's wallet address.",
			Evidence: ev,
		}
	case kind == "program":
		return Verdict{Level: Warn, Rule: "R7", Final: true, Title: "A program, not a wallet", Detail: "Funds sent to a program address are usually lost."}
	case kind == "other":
		return Verdict{Level: Warn, Rule: "R7", Final: true, Title: "Not a personal wallet", Detail: "This address holds a program's data. Funds sent here may be lost.",
			Evidence: []string{"Owned by program " + addr.Short(p.Account.Owner)}}
	case !p.OnCurve:
		return Verdict{
			Level: Warn, Rule: "R7", Final: true,
			Title:  "No one holds a key for this address",
			Detail: "It is a program-derived address. Funds sent here can only be moved by a program, if at all.",
		}
	}

	// A wallet or an unused address: what has it been doing?
	var ev []string
	level := Warn
	title := "First time you see this address"
	detail := "It matches nothing in your wallets, address book or history."
	if act := p.Activity; act != nil {
		if act.DustRecipients >= 10 {
			return Verdict{
				Level: Block, Rule: "R8", Final: true,
				Title:  "This address sends dust to many wallets",
				Detail: "It has been sending tiny transfers to many wallets, the way address poisoning works. Do not send to it.",
				Evidence: []string{
					fmt.Sprintf("Sent dust to %d different wallets in the last %d days", act.DustRecipients, act.Days),
				},
			}
		}
		switch {
		case act.Transfers == 0:
			ev = append(ev, fmt.Sprintf("No transfers in the last %d days", act.Days))
		case act.FirstAt != nil && act.Complete && in.Now.Sub(*act.FirstAt) < 7*24*time.Hour:
			ev = append(ev, fmt.Sprintf("New: its first transfer was %s", ago(in.Now, *act.FirstAt)))
		default:
			ev = append(ev, fmt.Sprintf("%d transfers in the last %d days", act.Transfers, act.Days))
		}
		if act.DustRecipients >= 3 {
			ev = append(ev, fmt.Sprintf("Sent dust to %d different wallets", act.DustRecipients))
		}
	}
	if kind == "empty" {
		ev = append(ev, "Never used: it holds nothing")
	}
	for _, sn := range find(in, in.Address) {
		if sn.c.In.Count > 0 {
			ev = append(ev, fmt.Sprintf("Sent you %s before, first on %s; you never paid it", usd(sn.c.In.USD), day(sn.c.First.At)))
		}
	}
	if len(p.Unavailable) > 0 {
		ev = append(ev, "Some data could not be checked right now")
	}
	return Verdict{Level: level, Rule: "R8", Final: true, Title: title, Detail: detail, Evidence: ev}
}

func ago(now, t time.Time) string {
	d := now.Sub(t)
	switch {
	case d < time.Hour:
		return "less than an hour ago"
	case d < 48*time.Hour:
		return fmt.Sprintf("%d hours ago", int(d.Hours()))
	}
	return fmt.Sprintf("%d days ago", int(d.Hours()/24))
}

// judgeToken is R6: the copied address is a token's mint.
func judgeToken(p *api.Profile) Verdict {
	t := p.Token
	v := Verdict{Rule: "R6", Final: true, Level: OK}
	name := "this token"
	if t != nil && t.Symbol != nil && *t.Symbol != "" {
		name = *t.Symbol
	}
	v.Title = "Token: " + name
	v.Detail = "This is a token's address, not a wallet. Never send funds to it: they would be lost."
	if t == nil {
		v.Level = Warn
		return v
	}
	warn := func(s string) {
		v.Evidence = append(v.Evidence, s)
		if v.Level == OK {
			v.Level = Warn
		}
	}
	if t.Honeypot == "yes" {
		v.Level = Block
		v.Evidence = append(v.Evidence, "CoinGecko flags it as a honeypot: you may not be able to sell it")
	}
	if t.PermanentDelegate != nil {
		warn("Someone can move anyone's balance of it (permanent delegate)")
	}
	if !t.Listed {
		warn("CoinGecko has no market data for it")
	} else if t.LiquidityUSD != nil && *t.LiquidityUSD < 10_000 {
		warn(fmt.Sprintf("Thin liquidity: %s", usd(*t.LiquidityUSD)))
	}
	if t.MintAuthority != nil {
		warn("Its supply can still grow (mint authority is set)")
	}
	if t.FreezeAuthority != nil && t.CoingeckoID == nil {
		warn("Holders' tokens can be frozen (freeze authority is set)")
	}
	if t.Holders != nil && t.Holders.Top10Pct != nil && *t.Holders.Top10Pct > 80 {
		warn(fmt.Sprintf("Top 10 holders own %.0f%%", *t.Holders.Top10Pct))
	}
	if v.Level == OK {
		v.Evidence = append(v.Evidence, "No red flags in CoinGecko's data or on chain")
	}
	return v
}
