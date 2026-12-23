import { Contract, Interface, Wallet, formatEther, formatUnits, parseEther } from 'ethers';
import { BSC_CONTRACTS, CHAINS } from './config.mjs';
import { privacyRequest } from './guard.mjs';

const ERC20_IFACE = new Interface([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address owner) view returns (uint256)',
]);

const PANCAKE_ROUTER_IFACE = new Interface([
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
]);

/**
 * Privacy-preserving BNB Chain client for wallets and AI agents.
 * All RPC traffic routes strictly through the Nym mixnet (socks5h://) with fail-closed leak protection.
 */
export class VeilRouteBnbClient {
  constructor({ chain = 'bsc-mainnet', proxyUrl, allowDirectBaseline = false } = {}) {
    if (!CHAINS[chain]) {
      throw new Error(`Unsupported chain "${chain}". Choose from: ${Object.keys(CHAINS).join(', ')}`);
    }
    this.chainKey = chain;
    this.chain = CHAINS[chain];
    this.proxyUrl = proxyUrl;
    this.allowDirectBaseline = allowDirectBaseline;
    this._id = 1;
  }

  async rpcCall(method, params = []) {
    const res = await privacyRequest(this.chain.rpcUrl, {
      method: 'POST',
      body: { jsonrpc: '2.0', id: this._id++, method, params },
      proxyUrl: this.proxyUrl,
      allowDirectBaseline: this.allowDirectBaseline,
    });
    const parsed = JSON.parse(res.text);
    if (parsed.error) {
      throw new Error(`RPC error (${method}): ${parsed.error.message || JSON.stringify(parsed.error)}`);
    }
    return {
      result: parsed.result,
      latencyMs: res.latencyMs,
      bytes: res.bytes,
      transport: res.transport,
    };
  }

  async getChainHead() {
    const [chainIdRes, blockRes] = await Promise.all([
      this.rpcCall('eth_chainId'),
      this.rpcCall('eth_blockNumber'),
    ]);
    return {
      chainId: Number(BigInt(chainIdRes.result)),
      blockNumber: Number(BigInt(blockRes.result)),
      latencyMs: Math.max(chainIdRes.latencyMs, blockRes.latencyMs),
      transport: blockRes.transport,
    };
  }

  async getBnbBalance(address) {
    const res = await this.rpcCall('eth_getBalance', [address, 'latest']);
    return {
      address,
      balanceWei: BigInt(res.result).toString(),
      balanceBnb: Number(formatEther(BigInt(res.result))).toFixed(4),
      latencyMs: res.latencyMs,
      transport: res.transport,
    };
  }

  async getBep20Balance(tokenAddress, holderAddress) {
    const data = ERC20_IFACE.encodeFunctionData('balanceOf', [holderAddress]);
    const res = await this.rpcCall('eth_call', [{ to: tokenAddress, data }, 'latest']);
    const [raw] = ERC20_IFACE.decodeFunctionResult('balanceOf', res.result);
    return {
      tokenAddress,
      holderAddress,
      raw: raw.toString(),
      formatted: Number(formatUnits(raw, 18)).toFixed(2),
      latencyMs: res.latencyMs,
      transport: res.transport,
    };
  }

  async getPancakeWbnbToUsdtQuote(bnbAmount = '1') {
    const amountIn = parseEther(bnbAmount);
    const data = PANCAKE_ROUTER_IFACE.encodeFunctionData('getAmountsOut', [
      amountIn,
      [BSC_CONTRACTS.WBNB, BSC_CONTRACTS.USDT],
    ]);
    const res = await this.rpcCall('eth_call', [
      { to: BSC_CONTRACTS.PANCAKE_V2_ROUTER, data },
      'latest',
    ]);
    const [amounts] = PANCAKE_ROUTER_IFACE.decodeFunctionResult('getAmountsOut', res.result);
    return {
      bnbIn: bnbAmount,
      usdtOut: Number(formatUnits(amounts[1], 18)).toFixed(2),
      latencyMs: res.latencyMs,
      transport: res.transport,
    };
  }

  async getGasPrice() {
    const res = await this.rpcCall('eth_gasPrice');
    const gwei = Number(formatUnits(BigInt(res.result), 'gwei')).toFixed(3);
    return {
      gasPriceGwei: gwei,
      latencyMs: res.latencyMs,
      transport: res.transport,
    };
  }

  /**
   * Signs a BNB Chain transaction 100% offline (zero network traffic during signing).
   * The returned signedTxHex can then be broadcast via eth_sendRawTransaction over Nym mixnet.
   */
  async signOfflineTransfer({ privateKey, to, amountBnb, nonce = 0, gasPriceWei = 1_000_000_000n }) {
    const wallet = new Wallet(privateKey);
    const signedTxHex = await wallet.signTransaction({
      chainId: this.chain.id,
      to,
      value: parseEther(String(amountBnb)),
      nonce,
      gasLimit: 21_000n,
      gasPrice: BigInt(gasPriceWei),
      type: 0,
    });
    return {
      from: wallet.address,
      to,
      chainId: this.chain.id,
      signedTxHex,
    };
  }
}
