// Shared pieces: the mark, icons, addresses, verdict and token cards.
import type { ButtonHTMLAttributes, ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { Midsight, type Check, type Level, type Scan, type TokenCard as Token } from "./mygo";

let showFailure: ((message: string) => void) | null = null;

/** What went wrong, for a person: the error's own words. */
export const failure = (err: unknown) => String(err).replace(/^Error: /, "");

/** Shows a failure that has no other place to show. */
export function fail(err: unknown): void {
  showFailure?.(failure(err));
}

/** Runs an action and shows its failure, if it fails. */
export function report(p: Promise<unknown>): void {
  p.catch(fail);
}

/** The last failure report() caught, for a few seconds. */
export function Failure() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    showFailure = setMessage;
    return () => {
      showFailure = null;
    };
  }, []);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 6000);
    return () => clearTimeout(t);
  }, [message]);
  return message ? (
    <div class="failure error" role="alert">
      {message}
    </div>
  ) : null;
}

/** The first emoji of a fingerprint, whole: some are one UTF-16 unit, and
 * one carries a variation selector. */
export function firstEmoji(fingerprint: string): string {
  const first = new Intl.Segmenter().segment(fingerprint)[Symbol.iterator]().next();
  return first.done ? "" : first.value.segment;
}

export function Mark({ size = 22, alert = false }: { size?: number; alert?: boolean }) {
  return (
    <svg class="mark" width={size} height={size * 0.69} viewBox="210 304 604 416" aria-hidden="true">
      <g fill="none" stroke="currentColor" stroke-width="70" stroke-linecap="round">
        <path d="M250 512H318" />
        <path d="M318 512C398 512 428 344 512 344C596 344 626 512 706 512" />
        <path d="M318 512C398 512 428 680 512 680C596 680 626 512 706 512" />
        <path d="M706 512H774" />
      </g>
      <circle cx="512" cy="512" r="74" fill={alert ? "var(--red)" : "var(--green)"} />
    </svg>
  );
}

const paths: Record<string, JSX.Element> = {
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  ok: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.3l2.7 2.7L16.2 9.5" />
    </>
  ),
  warn: (
    <>
      <path d="M12 3.5l9 16H3z" />
      <path d="M12 10v4.2M12 17.2v.1" />
    </>
  ),
  block: (
    <>
      <path d="M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3z" />
      <path d="M12 7.5v5.5M12 16.4v.1" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  book: (
    <>
      <path d="M5 4.5h11a3 3 0 013 3v12H8a3 3 0 01-3-3z" />
      <path d="M5 16.5a3 3 0 013-3h11" />
    </>
  ),
  wallet: (
    <>
      <rect x="3.5" y="6" width="17" height="13" rx="2.5" />
      <path d="M3.5 9.5h17M15.5 14h1.5" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" />
    </>
  ),
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  trash: <path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13" />,
  external: <path d="M14 4.5h5.5V10M19.5 4.5L11 13M17 14v5.5H4.5V7H10" />,
  refresh: <path d="M19.5 12a7.5 7.5 0 11-2.2-5.3M19.5 4.5v4h-4" />,
  pause: <path d="M9 6v12M15 6v12" />,
  play: <path d="M8 5.5l10 6.5-10 6.5z" />,
  shield: (
    <>
      <path d="M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6z" />
      <path d="M8.8 12l2.2 2.2 4.2-4.4" />
    </>
  ),
  coin: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.5h4a1.8 1.8 0 010 3.6h-3a1.8 1.8 0 000 3.6h4M12 7.5v1.8M12 16.7v1.8" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 004 0" />
    </>
  ),
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export function LevelIcon({ level, size = 20 }: { level: Level; size?: number }) {
  return (
    <span class={`level-icon ${level}`}>
      <Icon name={level} size={size} />
    </span>
  );
}

/** An address in Martian Mono: the matching ends quiet, and, next to the
 * address it imitates, the characters that differ marked. */
type Run = { text: string; cls: string };

