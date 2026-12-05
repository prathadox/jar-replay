# Jar Replay

Jar Replay helps a protocol treasury convert mixed-token fees into its chosen payout asset. The operator links a Uniswap Token Jar, sets a minimum payout and deadline, checks whether buyers can clear the jar, and reconciles the eventual receipt.

## Run locally

Use Node 22 or newer.

```sh
npm ci
npm run dev
```

Open http://localhost:4178. Use **Explore historical example** to replay Ethereum block **26,377,314**, then verify the [observed release at block 26,377,315](https://eth.blockscout.com/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c) in **Receipts**. The example preloads a user mandate and a list of assets from the release. The default example uses reproducible balances and an exact-input V4 quote recorded from that block. Receipt verification reads Ethereum again. The recommendation is a block-specific estimate. The actual payout has its own receipt.

For a new jar, choose a network, enter the deployed address, and select **Link jar**. Jar Replay reads the payout token and treasury from the active releaser. Connecting an EIP-1193 wallet shows whether its address matches the releaser owner or config setter. Linking and receipt history are stored for the current browser.

## Data and agent decisions

- [The contract reader](src/contracts.mjs) resolves the current releaser, reads the ERC-20 payout token and its precision, and pins balances and quotes to a single block. Discover ERC-20s through the configured chain's Blockscout or supply up to 12 token addresses. Native balances are checked separately.
- [Uniswap quotes](src/contracts.mjs) use direct V3 quotes on Ethereum, Base, Arbitrum and OP Mainnet, plus the verified V4 USDC/USDG pool for the historical Ethereum example. Sepolia uses the official Uniswap V2 Router02. Missing liquidity stays visible in Assets. Select an ERC-20 to read its incoming and outgoing transfer logs. A quote covers the selected paths at the selected block.
- [The policy](src/live.mjs) compares the quoted subtotal against the payout floor, the deadline, the user-entered cost reserve and the onchain protocol fee. A proposed threshold is for human review. The prototype compares one real snapshot with the deadline.
- [The Bedrock prompt](src/bedrock.mjs) asks the model to choose a real unpriced balance for further research. The server checks the selection against measured inventory. The model cannot set a threshold, create a recipient or approve a transaction.
- [Receipt verification](src/receipt.mjs) reads the releaser configuration at the receipt block, matches a release event to the exact ERC-20 transfer, then compares amount and time with the mandate. Receipt checks cover standard fee-free-on-transfer payout assets and isolate one release per transaction.

## Contract handoff for Kshitij

[Solidity interfaces](interfaces/IJarReplayExternal.sol) and [JavaScript reads](src/contracts.mjs) define the boundary. Provide the testnet, deployed jar address, expected releaser, ERC-20 resource and authorized treasury recipient. Seed the jar with actual ERC-20s that have a liquid route on Sepolia V2, and provide a successful testnet release hash. Custom releases need an adapter for their term reads and receipt event. The contract owner applies changes through their own contract workflow. The app reads and reconciles the result.

## Credentials and sponsor integrations

[Environment example](.env.example) lists the server-side settings. The AWS SDK uses the existing credential chain. The default Bedrock model is `us.amazon.nova-micro-v1:0` in `us-east-1`. Use `BEDROCK_MODEL_ID` to select another Converse-compatible model, or an empty value for the rule-only path. For older Ethereum snapshots, configure a reliable archive RPC via `ETHEREUM_ARCHIVE_RPC_URL`.

[ENS and testnet payments](src/research.mjs) are an optional buyer integration. Configure the trusted Sepolia roster name, approved HTTPS origins and a test-only Hedera signer. The roster publishes `jar-replay.providers`. Each analyst name publishes `agent-endpoint[jar-replay]`, `jar-replay.signer`, and `jar-replay.hederaPayee`. A provider serves `GET offer` with the requested asset, token and pinned block, and `GET report/:id` with an exact testnet x402 challenge. The exported `offerMessage` and `reportMessage` functions define the signed formats. The app checks the offer and requests explicit approval before paying. Signed reports are displayed as separate evidence. A live roster, analyst service, and independently verified Hedera settlement are needed for the sponsor demo.

[Uniswap feedback template](FEEDBACK.md) · [ETHGlobal submission rules](https://ethglobal.com/events/agenticmarkets/info/details) · [Prize rules](https://ethglobal.com/events/agenticmarkets/prizes)

## Checks

```sh
npm test
```

The interface adapts the team's Trelp dashboard patterns and uses AIRIS's Hanken Grotesk typography. ChatGPT assisted with design and implementation. The logo was generated with OpenAI ImageGen.
