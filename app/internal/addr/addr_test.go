package addr

import "testing"

// Two real poisoning cases on Solana mainnet, replayed from CoinGecko wallet transfers:
// a Gate.io deposit address (2025-11-17, 30,749.80 USDT lost) and a Crypto.com
// deposit address (2025-12-03, 1,176.73 SOL lost).
const (
	gateReal = "8SnDMnwnkKdKNtiL5Tq1Zxaf86Wig9oSNjKkW2cMGNKH"
	gateFake = "8SnDSTuTzYmBs69W39iaoGyGVjHjeuRjgegH7BEMGNKH"
	cdcReal  = "HJ7fn4kcgekayxSSD5gEMp6d8tzgDQ4WoBvJsfsBrYEz"
	cdcFake  = "HJ7f9habMFyy1H8ZMMoQzHQ4vC48Z3ZPkTpawsfBrYEz"
	demo     = "3MRS7MGBz7nuffosoqmFGmJBXXmpyMm8TQKEufZc7MqU"
	system   = "11111111111111111111111111111111"
	usdc     = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
)

func TestParseAcceptsAddresses(t *testing.T) {
	for _, a := range []string{gateReal, gateFake, cdcReal, cdcFake, demo, system, usdc} {
		got, ok := Parse("  " + a + "\n")
		if !ok || got != a {
			t.Errorf("Parse(%q) = %q, %v", a, got, ok)
		}
	}
}

func TestParseRejectsEverythingElse(t *testing.T) {
	for _, s := range []string{
		"",
		"hello world",
		gateReal + "x",           // 45 chars
		gateReal[:31],            // too short
		"0" + gateReal[1:],       // 0 is not base58
		"send to " + gateReal,    // address inside text: not read
		gateReal + " " + cdcReal, // two addresses
		"abandon ability able about above absent absorb abstract absurd abuse access accident", // a seed phrase
		"0x52908400098527886E0F7030069857D2E4169EE7",                                           // EVM
		"zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",                                         // base58 but 33 bytes
	} {
		if got, ok := Parse(s); ok {
			t.Errorf("Parse(%q) accepted %q", s, got)
		}
	}
}

func TestDecodeLength(t *testing.T) {
	b, ok := Decode(system)
	if !ok || len(b) != 32 {
		t.Fatalf("system program: %d bytes, %v", len(b), ok)
	}
	for _, c := range b {
		if c != 0 {
			t.Fatal("system program should decode to zeros")
		}
	}
}

func TestLookalikeRealCases(t *testing.T) {
	cases := []struct {
		a, b         string
		prefix, suff int
	}{
		{gateReal, gateFake, 4, 5},
		{cdcReal, cdcFake, 4, 5},
	}
	for _, c := range cases {
		p, s := CommonEnds(c.a, c.b)
		if p != c.prefix || s != c.suff {
			t.Errorf("CommonEnds(%s, %s) = %d, %d; want %d, %d", Short(c.a), Short(c.b), p, s, c.prefix, c.suff)
		}
		if !Lookalike(c.a, c.b, 3) || !Lookalike(c.b, c.a, 4) {
			t.Errorf("%s and %s should look alike", Short(c.a), Short(c.b))
		}
	}
	if Lookalike(gateReal, gateReal, 3) {
		t.Error("an address does not imitate itself")
	}
	if Lookalike(gateReal, cdcReal, 1) {
		t.Error("unrelated addresses")
	}
}

func TestShortShowsTheMiddle(t *testing.T) {
	if got, want := Short(cdcReal), "HJ7f…EMp6d8…BrYEz"; got != want {
		t.Errorf("Short = %q, want %q", got, want)
	}
	if Short(cdcReal) == Short(cdcFake) {
		t.Error("the short forms of a real address and its fake must differ")
	}
}

func TestDiff(t *testing.T) {
	d := Diff(gateFake, gateReal)
	for i := 0; i < 4; i++ {
		if d[i] {
			t.Errorf("char %d should match", i)
		}
	}
	if !d[4] {
		t.Error("char 4 should differ")
	}
	if d[len(d)-1] {
		t.Error("last char should match")
	}
}

func TestParseDropsInvisibleEnds(t *testing.T) {
	for _, s := range []string{"\ufeff" + cdcFake, cdcFake + "\u200b", "\u2060" + cdcFake + "\u200d", " " + cdcFake + "\ufeff\n"} {
		if a, ok := Parse(s); !ok || a != cdcFake {
			t.Errorf("%q: %q %v", s, a, ok)
		}
	}
	if _, ok := Parse(cdcFake[:20] + "\u200b" + cdcFake[20:]); ok {
		t.Error("an invisible character inside an address passed")
	}
}
