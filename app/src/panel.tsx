// The panel under the menu bar icon: the latest check, the recent ones,
// and the way into the rest of the app.
import { useEffect, useState } from "preact/hooks";
import { Midsight, events, type Check, type State } from "./mygo";
import { Address, Button, Empty, Fingerprint, Icon, LevelIcon, Mark, Spinner, VerdictCard, ago } from "./ui";

export function Panel() {
  const [state, setState] = useState<State | null>(null);
  const [recent, setRecent] = useState<Check[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const load = () => Midsight.state().then(setState);
    load();
    Midsight.recent().then(setRecent);
    const offs = [
      events.changed.on(load),
      events.checked.on((c) =>
        setRecent((r) => {
          const i = r.findIndex((x) => x.id === c.id);
          if (i < 0) return [c, ...r].slice(0, 50);
          const copy = r.slice();
          copy[i] = c;
          return copy;
        }),
      ),
    ];
    const esc = (e: KeyboardEvent) => e.key === "Escape" && Midsight.closePanel();
    addEventListener("keydown", esc);
    return () => {
      offs.forEach((off) => off());
      removeEventListener("keydown", esc);
    };
  }, []);

  if (!state) return null;
  const latest = recent[0];
  const shown = open ? recent.find((c) => c.id === open) ?? latest : latest;
  const rest = recent.filter((c) => c !== shown).slice(0, 6);

  return (
    <div class="panel">
      <header class="panel-head">
        <Mark size={26} alert={latest?.verdict.level === "block"} />
        <h1>Midsight</h1>
        <button class={`status ${state.paused ? "off" : ""}`} onClick={() => Midsight.setPaused(!state.paused)} title={state.paused ? "Resume watching" : "Pause watching"}>
          <span class="dot" />
          {state.paused ? "Paused" : "Watching"}
        </button>
      </header>

      <main class="panel-body">
        {!state.setupDone ? (
          <div class="card setup-nudge">
            <h2>Finish setting up</h2>
            <p>Add your wallet so Midsight can tell your real addresses from lookalikes.</p>
            <Button kind="primary" onClick={() => Midsight.open("setup")}>
              Set up Midsight
            </Button>
          </div>
        ) : shown ? (
          <VerdictCard c={shown} />
        ) : (
          <div class="panel-empty">
            <Mark size={64} />
            <h2>Copy a Solana address anywhere</h2>
            <p>Midsight checks it as you copy, against your wallets, your address book and {state.wallets.length === 1 ? "your wallet's" : "your wallets'"} history.</p>
          </div>
        )}

        {rest.length > 0 && (
          <section class="recent">
            <h3>Earlier</h3>
            {rest.map((c) => (
              <button class="recent-row" onClick={() => setOpen(c.id)}>
                {c.pending ? <Spinner /> : <LevelIcon level={c.verdict.level} size={16} />}
                <span class="recent-main">
                  <span class="recent-title">{c.verdict.title}</span>
                  <span class="recent-sub">
                    <Address value={c.address} size="s" />
                  </span>
                </span>
                <span class="recent-side">
                  <Fingerprint value={c.fingerprint} />
                  <time>{ago(c.at)}</time>
                </span>
              </button>
            ))}
          </section>
        )}
        {state.setupDone && recent.length === 0 && state.wallets.some((w) => w.sync.loading) && (
          <Empty icon="refresh" title="Reading your history">
            Fetching the last 90 days of your wallet from CoinGecko.
          </Empty>
        )}
      </main>

      <footer class="panel-foot">
        <nav>
          <button onClick={() => Midsight.open("check")}>
            <Icon name="search" />
            Check
          </button>
          <button onClick={() => Midsight.open("contacts")}>
            <Icon name="book" />
            Addresses
          </button>
          <button onClick={() => Midsight.open("activity")}>
            <Icon name="activity" />
            Activity
          </button>
          <button onClick={() => Midsight.open("settings")}>
            <Icon name="gear" />
            Settings
          </button>
        </nav>
        <p class="attribution">
          Reads the clipboard, never writes it · Data provided by{" "}
          <a href="#" onClick={(e) => (e.preventDefault(), Midsight.openLink("coingecko"))}>
            CoinGecko
          </a>
        </p>
      </footer>
    </div>
  );
}
