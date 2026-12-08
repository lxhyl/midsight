// Package store keeps Midsight's data on this computer: the user's wallets,
// the address book, the check history, settings, and the wallets' histories
// from the Worker. Nothing else is kept: clipboard content that is not an
// address never reaches it.
package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/WatchPugDao/midsight/app/internal/addr"
	"github.com/WatchPugDao/midsight/app/internal/api"
)

// MaxChecks is how many checks the history keeps.
const MaxChecks = 500

// Wallet is one of the user's own wallets.
type Wallet struct {
	Address string    `json:"address"`
	Name    string    `json:"name"`
	AddedAt time.Time `json:"addedAt"`
}

// Contact is an address the user trusts.
type Contact struct {
	Address string `json:"address"`
	Name    string `json:"name"`
	// Source is how it got here: manual, history (imported from the scan)
	// or check (saved after a check).
	Source   string    `json:"source"`
	Note     string    `json:"note,omitempty"`
	AddedAt  time.Time `json:"addedAt"`
	LastUsed time.Time `json:"lastUsed,omitzero"`
}

// CheckRecord is one past check: the address, the verdict, when.
type CheckRecord struct {
	Address string    `json:"address"`
	Level   string    `json:"level"`
	Title   string    `json:"title"`
	At      time.Time `json:"at"`
}

// Settings are the user's choices.
type Settings struct {
	Paused bool `json:"paused"`
	// QuietOK skips the notification for addresses Midsight knows.
	QuietOK bool `json:"quietOk"`
	// Local fetches from CoinGecko with the user's own key, kept in the
	// system's credential store, in place of Midsight's server.
	Local bool `json:"local,omitempty"`
	// KeyPlan is the key's CoinGecko plan, as it was when saved.
	KeyPlan string `json:"keyPlan,omitempty"`
}

// Data is what is saved.
type Data struct {
	SetupDone bool          `json:"setupDone"`
	Wallets   []Wallet      `json:"wallets"`
	Contacts  []Contact     `json:"contacts"`
	Checks    []CheckRecord `json:"checks"`
	Settings  Settings      `json:"settings"`
}

// Store is the saved data and the cached histories, safe for concurrent use.
type Store struct {
	dir       string
	mu        sync.Mutex
	data      Data
	histories map[string]*api.History
}

var (
	ErrNotAddress = errors.New("that is not a Solana address")
	ErrLastWallet = errors.New("Midsight needs at least one of your wallets")
	ErrExists     = errors.New("that address is already there")
)

// Open loads the store from dir, creating it if needed.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{dir: dir, histories: map[string]*api.History{}}
	path := filepath.Join(dir, "midsight.json")
	if b, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(b, &s.data); err != nil {
			// A damaged file is set aside, not left to stop every launch.
			s.data = Data{}
			if err := os.Rename(path, fmt.Sprintf("%s.damaged-%d", path, time.Now().Unix())); err != nil {
				return nil, err
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if b, err := os.ReadFile(filepath.Join(dir, "histories.json")); err == nil {
		_ = json.Unmarshal(b, &s.histories) // a cache: a bad one is refetched
	}
	return s, nil
}

func writeJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync() // on disk before it replaces the old file
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *Store) save() error { return writeJSON(filepath.Join(s.dir, "midsight.json"), s.data) }

// Snapshot returns a copy of the saved data.
func (s *Store) Snapshot() Data {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.data
	d.Wallets = slices.Clone(d.Wallets)
	d.Contacts = slices.Clone(d.Contacts)
	d.Checks = slices.Clone(d.Checks)
	return d
}

func clean(a string) (string, error) {
	a, ok := addr.Parse(a)
	if !ok {
		return "", ErrNotAddress
	}
	return a, nil
}

