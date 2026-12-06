# Sepolia demo contracts

This folder contains a small test-only TokenJar/ExchangeReleaser fixture for Jar Replay. It implements the read, release, and `Released` event surface used by the app. The two owner-mintable ERC-20s are deliberately fake demo assets; this is not the audited Uniswap TJAR implementation and is not for mainnet or real funds.

The deploy scripts use the dedicated payer key at `.purchases/sepolia-deployer.key` and a separate treasury key at `.purchases/sepolia-treasury.key`. Both keys and the deployment manifest `.purchases/sepolia-contract-demo.json` are ignored by Git. Only the payer needs Sepolia ETH. The scripts check funding separately for deployment, seeding, and release against the observed gas price with 20% price headroom. The live deployment used 17,139,482 gas before seeding. The independent phase budgets let the scripts continue after that gas has already been paid.

On a fresh clone, run `npm ci`, then generate both keys once. The command prints public addresses only; the private keys are written directly to ignored files with owner-only permissions. `wx` prevents overwriting an existing key.

```sh
mkdir -m 700 -p .purchases
node --input-type=module <<'NODE'
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { writeFileSync } from "node:fs";

for (const [name, path] of [
  ["deployer", ".purchases/sepolia-deployer.key"],
  ["treasury", ".purchases/sepolia-treasury.key"],
]) {
  const key = generatePrivateKey();
  writeFileSync(path, key, { mode: 0o600, flag: "wx" });
  console.log(`${name} address: ${privateKeyToAccount(key).address}`);
}
NODE
```

## Build and deploy

From the repository root:

```sh
forge build --root contracts
node contracts/script/deploy-sepolia.mjs
node contracts/script/seed-sepolia.mjs
```

The deploy script checks that the RPC is chain 11155111 and that the official Sepolia Uniswap V2 Router02 and its factory have code. It deploys JUSD (6 decimals), JRA (18 decimals), the fee controller, jar, and releaser, then links the jar to the releaser. JUSD is the payout token, the separate treasury EOA receives release payments, and the initial threshold is 1,000 JUSD.

The seed script mints only demo tokens. It creates a JUSD/JRA pair through the official Sepolia V2 Router02 with 100,000 JUSD and 10,000 JRA, keeps another 1,000 JUSD for the release payment, transfers 1,000 JRA to the jar, then verifies the factory pair, jar balance, and a direct Router02 quote above the threshold. It records each confirmed transaction and the final seed values in the local manifest. A retry resumes recorded transactions; it refuses duplicate liquidity or a second jar seed.

## Run Jar Replay and release

Use the manifest's `jar` address in Setup on **Ethereum Sepolia**. In Payout desk, use the same address, choose a future deadline, set the minimum below the observed route quote (1,000 JUSD is the configured threshold), and set cost reserve to 0. Add the manifest's `assetToken` address in Analysis settings if Blockscout has not indexed the newly deployed JRA token yet. Run the analysis; the JRA balance should quote through the seeded V2 pair.

After reviewing the analysis, run this script to make one testnet release:

```sh
node contracts/script/release-sepolia.mjs
```

It approves the threshold amount, calls `release` for JRA, checks that the payer and treasury are separate, verifies the `Released` terms and JUSD transfer to the treasury, and asserts the treasury's balance increased by exactly 1,000 JUSD. It stores the transaction hash and verification result in the ignored manifest. Enter that hash in Receipts to check the same mandate in the app. If a transaction reverted, inspect it and rerun with `--retry-failed`. If submission may have succeeded without its hash being saved, the script stops for a manual chain check instead of sending another release.

For an isolated fork rehearsal, set `JAR_REPLAY_DEMO_KEY`, `JAR_REPLAY_DEMO_TREASURY_KEY`, `JAR_REPLAY_DEMO_MANIFEST`, and `SEPOLIA_RPC_URL` to temporary paths and the local Anvil RPC. The manifest override keeps simulated hashes out of the live deployment record. `SEPOLIA_DEMO_TREASURY` can override the treasury key with a public EOA address.

## Local verification

```sh
forge test --root contracts -vv
```

The tests cover a complete threshold payment and jar sweep, plus nonce invalidation when release terms change. The live scripts are sequential; run each after the prior script has confirmed.
