# Jar Replay implementation plan

**Objective** — Put one complete treasury payout cycle into a local full-stack app. Kshitij owns contract code and any deployment.
**Context** — Existing README is the product spec. Reuse Trelp's burgundy, paper, sidebar, and dashboard layouts. The wallet-linked workspace reads live terms and onchain balances, with a real historical Uniswap v4 quote and receipt. Sepolia calls the deployed Uniswap V2 Router02.
**Implementation** — Build and test deadline, pricing, and receipt rules. Add the operator workspace. Then connect a bounded Bedrock evidence decision, Sepolia ENS provider configuration, and testnet-only Hedera x402.
**Verification** — Exercise the sample and guardrails through the API and browser. Check one real Ethereum receipt, available Bedrock inference, and sponsor readiness. Report missing credentials and live tests clearly.
**Current state** — Workspace tabs, onboard/link flow, dynamic ERC-20 terms, quote and receipt verification, and model tool selection are implemented. ENS roster and paid x402 path are configurable. Public deployment and sponsor transactions remain pending.

**Next** — Add a team-managed jar address and deployment metadata once Kshitij has them.
