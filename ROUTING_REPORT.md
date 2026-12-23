# VeilRoute Nym Mixnet Routing Report

Generated: `2026-12-23T17:38:57.250Z`
Target Chain: **BNB Smart Chain Mainnet (Chain ID 56)**
Nym SOCKS5 Proxy: `socks5h://127.0.0.1:1080` (remote DNS via `socks5h://`)
Environment: `local`

## 1. Complete Outbound Network Flow Inventory

Every outbound connection made by VeilRoute is classified below. Zero wallet or BNB Chain RPC calls fall back to external clearnet.

| Outbound Flow | Destination | Transport | DNS Resolution | Clearnet Exception Justification |
| --- | --- | --- | --- | --- |
| BNB Chain JSON-RPC reads (eth_chainId, eth_blockNumber, eth_getBalance, eth_call) | `BNB Smart Chain / opBNB RPC endpoints` | **mixnet** | remote (socks5h inside Nym exit gateway) | None (fail-closed: blocked if Nym SOCKS5 is unavailable) |
| BNB Chain gas & tx preparation (eth_gasPrice, eth_estimateGas, eth_getTransactionCount) | `BNB Smart Chain / opBNB RPC endpoints` | **mixnet** | remote (socks5h inside Nym exit gateway) | None (fail-closed) |
| Signed BNB Chain transaction broadcast (eth_sendRawTransaction) | `BNB Smart Chain / opBNB RPC endpoints` | **mixnet** | remote (socks5h inside Nym exit gateway) | None (fail-closed; wallet signing is 100% offline) |
| Source IP echo verification (diagnostic report only) | `https://api.ipify.org?format=json` | **mixnet (plus explicit opt-in direct baseline during benchmark)** | remote (socks5h) | Direct call runs ONLY when running scripts/generate-routing-report.mjs to measure baseline IP for the required comparison. |
| Local wallet / MetaMask / Foundry -> VeilRoute proxy listener | `127.0.0.1:8547 (loopback only)` | **clearnet (loopback)** | none (IPv4 loopback literal) | Localhost IPC between user wallet and local VeilRoute proxy; never leaves the host NIC. |
| VeilRoute -> local nym-socks5-client listener | `127.0.0.1:1080 (loopback only)` | **clearnet (loopback)** | none (IPv4 loopback literal) | Localhost IPC into the Nym SOCKS5 client, which immediately wraps traffic in Sphinx packets. |

## 2. Source IP Echo Comparison (Direct vs. Nym Mixnet)

Measured via `https://api.ipify.org?format=json`:

| Transport | Observed Source IP | Latency |
| --- | --- | ---: |
| Direct Clearnet Baseline | `193.225.34.35` | 294.9 ms |
| Nym Mixnet (`socks5h://127.0.0.1:1080`) | *Not active in local offline run; see live CI run* | - |

- **IP Masking Verified:** `false`

## 3. Fail-Closed Bypass Detection & Prevention Check

Test procedure: start `VeilRoute` pointing at a closed/unreachable Nym SOCKS5 port (`socks5h://127.0.0.1:19999`), send a live `eth_blockNumber` request, and verify that VeilRoute refuses to fall back to clearnet.

- **Test Result:** `PASS (fail-closed verified)`
- **HTTP Status:** `503`
- **JSON-RPC Error Code:** `-32099` (`MIXNET_BYPASS_BLOCKED`)
- **Clearnet Fallback Attempted:** `false`
- **Clearnet Leaks Recorded:** `0`

## 4. Real BNB Chain RPC Latency Comparison (3 rounds per flow)

| BNB Chain Flow | Direct p50 | Direct Mean | Nym Mixnet p50 | Nym Mixnet Mean | Mixnet Overhead |
| --- | ---: | ---: | ---: | ---: | ---: |
| BNB Chain Head (eth_blockNumber) | 105.7 ms | 198.3 ms | pending live mixnet | - | - |
| BNB Balance (eth_getBalance) | 93.8 ms | 100.3 ms | pending live mixnet | - | - |
| BEP-20 USDT Balance (eth_call) | 46.7 ms | 64.9 ms | pending live mixnet | - | - |
| PancakeSwap v2 Quote 1 WBNB->USDT (eth_call) | 57.7 ms | 66.3 ms | pending live mixnet | - | - |
| BNB Gas Price (eth_gasPrice) | 97.8 ms | 102.4 ms | pending live mixnet | - | - |
