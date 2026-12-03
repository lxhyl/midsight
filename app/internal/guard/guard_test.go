package guard

import (
	"strings"
	"testing"
	"time"
)

const (
	gateReal = "8SnDMnwnkKdKNtiL5Tq1Zxaf86Wig9oSNjKkW2cMGNKH"
	gateFake = "8SnDSTuTzYmBs69W39iaoGyGVjHjeuRjgegH7BEMGNKH"
	cdcReal  = "HJ7fn4kcgekayxSSD5gEMp6d8tzgDQ4WoBvJsfsBrYEz"
)

func TestMayRead(t *testing.T) {
	cases := []struct {
		name    string
		formats []string
		want    bool
	}{
		{"mac text", []string{"public.utf8-plain-text", "NSStringPboardType"}, true},
		{"windows text", []string{"text/plain", "text/html"}, true},
		{"mac password manager", []string{"public.utf8-plain-text", "org.nspasteboard.ConcealedType"}, false},
		{"mac transient", []string{"org.nspasteboard.TransientType", "public.utf8-plain-text"}, false},
		{"windows password manager", []string{"text/plain", "ExcludeClipboardContentFromMonitorProcessing"}, false},
		{"windows history opt-out", []string{"text/plain", "CanIncludeInClipboardHistory"}, false},
		{"image only", []string{"public.png"}, false},
		{"files only", []string{"public.file-url"}, false},
		{"empty", nil, false},
	}
	for _, c := range cases {
		if got := MayRead(c.formats); got != c.want {
			t.Errorf("%s: MayRead = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestAddress(t *testing.T) {
	if a, ok := Address([]byte(gateReal + "\n")); !ok || a != gateReal {
		t.Errorf("address not recognised: %q %v", a, ok)
	}
	long := []byte(strings.Repeat(" ", 80) + gateReal)
	if _, ok := Address(long); ok {
		t.Error("text over MaxText must not be parsed, even if it trims to an address")
	}
	if _, ok := Address([]byte("my wallet is " + gateReal)); ok {
		t.Error("an address inside a sentence is not read")
	}
}

func TestClipperDetectsLookalikeSwap(t *testing.T) {
	var c Clipper
	t0 := time.Unix(1_800_000_000, 0)
	if seen, _ := c.Observe(gateReal, t0); seen != Fresh {
		t.Fatal("first copy is not a hijack")
	}
	seen, h := c.Observe(gateFake, t0.Add(300*time.Millisecond))
	if seen != Hijacked || h.Copied != gateReal || h.Replaced != gateFake {
		t.Fatalf("swap not detected: %+v %v", h, seen)
	}
}

// Windows reports one copy as two changes. The second report of the
// replaced address must not turn the hijack into an ordinary lookalike.
func TestClipperRepeatsAfterSwap(t *testing.T) {
	var c Clipper
	t0 := time.Unix(1_800_000_000, 0)
	c.Observe(gateReal, t0)
	if seen, _ := c.Observe(gateReal, t0.Add(20*time.Millisecond)); seen != Repeat {
		t.Errorf("same copy reported twice: got %v, want Repeat", seen)
	}
	if seen, _ := c.Observe(gateFake, t0.Add(600*time.Millisecond)); seen != Hijacked {
		t.Fatalf("swap after a repeated report: got %v, want Hijacked", seen)
	}
	if seen, _ := c.Observe(gateFake, t0.Add(620*time.Millisecond)); seen != Repeat {
		t.Errorf("second report of the swap: got %v, want Repeat", seen)
	}
}

func TestClipperIgnoresOrdinaryCopies(t *testing.T) {
	var c Clipper
	t0 := time.Unix(1_800_000_000, 0)
	c.Observe(gateReal, t0)
	if seen, _ := c.Observe(cdcReal, t0.Add(time.Second)); seen != Fresh {
		t.Error("two unrelated addresses are not a hijack")
	}
	c.Observe(gateReal, t0.Add(10*time.Second))
	if seen, _ := c.Observe(gateFake, t0.Add(13*time.Second)); seen != Fresh {
		t.Error("a lookalike copied long after is the user's copy, judged by the other rules")
	}
	c.Observe(gateReal, t0.Add(20*time.Second))
	if seen, _ := c.Observe(gateReal, t0.Add(25*time.Second)); seen != Fresh {
		t.Error("copying the same address again later is a fresh copy")
	}
	c.Observe(gateReal, t0.Add(30*time.Second))
	c.Forget()
	if seen, _ := c.Observe(gateFake, t0.Add(30500*time.Millisecond)); seen != Fresh {
		t.Error("non-address content in between resets the detector")
	}
}
