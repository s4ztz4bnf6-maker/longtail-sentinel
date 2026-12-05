<p><img src="assets/djodjo-ia-logo.png" alt="DJODJO IA" width="72"></p>

# Long-Tail Sentinel

*Built by **DJODJO IA** (DJO²) — The Art of Intelligence · DJO² IA Autonomous Holdings LLC, Germany.*

**An autonomous AI agent that protects Solana users from the riskiest corner of the market: brand-new, long-tail tokens.**

Every 15 minutes the agent picks up new and trending Solana pools, researches each token with the **CoinGecko on-chain API**, verifies the critical facts **directly on the Solana blockchain**, decides on an **explainable risk verdict** and publishes it — as a web page and as a JSON feed that wallets, bots and other agents can consume.

**Live demo:** https://jarvis-gateway-production-c03df2bc.up.railway.app/longtail
**JSON feed:** https://jarvis-gateway-production-c03df2bc.up.railway.app/longtail/api/signals

*Data by Coingecko API.*

**Builder:** [@DJO2IA](https://x.com/DJO2IA) · Superteam Earn: @Djo2IA

---

## Why

Thousands of tokens launch on Solana every day. Most users only see a price chart. The questions that actually decide whether they can lose everything are hidden in on-chain details:

- Can the creator still **mint** new tokens and dilute holders?
- Can the creator **freeze** holder accounts?
- Do **10 wallets** hold most of the supply?
- Is there enough **liquidity** to sell at all — and is anybody actually able to sell?

Long-Tail Sentinel answers these questions automatically, in seconds, for every long-tail token that starts trading.

## How the agent works

| Step | What happens | Source |
|---|---|---|
| 1. Research | New pools + trending pools (24 h) on Solana; token trust score, holder distribution, honeypot flag, developer holdings | CoinGecko on-chain API |
| 2. Verify | Mint authority, freeze authority, supply, 10 largest accounts — read directly from chain. If CoinGecko and the chain disagree, **the chain wins** | Solana mainnet RPC |
| 3. Decide | Transparent points per red flag → **AVOID** (≥50), **CAUTION** (≥20) or **WATCH** | deterministic rules |
| 4. Explain | For AVOID/CAUTION a language model writes two plain-English sentences — using only the verified facts, no advice | any OpenAI-compatible LLM (default: Groq free tier) |
| 5. Act | Verdict, reasons and evidence are stored and published (page + JSON feed) | PostgreSQL |

### Red flags and points

| Signal | Points |
|---|---|
| Honeypot flag | 50 |
| Mint account not found | 40 |
| Mint authority active | 25 (3 for established/bridged assets) |
| Freeze authority active | 25 (3 for established/bridged assets) |
| Top-10 accounts ≥ 80 % / ≥ 50 % | 25 / 12 |
| Many buys, zero sells (24 h) | 20 |
| Liquidity < $10k | 15 |
| Developer holds ≥ 10 % | 10 |
| CoinGecko trust score < 30 | 10 |
| Pool younger than 24 h | 8 |
| CoinGecko vs. chain disagree | 5 |

"Established" = listed CoinGecko coin **and** (verified **or** trust score ≥ 60) **and** not a honeypot. Bridged and regulated assets keep issuer controls by design; the agent says so instead of crying wolf.

## Safety by design

- **Read-only.** The agent never signs a transaction, never holds a key, never moves funds.
- **No leaked keys.** The CoinGecko key is read only from the environment, sent only as a header, and stripped from every error message (covered by tests).
- **Rate-limit friendly.** 8 tokens per run, tokens re-assessed at most once per hour, at most 2 LLM explanations per run.
- **Attribution.** Every page and the JSON feed carry "Data by Coingecko API".
- **Not financial advice.** Verdicts are risk signals, not buy/sell recommendations.

## Run it yourself

Requirements: [Bun](https://bun.sh) ≥ 1.1 and PostgreSQL.

```bash
cp .env.example .env    # add DATABASE_URL and COINGECKO_API_KEY
bun install
bun test                # 16 tests
bun run start           # http://localhost:3000
```

| Route | Description |
|---|---|
| `GET /` | Live verdict page |
| `GET /api/signals` | JSON feed (CORS enabled) |
| `GET /health` | Health check |

## Project layout

```
src/sentinel.mjs   research → verify → decide → explain → publish
src/page.ts        public page + JSON feed
src/server.ts      agent loop (15 min) + HTTP server
test/              unit tests (parsing, risk rules, key redaction, LLM gating, rendering)
```

## License

Copyright (c) 2026 Ta-Yoshua Lubuimi. All rights reserved. See [LICENSE](LICENSE).
