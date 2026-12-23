export const CHAINS = {
  'bsc-mainnet': {
    id: 56,
    name: 'BNB Smart Chain Mainnet',
    rpcUrl: 'https://bsc-dataseed.binance.org',
    fallbackRpcUrl: 'https://bsc-dataseed1.defibit.io',
    explorer: 'https://bscscan.com',
    symbol: 'BNB',
  },
  'bsc-testnet': {
    id: 97,
    name: 'BNB Smart Chain Testnet',
    rpcUrl: 'https://data-seed-prebsc-1-s1.binance.org:8545',
    fallbackRpcUrl: 'https://bsc-testnet-rpc.publicnode.com',
    explorer: 'https://testnet.bscscan.com',
    symbol: 'tBNB',
  },
  opbnb: {
    id: 204,
    name: 'opBNB Mainnet',
    rpcUrl: 'https://opbnb-mainnet-rpc.bnbchain.org',
    fallbackRpcUrl: 'https://opbnb-rpc.publicnode.com',
    explorer: 'https://opbnbscan.com',
    symbol: 'BNB',
  },
};

export const BSC_CONTRACTS = {
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  PANCAKE_V2_ROUTER: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
  // Public Binance hot wallet used purely as a read-only balance/allowance benchmark address
  BENCHMARK_ADDRESS: '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3',
};

export const ALLOWED_RPC_METHODS = new Set([
  'eth_chainId',
  'net_version',
  'eth_blockNumber',
  'eth_getBalance',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getCode',
  'eth_getLogs',
  'eth_sendRawTransaction',
]);

export const ALLOWED_RPC_HOSTS = new Set([
  'bsc-dataseed.binance.org',
  'bsc-dataseed1.defibit.io',
  'bsc-dataseed1.ninicoin.io',
  'data-seed-prebsc-1-s1.binance.org',
  'bsc-testnet-rpc.publicnode.com',
  'bsc-rpc.publicnode.com',
  'opbnb-mainnet-rpc.bnbchain.org',
  'opbnb-rpc.publicnode.com',
]);

export const IP_ECHO_URL = 'https://api.ipify.org?format=json';

export const DEFAULT_NYM_SOCKS5 = process.env.NYM_SOCKS5_URL || 'socks5h://127.0.0.1:1080';
export const DEFAULT_PORT = Number(process.env.VEILROUTE_PORT || 8547);

/**
 * Complete inventory of every outbound network flow in VeilRoute.
 * Required by the Nym Track Routing Report rubric.
 */
export const OUTBOUND_FLOW_INVENTORY = [
  {
    flow: 'BNB Chain JSON-RPC reads (eth_chainId, eth_blockNumber, eth_getBalance, eth_call)',
    target: 'BNB Smart Chain / opBNB RPC endpoints',
    transport: 'mixnet',
    dnsResolution: 'remote (socks5h inside Nym exit gateway)',
    clearnetException: 'None (fail-closed: blocked if Nym SOCKS5 is unavailable)',
  },
  {
    flow: 'BNB Chain gas & tx preparation (eth_gasPrice, eth_estimateGas, eth_getTransactionCount)',
    target: 'BNB Smart Chain / opBNB RPC endpoints',
    transport: 'mixnet',
    dnsResolution: 'remote (socks5h inside Nym exit gateway)',
    clearnetException: 'None (fail-closed)',
  },
  {
    flow: 'Signed BNB Chain transaction broadcast (eth_sendRawTransaction)',
    target: 'BNB Smart Chain / opBNB RPC endpoints',
    transport: 'mixnet',
    dnsResolution: 'remote (socks5h inside Nym exit gateway)',
    clearnetException: 'None (fail-closed; wallet signing is 100% offline)',
  },
  {
    flow: 'Source IP echo verification (diagnostic report only)',
    target: 'https://api.ipify.org?format=json',
    transport: 'mixnet (plus explicit opt-in direct baseline during benchmark)',
    dnsResolution: 'remote (socks5h)',
    clearnetException: 'Direct call runs ONLY when running scripts/generate-routing-report.mjs to measure baseline IP for the required comparison.',
  },
  {
    flow: 'Local wallet / MetaMask / Foundry -> VeilRoute proxy listener',
    target: '127.0.0.1:8547 (loopback only)',
    transport: 'clearnet (loopback)',
    dnsResolution: 'none (IPv4 loopback literal)',
    clearnetException: 'Localhost IPC between user wallet and local VeilRoute proxy; never leaves the host NIC.',
  },
  {
    flow: 'VeilRoute -> local nym-socks5-client listener',
    target: '127.0.0.1:1080 (loopback only)',
    transport: 'clearnet (loopback)',
    dnsResolution: 'none (IPv4 loopback literal)',
    clearnetException: 'Localhost IPC into the Nym SOCKS5 client, which immediately wraps traffic in Sphinx packets.',
  },
];