// AddWallet adds one of the user's wallets.
func (s *Store) AddWallet(address, name string) (Wallet, error) {
	a, err := clean(address)
	if err != nil {
		return Wallet{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if slices.ContainsFunc(s.data.Wallets, func(w Wallet) bool { return w.Address == a }) {
		return Wallet{}, ErrExists
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = "Wallet " + string(rune('A'+len(s.data.Wallets)%26))
	}
	w := Wallet{Address: a, Name: name, AddedAt: time.Now()}
	s.data.Wallets = append(s.data.Wallets, w)
	// A wallet is not also a contact.
	s.data.Contacts = slices.DeleteFunc(s.data.Contacts, func(c Contact) bool { return c.Address == a })
	return w, s.save()
}

// RemoveWallet removes a wallet, keeping at least one.
func (s *Store) RemoveWallet(address string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.data.Wallets) <= 1 {
		return ErrLastWallet
	}
	s.data.Wallets = slices.DeleteFunc(s.data.Wallets, func(w Wallet) bool { return w.Address == address })
	delete(s.histories, address)
	return s.save()
}

// RenameWallet renames a wallet.
func (s *Store) RenameWallet(address, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Wallets {
		if s.data.Wallets[i].Address == address && strings.TrimSpace(name) != "" {
			s.data.Wallets[i].Name = strings.TrimSpace(name)
		}
	}
	return s.save()
}

// SaveContact adds a contact, or renames it if it is there.
func (s *Store) SaveContact(address, name, source string) (Contact, error) {
	a, err := clean(address)
	if err != nil {
		return Contact{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = addr.Short(a)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if slices.ContainsFunc(s.data.Wallets, func(w Wallet) bool { return w.Address == a }) {
		return Contact{}, ErrExists
	}
	for i, c := range s.data.Contacts {
		if c.Address == a {
			s.data.Contacts[i].Name = name
			return s.data.Contacts[i], s.save()
		}
	}
	c := Contact{Address: a, Name: name, Source: source, AddedAt: time.Now()}
	s.data.Contacts = append(s.data.Contacts, c)
	return c, s.save()
}

// RemoveContact removes a contact.
func (s *Store) RemoveContact(address string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Contacts = slices.DeleteFunc(s.data.Contacts, func(c Contact) bool { return c.Address == address })
	return s.save()
}

// Used marks a contact as just copied.
func (s *Store) Used(address string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Contacts {
		if s.data.Contacts[i].Address == address {
			s.data.Contacts[i].LastUsed = time.Now()
			_ = s.save()
		}
	}
}

// AddCheck records a check, keeping the latest MaxChecks. A check of the
// same address within a minute replaces the earlier one: the verdict was
// refined, or the same copy was checked again.
func (s *Store) AddCheck(r CheckRecord) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.data.Checks) > 0 {
		last := s.data.Checks[0]
		if last.Address == r.Address && r.At.Sub(last.At) < time.Minute {
			s.data.Checks = s.data.Checks[1:]
		}
	}
	s.data.Checks = append([]CheckRecord{r}, s.data.Checks...)
	if len(s.data.Checks) > MaxChecks {
		s.data.Checks = s.data.Checks[:MaxChecks]
	}
	_ = s.save()
}

// ClearChecks forgets the check history.
func (s *Store) ClearChecks() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Checks = nil
	return s.save()
}

// SetSettings saves the settings.
func (s *Store) SetSettings(v Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Settings = v
	return s.save()
}

// FinishSetup records that first-run setup is done.
func (s *Store) FinishSetup() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.SetupDone = true
	return s.save()
}

// Histories returns the cached histories of the user's wallets.
func (s *Store) Histories() []*api.History {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []*api.History
	for _, w := range s.data.Wallets {
		if h := s.histories[w.Address]; h != nil {
			out = append(out, h)
		}
	}
	return out
}

// History returns one wallet's cached history.
func (s *Store) History(wallet string) *api.History {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.histories[wallet]
}

// SetHistory caches a wallet's history.
func (s *Store) SetHistory(h *api.History) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !slices.ContainsFunc(s.data.Wallets, func(w Wallet) bool { return w.Address == h.Wallet }) {
		return // the wallet was removed meanwhile
	}
	s.histories[h.Wallet] = h
	_ = writeJSON(filepath.Join(s.dir, "histories.json"), s.histories)
}

// Reset forgets everything: wallets, contacts, checks and histories.
func (s *Store) Reset() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data = Data{}
	s.histories = map[string]*api.History{}
	_ = os.Remove(filepath.Join(s.dir, "histories.json"))
	return s.save()
}
