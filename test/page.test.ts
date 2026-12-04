// SPDX-License-Identifier: LicenseRef-DJO2-Proprietary
// Copyright (c) 2026 Ta-Yoshua Lubuimi. All rights reserved.
import { test, expect } from "bun:test";
import { renderLongtailPage, signalsJson, loadSignals, ATTRIBUTION } from "../src/page";

const sig = (over: any = {}) => ({ token: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", symbol: "CAT", name: "Cat <script>", verdict: "AVOID", score: 72,
  reasons: [{ code: "mint_authority_active", points: 25, text: "Mint authority still active" }], summary: "s", market: { liquidityUsd: 5000, volume24h: 90000 },
  onchain: { mintAuthority: "A", freezeAuthority: null, top10AccountsPct: 91 }, created_at: new Date().toISOString(), ...over });

test("Seite: Attribution, Urteil, Escaping, Solscan-Link", () => {
  const html = renderLongtailPage([sig(), sig({ token: "x", symbol: null, verdict: "WATCH", reasons: [], onchain: null })] as any);
  expect(html).toContain(ATTRIBUTION);
  expect(html).toContain("AVOID");
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("https://solscan.io/token/7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
  expect(html).toContain("mint active");
  expect(html).toContain("No red flags");
});
test("Leerzustand", () => { expect(renderLongtailPage([])).toContain("warming up"); });
test("JSON-Feed", () => {
  const j = signalsJson([sig()] as any);
  expect(j.attribution).toBe(ATTRIBUTION); expect(j.signals[0].riskScore).toBe(72); expect(j.signals[0].onchain.top10AccountsPct).toBe(91);
});
test("Tabelle fehlt → leere Liste statt Fehler", async () => {
  expect(await loadSignals(async () => { throw new Error("relation does not exist"); })).toEqual([]);
});

import { explainText } from "../src/page";
test("Erklärtext ohne Präfix/Attribution", () => {
  expect(explainText("AVOID (72/100): Mint authority is active. Data by Coingecko API.")).toBe("Mint authority is active.");
  expect(renderLongtailPage([sig({ summary: "CAUTION (30/100): Check <b>liquidity</b>. Data by Coingecko API." })] as any)).toContain("Check &lt;b&gt;liquidity&lt;/b&gt;.");
});

import { normalizeSignal } from "../src/page";
test("JSON als Text (auch doppelt kodiert) wird repariert", () => {
  const raw = sig({ reasons: JSON.stringify(JSON.stringify([{ code: "x", points: 5, text: "t" }])), market: JSON.stringify({ liquidityUsd: 7 }), onchain: "null" });
  const n = normalizeSignal(raw);
  expect(n.reasons[0].code).toBe("x"); expect(n.market.liquidityUsd).toBe(7); expect(n.onchain).toBe(null);
  expect(renderLongtailPage([n])).toContain("AVOID");
});

test("Deterministische Zusammenfassung erzeugt keinen doppelten Erklärkasten", () => {
  expect(explainText("WATCH: ANSEM (The Black Bull) – risk 12/100. Top 10 accounts hold 59%. Data by Coingecko API.")).toBe("");
});
