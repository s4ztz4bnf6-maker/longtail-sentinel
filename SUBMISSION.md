# Superteam Earn submission – Long Tail Hackathon (Track: AI Agents)

**Project name:** Long-Tail Sentinel

**One-liner:** An autonomous AI agent that researches every new long-tail Solana token with CoinGecko data, verifies the critical facts on-chain and publishes an explainable AVOID / CAUTION / WATCH verdict, every 15 minutes, without touching funds.

**Live demo:** https://jarvis-gateway-production-c03df2bc.up.railway.app/longtail
**JSON feed for wallets, bots & agents:** https://jarvis-gateway-production-c03df2bc.up.railway.app/longtail/api/signals
**Code:** https://github.com/s4ztz4bnf6-maker/longtail-sentinel

---

## Problem
Thousands of tokens launch on Solana every day. Ordinary users see a chart, but the facts that decide whether they can lose everything are buried on-chain: can the creator still mint or freeze, do ten wallets own the supply, can anyone actually sell? Checking that by hand takes minutes per token, and nobody does it for the long tail.

## Solution
Long-Tail Sentinel is an agent that does this work continuously:

1. **Research:** pulls new and trending Solana pools and token details (trust score, holder distribution, honeypot flag, developer holdings) from the CoinGecko on-chain API.
2. **Verify:** reads mint authority, freeze authority, supply and the 10 largest accounts directly from Solana. If CoinGecko and the chain disagree, the chain wins.
3. **Decide:** scores transparent red flags into AVOID (≥50), CAUTION (≥20) or WATCH. Established and bridged assets are not punished for issuer controls they are expected to have.
4. **Explain:** for risky tokens an LLM writes two plain-English sentences from the verified facts only, with no advice and no invented data.
5. **Act:** publishes every verdict with its reasons and evidence on a public page and a CORS-enabled JSON feed that other wallets, bots and agents can plug into.

## Why it fits the AI Agents track
The agent runs on its own schedule, researches live CoinGecko data, cross-checks it against a second independent source (the blockchain), makes a decision and acts by publishing machine-readable signals. No human is in the loop.

## Tech
Bun + TypeScript/JavaScript · CoinGecko on-chain API (new pools, trending pools, token info) · Solana mainnet RPC (`getAccountInfo`, `getTokenLargestAccounts`) · PostgreSQL · OpenAI-compatible LLM (Groq free tier) · 16 unit tests (parsing, risk rules, key redaction, LLM gating, page rendering).

## Safety
Read-only (never signs, holds keys or moves funds). The CoinGecko key comes from the environment only and is stripped from all errors (tested). Rate-limit friendly. "Data by Coingecko API" appears on every page and in the feed. Not financial advice.

## What's next
Telegram/Discord alerts for AVOID verdicts, a wallet plug-in that warns before a swap, and historical back-testing of verdicts against later rug pulls.
