# Jar Replay implementation plan

**Objective** — Put one complete treasury payout cycle into a local full-stack app. Kshitij owns contract code and any deployment.
**Context** — Existing README is the product spec. Reuse Trelp's burgundy, paper, sidebar, and dashboard layouts. The wallet-linked workspace reads live terms and onchain balances, with a real historical Uniswap v4 quote and receipt. Sepolia calls the deployed Uniswap V2 Router02.
**Implementation** — Build and test deadline, pricing, and receipt rules. Add the operator workspace. Then connect a bounded Bedrock evidence decision, Sepolia ENS provider configuration, and testnet-only Hedera x402.
**Verification** — Exercise the sample and guardrails through the API and browser. Check one real Ethereum receipt, available Bedrock inference, and sponsor readiness. Report missing credentials and live tests clearly.
**Current state** — Workspace tabs, onboard/link flow, dynamic ERC-20 terms, quote and receipt verification, and model tool selection are implemented. ENS roster and paid x402 path are configurable. Public deployment and sponsor transactions remain pending.

**Workspace refresh** — Keep the paper and burgundy design, make the landing and historical analysis one click apart, use RainbowKit for injected wallets, and show the evidence reviewer next to the quote. Resolve logos by chain ID and contract address. Verified the live Ethereum jar API, all five example logos in the browser, wrong-chain fallback, RainbowKit opening twice, live AI review into USDT transfers, and the 10,000 USDG receipt. A physical wallet connection and the paid sponsor flow remain open.

**Release status** — The Trelp landing is at `/` and the workspace at `/dashboard`. The header links back to the landing page. The API is local-only. Public hosting and publishing the latest branch are pending.

**Next** — Run one wallet connection and complete a Sepolia payout with Kshitij’s jar. The analyst endpoint, signed quote display, ENS buyer and independent Hedera Mirror verification are implemented. The remaining paid demo needs a hosted analyst, roster records and a funded Hedera testnet buyer.

**Hosted testnet demo** — The separate analyst serves a verified onchain preview through a temporary HTTPS tunnel. Dedicated testnet keys are local and gitignored. Sepolia preflight confirmed the proposed name is available and the owner has no gas. Hedera Mirror has no account yet for the generated buyer alias. Once funded, use the local scripts under `.purchases/` to create the analyst payee, enable the hosted payment routes, publish the ENS records, and settle one capped quote.
