// SPDX-License-Identifier: LicenseRef-DJO2-Proprietary
// Copyright (c) 2026 Ta-Yoshua Lubuimi. All rights reserved.
//
// Long-Tail Sentinel – public demo page and JSON feed (Superteam × CoinGecko "Long Tail" hackathon).
// Reads the verdicts the autonomous worker writes to longtail_signals. Read-only, no scripts, no keys.

export const ATTRIBUTION = "Data by Coingecko API";

export type Signal = {
  token: string; symbol: string | null; name: string | null; verdict: "AVOID" | "CAUTION" | "WATCH";
  score: number; reasons: { code: string; points: number; text: string }[]; summary: string;
  market: Record<string, any>; onchain: Record<string, any> | null; created_at: string | Date;
};

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const isMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const usd = (n: unknown) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return "–";
  if (v >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "k";
  return "$" + v.toFixed(v < 1 ? 6 : 2);
};
const ago = (d: string | Date, now: number) => {
  const m = Math.max(0, Math.round((now - new Date(d).getTime()) / 60000));
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** JSON-Spalten können als Text ankommen (ältere Einträge) – robust in Objekte umwandeln. */
const asJson = (v: unknown) => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return null; } };
export function normalizeSignal(r: any): Signal {
  let reasons = asJson(r.reasons); if (typeof reasons === "string") reasons = asJson(reasons);
  let market = asJson(r.market); if (typeof market === "string") market = asJson(market);
  let onchain = asJson(r.onchain); if (typeof onchain === "string") onchain = asJson(onchain);
  return { ...r, reasons: Array.isArray(reasons) ? reasons : [], market: market && typeof market === "object" ? market : {}, onchain: onchain && typeof onchain === "object" ? onchain : null };
}

export async function loadSignals(sql: any, limit = 60): Promise<Signal[]> {
  try {
    const rows = await sql`SELECT DISTINCT ON (token) token, symbol, name, verdict, score, reasons, summary, market, onchain, created_at
      FROM longtail_signals WHERE created_at > now() - interval '48 hours' ORDER BY token, created_at DESC`;
    return (rows as any[]).map(normalizeSignal).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)).slice(0, limit);
  } catch { return []; } // table not created yet
}

export function signalsJson(signals: Signal[]) {
  return {
    attribution: ATTRIBUTION, generatedAt: new Date().toISOString(), count: signals.length,
    signals: signals.map(s => ({
      token: s.token, symbol: s.symbol, name: s.name, verdict: s.verdict, riskScore: s.score,
      reasons: (s.reasons ?? []).map(r => ({ code: r.code, points: r.points, text: r.text })),
      summary: s.summary, liquidityUsd: s.market?.liquidityUsd ?? null, volume24hUsd: s.market?.volume24h ?? null,
      onchain: s.onchain ? { mintAuthority: s.onchain.mintAuthority ?? null, freezeAuthority: s.onchain.freezeAuthority ?? null, top10AccountsPct: s.onchain.top10AccountsPct ?? null } : null,
      assessedAt: new Date(s.created_at).toISOString(),
    })),
  };
}

/** Erklärtext ohne Urteils-Präfix und ohne Attribution (die steht einmal im Footer). */
export function explainText(summary: string | null | undefined) {
  // Nur KI-Erklärungen ("VERDICT (n/100): …") anzeigen; die deterministische Zusammenfassung wiederholt nur die Gründe.
  if (!/^(AVOID|CAUTION|WATCH)\s*\(\d+\/100\):/.test(String(summary ?? ""))) return "";
  return String(summary ?? "").replace(/^(AVOID|CAUTION|WATCH)\s*(\(\d+\/100\))?:\s*/, "").replace(/\s*Data by Coingecko API\.?\s*$/, "").trim().slice(0, 600);
}

