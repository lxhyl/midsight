// The main window: a sidebar, and the views behind it.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Midsight, events, type Check, type CheckRecordView, type Scan, type State } from "./mygo";
import { Setup } from "./setup";
import { Address, Attempts, Button, Empty, Failure, Fingerprint, firstEmoji, Icon, LevelIcon, Mark, Spinner, Toggle, VerdictCard, ago, fail, money, report } from "./ui";

const views = [
  { id: "check", label: "Check an address", icon: "search" },
  { id: "activity", label: "Activity", icon: "activity" },
  { id: "contacts", label: "Address book", icon: "book" },
  { id: "wallets", label: "My wallets", icon: "wallet" },
  { id: "settings", label: "Settings", icon: "gear" },
] as const;

function useState$<T>(load: () => Promise<T>, deps: unknown[] = []): [T | null, () => void] {
  const [v, setV] = useState<T | null>(null);
  const reload = () => void load().then(setV);
  useEffect(() => {
    reload();
    const offs = [events.changed.on(reload), events.checked.on(reload)];
    return () => offs.forEach((off) => off());
  }, deps);
  return [v, reload];
}

export function MainWindow() {
  const [route, setRoute] = useState(location.hash.slice(1) || "check");
  const [state] = useState$<State>(() => Midsight.state());
  useEffect(() => {
    const offs = [
      events.navigate.on((v) => setRoute(v)),
      (() => {
        const h = () => setRoute(location.hash.slice(1) || "check");
        addEventListener("hashchange", h);
        return () => removeEventListener("hashchange", h);
      })(),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  if (!state) return null;
  if (!state.setupDone || route === "setup") {
    return (
      <>
        <Setup state={state} onDone={() => setRoute("check")} />
        <Failure />
      </>
    );
  }
  const go = (id: string) => {
    location.hash = id;
    setRoute(id);
  };
  return (
    <div class="window">
      <Failure />
      <aside class="sidebar">
        <div class="brand">
          <Mark size={24} />
          <span>Midsight</span>
        </div>
        <nav>
          {views.map((v) => (
            <button class={route === v.id ? "selected" : ""} onClick={() => go(v.id)}>
              <Icon name={v.icon} />
              {v.label}
              {v.id === "contacts" && state.contacts.length > 0 && <span class="count">{state.contacts.length}</span>}
            </button>
          ))}
        </nav>
        <div class="sidebar-foot">
          <button class={`status ${state.paused ? "off" : ""}`} onClick={() => Midsight.setPaused(!state.paused)}>
            <span class="dot" />
            {state.paused ? "Paused" : "Checking copied addresses"}
          </button>
        </div>
      </aside>
      <main class="content">
        <div class="titlebar" />
        <div class="content-scroll">
          {route === "check" && <CheckView />}
          {route === "activity" && <ActivityView />}
          {route === "contacts" && <ContactsView state={state} />}
          {route === "wallets" && <WalletsView state={state} />}
          {route === "settings" && <SettingsView state={state} />}
        </div>
      </main>
    </div>
  );
}

function Title({ title, sub, children }: { title: string; sub?: string; children?: ComponentChildren }) {
  return (
    <header class="view-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div class="view-actions">{children}</div>}
    </header>
  );
}

function CheckView() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Check | null>(null);
  const [error, setError] = useState("");
  useEffect(
    () =>
      events.checked.on((c) => {
        setResult((r) => (r && r.id === c.id ? c : r));
      }),
    [],
  );
  async function check(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setResult(await Midsight.check(text.trim()));
    } catch (err) {
      setError(String(err).replace(/^Error: /, ""));
    }
    setBusy(false);
  }
  return (
    <div class="view">
      <Title title="Check an address" sub="Paste an address you are about to send to. Midsight checks it the same way it checks what you copy." />
      <form class="check-form" onSubmit={check}>
        <input
          class="input big mono"
          placeholder="Solana address"
          value={text}
          spellcheck={false}
          autoFocus
          onInput={(e) => setText(e.currentTarget.value)}
        />
        <Button kind="primary" type="submit" disabled={busy || text.trim().length < 32}>
          {busy ? <Spinner /> : "Check"}
        </Button>
      </form>
      {error && <p class="error">{error}</p>}
      {result && <VerdictCard c={result} large />}
      {!result && !error && (
        <div class="explain">
          <div>
            <Icon name="shield" size={22} />
            <h3>Lookalikes</h3>
            <p>Same first and last characters as an address you know, different middle: blocked, even offline.</p>
          </div>
          <div>
            <Icon name="activity" size={22} />
            <h3>Poisoned history</h3>
            <p>Addresses that first reached you as dust, or "payments" forged in a token someone else controls.</p>
          </div>
          <div>
            <Icon name="coin" size={22} />
            <h3>Tokens and accounts</h3>
            <p>Token risk from CoinGecko, and addresses that are not wallets at all: token accounts, programs, pools.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function ActivityView() {
  const [records] = useState$<CheckRecordView[]>(() => Midsight.history());
  const [recent] = useState$<Check[]>(() => Midsight.recent());
  const [open, setOpen] = useState<string | null>(null);
  const [again, setAgain] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  if (!records) return null;
  // This session's checks keep their details; older ones can be checked again.
  const detail = open ? (recent?.find((c) => c.address === open) ?? (again?.address === open ? again : null)) : null;
  async function checkAgain(address: string) {
    setChecking(true);
    try {
      setAgain(await Midsight.check(address));
    } catch (err) {
      fail(err);
    } finally {
      setChecking(false);
    }
  }
  return (
    <div class="view">
      <Title title="Activity" sub="Every address you copied, and what Midsight said. Kept on this computer only.">
        {records.length > 0 && (
          <Button kind="ghost" icon="trash" onClick={() => confirm("Clear the check history?") !== false && Midsight.clearHistory()}>
            Clear
          </Button>
        )}
      </Title>
      {records.length === 0 ? (
        <Empty icon="activity" title="Nothing checked yet">
          Copy a Solana address anywhere, or check one by hand.
        </Empty>
      ) : (
        <div class="list">
          {records.map((r) => (
            <div class={`row ${open === r.address ? "open" : ""}`}>
              <button class="row-main" onClick={() => setOpen(open === r.address ? null : r.address)}>
                <LevelIcon level={r.level as "ok" | "warn" | "block"} size={18} />
                <span class="row-title">{r.title}</span>
                <Address value={r.address} size="s" />
                <Fingerprint value={r.fingerprint} />
                <time>{ago(r.at)}</time>
              </button>
              {open === r.address && (
                <div class="row-detail">
                  {detail ? (
                    <VerdictCard c={detail} />
                  ) : (
                    <Button icon="search" disabled={checking} onClick={() => checkAgain(r.address)}>
                      {checking ? "Checking…" : "Check again"}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ContactsView({ state }: { state: State }) {
  const [scan] = useState$<Scan>(() => Midsight.scan());
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const shown = state.contacts.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || c.address.includes(q));
  async function add(e: Event) {
    e.preventDefault();
    try {
      await Midsight.saveContact(address.trim(), name, "manual");
      setAdding(false);
      setAddress("");
      setName("");
      setError("");
    } catch (err) {
      setError(String(err).replace(/^Error: /, ""));
    }
  }
  const suggestions = scan?.paid.filter((s) => !s.saved).slice(0, 8) ?? [];
  return (
    <div class="view">
      <Title title="Address book" sub="Addresses you trust. A copied address that only looks like one of these is stopped.">
        <Button kind="primary" icon="plus" onClick={() => setAdding(!adding)}>
          Add
        </Button>
      </Title>
      {adding && (
        <form class="card form" onSubmit={add}>
          <input class="input mono" placeholder="Solana address" value={address} spellcheck={false} autoFocus onInput={(e) => setAddress(e.currentTarget.value)} />
          <input class="input" placeholder="Name, e.g. Exchange deposit" value={name} onInput={(e) => setName(e.currentTarget.value)} />
          <div class="form-actions">
            {error && <span class="error">{error}</span>}
            <Button kind="ghost" type="button" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button kind="primary" type="submit">
              Save
            </Button>
          </div>
        </form>
      )}
      {state.contacts.length > 4 && <input class="input search" placeholder="Search names and addresses" value={q} onInput={(e) => setQ(e.currentTarget.value)} />}
      {state.contacts.length === 0 && !adding ? (
        <Empty icon="book" title="No saved addresses yet">
          Save the addresses you send to: exchange deposits, friends, your other wallets.
        </Empty>
      ) : (
        <div class="list">
          {shown.map((c) => (
            <div class="row">
              <div class="row-main static">
                <span class="avatar">{firstEmoji(c.fingerprint)}</span>
                <span class="row-name">
                  <strong>{c.name}</strong>
                  <Address value={c.address} size="s" />
                </span>
                <Fingerprint value={c.fingerprint} />
                <span class="tag">{c.source === "history" ? "From history" : c.source === "check" ? "Saved after a check" : "Added"}</span>
                <time>{c.lastUsed ? `used ${ago(c.lastUsed)}` : ago(c.addedAt)}</time>
                <button class="icon-btn" title="Remove" onClick={() => report(Midsight.removeContact(c.address))}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {suggestions.length > 0 && (
        <section class="section">
          <h2>From your history</h2>
          <p class="section-sub">Addresses your wallets paid in the last 90 days. Save the ones you send to again.</p>
          <div class="list">
            {suggestions.map((s) => (
              <div class="row">
                <div class="row-main static">
                  <span class="avatar">{firstEmoji(s.fingerprint)}</span>
                  <span class="row-name">
                    <Address value={s.address} size="s" />
                    <span class="muted">
                      Paid {s.payments} {s.payments === 1 ? "time" : "times"} · {money(s.usd)} · {ago(s.lastAt)}
                    </span>
                  </span>
                  <Fingerprint value={s.fingerprint} />
                  <Button icon="plus" onClick={() => report(Midsight.importContacts([{ address: s.address, name: "" }]))}>
                    Save
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {scan && scan.attempts.length > 0 && <Attempts scan={scan} />}
    </div>
  );
}

function WalletsView({ state }: { state: State }) {
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  async function add(e: Event) {
    e.preventDefault();
    try {
      await Midsight.addWallet(address.trim(), name);
      setAddress("");
      setName("");
      setError("");
    } catch (err) {
      setError(String(err).replace(/^Error: /, ""));
    }
  }
  return (
    <div class="view">
      <Title title="My wallets" sub="Midsight reads these wallets' last 90 days of transfers from CoinGecko, to know who you really pay.">
        <Button kind="ghost" icon="refresh" onClick={() => Midsight.refresh()}>
          Refresh
        </Button>
      </Title>
      <div class="list">
        {state.wallets.map((w) => (
          <div class="row">
            <div class="row-main static">
              <span class="avatar">{firstEmoji(w.fingerprint)}</span>
              <span class="row-name">
                <strong>{w.name}</strong>
                <Address value={w.address} size="s" />
              </span>
              <Fingerprint value={w.fingerprint} />
              <span class="muted sync">
                {w.sync.loading ? (
                  <>
                    <Spinner /> Reading history
                  </>
                ) : w.sync.error ? (
                  <span class="error">{w.sync.error}</span>
                ) : (
                  `${w.transfers}${w.partial ? "+" : ""} transfers · ${w.counterparties} addresses · ${ago(w.sync.updatedAt)}`
                )}
              </span>
              {state.wallets.length > 1 && (
                <button class="icon-btn" title="Remove" onClick={() => report(Midsight.removeWallet(w.address))}>
                  <Icon name="trash" size={16} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <form class="card form inline" onSubmit={add}>
        <input class="input mono" placeholder="Add another wallet address" value={address} spellcheck={false} onInput={(e) => setAddress(e.currentTarget.value)} />
        <input class="input narrow" placeholder="Name" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <Button kind="primary" type="submit" icon="plus" disabled={address.trim().length < 32}>
          Add
        </Button>
        {error && <span class="error">{error}</span>}
      </form>
      <p class="note">{!state.local && "Only the address goes to Midsight's server, never a key. "}Midsight cannot sign or move anything.</p>
    </div>
  );
}

const message = (err: unknown) => String(err).replace(/^Error: /, "");

/** Local mode: the user's own CoinGecko key in place of Midsight's server. */
function CoinGeckoKey({ state }: { state: State }) {
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const on = state.local || editing;
  async function toggle(v: boolean) {
    setError("");
    setKey("");
    setEditing(v && !state.hasKey);
    if (!v || state.hasKey) await Midsight.setLocal(v).catch((err) => setError(message(err)));
  }
  async function save(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await Midsight.setCoinGeckoKey(key);
      setKey("");
      setEditing(false);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Toggle on={on} onChange={toggle} label="Use my own CoinGecko API key" />
      {on && (editing || !state.hasKey) ? (
        <form class="toggle-row key-form" onSubmit={save}>
          <input
            class="input mono"
            type="password"
            placeholder="CoinGecko Pro API key"
            value={key}
            autoFocus
            spellcheck={false}
            autocomplete="off"
            onInput={(e) => setKey(e.currentTarget.value)}
          />
          {state.hasKey && (
            <Button kind="ghost" type="button" onClick={() => (setEditing(false), setError(""), setKey(""))}>
              Cancel
            </Button>
          )}
          <Button kind="primary" type="submit" disabled={busy || !key.trim()}>
            {busy ? "Checking…" : "Save"}
          </Button>
          {error && <span class="error">{error}</span>}
        </form>
      ) : (
        on && (
          <div class="toggle-row">
            <span>
              <span class="toggle-label">API key</span>
              <span class="hint">Key OK{state.keyPlan && ` · ${state.keyPlan}`}</span>
            </span>
            <span class="row-buttons">
              <Button kind="ghost" onClick={() => setEditing(true)}>
                Change
              </Button>
              <Button kind="ghost" onClick={() => report(Midsight.removeCoinGeckoKey())}>
                Remove
              </Button>
            </span>
          </div>
        )
      )}
    </>
  );
}

function SettingsView({ state }: { state: State }) {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    setOnline(null);
    void Midsight.ping().then(setOnline);
  }, [state.local, state.hasKey]);
  return (
    <div class="view">
      <Title title="Settings" />
      <section class="card settings">
        <Toggle on={!state.paused} onChange={(v) => report(Midsight.setPaused(!v))} label="Check copied addresses" hint="When off, nothing you copy is read." />
        <Toggle on={!state.quietOk} onChange={(v) => report(Midsight.setQuietOK(!v))} label="Notify for known addresses" hint="A quiet notification when you copy your own wallet or a saved address." />
        <Toggle on={state.launchAtLogin} onChange={(v) => report(Midsight.setLaunchAtLogin(v))} label="Open at login" hint="Start Midsight when you log in." />
        <CoinGeckoKey state={state} />
      </section>

      <section class="section">
        <h2>Privacy</h2>
        <ul class="privacy">
          <li>
            <Icon name="shield" size={18} />
            <span>
              <strong>Nothing is changed.</strong> Midsight never edits or replaces what you copy.
            </span>
          </li>
          <li>
            <Icon name="shield" size={18} />
            <span>
              <strong>Password managers are skipped.</strong> Content they mark as private is not read at all.
            </span>
          </li>
          <li>
            <Icon name="shield" size={18} />
            <span>
              <strong>Only an exact address is checked.</strong> Anything longer than 100 characters, or not exactly one address, is dropped at once: not stored, logged or sent.
            </span>
          </li>
          <li>
            <Icon name="shield" size={18} />
            <span>
              <strong>What leaves this computer:</strong> a copied address, to be checked, and your own wallet addresses, to read their history. Fingerprints are made with a key that stays here.
            </span>
          </li>
        </ul>
      </section>

      <section class="section">
        <h2>Data</h2>
        <div class="card settings">
          <div class="toggle-row">
            <span>
              <span class="toggle-label">Check history</span>
              <span class="hint">Addresses you copied and the verdicts, on this computer only.</span>
            </span>
            <Button kind="ghost" onClick={() => Midsight.clearHistory()}>
              Clear
            </Button>
          </div>
          <div class="toggle-row">
            <span>
              <span class="toggle-label">Erase everything</span>
              <span class="hint">Wallets, address book, history. Setup starts again.</span>
            </span>
            <Button kind="danger" onClick={() => confirm("Erase all of Midsight's data?") !== false && Midsight.eraseAll()}>
              Erase
            </Button>
          </div>
        </div>
      </section>

      <section class="section about">
        <Mark size={28} />
        <div>
          <strong>Midsight {state.version}</strong>
          <p class="muted">
            Ends match. Middles don't. ·{" "}
            <a href="#" onClick={(e) => (e.preventDefault(), Midsight.openLink("site"))}>
              midsight.app
            </a>
          </p>
          <p class="muted">
            {state.local ? "CoinGecko" : serverName(state.api)} {online === null ? "…" : online ? "online" : "unreachable"} · Data provided by{" "}
            <a href="#" onClick={(e) => (e.preventDefault(), Midsight.openLink("coingecko"))}>
              CoinGecko
            </a>{" "}
            and Solana
          </p>
        </div>
      </section>
    </div>
  );
}

// The Worker's host, so a build for your own Worker shows which one it uses.
function serverName(api: string): string {
  try {
    return new URL(api).host;
  } catch {
    return "Server";
  }
}
