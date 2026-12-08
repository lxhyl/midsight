// First-run setup: what Midsight does, the user's wallet, what its history
// shows, and notifications.
import { useEffect, useRef, useState } from "preact/hooks";
import { Midsight, events, type Scan, type State } from "./mygo";
import { Address, Attempts, Button, Fingerprint, Icon, Mark, Spinner, Toggle, ago, fail, money, report, useFit } from "./ui";

type Step = "welcome" | "wallet" | "history" | "finish";
const steps: Step[] = ["welcome", "wallet", "history", "finish"];

export function Setup({ state, onDone }: { state: State; onDone: () => void }) {
  const [step, setStep] = useState<Step>(state.wallets.length > 0 ? "history" : "welcome");
  const next = () => setStep(steps[Math.min(steps.indexOf(step) + 1, steps.length - 1)]!);
  const back = () => setStep(steps[Math.max(steps.indexOf(step) - 1, 0)]!);
  // The window grows so a step shows whole, without scrolling.
  const page = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useFit("main", () => (page.current ? page.current.scrollHeight - page.current.clientHeight : 0), () => card.current, [step]);
  return (
    <div class="setup" ref={page}>
      <div class="titlebar" />
      <div class="setup-card" ref={card}>
        <ol class="dots">
          {steps.map((s, i) => (
            <li class={i <= steps.indexOf(step) ? "on" : ""} />
          ))}
        </ol>
        {step === "welcome" && <Welcome next={next} />}
        {step === "wallet" && <WalletStep state={state} next={next} back={back} />}
        {step === "history" && <HistoryStep state={state} next={next} back={back} />}
        {step === "finish" && <Finish state={state} back={back} onDone={onDone} />}
      </div>
    </div>
  );
}

function Welcome({ next }: { next: () => void }) {
  return (
    <div class="step">
      <Mark size={72} />
      <h1>Ends match. Middles don't.</h1>
      <p class="lead">Scammers make addresses that start and end like yours, and slip them into your history. Midsight checks every Solana address you copy, before you paste it.</p>
      <div class="pillars">
        <div>
          <Icon name="shield" size={20} />
          <strong>Lookalikes stopped</strong>
          <span>Against your wallets, address book and history</span>
        </div>
        <div>
          <Icon name="activity" size={20} />
          <strong>Clipboard hijacks caught</strong>
          <span>When malware swaps what you copied</span>
        </div>
        <div>
          <Icon name="coin" size={20} />
          <strong>Tokens checked</strong>
          <span>Data provided by CoinGecko</span>
        </div>
      </div>
      <p class="fine">Midsight checks only the Solana addresses you copy. It never changes what you copy, never sees a key, and cannot move funds.</p>
      <div class="step-actions">
        <Button kind="primary" icon="arrow" onClick={next}>
          Get started
        </Button>
      </div>
    </div>
  );
}

function WalletStep({ state, next, back }: { state: State; next: () => void; back: () => void }) {
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function add(e: Event) {
    e.preventDefault();
    setBusy(true);
    try {
      await Midsight.addWallet(address.trim(), name || "My wallet");
      setAddress("");
      setName("");
      setError("");
    } catch (err) {
      setError(String(err).replace(/^Error: /, ""));
    }
    setBusy(false);
  }
  return (
    <div class="step left">
      <h1>Your wallet</h1>
      <p class="lead">Paste the address you send from. Midsight reads its last 90 days of transfers from CoinGecko, to learn who you really pay.</p>
      {state.wallets.map((w) => (
        <div class="wallet-chip">
          <Icon name="wallet" />
          <strong>{w.name}</strong>
          <Address value={w.address} size="s" />
          <Fingerprint value={w.fingerprint} />
        </div>
      ))}
      <form class="form" onSubmit={add}>
        <input class="input big mono" placeholder="Your Solana wallet address" value={address} spellcheck={false} autoFocus onInput={(e) => setAddress(e.currentTarget.value)} />
        <div class="form-row">
          <input class="input" placeholder="Name (optional)" value={name} onInput={(e) => setName(e.currentTarget.value)} />
          <Button kind={state.wallets.length ? "subtle" : "primary"} type="submit" disabled={busy || address.trim().length < 32}>
            {busy ? <Spinner /> : state.wallets.length ? "Add another" : "Add wallet"}
          </Button>
        </div>
        {error && <p class="error">{error}</p>}
      </form>
      <p class="fine">Only the public address leaves this computer. Never paste a seed phrase or private key anywhere.</p>
      <div class="step-actions">
        <Button kind="ghost" onClick={back}>
          Back
        </Button>
        <Button kind="primary" icon="arrow" disabled={state.wallets.length === 0} onClick={next}>
          Continue
        </Button>
      </div>
    </div>
  );
}

