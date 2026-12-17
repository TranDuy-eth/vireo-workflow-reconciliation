# Multi-Chain Payout & Gas Ledger Reconciliation (POIDH Base #1614)

![Workflow Proof Card](./claim-card.png)

**Workflow:** Daily Multi-Chain Bounty Payout & Gas Reconciliation (Base EVM, Solana, Stacks). Raw RPC JSON exports mix decimal scales (6-dec USDC, 8-dec sBTC sats, 9-dec SOL lamports, 18-dec ETH wei), duplicate polling rows, and reverted txs that still burn gas (`value_raw > 0` -> `$0` gross, still deduct gas).

**Frequency & Time:** Daily (~25 min/day) + weekly rollup (~45 min/week) â‰ˆ 3.5 hrs/week.

**Sanitized Input & Expected Output:** 100% synthetic public-safe dataset (6 raw JSON records -> 5 CSV rows) + verifier: https://github.com/TranDuy-eth/vireo-workflow-reconciliation

Input (`input-sample.json`; fixed `fx_usd`: USDC=1, ETH=2500, SOL=150, STX=1.2, sBTC=90000):
- `base` `0xaaa1...0001` (x2 dup): confirmed, 125500000 USDC (6d), gas 65000*2 gwei
- `base` `0xaaa2...0002`: confirmed, 40000000000000000 ETH (18d), gas 21000*1 gwei
- `base` `0xaaa3...0003`: reverted, 50000000 USDC (-> $0 gross), gas 120000*2.5 gwei
- `solana` `sol_sig_01`: confirmed, 85250000 USDC (6d), fee 50000 lamports (9d)
- `stacks` `0xstx_01`: confirmed, 150000 sBTC sats (8d), fee 25000 uSTX (6d)

Output (`expected-output.csv`, sorted by `chain,tx_id`):
5 rows totaling `gross_usd=445.7500`, `gas_usd=1.1650`, `net_usd=444.5850`.

**Deterministic Pass/Fail Check (`node verify.mjs`, exit 0):**
1. Deduped rows == 5 (from 6 raw).
2. Unique `(chain, tx_id)` keys, strictly sorted.
3. Reverted tx: `gross_usd === 0`, `gas_usd > 0`, `net_usd === -gas_usd`.
4. Exact decimal scaling & FX math matches every row within `1e-6`.
5. Total `net_usd` == `444.5850` == `sum(gross_usd) - sum(gas_usd)`.

**Willingness to Test:** YES â€” can run and test a local Node.js or Python CLI prototype within 24 hours on Windows 11 with zero external credentials.


## Quick Verification
```bash
node verify.mjs
# PASS: 5/5 invariants verified | rows=5 (deduped from 6) | gross_usd=445.7500 | gas_usd=1.1650 | net_usd=444.5850
```
