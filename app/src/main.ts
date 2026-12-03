// Two views: the panel under the menu bar icon, and the warning window.
import { Midsight, events, type Check } from "./mygo";

const root = document.querySelector<HTMLDivElement>("#root")!;
const view = new URLSearchParams(location.search).get("view") ?? "panel";

const mark = `<svg viewBox="210 304 604 416" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="70" stroke-linecap="round">
<path d="M250 512H318"/><path d="M318 512C398 512 428 344 512 344C596 344 626 512 706 512"/>
<path d="M318 512C398 512 428 680 512 680C596 680 626 512 706 512"/><path d="M706 512H774"/></g>
<circle cx="512" cy="512" r="74" fill="#12b886"/></svg>`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// An address with its ends muted and its middle bold, or, next to the
// address it imitates, with the differing characters marked.
function address(a: string, other?: string): string {
  if (other) {
    return [...a].map((ch, i) => (ch === other[i] ? esc(ch) : `<span class="diff">${esc(ch)}</span>`)).join("");
  }
  return `<span class="end">${esc(a.slice(0, 4))}</span><span class="mid">${esc(a.slice(4, -5))}</span><span class="end">${esc(a.slice(-5))}</span>`;
}

function ago(at: string): string {
  const s = Math.round((Date.now() - new Date(at).getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

async function panel() {
  const [recent, paused] = await Promise.all([Midsight.recent(), Midsight.paused()]);
  const latest = recent[0];
  root.innerHTML = `<div class="panel">
    <div class="head">${mark}<h1>Midsight</h1>
      <span class="status"><span class="dot ${paused ? "off" : ""}"></span>${paused ? "Paused" : "Watching"}</span></div>
    ${
      latest
        ? `<div class="card ${latest.level}"><h2>${esc(latest.title)}</h2>
           <div class="addr">${address(latest.address, latest.level === "block" ? latest.similar : undefined)}</div>
           ${latest.similar ? `<p>Looks like</p><div class="addr">${address(latest.similar, latest.address)}</div>` : ""}
           <p>${esc(latest.detail)}</p></div>`
        : `<div class="card empty">Copy a Solana address anywhere.<br>Midsight checks it as you copy.</div>`
    }
    ${
      recent.length > 1
        ? `<div class="list">${recent
            .slice(1, 8)
            .map((c) => `<div class="row"><span class="badge ${c.level}"></span><span class="t">${esc(c.title)} · <span class="addr">${esc(c.short)}</span></span><span class="when">${ago(c.at)}</span></div>`)
            .join("")}</div>`
        : ""
    }
    <div class="foot">Reads the clipboard, never writes it. Only a copied address is checked.</div>
  </div>`;
}

async function alert() {
  const c: Check = await Midsight.latest();
  root.innerHTML = `<div class="alert">
    <div class="title"><div class="sign">!</div><h1>${esc(c.title)}</h1></div>
    <p class="lead">${esc(c.detail)}</p>
    <div class="pair">
      <div><div class="label">You copied</div><div class="addr">${address(c.address, c.similar)}</div></div>
      ${c.similar ? `<div><div class="label">${c.label ? "Your " + esc(c.label) : "Copied first"}</div><div class="addr">${address(c.similar, c.address)}</div></div>` : ""}
    </div>
    <div class="actions"><button class="primary" id="ok">I won't paste it</button></div>
  </div>`;
  document.querySelector("#ok")!.addEventListener("click", () => Midsight.dismissAlert());
}

const render = view === "alert" ? alert : panel;
await render();
events.checked.on(() => void render());