function HistoryStep({ state, next, back }: { state: State; next: () => void; back: () => void }) {
  const [scan, setScan] = useState<Scan | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  useEffect(() => {
    const load = () => void Midsight.scan().then(setScan);
    load();
    const offs = [events.changed.on(load)];
    return () => offs.forEach((off) => off());
  }, []);
  const loading = !scan || scan.loading;
  const paid = scan?.paid.filter((s) => !s.saved).slice(0, 12) ?? [];
  async function save() {
    const list = Object.entries(picked).map(([address, name]) => ({ address, name }));
    if (list.length) {
      try {
        await Midsight.importContacts(list);
      } catch (err) {
        fail(err);
      }
    }
    next();
  }
  return (
    <div class="step left">
      <h1>What your history shows</h1>
      {loading ? (
        <div class="loading-block">
          <Spinner />
          <span>
            Reading {state.wallets.length === 1 ? "your wallet's" : `${state.wallets.length} wallets'`} last 90 days from CoinGecko. This takes about ten seconds.
          </span>
        </div>
      ) : scan.error ? (
        <div class="loading-block">
          <span class="error">{scan.error}</span>
          <Button kind="ghost" icon="refresh" onClick={() => Midsight.refresh()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <div class="summary">
            <div>
              <strong>{scan.transfers}</strong>
              <span>transfers</span>
            </div>
            <div>
              <strong>{scan.paid.length}</strong>
              <span>addresses you paid</span>
            </div>
            <div class={scan.attempts.length ? "bad" : "good"}>
              <strong>{scan.attempts.length}</strong>
              <span>poisoning {scan.attempts.length === 1 ? "attempt" : "attempts"}</span>
            </div>
          </div>
          {scan.attempts.length > 0 && <Attempts scan={scan} limit={4} />}
          {paid.length > 0 && (
            <section class="section">
              <h2>Save the addresses you pay</h2>
              <p class="section-sub">Pick the ones you will send to again, and name them. Midsight then knows them by name.</p>
              <div class="list compact">
                {paid.map((s) => {
                  const on = s.address in picked;
                  return (
                    <div class={`row ${on ? "picked" : ""}`}>
                      <div class="row-main static">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() =>
                            setPicked((p) => {
                              const q = { ...p };
                              if (on) delete q[s.address];
                              else q[s.address] = "";
                              return q;
                            })
                          }
                        />
                        <span class="row-name">
                          <Address value={s.address} size="s" />
                          <span class="muted">
                            {s.payments} {s.payments === 1 ? "payment" : "payments"} · {money(s.usd)} · {ago(s.lastAt)}
                          </span>
                        </span>
                        {on ? (
                          <input class="input narrow" placeholder="Name" value={picked[s.address]} onInput={(e) => setPicked((p) => ({ ...p, [s.address]: e.currentTarget.value }))} />
                        ) : (
                          <Fingerprint value={s.fingerprint} />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
          {paid.length === 0 && scan.attempts.length === 0 && <p class="lead">Nothing to import. Your history is clean, and Midsight will learn as you go.</p>}
        </>
      )}
      <div class="step-actions">
        <Button kind="ghost" onClick={back}>
          Back
        </Button>
        <Button kind="primary" icon="arrow" disabled={loading} onClick={save}>
          {Object.keys(picked).length ? `Save ${Object.keys(picked).length} and continue` : "Continue"}
        </Button>
      </div>
    </div>
  );
}

function Finish({ state, back, onDone }: { state: State; back: () => void; onDone: () => void }) {
  const [tested, setTested] = useState(false);
  const windows = state.platform === "windows";
  async function finish() {
    try {
      await Midsight.finishSetup();
      onDone();
    } catch (err) {
      fail(err);
    }
  }
  return (
    <div class="step left">
      <h1>Almost done</h1>
      <div class="card settings">
        <div class="toggle-row">
          <span>
            <span class="toggle-label">Notifications</span>
            <span class="hint">Midsight tells you what it found each time you copy an address.{windows ? "" : " macOS asks once for permission."}</span>
          </span>
          <Button
            icon={tested ? "check" : "bell"}
            onClick={() => {
              Midsight.testNotification();
              setTested(true);
            }}
          >
            {tested ? "Sent" : "Send a test"}
          </Button>
        </div>
        <Toggle on={state.launchAtLogin} onChange={(v) => report(Midsight.setLaunchAtLogin(v))} label="Open at login" hint="Start Midsight when you log in." />
      </div>
      <div class="tip">
        <Icon name={windows ? "arrow" : "shield"} size={18} />
        {windows ? (
          <span>
            Windows hides new tray icons. Click <strong>^</strong> next to the clock and drag Midsight's icon onto the taskbar, so you see it turn red.
          </span>
        ) : (
          <span>
            Midsight lives in the menu bar. Its icon turns red when it stops an address; click it for details.
          </span>
        )}
      </div>
      <div class="step-actions">
        <Button kind="ghost" onClick={back}>
          Back
        </Button>
        <Button kind="primary" icon="check" onClick={finish}>
          Done
        </Button>
      </div>
    </div>
  );
}