export function renderLongtailPage(signals: Signal[], now = Date.now()) {
  const counts = { AVOID: 0, CAUTION: 0, WATCH: 0 } as Record<string, number>;
  for (const s of signals) counts[s.verdict] = (counts[s.verdict] ?? 0) + 1;
  const card = (s: Signal) => {
    const label = s.symbol ? `${esc(s.symbol)}<span class="nm">${esc(s.name ?? "")}</span>` : `<code>${esc(s.token.slice(0, 6))}…${esc(s.token.slice(-4))}</code>`;
    const link = isMint(s.token) ? `https://solscan.io/token/${s.token}` : null;
    const reasons = (s.reasons ?? []).slice().sort((a, b) => b.points - a.points).slice(0, 4)
      .map(r => `<li><b>+${esc(r.points)}</b> ${esc(r.text)}</li>`).join("") || `<li class="ok">No red flags in market or on-chain data</li>`;
    const oc = s.onchain;
    const chips = oc ? [
      `<span class="chip ${oc.mintAuthority ? "bad" : "good"}">mint ${oc.mintAuthority ? "active" : "revoked"}</span>`,
      `<span class="chip ${oc.freezeAuthority ? "bad" : "good"}">freeze ${oc.freezeAuthority ? "active" : "revoked"}</span>`,
      oc.top10AccountsPct != null ? `<span class="chip ${oc.top10AccountsPct >= 50 ? "bad" : "good"}">top10 ${esc(oc.top10AccountsPct)}%</span>` : "",
    ].join("") : `<span class="chip">on-chain check pending</span>`;
    return `<article class="card ${esc(s.verdict.toLowerCase())}">
  <header><span class="v">${esc(s.verdict)}</span><span class="sc">${esc(s.score)}/100</span></header>
  <h3>${label}</h3>
  <div class="mk">Liquidity ${usd(s.market?.liquidityUsd)} · Vol 24h ${usd(s.market?.volume24h)} · ${esc(ago(s.created_at, now))}</div>
  <div class="chips">${chips}</div>
  ${explainText(s.summary) ? `<p class="ex">${esc(explainText(s.summary))}</p>` : ""}
  <ul>${reasons}</ul>
  ${link ? `<a href="${esc(link)}" rel="noopener noreferrer" target="_blank">Verify on Solscan ↗</a>` : ""}
</article>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="300"><title>Long-Tail Sentinel · Solana token risk agent</title>
<meta name="description" content="An autonomous agent that researches long-tail Solana tokens with CoinGecko data, verifies them on-chain and publishes explainable risk verdicts.">
<style>
:root{--bg:#0b1020;--fg:#e8ecf6;--mut:#94a0bd;--card:#141b31;--line:#243056;--red:#ff6b6b;--amb:#f7b955;--grn:#4fd1a5}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:28px 18px 60px}h1{font-size:28px;margin:0 0 6px}p.lead{color:var(--mut);margin:0 0 22px;max-width:760px}
.stats{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:22px}.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 16px;min-width:120px}
.stat b{display:block;font-size:22px}.stat.avoid b{color:var(--red)}.stat.caution b{color:var(--amb)}.stat.watch b{color:var(--grn)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.card{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--line);border-radius:12px;padding:14px 16px}
.card.avoid{border-left-color:var(--red)}.card.caution{border-left-color:var(--amb)}.card.watch{border-left-color:var(--grn)}
.card header{display:flex;justify-content:space-between;font-weight:700;font-size:13px;letter-spacing:.04em}
.avoid .v{color:var(--red)}.caution .v{color:var(--amb)}.watch .v{color:var(--grn)}.sc{color:var(--mut)}
h3{margin:6px 0 2px;font-size:18px}.nm{color:var(--mut);font-weight:400;font-size:14px;margin-left:8px}.mk{color:var(--mut);font-size:13px}
.chips{margin:8px 0}.chip{display:inline-block;font-size:12px;border:1px solid var(--line);border-radius:99px;padding:1px 8px;margin:0 4px 4px 0;color:var(--mut)}
.chip.bad{color:var(--red);border-color:#5b2a35}.chip.good{color:var(--grn);border-color:#1f4d40}
ul{margin:6px 0 8px;padding-left:18px}li{margin:2px 0;font-size:13.5px}li.ok{color:var(--grn);list-style:none;margin-left:-18px}
.ex{margin:6px 0;font-size:13.5px;color:var(--fg);background:#0f1530;border-radius:8px;padding:8px 10px}
a{color:#8ab4ff}section.how{margin-top:34px;color:var(--mut);max-width:800px}section.how h2{color:var(--fg);font-size:18px}
footer{margin-top:30px;padding-top:14px;border-top:1px solid var(--line);color:var(--mut);font-size:13px}.attr{color:var(--fg);font-weight:600}
.empty{background:var(--card);border:1px dashed var(--line);border-radius:12px;padding:24px;color:var(--mut)}
</style></head><body><main>
<h1>Long-Tail Sentinel</h1>
<p class="lead">An autonomous agent that watches new and trending long-tail tokens on Solana. It <b>researches</b> them with CoinGecko market and on-chain data, <b>verifies</b> the critical facts directly on the Solana blockchain, <b>decides</b> on an explainable risk verdict and <b>publishes</b> it here – every 15 minutes, without ever touching funds.</p>
<div class="stats"><div class="stat"><b>${signals.length}</b>tokens (48 h)</div><div class="stat avoid"><b>${counts.AVOID}</b>AVOID</div><div class="stat caution"><b>${counts.CAUTION}</b>CAUTION</div><div class="stat watch"><b>${counts.WATCH}</b>WATCH</div></div>
${signals.length ? `<div class="grid">${signals.map(card).join("\n")}</div>` : `<div class="empty">The agent is warming up – the first verdicts appear after its next run (every 15 minutes).</div>`}
<section class="how"><h2>How the agent decides</h2>
<p>1. <b>Research</b> – new and trending Solana pools, token trust score, holder distribution, honeypot flag (CoinGecko on-chain API).<br>
2. <b>Verify</b> – mint authority, freeze authority, supply and the 10 largest accounts are read directly from Solana. If CoinGecko and the chain disagree, the chain wins.<br>
3. <b>Decide</b> – transparent points for each red flag (active mint/freeze authority, honeypot, holder concentration, thin liquidity, buys without sells, low trust score). ≥50 = AVOID, ≥20 = CAUTION, otherwise WATCH.<br>
4. <b>Act</b> – the verdict and its reasons are published here and in the <a href="/api/signals">JSON feed</a> for wallets, bots and other agents.</p>
<p>Informational risk signals only – not financial advice. The agent never signs transactions or holds keys.</p></section>
<footer><span class="attr">${ATTRIBUTION}</span> · <a href="https://www.coingecko.com/en/api" rel="noopener noreferrer" target="_blank">coingecko.com/en/api</a> · On-chain data: Solana mainnet RPC</footer>
</main></body></html>`;
}

export const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60", "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
