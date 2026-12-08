// The warning window: above everything, in the middle of the screen. It
// never touches the clipboard; it asks the user not to paste.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Midsight, events, type Check } from "./mygo";
import { Address, Button, Fingerprint, Icon, Mark } from "./ui";

export function Alert() {
  const [c, setC] = useState<Check | null>(null);
  useEffect(() => {
    Midsight.alert().then(setC);
    // A refined verdict for the same check updates the window.
    return events.checked.on((n) => setC((cur) => (cur && cur.id === n.id && n.verdict.level === "block" ? n : cur)));
  }, []);
  // The window opens at its usual size; when the evidence doesn't fit, it
  // asks for the height the page needs.
  const evidence = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!c) return;
    const fit = () => {
      const ul = evidence.current;
      const clipped = ul ? ul.scrollHeight - ul.clientHeight : 0;
      const overflow = document.documentElement.scrollHeight - window.innerHeight;
      const extra = Math.max(0, clipped) + Math.max(0, overflow);
      if (extra > 0) Midsight.fitAlert(Math.ceil(window.innerHeight + extra)).catch(() => {});
    };
    fit();
    document.fonts.ready.then(fit);
  }, [c]);
  if (!c) return null;
  const v = c.verdict;
  const hijack = v.rule === "R9";

  // For a hijack, the clipboard now holds the replacement, and what the
  // user copied is the original. Otherwise the user copied this address,
  // and it imitates the other.
  const top = { label: hijack ? "On your clipboard now" : "You copied", address: c.address, fp: c.fingerprint };
  const bottom = v.similar
    ? { label: hijack ? "What you copied" : v.similarName ?? "The address it imitates", address: v.similar, fp: c.similarFingerprint ?? "" }
    : null;

  return (
    <div class="alert">
      <div class="alert-bar" />
      <header class="alert-head">
        <span class="alert-icon">
          <Icon name="block" size={30} />
        </span>
        <div>
          <p class="eyebrow">
            <Mark size={16} alert /> Midsight stopped this address
          </p>
          <h1>{v.title}</h1>
          <p class="alert-detail">{v.detail}</p>
        </div>
      </header>

      <section class="compare">
        <div class="compare-row bad">
          <div class="compare-label">
            {top.label}
            <Fingerprint value={top.fp} />
          </div>
          <Address value={top.address} other={bottom?.address} size="l" />
        </div>
        {bottom && (
          <div class="compare-row good">
            <div class="compare-label">
              {bottom.label}
              <Fingerprint value={bottom.fp} />
            </div>
            <Address value={bottom.address} other={top.address} size="l" trusted />
          </div>
        )}
        {bottom && <p class="compare-hint">The ends match. The middles don't, and neither do the fingerprints.</p>}
      </section>

      {v.evidence && v.evidence.length > 0 && (
        <ul class="evidence alert-evidence" ref={evidence}>
          {v.evidence.map((e) => (
            <li>{e}</li>
          ))}
        </ul>
      )}

      <footer class="alert-foot">
        <Button kind="ghost" icon="external" onClick={() => Midsight.openExplorer(c.address)}>
          View on Solscan
        </Button>
        <Button kind="danger" autoFocus onClick={() => Midsight.dismissAlert()}>
          I won't paste it
        </Button>
      </footer>
    </div>
  );
}
