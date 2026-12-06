# Sepolia contract handoff for Kshitij

This handoff covers one live fee-jar payout on Ethereum Sepolia (chain ID `11155111`).

## Local dashboard and Bedrock key

Install Node.js 22 or newer, run `npm ci`, and copy [.env.example](../.env.example) to `.env` if you do not already have one. Put the short-term key you receive privately in your local `.env`:

```dotenv
AWS_BEARER_TOKEN_BEDROCK=replace_with_the_short_term_key
AWS_REGION=us-east-1
BEDROCK_MODEL_ID=us.amazon.nova-micro-v1:0
```

Run `npm run dev` and open [Jar Replay](http://localhost:4178/). Choose **Try a historical payout**. The recommendation card should show **AI reviewed** after the Bedrock request succeeds. Restart the server after replacing an expired key. Keep the key in your gitignored `.env`.

## Deploy and configure the jar

- [x] Deploy or link a Token Jar and ExchangeReleaser. Confirm `jar.releaser()` returns the releaser and `releaser.TOKEN_JAR()` returns the jar. Use the [Solidity interfaces](../interfaces/IJarReplayExternal.sol) and [contract reader](../src/contracts.mjs) to check compatibility.
- [x] Configure the ERC-20 payout token, treasury recipient, release threshold, and fee controller. Fund the jar with actual tokens that have a liquid route to the payout token on Sepolia Uniswap V2.
- [x] Link the jar on **Ethereum Sepolia testnet** and confirm that the dashboard returns the deployed payout token, treasury, and operator address. The operator signed the payout through the contract script.
- [x] Run an analysis with a minimum payout and UTC deadline. Execute one release through the contract workflow before that deadline. Submit its hash in **Receipts** using the same mandate.
- [x] Confirm the dashboard matches the release event and ERC-20 transfer to the treasury. If the releaser uses custom reads or events, include its ABI and a sample receipt so we can adapt the verifier.

## Record the deployment in this PR

| Field | Sepolia evidence |
| --- | --- |
| Token Jar address | [`0xd9c978cbc4c31582034e7a61ad6f91f06a059213`](https://eth-sepolia.blockscout.com/address/0xd9c978cbc4c31582034e7a61ad6f91f06a059213) |
| ExchangeReleaser address | [`0x40457d289319d3807cc6186a32f5d7a5f72ca97f`](https://eth-sepolia.blockscout.com/address/0x40457d289319d3807cc6186a32f5d7a5f72ca97f) |
| ERC-20 payout token address | [`0xd2f62625fd465ce866368fddac2ca109f9b33379`](https://eth-sepolia.blockscout.com/address/0xd2f62625fd465ce866368fddac2ca109f9b33379) |
| Treasury recipient address | [`0xc05f1977b9cEa93De84B83e59E3858D85A828c3B`](https://eth-sepolia.blockscout.com/address/0xc05f1977b9cEa93De84B83e59E3858D85A828c3B) |
| Release threshold in the payout token | 1000 JUSD |
| Seeded token addresses and V2 pools | 1,000 JRA (`0xd3871b5292549a94bbf3c3ffa6cafeaaaba04405`) through the [JRA/JUSD pool](https://eth-sepolia.blockscout.com/address/0x9B2Ff93729Ec9CF3bc543F625823151a7c513a63) |
| Successful release transaction hash and explorer link | [`0x37721036883e6fa55719bd7355ab5fd8cbe15ce7392445056207f1d0ca02b5b8`](https://eth-sepolia.blockscout.com/tx/0x37721036883e6fa55719bd7355ab5fd8cbe15ce7392445056207f1d0ca02b5b8) |
| Contract source or deployment PR | [Implementation and deployment scripts in PR #2](https://github.com/prathadox/jar-replay/pull/2) |

The handoff is complete when the linked jar produces a quote and **Receipts** verifies one successful payout against the mandate.

## Verified payout

The public dashboard linked the live jar and quoted **9066.108938 JUSD** at block `12282681`. It recommended keeping the **1000 JUSD** threshold. The saved mandate used a minimum payout of **1000 JUSD** and a deadline of `2026-12-06T14:32:05.788Z`. The dashboard verified a **1000 JUSD** treasury payout at `2026-12-06T14:02:24.000Z` and reported that it matched the mandate. [Release receipt](https://eth-sepolia.blockscout.com/tx/0x37721036883e6fa55719bd7355ab5fd8cbe15ce7392445056207f1d0ca02b5b8)
