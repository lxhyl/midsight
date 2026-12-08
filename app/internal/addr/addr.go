// Package addr recognises Solana addresses and compares them the way an
// address-poisoning attacker hopes people won't: by their middles.
package addr

import (
	"strings"
	"unicode"
)

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

// MinLen and MaxLen bound the base58 text of a 32-byte public key.
const (
	MinLen = 32
	MaxLen = 44
)

var index = func() (t [256]int8) {
	for i := range t {
		t[i] = -1
	}
	for i := 0; i < len(alphabet); i++ {
		t[alphabet[i]] = int8(i)
	}
	return
}()

// Decode decodes Bitcoin-alphabet base58, as Solana uses it.
func Decode(s string) ([]byte, bool) {
	if s == "" {
		return nil, false
	}
	zeros := 0
	for zeros < len(s) && s[zeros] == '1' {
		zeros++
	}
	size := (len(s)-zeros)*733/1000 + 1 // log(58)/log(256), rounded up
	buf := make([]byte, size)
	for i := zeros; i < len(s); i++ {
		c := index[s[i]]
		if c < 0 {
			return nil, false
		}
		carry := int(c)
		for j := size - 1; j >= 0; j-- {
			carry += 58 * int(buf[j])
			buf[j] = byte(carry)
			carry >>= 8
		}
		if carry != 0 {
			return nil, false
		}
	}
	k := 0
	for k < size && buf[k] == 0 {
		k++
	}
	out := make([]byte, zeros+size-k)
	copy(out[zeros:], buf[k:])
	return out, true
}

// Parse reports whether s, without the white space and invisible
// characters around it, is exactly one Solana address: 32 to 44 base58
// characters that decode to 32 bytes. It does not look for an address
// inside longer text. Wallets drop a zero-width space or a byte order mark
// at the ends of a paste, so an address wrapped in them is still checked.
func Parse(s string) (string, bool) {
	t := strings.TrimFunc(s, func(r rune) bool { return unicode.IsSpace(r) || unicode.Is(unicode.Cf, r) })
	if len(t) < MinLen || len(t) > MaxLen {
		return "", false
	}
	b, ok := Decode(t)
	if !ok || len(b) != 32 {
		return "", false
	}
	return t, true
}

// CommonEnds returns how many leading and trailing characters a and b share.
func CommonEnds(a, b string) (prefix, suffix int) {
	n := min(len(a), len(b))
	for prefix < n && a[prefix] == b[prefix] {
		prefix++
	}
	for suffix < n-prefix && a[len(a)-1-suffix] == b[len(b)-1-suffix] {
		suffix++
	}
	return prefix, suffix
}

// Lookalike reports whether a and b are different addresses that share at
// least n leading and n trailing characters: what a wallet's shortened
// "8SnD…GNKH" shows, and what a poisoning attacker grinds to match.
func Lookalike(a, b string, n int) bool {
	if a == b {
		return false
	}
	p, s := CommonEnds(a, b)
	return p >= n && s >= n
}

// Short shows an address's ends and its middle, the part attackers cannot
// cheaply copy: "HJ7f…EMp6d8…BrYEz".
func Short(a string) string {
	if len(a) < 20 {
		return a
	}
	m := len(a)/2 - 3
	return a[:4] + "…" + a[m:m+6] + "…" + a[len(a)-5:]
}

// Diff marks the characters of a that differ from b at the same position,
// for highlighting two addresses side by side.
func Diff(a, b string) []bool {
	out := make([]bool, len(a))
	for i := range a {
		out[i] = i >= len(b) || a[i] != b[i]
	}
	return out
}
