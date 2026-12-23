import http from 'node:http';
import {
  CHAINS,
  DEFAULT_NYM_SOCKS5,
  DEFAULT_PORT,
  OUTBOUND_FLOW_INVENTORY,
} from './config.mjs';
import {
  MixnetBypassBlockedError,
  PolicyViolationError,
  assertAllowedRpcMethod,
  assertMixnetProxyUrl,
  createAuditTracker,
  privacyRequest,
} from './guard.mjs';

export function createVeilRouteServer({
  proxyUrl = DEFAULT_NYM_SOCKS5,
  defaultChain = 'bsc-mainnet',
  port = DEFAULT_PORT,
  host = '127.0.0.1',
} = {}) {
  // Validate fail-closed socks5h:// URL on startup.
  const validatedProxy = assertMixnetProxyUrl(proxyUrl);
  const audit = createAuditTracker();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${host}:${port}`);

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          service: 'VeilRoute',
          failClosed: true,
          dnsMode: 'remote (socks5h)',
          proxyUrl: validatedProxy,
          defaultChain,
          chains: Object.keys(CHAINS),
          ...audit.snapshot(),
        })
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/audit') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          inventory: OUTBOUND_FLOW_INVENTORY,
          ...audit.snapshot(),
        })
      );
      return;
    }

    if (req.method === 'POST' && (url.pathname === '/' || url.pathname.startsWith('/rpc/'))) {
      const chainKey = url.pathname.startsWith('/rpc/')
        ? url.pathname.slice('/rpc/'.length)
        : defaultChain;
      const chain = CHAINS[chainKey];
      if (!chain) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Unknown BNB chain "${chainKey}". Supported: ${Object.keys(CHAINS).join(', ')}` }));
        return;
      }

      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let rpcBody;
      try {
        rpcBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }));
        return;
      }

      const items = Array.isArray(rpcBody) ? rpcBody : [rpcBody];
      try {
        for (const item of items) {
          assertAllowedRpcMethod(item?.method);
        }
      } catch (err) {
        audit.record({
          chain: chainKey,
          method: items.map((i) => i?.method).join(','),
          transport: 'blocked-policy',
          ok: false,
          blocked: true,
          error: err.message,
        });
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpcBody?.id ?? null,
            error: { code: err.jsonRpcCode || -32600, message: err.message },
          })
        );
        return;
      }

      try {
        const upstream = await privacyRequest(chain.rpcUrl, {
          method: 'POST',
          body: rpcBody,
          proxyUrl: validatedProxy,
        });
        audit.record({
          chain: chainKey,
          method: items.map((i) => i.method).join(','),
          transport: upstream.transport,
          latencyMs: upstream.latencyMs,
          bytes: upstream.bytes,
          ok: upstream.status >= 200 && upstream.status < 300,
          blocked: false,
        });
        res.writeHead(upstream.status || 200, {
          'Content-Type': 'application/json',
          'X-VeilRoute-Transport': 'nym-mixnet',
          'X-VeilRoute-Latency-Ms': String(upstream.latencyMs),
        });
        res.end(upstream.text);
      } catch (err) {
        const isBypassBlocked = err instanceof MixnetBypassBlockedError;
        audit.record({
          chain: chainKey,
          method: items.map((i) => i.method).join(','),
          transport: 'blocked-fail-closed',
          ok: false,
          blocked: true,
          error: err.message,
        });
        res.writeHead(isBypassBlocked ? 503 : 500, {
          'Content-Type': 'application/json',
          'X-VeilRoute-Transport': 'blocked-fail-closed',
        });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpcBody?.id ?? null,
            error: {
              code: err.jsonRpcCode || -32099,
              message: err.message,
              data: {
                failClosed: true,
                clearnetFallbackAttempted: false,
                code: err.code || 'MIXNET_BYPASS_BLOCKED',
              },
            },
          })
        );
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found. Use POST /rpc/bsc-mainnet, GET /health, or GET /audit.' }));
  });

  return {
    server,
    audit,
    start() {
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          const addr = server.address();
          resolve({ host, port: addr.port, proxyUrl: validatedProxy });
        });
      });
    },
    stop() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}`) {
  const gw = createVeilRouteServer();
  gw.start().then(({ host, port, proxyUrl }) => {
    console.log(`VeilRoute BNB Chain Privacy RPC Gateway listening on http://${host}:${port}`);
    console.log(`Strict fail-closed Nym mixnet proxy: ${proxyUrl}`);
    console.log(`Endpoints: POST /rpc/bsc-mainnet | /rpc/bsc-testnet | /rpc/opbnb | GET /health | GET /audit`);
  });
}