/** An address as styled runs: its ends, or what it shares with `other`. */
function runs(value: string, other?: string): Run[] {
  if (!other) {
    return [
      { text: value.slice(0, 4), cls: "end" },
      { text: value.slice(4, -4), cls: "mid" },
      { text: value.slice(-4), cls: "end" },
    ];
  }
  let p = 0;
  while (p < value.length && p < other.length && value[p] === other[p]) p++;
  let s = 0;
  while (s < value.length - p && s < other.length - p && value[value.length - 1 - s] === other[other.length - 1 - s]) s++;
  // A few changed characters are marked one by one. A lookalike's middle
  // is new throughout, and a letter that matches by chance is not news:
  // the whole middle is marked.
  const middle = [...value.slice(p, value.length - s)];
  const changed = middle.filter((ch, i) => ch !== other[p + i]).length;
  const whole = value.length !== other.length || changed * 2 > middle.length;
  const out: Run[] = [{ text: value.slice(0, p), cls: "same" }];
  for (const [i, ch] of middle.entries()) {
    const cls = whole || ch !== other[p + i] ? "diff" : "mid";
    const last = out[out.length - 1]!;
    if (last.cls === cls) last.text += ch;
    else out.push({ text: ch, cls });
  }
  out.push({ text: value.slice(value.length - s), cls: "same" });
  return out;
}

/** Splits runs at character `at`. */
function cut(rs: Run[], at: number): [Run[], Run[]] {
  const head: Run[] = [];
  const tail: Run[] = [];
  let n = 0;
  for (const r of rs) {
    if (n + r.text.length <= at) head.push(r);
    else if (n >= at) tail.push(r);
    else {
      head.push({ text: r.text.slice(0, at - n), cls: r.cls });
      tail.push({ text: r.text.slice(at - n), cls: r.cls });
    }
    n += r.text.length;
  }
  return [head, tail];
}

const show = (rs: Run[]) => rs.filter((r) => r.text).map((r) => <span class={r.cls}>{r.text}</span>);

/**
 * Asks for a taller window when part of the page is hidden: `hidden` says
 * how many pixels. It checks again whenever `watch()` changes size, as when
 * a token's data arrives. Windows only grow, up to a height that fits a
 * 13-inch screen (Midsight.Fit).
 */
