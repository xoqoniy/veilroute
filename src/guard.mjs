import http from 'node:http';
import https from 'node:https';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { ALLOWED_RPC_HOSTS, ALLOWED_RPC_METHODS, IP_ECHO_URL } from './config.mjs';

export class MixnetBypassBlockedError extends Error {
  constructor(message, cause = null) {
    super(message);
    this.name = 'MixnetBypassBlockedError';
    this.code = 'MIXNET_BYPASS_BLOCKED';
    this.jsonRpcCode = -32099;
    this.cause = cause;
  }
}

export class PolicyViolationError extends Error {
  constructor(message, code = 'POLICY_VIOLATION') {
    super(message);
    this.name = 'PolicyViolationError';
    this.code = code;
    this.jsonRpcCode = -32600;
  }
}

/**
 * Enforces socks5h:// so DNS resolution happens remotely inside the Nym exit gateway,
 * preventing local ISP DNS leaks.
 */
export function assertMixnetProxyUrl(proxyUrl) {
  if (!proxyUrl || typeof proxyUrl !== 'string') {
    throw new MixnetBypassBlockedError(
      'No Nym SOCKS5 proxy URL configured. Fail-closed policy blocks direct clearnet requests.'
    );
  }
  let parsed;
  try {
    parsed = new URL(proxyUrl);
  } catch {
    throw new MixnetBypassBlockedError(`Invalid Nym SOCKS5 URL: ${proxyUrl}`);
  }
  if (parsed.protocol !== 'socks5h:') {
    throw new MixnetBypassBlockedError(
      `Insecure proxy scheme "${parsed.protocol}". VeilRoute requires "socks5h://" so DNS resolves remotely inside the Nym exit gateway.`
    );
  }
  if (!parsed.port) {
    throw new MixnetBypassBlockedError('Nym SOCKS5 URL must include an explicit port (e.g. socks5h://127.0.0.1:1080).');
  }
  return parsed.toString();
}

export function assertAllowedTarget(targetUrl, { allowIpEcho = false } = {}) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new PolicyViolationError(`Invalid target URL: ${targetUrl}`, 'INVALID_TARGET');
  }
  if (parsed.protocol !== 'https:') {
    throw new PolicyViolationError(`Only HTTPS RPC targets are permitted (got ${parsed.protocol}).`, 'INSECURE_TARGET');
  }
  if (allowIpEcho && targetUrl === IP_ECHO_URL) {
    return parsed;
  }
  if (!ALLOWED_RPC_HOSTS.has(parsed.hostname)) {
    throw new PolicyViolationError(
      `Target host "${parsed.hostname}" is not in the BNB Chain RPC allowlist.`,
      'HOST_NOT_ALLOWED'
    );
  }
  return parsed;
}

export function assertAllowedRpcMethod(method) {
  if (!method || typeof method !== 'string' || !ALLOWED_RPC_METHODS.has(method)) {
    throw new PolicyViolationError(
      `JSON-RPC method "${String(method)}" is not permitted by VeilRoute policy.`,
      'METHOD_NOT_ALLOWED'
    );
  }
}

/**
 * Performs an HTTPS request strictly through the Nym socks5h:// proxy (fail-closed).
 * Direct clearnet fallback is intentionally impossible unless allowDirectBaseline=true
 * is passed explicitly by the benchmark harness.
 */
export function privacyRequest(
  targetUrl,
  {
    method = 'POST',
    body = null,
    proxyUrl,
    timeoutMs = 25_000,
    allowIpEcho = false,
    allowDirectBaseline = false,
  }
) {
  const parsed = assertAllowedTarget(targetUrl, { allowIpEcho });

  let agent = null;
  if (!allowDirectBaseline) {
    const safeProxy = assertMixnetProxyUrl(proxyUrl);
    agent = new SocksProxyAgent(safeProxy, { timeout: timeoutMs });
  }

  const payload = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
  // Strip identifying browser/wallet headers so RPC providers receive minimal metadata.
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'VeilRoute/1.0',
  };
  if (payload !== null) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(payload);
  }

  const startedAt = performance.now();

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
        agent: agent || undefined,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10;
          resolve({
            status: res.statusCode || 0,
            text,
            latencyMs,
            bytes: Buffer.byteLength(text),
            transport: allowDirectBaseline ? 'clearnet-baseline' : 'nym-mixnet',
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });

    req.on('error', (err) => {
      if (!allowDirectBaseline) {
        reject(
          new MixnetBypassBlockedError(
            `Nym mixnet SOCKS5 tunnel failed (${err.message}). Clearnet fallback blocked by fail-closed guard.`,
            err
          )
        );
      } else {
        reject(err);
      }
    });

    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });
}

export function createAuditTracker() {
  const events = [];
  let mixnetRequests = 0;
  let blockedBypassAttempts = 0;
  let clearnetLeaks = 0;

  return {
    record(entry) {
      const item = { timestamp: new Date().toISOString(), ...entry };
      events.unshift(item);
      if (events.length > 100) events.pop();
      if (entry.transport === 'nym-mixnet' && entry.ok) mixnetRequests += 1;
      if (entry.blocked) blockedBypassAttempts += 1;
      if (entry.transport === 'clearnet-leak') clearnetLeaks += 1;
    },
    snapshot() {
      return {
        mixnetRequests,
        blockedBypassAttempts,
        clearnetLeaks,
        recentEvents: events.slice(0, 25),
      };
    },
  };
}
