package fingerprint

import (
	"bytes"
	"testing"
	"unicode/utf8"
)

func TestEmojiAreDistinct(t *testing.T) {
	if len(emoji) != 64 {
		t.Fatalf("%d emoji, want 64", len(emoji))
	}
	seen := map[string]bool{}
	for _, e := range emoji {
		if seen[e] {
			t.Errorf("%q twice", e)
		}
		seen[e] = true
	}
}

func TestOf(t *testing.T) {
	k1, k2 := bytes.Repeat([]byte{1}, 32), bytes.Repeat([]byte{2}, 32)
	const a = "HJ7fn4kcgekayxSSD5gEMp6d8tzgDQ4WoBvJsfsBrYEz"
	const look = "HJ7f9habMFyy1H8ZMMoQzHQ4vC48Z3ZPkTpawsfBrYEz"
	if Of(k1, a) != Of(k1, a) {
		t.Error("not stable for one key")
	}
	if Of(k1, a) == Of(k2, a) {
		t.Error("same fingerprint under two keys")
	}
	if Of(k1, a) == Of(k1, look) {
		t.Error("a lookalike got the same fingerprint")
	}
	if n := utf8.RuneCountInString(Of(k1, a)); n < 4 {
		t.Errorf("%d runes, want at least 4", n)
	}
}

func TestNewKey(t *testing.T) {
	a, b := NewKey(), NewKey()
	if len(a) != 32 || bytes.Equal(a, b) {
		t.Error("keys are not 32 fresh random bytes")
	}
}
