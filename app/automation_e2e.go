//go:build e2e

package main

// Builds with -tags e2e can be driven from outside, for screenshots and
// end-to-end checks: MYGO_AUTOMATION names the socket. Releases leave all
// of this out.
import (
	"os"
	"time"

	"github.com/egoist/mygo"
	_ "github.com/egoist/mygo/plugins/automation"
)

// Test drives the app without touching the system clipboard.
type Test struct{ a *app }

// Copied acts as if the user had copied an address.
func (t *Test) Copied(address string) { mygo.RunOnMain(func() { t.a.observe(address) }) }

// UseCoinGeckoKey saves the key in MIDSIGHT_TEST_CG_KEY as the user's
// own, as Settings would, so tests never pass a key through a script.
func (t *Test) UseCoinGeckoKey() error {
	return (&Midsight{a: t.a}).SetCoinGeckoKey(os.Getenv("MIDSIGHT_TEST_CG_KEY"))
}

// OpenPanel opens the panel under the menu bar icon.
func (t *Test) OpenPanel() { mygo.RunOnMain(t.a.openPanel) }

func init() {
	testHooks = func(a *app) {
		mygo.Bind(&Test{a: a})
		// A window to evaluate scripts in, since a menu bar app may have none.
		go func() {
			time.Sleep(2 * time.Second)
			mygo.RunOnMain(func() {
				if a.main == nil {
					a.openMain("check")
				}
			})
		}()
	}
}
