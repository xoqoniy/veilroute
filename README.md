# VeilRoute

[![VeilRoute CI](https://github.com/xoqoniy/veilroute/actions/workflows/ci.yml/badge.svg)](https://github.com/xoqoniy/veilroute/actions/workflows/ci.yml)
[![Live Nym Mixnet Benchmark](https://github.com/xoqoniy/veilroute/actions/workflows/nym-live-benchmark.yml/badge.svg)](https://github.com/xoqoniy/veilroute/actions/workflows/nym-live-benchmark.yml)

Fail-closed Nym mixnet privacy RPC gateway and wallet/agent SDK for **BNB Smart Chain** (Mainnet 56, Testnet 97) and **opBNB** (204).

- **Live Public App (GitHub Pages):** https://xoqoniy.github.io/veilroute/
- **Demo Video (1m 44s live walkthrough):** https://youtu.be/tCCaQ_pzKhw
- **Verified Nym Routing Report:** [ROUTING_REPORT.md](./ROUTING_REPORT.md)

## What it solves

Standard BNB Chain wallets, Foundry scripts, and AI agents connect directly to public JSON-RPC providers, exposing the user's real IP address, local ISP DNS queries, and request timing on every `eth_getBalance`, `eth_call`, and `eth_sendRawTransaction`.

VeilRoute sits locally between any BNB Chain wallet/agent and the **Nym mixnet** (`nym-socks5-client`):

1. **100% network-flow coverage:** Routes all BNB Chain JSON-RPC reads, gas checks, PancakeSwap quotes, and signed transaction broadcasts through Nym's Sphinx-encrypted mixnet.
2. **Remote DNS only (`socks5h://`):** Rejects plain `socks5://` proxy URLs at startup so RPC hostnames never leak to local ISP DNS resolvers.
3. **Fail-closed bypass prevention:** If `nym-socks5-client` disconnects or is unreachable, VeilRoute immediately returns HTTP `503` / JSON-RPC `-32099` (`MIXNET_BYPASS_BLOCKED`) with **0 clearnet fallback attempts**.
4. **Metadata stripping & RPC allowlist:** Strips identifying headers (`Origin`, `Referer`, `Cookie`) and blocks dangerous or non-allowlisted RPC targets and methods (`admin_*`, `debug_*`, `personal_*`).
5. **Offline EIP-155 signing:** `VeilRouteBnbClient` signs BNB Chain transactions 100% offline with zero network calls during signing.

## How to run

Requires Node.js 22+ and `nym-socks5-client` (v2026.24+).

### 1. Run automated unit & fail-closed security tests

```sh
npm install
npm test
```

All 8 tests pass, verifying fail-closed outage blocking, `socks5h://` remote DNS enforcement, SSRF/host allowlist blocking, disallowed RPC method blocking, and offline BNB Chain EIP-155 signing.

### 2. Start the Nym mixnet client + VeilRoute gateway

```sh
# Start Nym SOCKS5 client on 127.0.0.1:1080
nym-socks5-client init --id veilroute --provider <NYM_NETWORK_REQUESTER_ADDRESS>
nym-socks5-client run --id veilroute

# Start VeilRoute fail-closed gateway on http://127.0.0.1:8547
npm start
```

Point MetaMask, Foundry (`cast`), or any `ethers` client to:
- `http://127.0.0.1:8547/rpc/bsc-mainnet` (Chain ID `56`)
- `http://127.0.0.1:8547/rpc/bsc-testnet` (Chain ID `97`)
- `http://127.0.0.1:8547/rpc/opbnb` (Chain ID `204`)

### 3. Reproduce the Nym Routing Report

```sh
npm run report
```

Generates `ROUTING_REPORT.md` and `docs/routing-report.json` with:
- Complete outbound flow inventory (mixnet vs. loopback-only clearnet)
- Direct vs. Nym mixnet source IP echo comparison (`api.ipify.org`)
- Fail-closed bypass prevention check (closed port `127.0.0.1:19999` -> HTTP `503`, `0` clearnet leaks)
- 5 real BNB Smart Chain Mainnet RPC latency comparisons (direct vs. Nym mixnet)

## Repository layout

- `src/config.mjs` - BNB Smart Chain / opBNB endpoints, contract addresses, and complete outbound flow inventory
- `src/guard.mjs` - Fail-closed `socks5h://` guard, host/method allowlist, header stripper, and audit tracker
- `src/proxy.mjs` - Local BNB Chain JSON-RPC HTTP privacy proxy (`127.0.0.1:8547`)
- `src/bnb-agent.mjs` - Drop-in BNB Chain wallet & AI agent SDK (`VeilRouteBnbClient`)
- `scripts/generate-routing-report.mjs` - Reproducible IP echo, bypass check, and 5-flow BNB latency benchmark runner
- `test/veilroute.test.mjs` - 8 automated unit & fail-closed security tests
- `ROUTING_REPORT.md` - Latest verified Nym mixnet routing report
- `docs/` - Live GitHub Pages web app (`index.html`, `routing-report.json`)
- `.github/workflows/nym-live-benchmark.yml` - Automated Ubuntu GitHub Actions workflow running the official `nym-socks5-client` binary against live Nym Mainnet
