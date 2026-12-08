package rules

import (
	"strings"
	"testing"
	"time"

	"github.com/WatchPugDao/midsight/app/internal/api"
	"github.com/WatchPugDao/midsight/app/internal/guard"
)

// Two real poisoning cases on Solana mainnet (Gate.io, 2025-11-17; Crypto.com,
// 2025-12-03), as the
// Worker's history shapes them.
const (
	gateVictim = "5tCdfzYn6Tcxeuo26K6Ggs4twaR3eJZ9hegNMpX9RUr7"
	gateReal   = "8SnDMnwnkKdKNtiL5Tq1Zxaf86Wig9oSNjKkW2cMGNKH"
	gateFake   = "8SnDSTuTzYmBs69W39iaoGyGVjHjeuRjgegH7BEMGNKH"
	cdcVictim  = "9xTV94SRKfq3o5VHJYRyhTK5SWrUQLDja1eoKtHX3hLD"
	cdcReal    = "HJ7fn4kcgekayxSSD5gEMp6d8tzgDQ4WoBvJsfsBrYEz"
	cdcFake    = "HJ7f9habMFyy1H8ZMMoQzHQ4vC48Z3ZPkTpawsfBrYEz"
	forgedSOL  = "GiWY9kCgpiB25Lisu3vdxYMg2BfJPD1jjyjmfHtNG538"
	attacker   = "5CQhvGkXbP7ZuhPjtVQ2odWLskX31W3NZStVJg8qwWfj"
	other      = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
)

var now = time.Date(2025, 12, 4, 0, 0, 0, 0, time.UTC)

func f(v float64) *float64 { return &v }
func str(s string) *string { return &s }

func cp(address, dir string, at string, usd *float64, dust bool) api.Counterparty {
	var c api.Counterparty
	c.Address = address
	c.First.Direction = dir
	c.First.At, _ = time.Parse(time.RFC3339, at)
	c.First.USD = usd
	c.First.Dust = dust
	c.LastAt = c.First.At
	return c
}

// Gate.io: the real deposit address was paid at 10:30:30; the lookalike
// sent dust 12 s later, then took a 10 USDT test and 30,749.80 USDT.
func gateHistory() *api.History {
	real := cp(gateReal, "out", "2025-11-17T10:30:30Z", f(9.98), false)
	real.Out.Count, real.Out.USD = 1, 9.98
	fake := cp(gateFake, "in", "2025-11-17T10:30:42Z", f(0.00001), true)
	fake.In.Count, fake.In.Dust = 1, 1
	fake.Out.Count, fake.Out.USD = 2, 30_700
	return &api.History{Wallet: gateVictim, Counterparties: []api.Counterparty{fake, real}}
}

// Crypto.com, before the loss: the real address was paid 10 SOL; the
// lookalike sent dust, then two "payments" to it were forged in a fake
// SOL token whose permanent delegate is the attacker.
func cdcHistory() *api.History {
	real := cp(cdcReal, "out", "2025-12-03T10:00:00Z", f(710), false)
	real.Out.Count, real.Out.USD = 1, 710
	fake := cp(cdcFake, "in", "2025-12-03T18:37:11Z", f(0.0007), true)
	fake.In.Count, fake.In.Dust = 1, 1
	fake.Out.Count, fake.Out.UnknownToken, fake.Out.Delegated = 2, 2, 2
	fake.Out.UnknownTokens = []api.UnknownToken{{Mint: forgedSOL, Count: 2, Symbol: str("SՕԼ"), PermanentDelegate: str(attacker)}}
	return &api.History{Wallet: cdcVictim, Counterparties: []api.Counterparty{fake, real}}
}

func judge(t *testing.T, in Input) Verdict {
	t.Helper()
	in.Now = now
	return Judge(in)
}

func TestGateCase(t *testing.T) {
	in := Input{Wallets: []Entry{{gateVictim, "Main"}}, Histories: []*api.History{gateHistory()}}

	in.Address = gateFake
	v := judge(t, in)
	if v.Level != Block || v.Rule != "R4" || v.Similar != gateReal {
		t.Fatalf("lookalike: %+v", v)
	}
	if !strings.Contains(strings.Join(v.Evidence, "\n"), "paid it 2 times") {
		t.Errorf("evidence should say the user paid it since: %q", v.Evidence)
	}

	in.Address = gateReal
	if v := judge(t, in); v.Level != OK || v.Rule != "R2" {
		t.Errorf("real deposit address: %+v", v)
	}
}

