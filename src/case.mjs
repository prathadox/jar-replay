export const sample = Object.freeze({
  jar: "0xfee5fee50000062bd986e86502c5acdf989067a0",
  tx: "0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c",
  chainId: 1,
  block: 26377314n,
  releaseAt: "2026-11-09T12:24:11.000Z",
  defaultDeadline: "2026-11-09T18:00:00Z",
  assets: [
    "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    "0xdac17f958d2ee523a2206206994597c13d831ec7",
    "0x514910771af9ca656af840dff83e8264ecf986ca",
  ],
});
export function publicCase() {
  return { jar: sample.jar, tx: sample.tx, chainId: sample.chainId, defaultDeadline: sample.defaultDeadline };
}

// Archived onchain reads at block 26,377,314. USDC proceeds are the actual
// quoteExactInputSingle result from Uniswap's deployed V4 Quoter.
export const historical = {
  at: "2026-11-09T12:23:59.000Z",
  releaser: "0x4e5da24a82c6d14a54ff941750b75c711a3d68a3",
  treasury: "0x241b2e7aeec3b34858f37039fb755270e3505d6d",
  token: { address: "0xe343167631d89b6ffc58b88d6b7fb0228795491d", decimals: 6, symbol: "USDG" },
  threshold: 10_000_000_000n,
  feeBps: 0n,
  rows: [
    { address: "0xe343167631d89b6ffc58b88d6b7fb0228795491d", symbol: "USDG", amount: "17.612648", output: "17.612648", included: true },
    { address: sample.assets[0], symbol: "USDC", amount: "5779.534303", output: "5779.232261", included: true },
    { address: sample.assets[1], symbol: "USDT", amount: "2943.300174", output: null, included: false },
    { address: sample.assets[2], symbol: "LINK", amount: "6.475999492134346213", output: null, included: false },
    { address: "0x0000000000000000000000000000000000000000", symbol: "ETH", amount: "0.007668757067020889", output: null, included: false },
  ],
};
