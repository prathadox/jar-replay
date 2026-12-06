# Uniswap developer feedback

Jar Replay helps a treasury size a Token Jar release and verify what the treasury received by its deadline. We integrated Ethereum mainnet Token Jar reads, the v4 Quoter, and Sepolia v2 Router02.

## Publish a release verification example

We verified the Ethereum mainnet jar `0xfee5fee50000062bd986e86502c5acdf989067a0` and its 10,000 USDG payout in block 26,377,315. We read `jar.releaser()` and `releaser.TOKEN_JAR()` and matched the releaser's `Released` event to the payout token's preceding `Transfer` into the treasury. The event's `recipient` is the basket recipient, while `resourceRecipient` is the treasury. In our product those are two distinct roles. A receipt-verification example with the event ABI, token transfer, and a real transaction would make it easier to build accounting and reconciliation tools. [Payout transaction](https://eth.blockscout.com/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c) · [Jar Replay verifier](src/receipt.mjs) · [Releaser docs](https://developers.uniswap.org/docs/protocols/tjar/concepts/releasers)

## Document how to build a block-pinned basket quote

At block 26,377,314, we used the v4 Quoter with the initialized USDC/USDG pool key, including its hook and dynamic-fee flag. The jar's 5,779.534303 USDC quoted to 5,779.232261 USDG. Adding the jar's existing USDG gave 5,796.844909 USDG of observed value. Our initial evidence still lacked routes for USDT, LINK, and ETH. The next block's 10,000 USDG actual payout illustrates why we show unpriced balances next to the quoted subtotal. A block-pinned route discovery example that starts with a token pair, resolves the v4 pool key, and reports unsupported or reverting routes alongside valid quotes would help teams reproduce historical estimates. [Saved block and balances](src/case.mjs) · [Quoter and pool key](src/contracts.mjs)

## Add a Sepolia Token Jar starter

The deployment directory lists Sepolia v2 Factory and Router02. The TJAR deployment directory has no Sepolia entry. We deployed a compatible test fixture on Ethereum Sepolia. The official `Router02.getAmountsOut` quoted 1,000 demo JRA to 9,066.108938 demo JUSD and the receipt verifier confirmed a 1,000 JUSD payment to a separate treasury account. A supported TJAR deployment or a pinned testnet starter with mintable tokens, liquidity setup, and a `release` transaction would let teams exercise both protocols before using production funds. [v2 deployments](https://developers.uniswap.org/docs/protocols/v2/deployments) · [TJAR deployments](https://developers.uniswap.org/docs/protocols/tjar/deployments) · [Sepolia payout](https://eth-sepolia.blockscout.com/tx/0x37721036883e6fa55719bd7355ab5fd8cbe15ce7392445056207f1d0ca02b5b8)

This report accompanies the [Uniswap Developer Feedback Form](https://developers.uniswap.org/hackathon-feedback).