func TestCryptoComCase(t *testing.T) {
	in := Input{Wallets: []Entry{{cdcVictim, "Main"}}, Histories: []*api.History{cdcHistory()}}

	in.Address = cdcFake
	v := judge(t, in)
	if v.Level != Block || v.Rule != "R4" || v.Similar != cdcReal {
		t.Fatalf("dust-first lookalike with forged payments: %+v", v)
	}
	ev := strings.Join(v.Evidence, "\n")
	if !strings.Contains(ev, "delegate") || !strings.Contains(ev, "lookalike letters") {
		t.Errorf("evidence: %q", v.Evidence)
	}

	in.Address = cdcReal
	if v := judge(t, in); v.Level != OK || v.Rule != "R2" {
		t.Errorf("real address: %+v", v)
	}
}

// Without the dust, the forged payments alone give it away.
func TestForgedPaymentsAlone(t *testing.T) {
	h := cdcHistory()
	fake := &h.Counterparties[0]
	fake.First.Direction, fake.First.USD, fake.In.Count, fake.In.Dust = "out", nil, 0, 0
	v := judge(t, Input{Address: cdcFake, Wallets: []Entry{{cdcVictim, "Main"}}, Histories: []*api.History{h}})
	if v.Level != Block || v.Rule != "R5" || v.Similar != cdcReal {
		t.Fatalf("forged payments: %+v", v)
	}
}

func TestOwnWalletAndContacts(t *testing.T) {
	in := Input{
		Wallets:  []Entry{{gateVictim, "Main"}},
		Contacts: []Entry{{cdcReal, "Crypto.com deposit"}},
	}
	in.Address = gateVictim
	if v := judge(t, in); v.Rule != "R1" || v.Level != OK || v.Name != "Main" {
		t.Errorf("own wallet: %+v", v)
	}
	in.Address = cdcReal
	if v := judge(t, in); v.Rule != "R2" || v.Name != "Crypto.com deposit" {
		t.Errorf("contact: %+v", v)
	}
	// A lookalike of a contact, with no history at all: R3 works offline.
	in.Address = cdcFake
	v := judge(t, in)
	if v.Rule != "R3" || v.Level != Block || v.Title != "Not Crypto.com deposit" {
		t.Errorf("lookalike of a contact: %+v", v)
	}
	// A lookalike of the user's own wallet.
	in.Address = "5tCdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXRUr7"
	if v := judge(t, in); v.Rule != "R3" || v.Title != "Not your wallet Main" {
		t.Errorf("lookalike of own wallet: %+v", v)
	}
}

func TestHijackComesFirst(t *testing.T) {
	in := Input{Address: gateFake, Wallets: []Entry{{gateFake, "Oops"}}, Hijack: &guard.Hijack{Copied: gateReal, Replaced: gateFake, After: 610 * time.Millisecond}}
	v := judge(t, in)
	if v.Rule != "R9" || v.Similar != gateReal || !strings.Contains(v.Detail, "610ms") {
		t.Errorf("hijack: %+v", v)
	}
}

func TestUnknownAddress(t *testing.T) {
	in := Input{Address: other, Wallets: []Entry{{gateVictim, "Main"}}}
	v := judge(t, in)
	if v.Rule != "R8" || v.Final {
		t.Errorf("without a profile the verdict waits for one: %+v", v)
	}

	in.Profile = &api.Profile{OnCurve: true, Account: &api.Account{Kind: "wallet"}, Activity: &api.Activity{Days: 30, Transfers: 40, DustRecipients: 25}}
	if v := judge(t, in); v.Level != Block {
		t.Errorf("a dust sender: %+v", v)
	}

	first := now.Add(-26 * time.Hour)
	in.Profile = &api.Profile{OnCurve: true, Account: &api.Account{Kind: "wallet"}, Activity: &api.Activity{Days: 30, Transfers: 3, FirstAt: &first, Complete: true}}
	v = judge(t, in)
	if v.Rule != "R8" || v.Level != Warn || !strings.Contains(strings.Join(v.Evidence, ""), "26 hours ago") {
		t.Errorf("a new wallet: %+v", v)
	}
}

func TestNotAWallet(t *testing.T) {
	cases := map[string]api.Profile{
		"token account": {Account: &api.Account{Kind: "token_account"}},
		"program":       {OnCurve: true, Account: &api.Account{Kind: "program"}},
		"pool":          {Account: &api.Account{Kind: "other"}, Pool: &api.Pool{Name: "$WIF / SOL"}},
		"off curve":     {OnCurve: false, Account: &api.Account{Kind: "empty"}},
	}
	for name, p := range cases {
		in := Input{Address: other, Profile: &p}
		if v := judge(t, in); v.Rule != "R7" || v.Level != Warn {
			t.Errorf("%s: %+v", name, v)
		}
	}
}

