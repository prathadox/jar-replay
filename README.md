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

The routes in the replay quote about **5,797 USDG**. The treasury received **10,000 USDG** in the next block. USDT, LINK, and ETH still needed prices at the snapshot. Those balances are visible in **Assets**. [Ethereum payout transaction](https://eth.blockscout.com/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c)

For a live jar, open **Setup** and choose the network. Enter the contract address and select **Link jar**. Jar Replay reads the payout token, treasury, and release threshold from the contract. Connect a wallet through RainbowKit to check the operator role.

## What the agent does

1. **Calculate what the jar supports.** The server compares the quoted inventory with the minimum, deadline, cost reserve, and protocol fee. It recommends keeping the threshold, reviewing it, or holding the release. [Decision rules](src/live.mjs)
2. **Decide what is worth investigating.** Amazon Nova Micro on Bedrock can select one unpriced asset for a second quote. The server validates the selection against the actual inventory. When the current threshold is supported or the deadline has passed, the agent skips research. [Agent prompt and validation](src/bedrock.mjs)
3. **Buy a signed answer within a budget.** In paid mode, the buyer compares offers from up to three analysts and selects the cheapest valid offer within the cap. The operator approves the price before the buyer pays. The dashboard shows the quoted amount, route, request hash, and signature alongside the original estimate. The operator executes any treasury release through the contract workflow. [Buyer](src/research.mjs) · [Analyst endpoint](analyst-server.mjs)

## Sponsor integrations

| Sponsor | What Jar Replay uses it for | Demo status |
| --- | --- | --- |
| **Uniswap Foundation · Build with Uniswap** | Reads Token Jar and ExchangeReleaser terms. Quotes fee assets in the contract's payout token. Uses v4 for the historical example, v3 for supported mainnets, and v2 Router02 on Sepolia. [Contract reader](src/contracts.mjs) · [Receipt verifier](src/receipt.mjs) | Mainnet replay and payout receipt are available. [Developer feedback](FEEDBACK.md) is pending. |
| **ENS** | A Sepolia roster points the buyer to analysts. Each analyst's text records publish its endpoint, signing address, and Hedera payee. The buyer uses that signing address to verify both the offer and report. [ENS lookup](src/research.mjs) | Lookup and signature checks are implemented. Live roster publication is pending. |
| **Hedera** | x402 pays for the signed quote in test HBAR. The buyer checks the payer, payee, and amount on the Hedera Mirror Node before displaying payment proof. [Settlement verification](src/hedera-settlement.mjs) | The payment path is implemented. A live paid quote and HashScan receipt are pending. |

When Bedrock flags an asset, the demo can show a signed preview from a local analyst key and a real onchain quote. The ENS signer and Hedera payment proof are part of the paid path. [ETHGlobal Agentic Markets prize rules](https://ethglobal.com/events/agenticmarkets/prizes)

## Configure the agent and paid research

When Bedrock is unavailable, the app uses rule-based analysis. To enable AI review, copy [.env.example](.env.example) to `.env`. Use an AWS profile or set `AWS_BEARER_TOKEN_BEDROCK` in that server-side file. The default model is `us.amazon.nova-micro-v1:0` in `us-east-1`. For historical reads, set `ETHEREUM_ARCHIVE_RPC_URL` to an archive RPC.

1. Set `ANALYST_SIGNING_KEY`, `ANALYST_PUBLIC_ORIGIN`, and `ANALYST_HEDERA_PAYEE`. Run `npm run analyst`. Serve loopback port 4180 behind the configured HTTPS origin.
2. Publish the comma-separated analyst names in the roster's `jar-replay.providers` record on Sepolia. For each analyst, set `agent-endpoint[jar-replay]`, `jar-replay.signer`, and `jar-replay.hederaPayee`.
3. Set `ENS_ROSTER_NAME`, `ANALYST_ORIGINS`, and the credentials for a separate funded Hedera testnet buyer. Set a research cap in **Payout desk**. Approve the signed offer to request the report.
4. Keep the buyer and analyst purchase ledgers on persistent storage. The ledgers retain payment locks across restarts.

For the Sepolia contract handoff, see [PR #1](https://github.com/prathadox/jar-replay/pull/1) and the [Solidity interfaces](interfaces/IJarReplayExternal.sol). Run `npm test` for the project's checks.

The interface adapts the team's Trelp patterns and uses AIRIS's Hanken Grotesk typography. ChatGPT assisted with the design and implementation. The logo was generated with OpenAI ImageGen. [Trelp landing source](https://github.com/pieakshat/Trelp/blob/HEAD/apps/web/app/page.tsx)
