package store

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/WatchPugDao/midsight/app/internal/api"
)

const (
	w1 = "E2osDzp7RRwEicDXuoYkH6MyCD1eGtrdVPuLtwukHQ4W"
	w2 = "3MRS7MGBz7nuffosoqmFGmJBXXmpyMm8TQKEufZc7MqU"
	c1 = "GTVceDuGYrFqVdj67RYWefGt3iAhkvh8Zj1TuvTMWV2v"
)

func open(t *testing.T) (*Store, string) {
	t.Helper()
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	return s, dir
}

func TestWallets(t *testing.T) {
	s, dir := open(t)
	if _, err := s.AddWallet("not an address", ""); !errors.Is(err, ErrNotAddress) {
		t.Errorf("bad address: %v", err)
	}
	if _, err := s.AddWallet(" "+w1+"\n", "Main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddWallet(w1, "Again"); !errors.Is(err, ErrExists) {
		t.Errorf("duplicate: %v", err)
	}
	if err := s.RemoveWallet(w1); !errors.Is(err, ErrLastWallet) {
		t.Errorf("last wallet: %v", err)
	}
	w, err := s.AddWallet(w2, "")
	if err != nil || w.Name == "" {
		t.Fatalf("second wallet %+v: %v", w, err)
	}
	if err := s.RemoveWallet(w1); err != nil {
		t.Fatal(err)
	}
	// It persists, and only the owner can read the file.
	again, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if ws := again.Snapshot().Wallets; len(ws) != 1 || ws[0].Address != w2 {
		t.Errorf("reopened: %+v", ws)
	}
	if fi, err := os.Stat(filepath.Join(dir, "midsight.json")); err != nil || fi.Mode().Perm() != 0o600 {
		t.Errorf("file mode: %v %v", fi.Mode(), err)
	}
}

func TestContacts(t *testing.T) {
	s, _ := open(t)
	if _, err := s.AddWallet(w1, "Main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveContact(w1, "Me", "manual"); !errors.Is(err, ErrExists) {
		t.Errorf("a wallet as a contact: %v", err)
	}
	c, err := s.SaveContact(c1, "", "history")
	if err != nil || c.Name == "" || c.Source != "history" {
		t.Fatalf("%+v: %v", c, err)
	}
	if c, _ = s.SaveContact(c1, "Exchange", "manual"); c.Name != "Exchange" || c.Source != "history" {
		t.Errorf("rename kept the source? %+v", c)
	}
	s.Used(c1)
	if got := s.Snapshot().Contacts; len(got) != 1 || got[0].LastUsed.IsZero() {
		t.Errorf("used: %+v", got)
	}
	// Adding the contact as a wallet moves it.
	if _, err := s.AddWallet(c1, "Second"); err != nil {
		t.Fatal(err)
	}
	if got := s.Snapshot().Contacts; len(got) != 0 {
		t.Errorf("still a contact: %+v", got)
	}
}

func TestChecks(t *testing.T) {
	s, _ := open(t)
	now := time.Now()
	s.AddCheck(CheckRecord{Address: c1, Level: "warn", Title: "first", At: now})
	s.AddCheck(CheckRecord{Address: c1, Level: "block", Title: "refined", At: now.Add(time.Second)})
	if got := s.Snapshot().Checks; len(got) != 1 || got[0].Title != "refined" {
		t.Errorf("refined check: %+v", got)
	}
	s.AddCheck(CheckRecord{Address: c1, Level: "ok", Title: "later", At: now.Add(2 * time.Minute)})
	if got := s.Snapshot().Checks; len(got) != 2 {
		t.Errorf("later check: %+v", got)
	}
	for i := range MaxChecks + 10 {
		s.AddCheck(CheckRecord{Address: w2, At: now.Add(time.Duration(i) * time.Hour)})
	}
	if got := len(s.Snapshot().Checks); got != MaxChecks {
		t.Errorf("%d checks kept, want %d", got, MaxChecks)
	}
}

func TestHistoriesAndReset(t *testing.T) {
	s, dir := open(t)
	if _, err := s.AddWallet(w1, "Main"); err != nil {
		t.Fatal(err)
	}
	s.SetHistory(&api.History{Wallet: w1, Transfers: 3})
	again, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if h := again.History(w1); h == nil || h.Transfers != 3 {
		t.Errorf("history: %+v", h)
	}
	if err := again.FinishSetup(); err != nil {
		t.Fatal(err)
	}
	if err := again.Reset(); err != nil {
		t.Fatal(err)
	}
	d := again.Snapshot()
	if d.SetupDone || len(d.Wallets) != 0 || again.History(w1) != nil {
		t.Errorf("after reset: %+v", d)
	}
}

func TestDamagedFileIsSetAside(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "midsight.json"), []byte("{\"wallets\": [tru"), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatalf("a damaged file stopped the store: %v", err)
	}
	if d := s.Snapshot(); len(d.Wallets) != 0 || d.SetupDone {
		t.Errorf("not a fresh start: %+v", d)
	}
	if m, _ := filepath.Glob(filepath.Join(dir, "midsight.json.damaged-*")); len(m) != 1 {
		t.Errorf("damaged file not kept: %v", m)
	}
}