func TestToken(t *testing.T) {
	wif := &api.TokenCard{Listed: true, Symbol: str("$WIF"), CoingeckoID: str("dogwifcoin"), LiquidityUSD: f(2_600_000), Holders: &api.TokenHolders{Top10Pct: f(45)}}
	v := judge(t, Input{Address: other, Profile: &api.Profile{Account: &api.Account{Kind: "mint"}, Token: wif}})
	if v.Rule != "R6" || v.Level != OK || v.Title != "Token: $WIF" {
		t.Errorf("a sound token: %+v", v)
	}
	forged := &api.TokenCard{Listed: false, MintAuthority: str(attacker), PermanentDelegate: str(attacker)}
	v = judge(t, Input{Address: forgedSOL, Profile: &api.Profile{Account: &api.Account{Kind: "mint"}, Token: forged}})
	if v.Rule != "R6" || v.Level != Warn || len(v.Evidence) < 3 {
		t.Errorf("the forged SOL token: %+v", v)
	}
}

// A poisoner who sends a few cents instead of dust must not make the
// address the user really paid look like the imitation.
func TestCentsAreNotATrustedSender(t *testing.T) {
	real := cp(gateReal, "out", "2025-11-17T10:30:30Z", f(9.98), false)
	real.Out.Count, real.Out.USD = 1, 9.98
	fake := cp(gateFake, "in", "2025-11-17T10:30:42Z", f(0.02), false)
	fake.In.Count, fake.In.USD = 1, 0.02
	h := &api.History{Wallet: gateVictim, Counterparties: []api.Counterparty{fake, real}}
	in := Input{Wallets: []Entry{{gateVictim, "Main"}}, Histories: []*api.History{h}}

	in.Address = gateReal
	if v := judge(t, in); v.Level != OK || v.Rule != "R2" {
		t.Errorf("the paid address: %+v", v)
	}
	in.Address = gateFake
	if v := judge(t, in); v.Level != Block || v.Rule != "R3" || v.Similar != gateReal {
		t.Errorf("the lookalike that sent cents: %+v", v)
	}
	// A dollar or more is a real sender, and its lookalikes are suspect.
	h.Counterparties[0].In.USD = 5
	in.Address = gateReal
	if v := judge(t, in); v.Level != Block || v.Rule != "R3" {
		t.Errorf("paid address beside a $5 sender: %+v", v)
	}
}

// Someone whose first transfer was a token with no price is blocked by
// R4 until the user saves them; a saved lookalike stays blocked.
func TestSavedContactOverridesDustFirst(t *testing.T) {
	friend := cp(other, "in", "2025-11-01T10:00:00Z", nil, true)
	friend.In.Count, friend.In.Dust = 1, 1
	friend.Out.Count, friend.Out.USD = 5, 2500
	h := &api.History{Wallet: gateVictim, Counterparties: []api.Counterparty{friend}}
	in := Input{Address: other, Wallets: []Entry{{gateVictim, "Main"}}, Histories: []*api.History{h}}
	if v := judge(t, in); v.Rule != "R4" {
		t.Errorf("unsaved: %+v", v)
	}
	in.Contacts = []Entry{{other, "Friend"}}
	if v := judge(t, in); v.Level != OK || v.Rule != "R2" || v.Name != "Friend" {
		t.Errorf("saved: %+v", v)
	}

	g := Input{Address: gateFake, Wallets: []Entry{{gateVictim, "Main"}}, Histories: []*api.History{gateHistory()}, Contacts: []Entry{{gateFake, "Gate deposit"}}}
	if v := judge(t, g); v.Level != Block || v.Rule != "R4" {
		t.Errorf("saved lookalike: %+v", v)
	}
}

func TestImitates(t *testing.T) {
	in := Input{Address: gateFake, Contacts: []Entry{{gateReal, "Gate deposit"}}}
	if name, p, s, ok := Imitates(in); !ok || name != "Gate deposit" || p != 4 || s != 5 {
		t.Errorf("lookalike of a contact: %q %d %d %v", name, p, s, ok)
	}
	in.Address = gateReal
	if _, _, _, ok := Imitates(in); ok {
		t.Error("an address imitates itself")
	}
}

func TestForgedEvidenceCountsPayments(t *testing.T) {
	c := cp(cdcFake, "in", "2025-12-03T18:37:11Z", f(0.0007), true)
	c.Out.Delegated = 1
	if ev := forgedEvidence(c); len(ev) == 0 || !strings.HasPrefix(ev[0], `A "payment" to it in `) {
		t.Fatalf("one payment: %q", ev)
	}
	c.Out.Delegated = 2
	if ev := forgedEvidence(c); len(ev) == 0 || !strings.HasPrefix(ev[0], `2 "payments" to it in `) {
		t.Fatalf("two payments: %q", ev)
	}
}
