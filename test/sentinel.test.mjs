// SPDX-License-Identifier: LicenseRef-DJO2-Proprietary
// Copyright (c) 2026 Ta-Yoshua Lubuimi. All rights reserved.
import { test } from "bun:test";
import assert from "node:assert/strict";
import { parsePools, mergeCandidates, parseTokenInfo, assessRisk, summarize, redact, runSentinel, resetSentinel, ATTRIBUTION } from "../src/sentinel.mjs";

const MINT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const pool = (base, quote, over = {}) => ({
  attributes: { address: "P" + base.slice(0, 4), name: "X / SOL", base_token_price_usd: "0.01", reserve_in_usd: "5000", volume_usd: { h24: "90000" },
    price_change_percentage: { h24: "12.5" }, transactions: { h24: { buys: 40, sells: 0 } }, pool_created_at: new Date(Date.now() - 3600e3).toISOString(), ...over },
  relationships: { base_token: { data: { id: "solana_" + base } }, quote_token: { data: { id: "solana_" + quote } }, dex: { data: { id: "raydium" } } },
});
const SOL = "So11111111111111111111111111111111111111112";

test("Pools: Basis-Token, Blue-Chips übersprungen, Tausch bei SOL-Basis", () => {
  const r = parsePools({ data: [pool(MINT, SOL), pool(SOL, MINT), pool(SOL, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")] }, "new");
  assert.equal(r.length, 2); assert.ok(r.every(x => x.token === MINT));
  assert.equal(r[0].liquidityUsd, 5000); assert.equal(r[0].change24h, 12.5);
  assert.equal(mergeCandidates([r, parsePools({ data: [pool(MINT, SOL)] }, "trending")]).length, 1);
});
test("Token-Info", () => {
  const i = parseTokenInfo({ data: { attributes: { name: "Cat", symbol: "CAT", gt_score: 22.5, holders: { count: 120, distribution_percentage: { top_10: "71.2" } }, mint_authority: "no", freeze_authority: "no", is_honeypot: "unknown" } } });
  assert.equal(i.top10Pct, 71.2); assert.equal(i.isHoneypot, "unknown"); assert.equal(parseTokenInfo({}), null);
});
test("Risiko: Mint-/Freeze-Recht + kein Verkauf → AVOID, sauberer Token → WATCH", () => {
  const [c] = parsePools({ data: [pool(MINT, SOL)] }, "new");
  const bad = assessRisk(c, { gtScore: 20, top10Pct: 90, isHoneypot: "unknown", mintAuthority: "yes" }, { found: true, mintAuthority: "A", freezeAuthority: "F", top10AccountsPct: 92 });
  assert.equal(bad.verdict, "AVOID");
  assert.ok(bad.reasons.some(r => r.code === "no_sells"));
  const good = assessRisk({ ...c, liquidityUsd: 500000, buys24h: 100, sells24h: 90, poolCreatedAt: "2025-01-01T00:00:00Z" },
    { gtScore: 80, top10Pct: 20, isHoneypot: false, mintAuthority: "no" }, { found: true, mintAuthority: null, freezeAuthority: null, top10AccountsPct: 25 });
  assert.equal(good.verdict, "WATCH"); assert.equal(good.score, 0);
  assert.match(summarize(c, { symbol: "CAT", name: "Cat" }, bad), new RegExp(ATTRIBUTION));
});
test("Schlüssel wird aus Fehlermeldungen entfernt", () => {
  assert.equal(redact("fail CG-secretkey123 x", "CG-secretkey123"), "fail [redacted] x");
  assert.match(redact("u?x_cg_pro_api_key=abc&y=1"), /\[redacted\]/);
});

test("Lauf: holt Daten, prüft on-chain, speichert Urteil, Schlüssel nie geloggt", async () => {
  resetSentinel();
  const KEY = "CG-test-key-should-not-leak";
  const inserted = [];
  const sql = async (s, ...v) => { const q = s.join("?"); if (q.startsWith("SELECT 1")) return []; if (q.includes("INSERT INTO longtail_signals")) inserted.push(v); return []; };
  const seenHeaders = [];
  const fetchImpl = async (url, init = {}) => {
    if (url.startsWith("https://pro-api.coingecko.com")) {
      seenHeaders.push(init.headers["x-cg-pro-api-key"]);
      const body = url.includes("/info") ? { data: { attributes: { name: "Cat", symbol: "CAT", gt_score: 25, holders: { count: 50, distribution_percentage: { top_10: "88" } }, mint_authority: "yes", freeze_authority: "no", is_honeypot: false } } }
        : { data: [pool(MINT, SOL)] };
      return { ok: true, json: async () => body };
    }
    const { method } = JSON.parse(init.body);
    const result = method === "getAccountInfo"
      ? { value: { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", data: { parsed: { info: { mintAuthority: "Auth111", freezeAuthority: null, supply: "1000000000", decimals: 6 } } } } }
      : { value: [{ uiAmount: 900 }] };
    return { ok: true, json: async () => ({ result }) };
  };
  const logs = [];
  const r = await runSentinel(sql, { COINGECKO_API_KEY: KEY }, { fetchImpl, now: Date.now(), log: (e, d) => logs.push(e + JSON.stringify(d)) });
  assert.equal(r.assessed, 1); assert.equal(r.avoid, 1);
  assert.equal(inserted.length, 1); assert.equal(inserted[0][3], "AVOID");
  assert.ok(seenHeaders.every(h => h === KEY));
  assert.ok(!logs.join("").includes(KEY));
  assert.equal((await runSentinel(sql, { COINGECKO_API_KEY: KEY }, { fetchImpl, now: Date.now() + 1000, log: () => {} })).skipped, "interval");
});
test("Lauf ohne Schlüssel / 401 wird gemeldet", async () => {
  resetSentinel();
  assert.equal((await runSentinel(async () => [], {}, { log: () => {} })).skipped, "key_missing");
  const r = await runSentinel(async () => [], { COINGECKO_API_KEY: "k" }, { fetchImpl: async () => ({ ok: false, status: 401 }), log: () => {} });
  assert.equal(r.api, "unauthorized"); assert.equal(r.candidates, 0);
});

import { isEstablished, makeExplainer, explanationPrompt } from "../src/sentinel.mjs";

test("Etablierte/gebrückte Assets: Emittenten-Rechte kaum gewertet, unbekannte Token voll", () => {
  const c = { token: "T", liquidityUsd: 2e6, buys24h: 100, sells24h: 100, poolCreatedAt: "2024-01-01T00:00:00Z" };
  const chain = { found: true, mintAuthority: "Bridge", freezeAuthority: "Issuer", top10AccountsPct: 30 };
  const zec = assessRisk(c, { coingeckoCoinId: "zcash", gtScore: 85, isHoneypot: false, mintAuthority: "yes" }, chain);
  assert.equal(zec.verdict, "WATCH"); assert.ok(zec.reasons.some(r => r.code === "mint_authority_issuer"));
  const anon = assessRisk(c, { coingeckoCoinId: null, gtScore: 85, isHoneypot: false, mintAuthority: "yes" }, chain);
  assert.equal(anon.verdict, "AVOID");
  assert.equal(isEstablished({ coingeckoCoinId: "x", gtScore: 90, isHoneypot: true }), false);
});

test("KI-Erklärung: nur mit LLM-Schlüssel, nur AVOID/CAUTION, höchstens 2 pro Lauf", async () => {
  assert.equal(await makeExplainer({}), null);
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls++; assert.match(url, /api\.groq\.com/);
    const body = JSON.parse(init.body); assert.equal(body.messages[0].role, "system");
    return { ok: true, json: async () => ({ choices: [{ message: { content: "<think>x</think>Mint authority is still active, so new tokens could be created. Check whether the team has revoked it." } }] }) };
  };
  const ex = await makeExplainer({ GROQ_API_KEY: "g" }, fetchImpl);
  const ctx = v => ({ candidate: { token: "T" }, info: null, chain: null, risk: { verdict: v, score: 60, reasons: [] } });
  assert.equal(await ex(ctx("WATCH")), null);
  const t = await ex(ctx("AVOID"));
  assert.match(t, /^AVOID \(60\/100\): Mint authority/); assert.ok(!t.includes("think"));
  await ex(ctx("CAUTION")); assert.equal(await ex(ctx("AVOID")), null);
  assert.equal(calls, 2);
});

test("Rotation: bereits bewertete Token überspringen, bis zu 8 neue pro Lauf", async () => {
  resetSentinel();
  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const mints = Array.from({ length: 14 }, (_, i) => (B58[i] + "x".repeat(43)).replace(/x/g, "A"));
  const done = new Set(mints.slice(0, 6));
  const inserted = [];
  const sql = async (s, ...v) => { const q = s.join("?"); if (q.startsWith("SELECT 1")) return done.has(v[0]) ? [1] : []; if (q.includes("INSERT INTO longtail_signals")) inserted.push(v[0]); return []; };
  const fetchImpl = async (url, init = {}) => {
    if (url.includes("coingecko")) {
      if (url.includes("/info")) return { ok: true, json: async () => ({ data: { attributes: { symbol: "T" } } }) };
      return { ok: true, json: async () => ({ data: mints.map((m, i) => pool(m, SOL, { volume_usd: { h24: String(1e6 - i) } })) }) };
    }
    return { ok: true, json: async () => ({ result: { value: null } }) };
  };
  const r = await runSentinel(sql, { COINGECKO_API_KEY: "k" }, { fetchImpl, log: () => {} });
  assert.equal(r.skippedRecent, 6); assert.equal(r.assessed, 8);
  assert.deepEqual(inserted, mints.slice(6, 14));
});
