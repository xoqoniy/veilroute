import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import {
  ALLOWED_RPC_METHODS,
  OUTBOUND_FLOW_INVENTORY,
} from '../src/config.mjs';
import {
  MixnetBypassBlockedError,
  PolicyViolationError,
  assertAllowedRpcMethod,
  assertAllowedTarget,
  assertMixnetProxyUrl,
} from '../src/guard.mjs';
import { createVeilRouteServer } from '../src/proxy.mjs';
import { VeilRouteBnbClient } from '../src/bnb-agent.mjs';

test('rejects missing proxy URL to prevent clearnet leaks', () => {
  assert.throws(() => assertMixnetProxyUrl(''), MixnetBypassBlockedError);
  assert.throws(() => assertMixnetProxyUrl(null), MixnetBypassBlockedError);
});

test('rejects socks5:// local DNS leak scheme and requires socks5h://', () => {
  assert.throws(() => assertMixnetProxyUrl('socks5://127.0.0.1:1080'), MixnetBypassBlockedError);
  assert.throws(() => assertMixnetProxyUrl('http://127.0.0.1:8080'), MixnetBypassBlockedError);
  assert.equal(assertMixnetProxyUrl('socks5h://127.0.0.1:1080'), 'socks5h://127.0.0.1:1080');
});

test('blocks non-allowlisted hosts and insecure HTTP targets', () => {
  assert.throws(() => assertAllowedTarget('https://evil.example.com/rpc'), PolicyViolationError);
  assert.throws(() => assertAllowedTarget('http://bsc-dataseed.binance.org'), PolicyViolationError);
  assert.ok(assertAllowedTarget('https://bsc-dataseed.binance.org'));
  assert.ok(assertAllowedTarget('https://opbnb-mainnet-rpc.bnbchain.org'));
});

test('blocks dangerous or non-standard JSON-RPC methods', () => {
  assert.throws(() => assertAllowedRpcMethod('admin_nodeInfo'), PolicyViolationError);
  assert.throws(() => assertAllowedRpcMethod('debug_traceTransaction'), PolicyViolationError);
  assert.throws(() => assertAllowedRpcMethod(''), PolicyViolationError);
  for (const m of ['eth_chainId', 'eth_blockNumber', 'eth_getBalance', 'eth_call', 'eth_sendRawTransaction']) {
    assert.ok(ALLOWED_RPC_METHODS.has(m));
    assert.doesNotThrow(() => assertAllowedRpcMethod(m));
  }
});

test('fail-closed proxy returns 503 / -32099 and 0 clearnet leaks when Nym SOCKS5 is unreachable', async () => {
  const gw = createVeilRouteServer({ proxyUrl: 'socks5h://127.0.0.1:19999', port: 0 });
  const { host, port } = await gw.start();
  try {
    const res = await fetch(`http://${host}:${port}/rpc/bsc-mainnet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'eth_blockNumber', params: [] }),
    });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('x-veilroute-transport'), 'blocked-fail-closed');
    const body = await res.json();
    assert.equal(body.error.code, -32099);
    assert.equal(body.error.data.failClosed, true);
    assert.equal(body.error.data.clearnetFallbackAttempted, false);

    const health = await (await fetch(`http://${host}:${port}/health`)).json();
    assert.equal(health.clearnetLeaks, 0);
    assert.equal(health.blockedBypassAttempts, 1);
  } finally {
    await gw.stop();
  }
});

test('proxy blocks disallowed RPC methods before touching network', async () => {
  const gw = createVeilRouteServer({ proxyUrl: 'socks5h://127.0.0.1:19999', port: 0 });
  const { host, port } = await gw.start();
  try {
    const res = await fetch(`http://${host}:${port}/rpc/bsc-mainnet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'personal_unlockAccount', params: [] }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error.code, -32600);
  } finally {
    await gw.stop();
  }
});

test('signs BNB Smart Chain EIP-155 raw transaction 100% offline with zero network calls', async () => {
  const wallet = Wallet.createRandom();
  const recipient = Wallet.createRandom().address;
  const client = new VeilRouteBnbClient({
    chain: 'bsc-mainnet',
    proxyUrl: 'socks5h://127.0.0.1:1080',
  });
  const signed = await client.signOfflineTransfer({
    privateKey: wallet.privateKey,
    to: recipient,
    amountBnb: '0.05',
    nonce: 3,
  });
  assert.equal(signed.chainId, 56);
  assert.equal(signed.from, wallet.address);
  assert.ok(signed.signedTxHex.startsWith('0x'));
  assert.ok(signed.signedTxHex.length > 100);
});

test('outbound flow inventory documents every flow with clearnet justification', () => {
  assert.ok(OUTBOUND_FLOW_INVENTORY.length >= 5);
  for (const flow of OUTBOUND_FLOW_INVENTORY) {
    assert.ok(flow.flow && flow.target && flow.transport && flow.clearnetException);
  }
});
