# Sepolia contract handoff for Kshitij

This handoff covers one live fee-jar payout on Ethereum Sepolia (chain ID `11155111`).

## Deploy and configure the jar

- [ ] Deploy or link a Token Jar and ExchangeReleaser. Confirm `jar.releaser()` returns the releaser and `releaser.TOKEN_JAR()` returns the jar. Use the [Solidity interfaces](../interfaces/IJarReplayExternal.sol) and [contract reader](../src/contracts.mjs) to check compatibility.
- [ ] Configure the ERC-20 payout token, treasury recipient, release threshold, and fee controller. Fund the jar with actual tokens that have a liquid route to the payout token on Sepolia Uniswap V2.
- [ ] Connect the operator wallet in the dashboard and link the jar on **Ethereum Sepolia testnet**. Confirm the displayed payout token and treasury match the deployment.
- [ ] Run an analysis with a minimum payout and UTC deadline. Execute one release through the contract workflow before that deadline. Submit its hash in **Receipts** using the same mandate.
- [ ] Confirm the dashboard matches the release event and ERC-20 transfer to the treasury. If the releaser uses custom reads or events, include its ABI and a sample receipt so we can adapt the verifier.

## Record the deployment in this PR

| Field | Sepolia evidence |
| --- | --- |
| Token Jar address | Pending |
| ExchangeReleaser address | Pending |
| ERC-20 payout token address | Pending |
| Treasury recipient address | Pending |
| Release threshold in the payout token | Pending |
| Seeded token addresses and V2 pools | Pending |
| Successful release transaction hash and explorer link | Pending |
| Contract source or deployment PR | Pending |

The handoff is complete when the linked jar produces a quote and **Receipts** verifies one successful payout against the mandate.
