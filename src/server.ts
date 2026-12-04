// SPDX-License-Identifier: LicenseRef-DJO2-Proprietary
// Copyright (c) 2026 Ta-Yoshua Lubuimi. All rights reserved.
//
// Long-Tail Sentinel – standalone runner: the agent loop (every 15 min) + the public page and JSON feed.
import postgres from "postgres";
import { runSentinel, RUN_INTERVAL_MS } from "./sentinel.mjs";
import { loadSignals, renderLongtailPage, signalsJson, PAGE_HEADERS } from "./page";

const env = process.env;
if (!env.DATABASE_URL) { console.error("DATABASE_URL is required"); process.exit(1); }
const sql = postgres(env.DATABASE_URL, { max: 5, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} });

async function tick() {
  try { await runSentinel(sql, env); } catch (e) { console.error("LONGTAIL_RUN_FAILED", e instanceof Error ? e.message : String(e)); }
}
await tick();
setInterval(tick, RUN_INTERVAL_MS + 5_000);

Bun.serve({
  port: Number(env.PORT || 3000),
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (req.method !== "GET") return new Response("method not allowed", { status: 405 });
    if (pathname === "/" || pathname === "/longtail") return new Response(renderLongtailPage(await loadSignals(sql)), { headers: PAGE_HEADERS });
    if (pathname === "/api/signals") return Response.json(signalsJson(await loadSignals(sql)), { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=60" } });
    if (pathname === "/health") return Response.json({ ok: true });
    return new Response("not found", { status: 404 });
  },
});
console.log("Long-Tail Sentinel listening on", env.PORT || 3000);
