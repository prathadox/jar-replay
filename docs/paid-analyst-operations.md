# Paid analyst operations

## Handoff to Prathamesh

Clone `main`, install dependencies with `npm ci` on Node.js 22 or newer, and run `npm run dev` to try the historical payout and Price replay. The published Sepolia fixture completed a release. Use its saved analysis and payout receipt to show that run. To exercise another release, use a fresh fixture and the deployment scripts. [Sepolia payout and mandate](sepolia-contract-handoff.md#verified-payout) · [Contract runbook](../contracts/README.md)

The live demo links are in PR #2. The dashboard runs through a temporary HTTPS tunnel and uses rules for public visitors. The paid analyst runs behind a separate HTTPS tunnel. Both links depend on their host processes. For a new host, use the README's public dashboard settings and keep the operator app private. [Demo links and receipts](https://github.com/prathadox/jar-replay/pull/2) · [Hosting instructions](../README.md#host-the-dashboard)

For the existing paid demo, copy the required buyer and analyst settings through a secure private channel and preserve both purchase ledgers. The buyer needs its dedicated Hedera testnet key and a valid Bedrock credential. The analyst needs the signing key that matches `jar-replay.signer`. Keep the current Sepolia owner and resolver access available for updates to `jar-replay-agent.eth`. Keep secrets out of GitHub. An operator who needs to mint the existing demo tokens also needs access to their original deployer account because both token mint authorities are immutable. [Credential layout below](#keep-each-roles-credentials-separate)

After configuration, run `npm run paid-preflight` to verify the ENS records, analyst service, and Hedera accounts, then run `npm run paid-smoke` to verify a fresh signed offer. Both commands leave the Hedera balances unchanged. The existing x402 receipt already demonstrates the paid flow. [Verified Hedera payment](https://hashscan.io/testnet/transaction/0.0.7162784-1796565895-331658434)

## Keep each role's credentials separate

The buyer app reads `.env`. The analyst service reads only `.env.analyst` when launched with `npm run analyst`; older setup instructions that put `ANALYST_*` in `.env` need to move those values to `.env.analyst`. The funding operator used for initial Hedera account creation belongs only in `.env.bootstrap`. ENS publication settings belong in `.env.ens`.

Copy the templates as needed:

```sh
cp .env.example .env
cp .env.analyst.example .env.analyst
cp .env.ens.example .env.ens
cp .env.bootstrap.example .env.bootstrap
```

Keep each file local. `.env`, `.env.analyst`, `.env.ens`, `.env.bootstrap`, and `.purchases/` are git-ignored. `npm run paid-credentials` creates a separate EVM analyst signer and ECDSA Hedera buyer/payee key pairs under `.purchases/paid-research-credentials.json` with mode `0600`; it prints only public addresses and never overwrites an existing file.

## Create Hedera testnet accounts

The app requires numeric Hedera account IDs such as `0.0.123456`, not an EVM alias. The generated buyer and payee keys have ECDSA aliases in the form `0.0.<20-byte-EVM-address>`. A funded testnet account can auto-create each alias by transferring HBAR to its EVM address. The auto-created account is initially hollow, so its key must sign a first transaction as fee payer to complete it.

Create or use a funded Hedera testnet account from the [Hedera Portal](https://portal.hedera.com/), then put its account ID and private key in `.env.bootstrap`. This is a one-time bootstrap operator; it does not become the app buyer or analyst payee. Review the read-only plan first:

```sh
npm run hedera-bootstrap
```

With the default amount, the bootstrap sends 1 HBAR to each alias (2 HBAR total retained by the new accounts), and requires a further 5 HBAR reserve for account creation and transfer fees. Fees depend on the current testnet fee schedule. To create and complete both accounts, explicitly authorize the testnet transfers:

```sh
npm run hedera-bootstrap -- --create --confirm-testnet-transfers
```

For aliases that already received their initial HBAR, complete each hollow account with its own ECDSA key and send one tinybar to the other alias:

```sh
npm run hedera-bootstrap -- --complete --confirm-testnet-transfers
```

This mode needs each account to hold at least 0.1 HBAR for testnet fees. It resolves and verifies both aliases before sending, saves numeric IDs in ignored files, and checks Mirror Node for each completed key after the signed transfer. The default `--create` flow instead uses the separate bootstrap operator credentials. The configured analyst price defaults to 100,000 tinybars (0.001 HBAR) per report. The facilitator supplies the x402 `feePayer` and pays the transaction network fee; the buyer needs the payment amount for each report. The payee receives the quoted amount. A live transfer still needs a successfully initialized Hedera testnet facilitator.

After the account bootstrap, configure the role-specific app env files without printing any private key:

```sh
npm run paid-configure
```

This writes the buyer account ID/key plus the public analyst origin, signer, and payee ID to `.env`; `.env.analyst` retains the analyst signing key and gets its payee ID. The buyer key is never copied into the analyst environment. `npm run paid-preflight` and `npm run paid-smoke` read only the buyer `.env`. Run the preflight to check environment presence, ENS resolution, analyst health, and account existence; output omits credential values.

## Publish the ENSv2 Sepolia roster

Sepolia now uses ENSv2. The default candidate `jar-replay-agent.eth` was read-only checked as available, with a one-year quote of 8.000021 MockUSDC. The Sepolia MockUSDC has a permissionless `mint` function, so the test token is not a funding blocker. The deployer still needs Sepolia ETH for gas. ENS registration uses a commit/reveal: after the commit transaction, wait at least 60 seconds before registration.

The read-only dry run is:

```sh
npm run ens-roster
```

After the dedicated Sepolia owner is funded, the Hedera payee ID is created, and the contract deployment's nonce use is finished, start the registration:

```sh
npm run ens-roster -- --start --confirm-testnet-write
```

This mints MockUSDC if needed, approves the registrar, deploys a permissioned resolver with only the text-record role, seeds the four records, and commits the registration. The commit secret stays in ignored `.purchases/ens-roster-registration.json`. After the commit is at least 60 seconds old, finish and verify the records:

```sh
npm run ens-roster -- --register --confirm-testnet-write
```

The default plan uses the same name for the roster and its single analyst entry. That name records `jar-replay.providers`, `agent-endpoint[jar-replay]`, `jar-replay.signer`, and `jar-replay.hederaPayee`; the buyer allowlist in `.env` must contain the exact HTTPS analyst origin. A dry-run checks current availability and price again before writes.

## Smoke the paid quote

The smoke script requests the deterministic historical USDT balance at Ethereum block 26,377,314. By default it reads the ENS offer and verifies the analyst signature without paying:

```sh
npm run paid-smoke
```

Before ENS publication, use direct mode to fetch `/offer` from the single locally allowlisted origin and verify its signature against `ANALYST_SIGNER_ADDRESS`. This confirms the quote and payee without claiming that the provider came from ENS:

```sh
npm run paid-smoke -- --direct
```

After the report cap, Hedera account balances, and facilitator route are confirmed, the direct smoke can make one x402 testnet payment with both explicit flags:

```sh
npm run paid-smoke -- --direct --pay --confirm-testnet-payment
```

Direct smoke uses the separate ignored `.purchases/direct-smoke/` ledger, so the same request remains available once ENS publication is complete. After ENS records are live, run `npm run paid-smoke` (and, if needed, its separately authorized `--pay --confirm-testnet-payment` form). It prints the verification route, report, and HashScan receipt without printing private keys. A purchase ledger prevents retries after an uncertain settlement; inspect the matching ledger and Hedera Mirror Node before retrying.

## Current deployment state

The paid analyst is healthy through the current temporary HTTPS tunnel. The dedicated Hedera testnet buyer is `0.0.11762902`, and the payee is `0.0.11762904`; both ECDSA aliases are complete and funded. A direct signed quote for the deterministic USDT request cost 100,000 tinybars (0.001 HBAR), and its exact transfer was confirmed on Mirror Node: [HashScan receipt](https://hashscan.io/testnet/transaction/0.0.7162784-1796563346-505454063). The first smoke run reached a transient Mirror indexing delay after the settlement response; `npm run paid-verify` subsequently confirmed the same receipt read-only. New runs persist the verified report and payer/payee to the ledger before waiting for Mirror.

The `jar-replay-agent.eth` roster is registered on Ethereum Sepolia. All four text records resolved after the reveal. If the temporary HTTPS endpoint changes, update `.env.analyst`, run `npm run paid-configure`, and update the existing `agent-endpoint[jar-replay]` text record in the resolver. [ENS registration](https://eth-sepolia.blockscout.com/tx/0xab2def2a1a8bf7a147de37dccd9b08f998440abcc41ce35fcb21f6ce07d8a2bd)

The local dashboard then used Bedrock to select USDT, discovered the analyst through ENS, and verified a signed quote of 2,939.918537 USDG via Uniswap. Hedera Mirror Node confirmed the 0.001 HBAR x402 settlement. The dashboard reported **ENS and Hedera verified**, and all 12 paid preflight checks passed. [Paid quote receipt](https://hashscan.io/testnet/transaction/0.0.7162784-1796565895-331658434)
