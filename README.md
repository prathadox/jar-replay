# Jar Replay

Jar Replay helps a protocol treasury convert mixed-token fees into its chosen payout asset. The operator links a Uniswap Token Jar, sets a minimum payout and deadline, checks whether buyers can clear the jar, and reconciles the eventual receipt.

## Run locally

Use Node 22 or newer.

```sh
npm ci
npm run dev
```

Open the landing page at http://localhost:4178. **Launch app** opens `/dashboard`. Use **Try a historical payout** to replay Ethereum block **26,377,314**, then verify the [observed release at block 26,377,315](https://eth.blockscout.com/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c) in **Receipts**. The example preloads a user mandate and a list of assets from the release. The default example uses reproducible balances and an exact-input V4 quote recorded from that block. Receipt verification reads Ethereum again. The recommendation is a block-specific estimate. The actual payout has its own receipt.

For a new jar, choose a network, enter the deployed address, and select **Link jar**. Jar Replay reads the payout token and treasury from the active releaser. Connecting a browser wallet through RainbowKit shows whether its address matches the releaser owner or config setter. Linking and receipt history are stored for the current browser. RainbowKit supports injected wallets in this build.

## Data and agent decisions

- [The contract reader](src/contracts.mjs) resolves the current releaser, reads the ERC-20 payout token and its precision, and pins balances and quotes to a single block. Discover ERC-20s through the configured chain's Blockscout or supply up to 12 token addresses. Native balances are checked separately.
- [Uniswap quotes](src/contracts.mjs) use direct V3 quotes on Ethereum, Base, Arbitrum and OP Mainnet, plus the verified V4 USDC/USDG pool for the historical Ethereum example. Sepolia uses the official Uniswap V2 Router02. Missing liquidity stays visible in Assets. Select an ERC-20 to read its incoming and outgoing transfer logs. A quote covers the selected paths at the selected block.
- [Asset icons](src/asset-icon.mjs) are matched to a chain and contract address using Trust Wallet Assets and Blockscout token metadata. A token without a supported raster icon shows its initials.
- [The policy](src/live.mjs) compares the quoted subtotal against the payout floor, the deadline, the user-entered cost reserve and the onchain protocol fee. A proposed threshold is for human review. The prototype compares one real snapshot with the deadline.
- [The Bedrock prompt](src/bedrock.mjs) asks the model to choose a real unpriced balance for further research. The AI review opens that asset’s transfer history for the snapshot. The Analyst quote panel displays an exact onchain quote, the request hash, the signer and the signature. The server checks the selection against measured inventory. The model cannot set a threshold, create a recipient or approve a transaction.
- [Receipt verification](src/receipt.mjs) reads the releaser configuration at the receipt block, matches a release event to the exact ERC-20 transfer, then compares amount and time with the mandate. Receipt checks cover standard fee-free-on-transfer payout assets and isolate one release per transaction.

## Contract handoff for Kshitij

1. Deploy or link a Token Jar and ExchangeReleaser on Ethereum Sepolia (chain ID `11155111`). The jar's `releaser()` and the releaser's `TOKEN_JAR()` must point to each other. Use the [Solidity interfaces](interfaces/IJarReplayExternal.sol) and [JavaScript reads](src/contracts.mjs) as the integration contract.
2. Set the ERC-20 payout token, treasury recipient and release threshold. Seed the jar with tokens that have liquidity on Sepolia Uniswap V2 so the app can quote them.
3. Send the jar address, releaser address, payout token address, treasury address, and one successful release transaction hash on Sepolia. Include the contract PR or explorer links. If the deployment uses a custom interface or event, include the ABI and an example receipt.

To verify the handoff, open **Setup**, select **Ethereum Sepolia testnet**, and link the jar. Run an analysis in **Payout desk** and verify the release in **Receipts**. The contract operator executes the release through the contract workflow. The app reads the deployed terms and reconciles the result.

## Credentials and sponsor integrations

[Environment example](.env.example) lists the server-side settings. The AWS SDK uses the existing credential chain. The default Bedrock model is `us.amazon.nova-micro-v1:0` in `us-east-1`. Use `BEDROCK_MODEL_ID` to select another model that supports forced tool selection in Converse, or an empty value for the rule-only path. For older Ethereum snapshots, configure a reliable archive RPC via `ETHEREUM_ARCHIVE_RPC_URL`.

### Signed analyst quotes

The historical demo requests a signed preview automatically. In live mode, use **Get signed preview**. The analyst reads the selected ERC-20 balance and payout token at the analysis block and quotes a direct route or one via USDC on Ethereum. The preview uses an in-memory signing key. The UI shows the exact signed amount, route, signer, request hash and signature. This preview has no ENS identity and requires no payment.

The separate analyst service publishes `GET /health`. Before a Hedera payee is configured, it exposes `GET /preview` with the same evidence request parameters as `GET /offer`. Configuring a payee switches the service to paid testnet offers.

1. Set `ANALYST_SIGNING_KEY`, `ANALYST_PUBLIC_ORIGIN` and `ANALYST_HEDERA_PAYEE` as shown in [.env.example](.env.example). Run `npm run analyst`. Reverse-proxy the loopback service at port 4180 behind that HTTPS origin. The service exposes `GET /offer` and the payment-protected `GET /report/:id`.
2. Set `jar-replay.providers` on the Sepolia ENS roster to a comma-separated list of analyst names. Each name needs three text records. Set `agent-endpoint[jar-replay]` to the HTTPS origin, `jar-replay.signer` to the EVM address printed on analyst startup, and `jar-replay.hederaPayee` to the analyst’s Hedera testnet account.
3. Start the buyer with `ENS_ROSTER_NAME`, `ANALYST_ORIGINS`, and the credentials for a separate funded Hedera testnet buyer account. Enter a research cap in the dashboard. Approving the signed offer requests an x402 testnet challenge and sends the exact signed payment to the analyst.
4. The buyer verifies the report signature against the ENS signer. It checks the exact payer, payee and amount on the Hedera testnet Mirror Node before showing paid evidence and its transaction link. Keep the local buyer and analyst purchase ledgers on persistent storage so a restart retains settlement locks.

[Trelp landing source](https://github.com/pieakshat/Trelp/blob/HEAD/apps/web/app/page.tsx) · [ENS text records](https://docs.ens.domains/web/records/) · [Hedera testnet facilitator](https://blocky402.com/docs/api-reference/)

[Uniswap feedback template](FEEDBACK.md) · [ETHGlobal submission rules](https://ethglobal.com/events/agenticmarkets/info/details) · [Prize rules](https://ethglobal.com/events/agenticmarkets/prizes)

## Checks

```sh
npm test
```

The interface adapts the team's Trelp dashboard patterns and uses AIRIS's Hanken Grotesk typography. ChatGPT assisted with design and implementation. The logo was generated with OpenAI ImageGen.
