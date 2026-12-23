import { BSC_CONTRACTS, DEFAULT_NYM_SOCKS5 } from '../src/config.mjs';
import { VeilRouteBnbClient } from '../src/bnb-agent.mjs';

async function main() {
  const client = new VeilRouteBnbClient({
    chain: 'bsc-mainnet',
    proxyUrl: DEFAULT_NYM_SOCKS5,
  });
  console.log(`Querying BNB Smart Chain Mainnet strictly via ${DEFAULT_NYM_SOCKS5}...`);
  const head = await client.getChainHead();
  const quote = await client.getPancakeWbnbToUsdtQuote('1');
  const usdt = await client.getBep20Balance(BSC_CONTRACTS.USDT, BSC_CONTRACTS.BENCHMARK_ADDRESS);
  console.log({ head, quote, usdt });
}

main().catch((err) => {
  console.error('VeilRoute blocked request (fail-closed):', err.message);
  process.exit(1);
});