export function useFit(view: "alert" | "panel" | "main", hidden: () => number, watch: () => Element | null | undefined, deps: unknown[]) {
  useLayoutEffect(() => {
    const fit = () => {
      const extra = Math.ceil(hidden());
      if (extra > 0) Midsight.fit(view, window.innerHeight + extra).catch(() => {});
    };
    fit();
    void document.fonts.ready.then(fit);
    const el = watch();
    if (!el) return;
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, deps);
}

/** On one line (size "s") a long address gives way in the middle, so both
 * ends stay readable: they are what a lookalike copies. */
export function Address({ value, other, size, trusted }: { value: string; other?: string; size?: "s" | "m" | "l"; trusted?: boolean }) {
  const rs = runs(value, other);
  const cls = `addr ${size ?? "m"} ${trusted ? "trusted" : ""}`;
  if (size !== "s") {
    return (
      <span class={cls} title={value}>
        {show(rs)}
      </span>
    );
  }
  const [head, tail] = cut(rs, Math.max(0, value.length - 8));
  return (
    <span class={cls} title={value}>
      <span class="head">{show(head)}</span>
      <span class="tail">{show(tail)}</span>
    </span>
  );
}

export function Fingerprint({ value, title }: { value: string; title?: string }) {
  return (
    <span class="fp" title={title ?? "This address's private fingerprint: only this computer shows these four emoji for it"}>
      {value}
    </span>
  );
}

export function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "danger" | "ghost" | "subtle"; icon?: string }) {
  const { kind = "subtle", icon, children, class: cls, ...rest } = props;
  return (
    <button {...rest} class={`btn ${kind} ${cls ?? ""}`}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label class="toggle-row">
      <span>
        <span class="toggle-label">{label}</span>
        {hint && <span class="hint">{hint}</span>}
      </span>
      <button role="switch" aria-checked={on} class={`toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)}>
        <span />
      </button>
    </label>
  );
}

export function Spinner() {
  return <span class="spinner" aria-label="Checking" />;
}

export function ago(at: string | undefined): string {
  if (!at) return "";
  const t = new Date(at).getTime();
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

export function money(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (v >= 1) return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: v >= 100_000 ? "compact" : "standard", maximumFractionDigits: v >= 100_000 ? 1 : 2 }).format(v);
  if (v === 0) return "$0";
  return `$${v.toPrecision(3)}`;
}

const kindNames: Record<string, string> = {
  wallet: "Wallet",
  empty: "Unused address",
  mint: "Token",
  token_account: "Token account",
  program: "Program",
  other: "Program data",
};

/** The verdict on one check: level, title, detail, evidence and addresses. */
export function VerdictCard({ c, large, actions = true }: { c: Check; large?: boolean; actions?: boolean }) {
  const v = c.verdict;
  return (
    <div class={`verdict ${v.level} ${large ? "large" : ""}`}>
      <div class="verdict-head">
        {c.pending ? (
          <span class="level-icon pending">
            <Spinner />
          </span>
        ) : (
          <LevelIcon level={v.level} size={large ? 24 : 20} />
        )}
        <div class="verdict-title">
          <h2>{c.pending ? "Checking…" : v.title}</h2>
          <p>{c.pending ? "Comparing with your wallets and history, and asking CoinGecko and Solana." : v.detail}</p>
        </div>
      </div>
      <div class="verdict-addr">
        {v.similar && !c.pending && <div class="label bad">{v.rule === "R9" ? "What you'd paste now" : c.manual ? "You checked" : "You copied"}</div>}
        <Address value={c.address} other={v.similar} size={large ? "l" : "m"} />
        <div class="addr-meta">
          <Fingerprint value={c.fingerprint} />
          {c.kind && <span class="tag">{kindNames[c.kind] ?? c.kind}</span>}
          {v.name && <span class="tag known">{v.name}</span>}
          {c.manual && <span class="tag">Typed in</span>}
        </div>
      </div>
      {v.similar && !c.pending && (
        <div class="verdict-addr imitates">
          <div class="label">{v.rule === "R9" ? "What you copied" : v.similarName ?? "Imitates"}</div>
          <Address value={v.similar} other={c.address} size={large ? "l" : "m"} trusted />
          <div class="addr-meta">
            <Fingerprint value={c.similarFingerprint ?? ""} />
          </div>
        </div>
      )}
      {!c.pending && v.evidence && v.evidence.length > 0 && (
        <ul class="evidence">
          {v.evidence.map((e) => (
            <li>{e}</li>
          ))}
        </ul>
      )}
      {c.token && !c.pending && <TokenCard t={c.token} />}
      {actions && !c.pending && <CheckActions c={c} />}
    </div>
  );
}

export function CheckActions({ c }: { c: Check }) {
  const v = c.verdict;
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const canSave = !c.saved && v.level !== "block" && v.rule !== "R1" && c.kind !== "mint";
  async function save(e: Event) {
    e.preventDefault();
    try {
      await Midsight.saveContact(c.address, name, "check");
      setNaming(false);
    } catch (err) {
      setError(String(err));
    }
  }
  if (naming) {
    return (
      <form class="actions" onSubmit={save}>
        <input class="input" autoFocus placeholder="Name, e.g. Exchange deposit" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <Button kind="primary" type="submit">
          Save
        </Button>
        <Button kind="ghost" type="button" onClick={() => setNaming(false)}>
          Cancel
        </Button>
        {error && <span class="error">{error}</span>}
      </form>
    );
  }
  return (
    <div class="actions">
      {canSave && (
        <Button icon="plus" onClick={() => setNaming(true)}>
          Save to address book
        </Button>
      )}
      {c.saved && (
        <span class="saved">
          <Icon name="check" size={15} /> In your address book
        </span>
      )}
      <Button icon="external" kind="ghost" onClick={() => Midsight.openExplorer(c.address)}>
        Solscan
      </Button>
    </div>
  );
}

export function TokenCard({ t }: { t: Token }) {
  const age = t.pools.map((p) => p.createdAt).filter((x): x is string => !!x).sort()[0];
  // Only the figures CoinGecko has: a token it knows nothing about shows
  // none, and a line above already says so.
  const stats = (
    [
      ["Price", t.priceUsd != null ? money(t.priceUsd) : null],
      ["Liquidity", t.liquidityUsd != null ? money(t.liquidityUsd) : null],
      ["24h volume", t.volume24hUsd != null ? money(t.volume24hUsd) : null],
      ["Oldest pool", age ? new Date(age).toLocaleDateString("en-US", { month: "short", year: "numeric" }) : null],
      ["Top 10 holders", t.holders?.top10Pct != null ? `${t.holders.top10Pct.toFixed(0)}%` : null],
      ["GT score", t.gtScore != null ? t.gtScore.toFixed(0) : null],
    ] as [string, string | null][]
  ).filter((s): s is [string, string] => s[1] !== null);
  return (
    <div class="token">
      <div class="token-head">
        <Icon name="coin" size={18} />
        <strong>{t.symbol ?? "Unknown token"}</strong>
        <span class="muted">{t.name}</span>
        {t.coingeckoId && <span class="tag known">On CoinGecko</span>}
      </div>
      {stats.length > 0 && (
        <div class="stats">
          {stats.map(([label, value]) => (
            <Stat label={label} value={value} />
          ))}
          {Array.from({ length: (3 - (stats.length % 3)) % 3 }, () => (
            <div class="stat" />
          ))}
        </div>
      )}
      <div class="chips">
        <Chip bad={!!t.mintAuthority} label={t.mintAuthority ? "Can mint more" : "Fixed supply"} />
        <Chip bad={!!t.freezeAuthority} label={t.freezeAuthority ? "Can freeze" : "No freeze"} />
        {t.permanentDelegate && <Chip bad label="Permanent delegate" />}
        {t.honeypot === "yes" && <Chip bad label="Honeypot" />}
        {t.tokenProgram === "token-2022" && <Chip label="Token-2022" />}
        {t.extensions
          .filter((e) => ["transferHook", "transferFeeConfig", "nonTransferable", "pausableConfig", "defaultAccountState"].includes(e))
          .map((e) => (
            <Chip bad label={e.replace(/([A-Z])/g, " $1").toLowerCase()} />
          ))}
      </div>
      <div class="source">
        Data provided by{" "}
        <a href="#" onClick={(e) => (e.preventDefault(), Midsight.openLink("coingecko"))}>
          CoinGecko
        </a>{" "}
        · authorities read from Solana
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div class="stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Chip({ label, bad }: { label: string; bad?: boolean }) {
  return <span class={`chip ${bad ? "bad" : ""}`}>{label}</span>;
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <Icon name={icon} size={28} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Attempts({ scan, limit }: { scan: Scan; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = limit && !all ? scan.attempts.slice(0, limit) : scan.attempts;
  const lookalikes = scan.attempts.filter((a) => a.similar).length;
  return (
    <section class="section">
      <h2 class="bad-text">Poisoning attempts in your history</h2>
      <p class="section-sub">
        {lookalikes > 0
          ? `${lookalikes} of these imitate addresses you use. Midsight stops all of them if you ever copy one.`
          : "Addresses that planted themselves in your history with dust. Midsight stops them if you ever copy one."}
      </p>
      <div class="list">
        {shown.map((a) => (
          <div class="row">
            <div class="row-main static">
              <LevelIcon level="block" size={18} />
              <span class="row-name">
                <strong>{a.title}</strong>
                <Address value={a.address} other={a.similar} size="s" />
              </span>
              {a.similar && (
                <span class="imitates-tag" title={a.similar}>
                  imitates {a.similar.slice(0, 4)}…{a.similar.slice(-4)}
                </span>
              )}
              <time>{ago(a.at)}</time>
            </div>
          </div>
        ))}
        {limit && scan.attempts.length > limit && (
          <button class="row more" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${scan.attempts.length}`}
          </button>
        )}
      </div>
    </section>
  );
}
