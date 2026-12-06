# Jar Replay

**Set a fee-jar release price with evidence. Verify what the treasury actually received.**

Protocol treasuries collect fees in many tokens. Before a release, the operator needs to know how much a buyer can pay in the treasury's chosen token. After the release, the operator needs to prove that the payout met the minimum and arrived on time.

Jar Replay recommends a release threshold from the routes available at a specific block. The operator sets the minimum payout and deadline. When the payout happens, the operator can check the transfer against those terms using its transaction hash.

When a missing price could affect the decision, the agent can shop for a signed quote before the operator commits to a threshold.

## Try it on a real payout

Use Node.js 22 or newer.

```sh
npm ci
npm run dev
```

1. Open [Jar Replay](http://localhost:4178/) and select **Try a historical payout**.
2. In **Payout desk**, inspect the estimate and the assets that still need a quote. The replay uses recorded Ethereum balances and a Uniswap v4 quote from block **26,377,314**.
3. In **Receipts**, select **Verify payout**. Jar Replay reads the transaction from Ethereum and checks the transfer against the minimum and deadline.
4. In **Price replay**, compare two asking prices at recorded checkpoints before the release. The model displays partial route coverage, estimated quote gas, and the separate observed payout.

The routes in the replay quote about **5,797 USDG**. The treasury received **10,000 USDG** in the next block. USDT, LINK, and ETH still needed prices at the snapshot. Those balances are visible in **Assets**. [Ethereum payout transaction](https://eth.blockscout.com/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c)

For a live jar, open **Setup** and choose the network. Enter the contract address and select **Link jar**. Jar Replay reads the payout token, treasury, and release threshold from the contract. Connect a wallet through RainbowKit to check the operator role.

## What the agent does

1. **Calculate what the jar supports.** The server compares the quoted inventory with the minimum, deadline, cost reserve, and protocol fee. It recommends keeping the threshold, reviewing it, or holding the release. [Decision rules](src/live.mjs)
2. **Decide what is worth investigating.** DeepSeek V3.2 on Amazon Bedrock can select one unpriced asset for a second quote. The server validates the selection against the actual inventory. When the current threshold is supported or the deadline has passed, the agent skips research. [Agent prompt and validation](src/bedrock.mjs)
3. **Buy a signed answer within a budget.** In paid mode, the buyer compares offers from up to three analysts and selects the cheapest valid offer within the cap. The operator approves the price before the buyer pays. The dashboard shows the quoted amount, route, request hash, and signature alongside the original estimate. The operator executes any treasury release through the contract workflow. [Buyer](src/research.mjs) · [Analyst endpoint](analyst-server.mjs)

## Sponsor integrations

| Sponsor | What Jar Replay uses it for | Demo status |
| --- | --- | --- |
| **Uniswap Foundation · Build with Uniswap** | Reads Token Jar and ExchangeReleaser terms. Quotes fee assets in the contract's payout token. Uses v4 for the historical example, v3 for supported mainnets, and v2 Router02 on Sepolia. [Contract reader](src/contracts.mjs) · [Receipt verifier](src/receipt.mjs) | The live Sepolia jar quoted 9,066.108938 JUSD and verified a 1,000 JUSD treasury release. [Sepolia payout](https://eth-sepolia.blockscout.com/tx/0x37721036883e6fa55719bd7355ab5fd8cbe15ce7392445056207f1d0ca02b5b8) · [Developer feedback](FEEDBACK.md) |
| **ENS** | A Sepolia roster points the buyer to analysts. Each analyst's text records publish its endpoint, signing address, and Hedera payee. The buyer uses that signing address to verify both the offer and report. [ENS lookup](src/research.mjs) | `jar-replay-agent.eth` is registered on Sepolia. All four text records resolve. [ENS registration](https://eth-sepolia.blockscout.com/tx/0xab2def2a1a8bf7a147de37dccd9b08f998440abcc41ce35fcb21f6ce07d8a2bd) |
| **Hedera** | x402 pays for the signed quote in test HBAR. The buyer checks the payer, payee, and amount on the Hedera Mirror Node before displaying payment proof. [Settlement verification](src/hedera-settlement.mjs) | The buyer discovered the analyst through ENS and paid 0.001 HBAR on testnet for a signed USDT quote. [HashScan receipt](https://hashscan.io/testnet/transaction/0.0.7162784-1796565895-331658434) |

When the reviewer flags an asset, the demo can show a signed preview from a local analyst key and a real onchain quote. The ENS signer and Hedera payment proof are part of the paid path. [ETHGlobal Agentic Markets prize rules](https://ethglobal.com/events/agenticmarkets/prizes)

## Configure the agent and paid research

To enable AI review, copy [.env.example](.env.example) to `.env`. Set `AWS_BEARER_TOKEN_BEDROCK` or use an AWS profile or role. The default model is `deepseek.v3.2` in `us-east-1`. The app falls back to rules if the reviewer is unavailable. For historical reads, set `ETHEREUM_ARCHIVE_RPC_URL` to an archive RPC.

1. Keep buyer and analyst credentials in separate files. Configure the buyer's `.env` from [.env.example](.env.example). `npm run analyst` reads only `.env.analyst`; move existing analyst `ANALYST_*` settings out of `.env` before starting it. On the analyst host, copy [.env.analyst.example](.env.analyst.example) to `.env.analyst`, set `ANALYST_SIGNING_KEY`, `ANALYST_PUBLIC_ORIGIN`, and `ANALYST_HEDERA_PAYEE`, then run `npm run analyst`. The service binds only to `127.0.0.1:4180`; put the configured HTTPS origin in front of that loopback service.
2. Publish the comma-separated analyst names in the roster's `jar-replay.providers` record on Sepolia. For each analyst, set `agent-endpoint[jar-replay]`, `jar-replay.signer`, and `jar-replay.hederaPayee`.
3. Set `ENS_ROSTER_NAME`, `ANALYST_ORIGINS`, and the credentials for a separate funded Hedera testnet buyer in the buyer's `.env`. Set a research cap in **Payout desk**. Approve the signed offer to request the report.
4. Keep the buyer and analyst purchase ledgers on persistent storage. The ledgers retain payment locks across restarts. Use `npm run paid-preflight` to check environment presence, Sepolia records, analyst health, and Hedera account existence without exposing credential values or submitting transactions.

For a fresh local test setup, `npm run paid-credentials` writes a dedicated analyst EVM key and separate Hedera buyer/payee keys under ignored `.purchases/` with mode `0600`. It does not create or fund Hedera accounts; the Hedera faucet or account operator must create each account and then set its `0.0.*` account ID in the corresponding runtime config. Fund test accounts only through the official [Hedera testnet portal](https://portal.hedera.com/).

See the [paid analyst operations guide](docs/paid-analyst-operations.md) for the `.env.analyst` migration, ECDSA account bootstrap, ENSv2 publication, and paid smoke commands.

For the Sepolia contract handoff, see [PR #1](https://github.com/prathadox/jar-replay/pull/1), the [test fixture and deployment scripts](contracts/README.md), and the [Solidity interfaces](interfaces/IJarReplayExternal.sol). Run `npm test` for the app checks and `forge test --root contracts` for the contract checks.

## Host the dashboard

Set `JAR_REPLAY_PUBLIC_ORIGIN` to the HTTPS origin of your reverse proxy and run `npm start` with a separate environment. Have the proxy preserve the public `Host` header and forward to port `4178` or your configured `PORT`. The server binds to loopback by default. Set `JAR_REPLAY_BIND_ADDRESS=0.0.0.0` if the proxy or container platform needs to reach it over the network.

The public instance serves quotes and receipt verification with rule-based analysis. It disables model calls, analyst previews, and research purchases. Use a separate local instance for AI review and the paid research workflow. Keep reviewer keys and the Hedera buyer credentials out of the public instance's environment.

The interface adapts the team's Trelp patterns and uses AIRIS's Hanken Grotesk typography. ChatGPT assisted with the design and implementation. The logo was generated with OpenAI ImageGen. [Trelp landing source](https://github.com/pieakshat/Trelp/blob/HEAD/apps/web/app/page.tsx)
