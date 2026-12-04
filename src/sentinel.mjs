// SPDX-License-Identifier: LicenseRef-DJO2-Proprietary
// Copyright (c) 2026 Ta-Yoshua Lubuimi. All rights reserved.
//
// Long-Tail Sentinel (Superteam × CoinGecko "Long Tail" Hackathon, Track: AI Agents).
// An agent that continuously
//   1. RESEARCHES – new & trending long-tail Solana tokens via the CoinGecko on-chain API
//   2. VERIFIES   – the critical facts directly on Solana (mint/freeze authority, supply, largest accounts)
//   3. DECIDES    – an explainable risk verdict AVOID / CAUTION / WATCH with reasons
//   4. ACTS       – publishes the verdict (database + web page + JSON feed). No transactions, no funds, no keys.
// The CoinGecko key is read only from COINGECKO_API_KEY and is never logged or stored.
// Every display of the data carries "Data by Coingecko API".

export const ATTRIBUTION = "Data by Coingecko API";
export const CG_PRO = "https://pro-api.coingecko.com/api/v3";
export const CG_DEMO = "https://api.coingecko.com/api/v3";
export const SOLANA_RPC = "https://api.mainnet-beta.solana.com";
export const RUN_INTERVAL_MS = 15 * 60 * 1000;
export const TOKENS_PER_RUN = 8;
// Bekannte Basiswerte, die keine Long-Tail-Kandidaten sind.
export const BLUE_CHIPS = new Set([
  "So11111111111111111111111111111111111111112", // wSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const pct = v => { const n = num(String(v ?? "").replace("%", "")); return n; };

export function cgConfig(env = process.env) {
  const key = String(env.COINGECKO_API_KEY ?? "").trim();
  if (!key) return null;
  const demo = env.COINGECKO_PLAN === "demo";
  return { base: demo ? CG_DEMO : CG_PRO, header: demo ? "x-cg-demo-api-key" : "x-cg-pro-api-key", key };
}

/** Fehlermeldungen von Schlüssel-Spuren befreien (Schlüssel darf nie in Logs). */
export function redact(text, key) {
  let s = String(text ?? "");
  if (key) s = s.split(key).join("[redacted]");
  return s.replace(/x_cg_(pro|demo)_api_key=[^&\s]+/gi, "x_cg_$1_api_key=[redacted]").slice(0, 200);
}

export function cgClient(cfg, fetchImpl = fetch) {
  return async path => {
    let res;
    try {
      res = await fetchImpl(cfg.base + path, { headers: { accept: "application/json", [cfg.header]: cfg.key }, signal: AbortSignal.timeout(15000) });
    } catch (e) { throw new Error("coingecko_network:" + redact(e?.message, cfg.key)); }
    if (!res.ok) throw Object.assign(new Error(`coingecko_http_${res.status}`), { status: res.status });
    return res.json();
  };
}

/** Pools → eindeutige Basis-Token (Solana-Adressen) mit Pool-Kennzahlen. */
export function parsePools(json, source) {
  const out = [];
  for (const p of Array.isArray(json?.data) ? json.data : []) {
    const a = p?.attributes ?? {};
    const baseId = String(p?.relationships?.base_token?.data?.id ?? "");
    const quoteId = String(p?.relationships?.quote_token?.data?.id ?? "");
    let token = baseId.startsWith("solana_") ? baseId.slice(7) : "";
    // Ist die Basis ein Blue-Chip (z. B. SOL/neuer Token), den anderen Token nehmen.
    if (BLUE_CHIPS.has(token) && quoteId.startsWith("solana_")) token = quoteId.slice(7);
    if (!token || BLUE_CHIPS.has(token)) continue;
    const tx = a.transactions?.h24 ?? {};
    out.push({
      token, source, pool: String(a.address ?? ""), poolName: String(a.name ?? "").slice(0, 80),
      dex: String(p?.relationships?.dex?.data?.id ?? ""),
      priceUsd: num(a.base_token_price_usd), liquidityUsd: num(a.reserve_in_usd),
      volume24h: num(a.volume_usd?.h24), change24h: pct(a.price_change_percentage?.h24),
      buys24h: num(tx.buys), sells24h: num(tx.sells),
      fdvUsd: num(a.fdv_usd), poolCreatedAt: a.pool_created_at ?? null,
    });
  }
  return out;
}

export function mergeCandidates(lists, limit = TOKENS_PER_RUN) {
  const seen = new Map();
  for (const list of lists) for (const c of list) {
    const prev = seen.get(c.token);
    if (!prev || (c.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) seen.set(c.token, { ...c, sources: [...new Set([...(prev?.sources ?? []), c.source])] });
    else prev.sources = [...new Set([...(prev.sources ?? []), c.source])];
  }
  // Vorrang: mehr Handel zuerst (dort entsteht das Risiko für Nutzer).
  return [...seen.values()].sort((x, y) => (y.volume24h ?? 0) - (x.volume24h ?? 0)).slice(0, limit);
}

export function parseTokenInfo(json) {
  const a = json?.data?.attributes;
  if (!a) return null;
  const dist = a.holders?.distribution_percentage ?? {};
  return {
    name: String(a.name ?? "").slice(0, 80), symbol: String(a.symbol ?? "").slice(0, 20),
    gtScore: num(a.gt_score), gtVerified: a.gt_verified === true,
    holders: num(a.holders?.count), top10Pct: pct(dist.top_10),
    mintAuthority: a.mint_authority ?? null, freezeAuthority: a.freeze_authority ?? null,
    isHoneypot: a.is_honeypot === true ? true : a.is_honeypot === false ? false : "unknown",
    developerHoldingPct: num(a.developer_holding_percentage),
    coingeckoCoinId: typeof a.coingecko_coin_id === "string" && a.coingecko_coin_id ? a.coingecko_coin_id : null,
  };
}

// ---------------------------------------------------------------- Solana-Gegenprüfung (nur lesend)
async function rpc(fetchImpl, url, method, params) {
  const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`solana_rpc_http_${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`solana_rpc_${j.error.code ?? "error"}`);
  return j.result;
}

export async function readOnChain(mint, { fetchImpl = fetch, url = SOLANA_RPC } = {}) {
  const acc = await rpc(fetchImpl, url, "getAccountInfo", [mint, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const info = acc?.value?.data?.parsed?.info;
  if (!info) return { found: false };
  const program = String(acc.value.owner ?? "");
  const supply = Number(info.supply ?? 0) / 10 ** Number(info.decimals ?? 0);
  let largestPct = null;
  try {
    const largest = await rpc(fetchImpl, url, "getTokenLargestAccounts", [mint, { commitment: "confirmed" }]);
    const top = (largest?.value ?? []).slice(0, 10).reduce((s, a) => s + (Number(a.uiAmount) || 0), 0);
    if (supply > 0) largestPct = +(100 * top / supply).toFixed(2);
  } catch { /* öffentliche RPC begrenzt diese Abfrage manchmal – Urteil kommt dann ohne */ }
  return {
    found: true, program: program === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" ? "token-2022" : "spl-token",
    mintAuthority: info.mintAuthority ?? null, freezeAuthority: info.freezeAuthority ?? null,
    supply, decimals: Number(info.decimals ?? 0), top10AccountsPct: largestPct,
  };
}

// ---------------------------------------------------------------- Entscheidung (deterministisch, erklärbar)
export function isEstablished(info) {
  if (!info || info.isHoneypot === true) return false;
  return Boolean(info.coingeckoCoinId) && (info.gtVerified === true || (info.gtScore ?? 0) >= 60);
}
export function assessRisk(c, info, chain, now = Date.now()) {
  const reasons = [];
  let score = 0;
  const add = (pts, code, text) => { score += pts; reasons.push({ code, points: pts, text }); };
  if (chain?.found === false) add(40, "mint_not_found", "Mint account not found on Solana");
  // Etablierte bzw. gebrückte Assets (gelistete CoinGecko-Münze, verifiziert oder hoher Trust-Score) behalten
  // Mint-/Freeze-Rechte beim Emittenten oder der Brücke – das ist erwartet und kein Rug-Signal.
  const established = isEstablished(info);
  if (chain?.mintAuthority) established
    ? add(3, "mint_authority_issuer", "Mint authority held by issuer/bridge (expected for an established asset)")
    : add(25, "mint_authority_active", "Mint authority still active – supply can be inflated");
  if (chain?.freezeAuthority) established
    ? add(3, "freeze_authority_issuer", "Freeze authority held by issuer (expected for an established asset)")
    : add(25, "freeze_authority_active", "Freeze authority active – holders can be frozen");
  if (info?.isHoneypot === true) add(50, "honeypot", "Flagged as honeypot by CoinGecko");
  const top10 = chain?.top10AccountsPct ?? info?.top10Pct;
  if (top10 !== null && top10 !== undefined) {
    if (top10 >= 80) add(25, "extreme_concentration", `Top 10 accounts hold ${top10}%`);
    else if (top10 >= 50) add(12, "high_concentration", `Top 10 accounts hold ${top10}%`);
  }
  if ((info?.developerHoldingPct ?? 0) >= 10) add(10, "developer_holding", `Developer holds ${info.developerHoldingPct}%`);
  if (c.liquidityUsd !== null && c.liquidityUsd < 10_000) add(15, "thin_liquidity", `Liquidity only $${Math.round(c.liquidityUsd)}`);
  const created = c.poolCreatedAt ? Date.parse(c.poolCreatedAt) : NaN;
  if (Number.isFinite(created) && now - created < 24 * 3600e3) add(8, "new_pool", "Pool younger than 24h");
  if ((c.buys24h ?? 0) >= 20 && (c.sells24h ?? 0) === 0) add(20, "no_sells", "Many buys but zero sells in 24h");
  if (info?.gtScore !== null && info?.gtScore !== undefined && info.gtScore < 30) add(10, "low_trust_score", `GeckoTerminal score ${info.gtScore}`);
  // Widerspruch zwischen API und Blockchain → besonders vorsichtig.
  if (info && chain?.found && info.mintAuthority !== null && info.mintAuthority !== undefined &&
      Boolean(String(info.mintAuthority).toLowerCase() !== "no") !== Boolean(chain.mintAuthority))
    add(5, "source_mismatch", "CoinGecko and on-chain mint authority disagree (on-chain wins)");
  const verdict = score >= 50 ? "AVOID" : score >= 20 ? "CAUTION" : "WATCH";
  return { score: Math.min(score, 100), verdict, reasons };
}

export function summarize(c, info, risk) {
  const label = info?.symbol ? `${info.symbol} (${info.name})` : c.token.slice(0, 8) + "…";
  const top = risk.reasons.slice().sort((a, b) => b.points - a.points).slice(0, 3).map(r => r.text);
  return `${risk.verdict}: ${label} – risk ${risk.score}/100` + (top.length ? `. ${top.join("; ")}.` : ". No red flags found.") + ` ${ATTRIBUTION}.`;
}

// ---------------------------------------------------------------- KI-Erklärung (freier Groq-Tarif, sparsam)
export const MAX_EXPLANATIONS_PER_RUN = 2;
export function explanationPrompt({ candidate: c, info, chain, risk }) {
  const facts = {
    token: info?.symbol ?? c.token, name: info?.name ?? null, verdict: risk.verdict, riskScore: risk.score,
    reasons: risk.reasons.map(r => r.text), liquidityUsd: c.liquidityUsd, volume24hUsd: c.volume24h, change24hPct: c.change24h,
    buys24h: c.buys24h, sells24h: c.sells24h, onchain: chain?.found ? { mintAuthorityActive: Boolean(chain.mintAuthority), freezeAuthorityActive: Boolean(chain.freezeAuthority), top10AccountsPct: chain.top10AccountsPct } : null,
    coingeckoTrustScore: info?.gtScore ?? null, holders: info?.holders ?? null,
  };
  return [
    { role: "system", content: "You explain crypto token risk to ordinary users. Use ONLY the JSON facts given. Write 2 short plain-English sentences: what the main risk is and what a cautious user should check. No price predictions, no buy/sell advice, no invented facts." },
    { role: "user", content: JSON.stringify(facts) },
  ];
}
export async function makeExplainer(env = process.env, fetchImpl = fetch) {
  if (env.LONGTAIL_EXPLAIN === "0") return null;
  // Any OpenAI-compatible endpoint works; default is Groq's free tier.
  const apiKey = String(env.LLM_API_KEY ?? env.GROQ_API_KEY ?? "").trim();
  if (!apiKey) return null;
  const route = { baseUrl: String(env.LLM_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, ""), apiKey, model: env.LLM_MODEL || "openai/gpt-oss-20b" };
  let used = 0;
  const fn = async ctx => {
    if (ctx.risk.verdict === "WATCH" || used >= MAX_EXPLANATIONS_PER_RUN) return null;
    used++;
    const res = await fetchImpl(route.baseUrl + "/chat/completions", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + route.apiKey },
      body: JSON.stringify({ model: route.model, messages: explanationPrompt(ctx), max_tokens: 400, temperature: 0.2, include_reasoning: false }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const t = String(j?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    return t.length >= 20 ? `${ctx.risk.verdict} (${ctx.risk.score}/100): ${t}` : null;
  };
  fn.reset = () => { used = 0; };
  return fn;
}

// ---------------------------------------------------------------- Speicher + Lauf
export async function ensureTables(sql) {
  await sql`CREATE TABLE IF NOT EXISTS longtail_signals (
    id BIGSERIAL PRIMARY KEY, token TEXT NOT NULL, symbol TEXT, name TEXT, verdict TEXT NOT NULL CHECK (verdict IN ('AVOID','CAUTION','WATCH')),
    score INTEGER NOT NULL, reasons JSONB NOT NULL, summary TEXT NOT NULL, market JSONB NOT NULL, onchain JSONB, info JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE INDEX IF NOT EXISTS longtail_signals_token_idx ON longtail_signals (token, created_at DESC)`;
}

// postgres.js: sql.json() speichert echte JSON-Objekte (ein ::jsonb-Cast auf einen Text-Parameter ergab JSON-Strings).
export const asJsonb = (sql, v) => (typeof sql.json === "function" ? sql.json(v) : JSON.stringify(v));

let lastRun = 0;
export function resetSentinel() { lastRun = 0; }

export async function runSentinel(sql, env = process.env, { fetchImpl = fetch, now = Date.now(), log = (e, d) => console.log(e, JSON.stringify(d ?? {})), explain = null } = {}) {
  if (env.LONGTAIL_SENTINEL === "0") return { skipped: "disabled" };
  const cfg = cgConfig(env);
  if (!cfg) { log("LONGTAIL_RUN", { skipped: "coingecko_key_missing" }); return { skipped: "key_missing" }; }
  if (now - lastRun < RUN_INTERVAL_MS) return { skipped: "interval" };
  lastRun = now;
  const cg = cgClient(cfg, fetchImpl);
  if (explain === null) { try { explain = await makeExplainer(env, fetchImpl); } catch { explain = null; } }
  const rpcUrl = /^https:\/\//.test(String(env.SOLANA_RPC_URL ?? "")) ? env.SOLANA_RPC_URL : SOLANA_RPC;
  const summary = { api: "ok", candidates: 0, assessed: 0, avoid: 0, caution: 0, watch: 0, errors: [] };
  let lists = [];
  for (const [path, src] of [["/onchain/networks/solana/new_pools?page=1", "new"], ["/onchain/networks/solana/trending_pools?page=1&duration=24h", "trending"]]) {
    try { lists.push(parsePools(await cg(path), src)); }
    catch (e) { summary.errors.push(`${src}:${redact(e.message, cfg.key)}`); if (e.status === 401 || e.status === 403) summary.api = "unauthorized"; }
  }
  // Walk all candidates by volume; skip tokens assessed in the last hour so every run assesses fresh tokens.
  const cands = mergeCandidates(lists, 60);
  summary.candidates = cands.length;
  summary.skippedRecent = 0;
  if (cands.length) await ensureTables(sql);
  for (const c of cands) {
    if (summary.assessed >= TOKENS_PER_RUN) break;
    try {
      const recent = await sql`SELECT 1 FROM longtail_signals WHERE token=${c.token} AND created_at > now() - interval '1 hour' LIMIT 1`;
      if (recent.length) { summary.skippedRecent++; continue; }
      let info = null;
      try { info = parseTokenInfo(await cg(`/onchain/networks/solana/tokens/${encodeURIComponent(c.token)}/info`)); }
      catch (e) { summary.errors.push("info:" + redact(e.message, cfg.key)); }
      let chain = null;
      try { chain = await readOnChain(c.token, { fetchImpl, url: rpcUrl }); }
      catch (e) { summary.errors.push("chain:" + String(e.message).slice(0, 80)); }
      const risk = assessRisk(c, info, chain, now);
      let text = summarize(c, info, risk);
      if (typeof explain === "function") {
        try { const t = await explain({ candidate: c, info, chain, risk }); if (typeof t === "string" && t.trim()) text = t.trim().slice(0, 600) + (t.includes(ATTRIBUTION) ? "" : ` ${ATTRIBUTION}.`); }
        catch { /* Erklärung ist optional; deterministische Zusammenfassung bleibt */ }
      }
      await sql`INSERT INTO longtail_signals (token, symbol, name, verdict, score, reasons, summary, market, onchain, info)
        VALUES (${c.token}, ${info?.symbol ?? null}, ${info?.name ?? null}, ${risk.verdict}, ${risk.score}, ${asJsonb(sql, risk.reasons)},
          ${text}, ${asJsonb(sql, c)}, ${chain ? asJsonb(sql, chain) : null}, ${info ? asJsonb(sql, info) : null})`;
      summary.assessed++;
      summary[risk.verdict.toLowerCase()]++;
      log("LONGTAIL_SIGNAL", { token: c.token, symbol: info?.symbol ?? null, verdict: risk.verdict, score: risk.score });
    } catch (e) { summary.errors.push("token:" + String(e?.message ?? e).slice(0, 80)); }
  }
  summary.errors = summary.errors.slice(0, 6);
  log("LONGTAIL_RUN", summary);
  return summary;
}
