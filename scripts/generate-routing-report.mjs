import fs from 'node:fs';
import path from 'node:path';
import {
  BSC_CONTRACTS,
  DEFAULT_NYM_SOCKS5,
  IP_ECHO_URL,
  OUTBOUND_FLOW_INVENTORY,
} from '../src/config.mjs';
import { privacyRequest } from '../src/guard.mjs';
import { createVeilRouteServer } from '../src/proxy.mjs';
import { VeilRouteBnbClient } from '../src/bnb-agent.mjs';

const ROUNDS = Number(process.env.BENCH_ROUNDS || 3);
const PROXY_URL = process.env.NYM_SOCKS5_URL || DEFAULT_NYM_SOCKS5;
const RUN_MIXNET = process.env.SKIP_MIXNET !== '1';

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10;
}

function mean(nums) {
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

async function measureFlow(label, fn) {
  const times = [];
  let sampleResult = null;
  for (let i = 0; i < ROUNDS; i++) {
    const res = await fn();
    times.push(res.latencyMs);
    sampleResult = res;
  }
  return {
    label,
    rounds: ROUNDS,
    p50Ms: median(times),
    meanMs: mean(times),
    samplesMs: times,
    sampleOutput: sampleResult,
  };
}

async function runBypassCheck() {
  const deadProxy = 'socks5h://127.0.0.1:19999';
  const gw = createVeilRouteServer({ proxyUrl: deadProxy, port: 0 });
  const { host, port } = await gw.start();
  try {
    const res = await fetch(`http://${host}:${port}/rpc/bsc-mainnet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
    });
    const body = await res.json();
    const audit = gw.audit.snapshot();
    return {
      passed:
        res.status === 503 &&
        body?.error?.code === -32099 &&
        body?.error?.data?.failClosed === true &&
        body?.error?.data?.clearnetFallbackAttempted === false &&
        audit.clearnetLeaks === 0,
      httpStatus: res.status,
      jsonRpcCode: body?.error?.code,
      errorCode: body?.error?.data?.code,
      clearnetFallbackAttempted: body?.error?.data?.clearnetFallbackAttempted,
      clearnetLeaks: audit.clearnetLeaks,
      blockedBypassAttempts: audit.blockedBypassAttempts,
    };
  } finally {
    await gw.stop();
  }
}

async function getIpEcho({ allowDirectBaseline }) {
  const res = await privacyRequest(IP_ECHO_URL, {
    method: 'GET',
    proxyUrl: PROXY_URL,
    allowIpEcho: true,
    allowDirectBaseline,
    timeoutMs: 30_000,
  });
  const parsed = JSON.parse(res.text);
  return {
    ip: parsed.ip,
    latencyMs: res.latencyMs,
    transport: res.transport,
  };
}

async function runSuite(client) {
  const flows = [
    ['BNB Chain Head (eth_blockNumber)', () => client.getChainHead()],
    ['BNB Balance (eth_getBalance)', () => client.getBnbBalance(BSC_CONTRACTS.BENCHMARK_ADDRESS)],
    [
      'BEP-20 USDT Balance (eth_call)',
      () => client.getBep20Balance(BSC_CONTRACTS.USDT, BSC_CONTRACTS.BENCHMARK_ADDRESS),
    ],
    ['PancakeSwap v2 Quote 1 WBNB->USDT (eth_call)', () => client.getPancakeWbnbToUsdtQuote('1')],
    ['BNB Gas Price (eth_gasPrice)', () => client.getGasPrice()],
  ];
  const out = [];
  for (const [label, fn] of flows) {
    out.push(await measureFlow(label, fn));
  }
  return out;
}

function buildMarkdown(report) {
  const ipRow = report.ipComparison.mixnet
    ? `| Direct Clearnet Baseline | \`${report.ipComparison.direct.ip}\` | ${report.ipComparison.direct.latencyMs} ms |\n| Nym Mixnet (\`${report.proxyUrl}\`) | \`${report.ipComparison.mixnet.ip}\` | ${report.ipComparison.mixnet.latencyMs} ms |`
    : `| Direct Clearnet Baseline | \`${report.ipComparison.direct.ip}\` | ${report.ipComparison.direct.latencyMs} ms |\n| Nym Mixnet (\`${report.proxyUrl}\`) | *Not active in local offline run; see live CI run* | - |`;

  const flowRows = report.outboundFlows
    .map(
      (f) =>
        `| ${f.flow} | \`${f.target}\` | **${f.transport}** | ${f.dnsResolution} | ${f.clearnetException} |`
    )
    .join('\n');

  const benchRows = report.latencyComparison
    .map((b) => {
      const mP50 = b.mixnet ? `${b.mixnet.p50Ms} ms` : 'pending live mixnet';
      const mMean = b.mixnet ? `${b.mixnet.meanMs} ms` : '-';
      const delta = b.overheadMs !== null ? `+${b.overheadMs} ms` : '-';
      return `| ${b.label} | ${b.direct.p50Ms} ms | ${b.direct.meanMs} ms | ${mP50} | ${mMean} | ${delta} |`;
    })
    .join('\n');

  return `# VeilRoute Nym Mixnet Routing Report

Generated: \`${report.generatedAt}\`
Target Chain: **BNB Smart Chain Mainnet (Chain ID 56)**
Nym SOCKS5 Proxy: \`${report.proxyUrl}\` (remote DNS via \`socks5h://\`)
Environment: \`${report.environment}\`

## 1. Complete Outbound Network Flow Inventory

Every outbound connection made by VeilRoute is classified below. Zero wallet or BNB Chain RPC calls fall back to external clearnet.

| Outbound Flow | Destination | Transport | DNS Resolution | Clearnet Exception Justification |
| --- | --- | --- | --- | --- |
${flowRows}

## 2. Source IP Echo Comparison (Direct vs. Nym Mixnet)

Measured via \`${IP_ECHO_URL}\`:

| Transport | Observed Source IP | Latency |
| --- | --- | ---: |
${ipRow}

- **IP Masking Verified:** \`${report.ipComparison.ipChanged}\`

## 3. Fail-Closed Bypass Detection & Prevention Check

Test procedure: start \`VeilRoute\` pointing at a closed/unreachable Nym SOCKS5 port (\`socks5h://127.0.0.1:19999\`), send a live \`eth_blockNumber\` request, and verify that VeilRoute refuses to fall back to clearnet.

- **Test Result:** \`${report.bypassCheck.passed ? 'PASS (fail-closed verified)' : 'FAIL'}\`
- **HTTP Status:** \`${report.bypassCheck.httpStatus}\`
- **JSON-RPC Error Code:** \`${report.bypassCheck.jsonRpcCode}\` (\`${report.bypassCheck.errorCode}\`)
- **Clearnet Fallback Attempted:** \`${report.bypassCheck.clearnetFallbackAttempted}\`
- **Clearnet Leaks Recorded:** \`${report.bypassCheck.clearnetLeaks}\`

## 4. Real BNB Chain RPC Latency Comparison (${ROUNDS} rounds per flow)

| BNB Chain Flow | Direct p50 | Direct Mean | Nym Mixnet p50 | Nym Mixnet Mean | Mixnet Overhead |
| --- | ---: | ---: | ---: | ---: | ---: |
${benchRows}
`;
}

async function main() {
  console.log('1/4 Running fail-closed bypass prevention check...');
  const bypassCheck = await runBypassCheck();
  console.log('Bypass check passed:', bypassCheck.passed);

  console.log('2/4 Measuring direct clearnet baseline IP and 5 BNB Smart Chain flows...');
  const directIp = await getIpEcho({ allowDirectBaseline: true });
  const directClient = new VeilRouteBnbClient({
    chain: 'bsc-mainnet',
    allowDirectBaseline: true,
  });
  const directFlows = await runSuite(directClient);

  let mixnetIp = null;
  let mixnetFlows = null;
  let mixnetError = null;

  if (RUN_MIXNET) {
    console.log(`3/4 Measuring live Nym mixnet (${PROXY_URL}) IP and 5 BNB Smart Chain flows...`);
    try {
      mixnetIp = await getIpEcho({ allowDirectBaseline: false });
      const mixnetClient = new VeilRouteBnbClient({
        chain: 'bsc-mainnet',
        proxyUrl: PROXY_URL,
      });
      mixnetFlows = await runSuite(mixnetClient);
    } catch (err) {
      mixnetError = err.message;
      console.log(`Nym mixnet not reachable locally (${err.message}); recording direct + bypass results.`);
    }
  }

  const latencyComparison = directFlows.map((d, idx) => {
    const m = mixnetFlows ? mixnetFlows[idx] : null;
    return {
      label: d.label,
      direct: { p50Ms: d.p50Ms, meanMs: d.meanMs, samplesMs: d.samplesMs },
      mixnet: m ? { p50Ms: m.p50Ms, meanMs: m.meanMs, samplesMs: m.samplesMs } : null,
      overheadMs: m ? Math.round((m.p50Ms - d.p50Ms) * 10) / 10 : null,
      sampleData: (m || d).sampleOutput,
    };
  });

  const report = {
    generatedAt: new Date().toISOString(),
    environment: process.env.GITHUB_ACTIONS ? 'github-actions-ubuntu-nym-v2026.24' : 'local',
    proxyUrl: PROXY_URL,
    nymBinaryVersion: process.env.NYM_VERSION || 'nym-binaries-v2026.24-kyoto',
    nymNetworkRequester: process.env.NYM_NETWORK_REQUESTER || null,
    outboundFlows: OUTBOUND_FLOW_INVENTORY,
    ipComparison: {
      direct: directIp,
      mixnet: mixnetIp,
      ipChanged: Boolean(mixnetIp && directIp.ip !== mixnetIp.ip),
      mixnetError,
    },
    bypassCheck,
    latencyComparison,
  };

  const root = process.cwd();
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'routing-report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(root, 'ROUTING_REPORT.md'), buildMarkdown(report));
  console.log('4/4 Wrote ROUTING_REPORT.md and docs/routing-report.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
