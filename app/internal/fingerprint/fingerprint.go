// Package fingerprint gives each address four emoji that only this computer
// would choose for it: an HMAC of the address under a random key that never
// leaves the machine. An attacker can grind an address whose ends match a
// real one, but cannot see, let alone match, the fingerprint the user is
// used to seeing for it.
package fingerprint

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"strings"
)

// emoji are 64 easily told apart emoji, each one character, that render on
// macOS and Windows alike: 6 bits each, 24 bits for four.
var emoji = []string{
	"🍎", "🍋", "🍇", "🍉", "🍒", "🍑", "🍍", "🥝",
	"🥕", "🌽", "🍄", "🥜", "🍪", "🍩", "🧀", "🍔",
	"🐶", "🐱", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁",
	"🐸", "🐵", "🐔", "🐧", "🦉", "🐙", "🦀", "🐢",
	"🌵", "🌲", "🌻", "🌙", "⭐", "🔥", "🌊", "⚡",
	"🎈", "🎁", "🎸", "🎲", "🏀", "⚽", "🎯", "🪁",
	"🚗", "🚲", "🚀", "⛵", "🏠", "🗿", "🔑", "🔔",
	"💎", "🧲", "📌", "✏️", "📚", "🧭", "⏰", "🎩",
}

// NewKey returns a fresh random key.
func NewKey() []byte {
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		panic(err) // crypto/rand does not fail on supported systems
	}
	return k
}

// Of returns the address's four emoji under key.
func Of(key []byte, address string) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(address))
	sum := m.Sum(nil)
	bits := uint32(sum[0])<<16 | uint32(sum[1])<<8 | uint32(sum[2])
	var b strings.Builder
	for i := 3; i >= 0; i-- {
		b.WriteString(emoji[(bits>>(6*i))&63])
	}
	return b.String()
}
