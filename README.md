# TaoPulse

**Zero-Dependency Bittensor dTAO AMM Simulator, Yuma Consensus v3 + Liquid Alpha Weight Auditor & Live Subtensor RPC Developer Suite**

Built for the **[2026 Bittensor Global Hackathon](https://www.hackquest.io/hackathons/2026-Bittensor-Global-Hackathon)** on HackQuest — **Track 2: Tools and Infrastructure ($3,000 USDC)**.

- **Live Interactive Workbench:** https://liaojunkainiuboyi.github.io/taopulse-devtools/
- **Repository:** https://github.com/liaojunkainiuboyi/taopulse-devtools
- **Zero External Dependencies:** Pure Python 3.10+ standard library CLI/engine (`zero pip installs`) + browser-native ES module Canvas workbench (`zero CDN/build steps`).

![TaoPulse Architecture](docs/architecture.svg)

---

## Why TaoPulse?

Building, launching, or validating on Bittensor's **Dynamic TAO (dTAO)** architecture means debugging four hard failure modes before capital or emissions are lost:
1. **Thin Alpha Pool Slippage & Whale Shocks:** Sizing initial `SubnetTAO` / `SubnetAlphaIn` reserves and modeling how **Root Proportion Injection Caps** trigger automatic chain buybacks.
2. **Silent Validator Dividend Leakage:** Catching `set_weights` clipping loss, `min_allowed_weights` / `max_weight_limit` violations, cosine-similarity weight copying, Gini concentration, and commit-reveal staleness *before* submitting extrinsics on-chain.
3. **Liquid Alpha EMA Bond Capture:** Visualizing how `alpha_low` / `alpha_high` rewards early consensus discovery over lagged copiers.
4. **Zero-Friction Live Subtensor Inspection:** Decoding real `node-subtensor v600` Finney Mainnet and Testnet dTAO storage maps (`SubnetTAO`, `SubnetAlphaIn`, `SubnetAlphaOut`, `SubnetMovingPrice`, `Kappa`, `CommitRevealWeightsEnabled`, `LiquidAlphaOn`) directly via pure-Python **Twox128 (`xxhash64`)**, **Blake2b-128Concat**, and **SCALE** decoding — with no heavyweight SDK installs required.

---

## Live On-Chain Verification (Observed `node-subtensor v600`)

| Network | Block Height | Peers | Total Subnets | Decoded Subnet #1 Live Reserves |
|---|---:|---:|---:|---|
| **Finney Mainnet** (`entrypoint-finney.opentensor.ai:443`) | `#9,773,069` | 132 | 143 | `SubnetTAO = 19,784.99 TAO`, `SubnetAlphaIn = 4,084,145.64 α`, `Spot = 0.00484434 TAO/α`, `Kappa = 0.5000`, `Commit-Reveal = True` |
| **Subtensor Testnet** (`test.finney.opentensor.ai:443`) | `#8,711,421` | 21 | 755 | `SubnetTAO = 112.19 TAO`, `SubnetAlphaIn = 423,682.28 α`, `Spot = 0.00026480 TAO/α` |

---

## Quickstart (Zero `pip install`)

```bash
# 1. Run all 39 unit, cryptographic storage-key, economic, scaffold, and live Finney/Testnet RPC tests
python -m unittest discover -s tests -v

# 2. Query live Finney Mainnet or Testnet Subtensor state & decoded Subnet dTAO pools
python taopulse.py live --network finney --netuid 1
python taopulse.py live --network testnet --netuid 1

# 3. Simulate dTAO AMM swaps, 30-tempo Root Proportion Cap buybacks, and whale stress tests
python taopulse.py sim-amm --tao 1200 --alpha 6000 --stake 200 --tempos 30 --root-prop 0.18

# 4. Run 7-point pre-flight validator set_weights audits (returns 0-100 Health Score + PASS/WARN/FAIL)
python taopulse.py audit-weights --preset healthy
python taopulse.py audit-weights --preset whale-copy
python taopulse.py audit-weights --preset clipping-risk

# 5. Generate a runnable pytest validation harness for any subnet netuid
python taopulse.py scaffold --netuid 1 --out ./generated_subnet_tests

# 6. Serve the interactive web workbench locally (zero build step)
npx --yes serve app
```

---

## Architecture & Module Map

- `core/subtensor_rpc.py` — Pure-Python XXHash64/Twox128 + Blake2b-128Concat storage key derivation, SCALE decoders (`u16`, `u64`, `bool`, `I96F32`, RAO→TAO), and keep-alive HTTPS JSON-RPC client for Finney & Testnet.
- `core/dtao_engine.py` — Exact CPMM AMM (`k = τ_in · α_in`), stake/unstake slippage curves, 360-block tempo price-neutral injection, 18%/41%/41% `alpha_out` distribution, Root Proportion Cap automatic chain buybacks, and whale rug-pull grading (`A–F`).
- `core/yuma_engine.py` — Yuma Consensus v3 + Liquid Alpha EMA bond/dividend engine + 7-point Pre-Flight Validator `set_weights` Auditor.
- `core/scaffold.py` — Generates syntax-verified `pytest` test harnesses (`conftest.py`, `test_subnet_<id>_dtao.py`, `test_subnet_<id>_yuma.py`).
- `taopulse.py` — Developer CLI (`live`, `sim-amm`, `audit-weights`, `scaffold`, `--json`).
- `app/` — Interactive 4-tab Bittensor Terminal web workbench (dTAO AMM Lab, Yuma v3 & Liquid Alpha Heatmap, 7-Point Weight Auditor, Subnet `pytest` Scaffolder & Live RPC Console).

---

## Verification Summary

| Suite | Result |
|---|---|
| `python tests/test_taopulse.py` | **39/39 PASSED in 6.64s (0 FAILED)** |
| `node --check app/js/*.js` | **5/5 PASSED** (108/108 DOM IDs verified, 0 external CDNs) |
| Live Subtensor RPC (`finney` + `testnet`) | **LIVE VERIFIED** (`node-subtensor v600`, decoded `SubnetTAO` / `SubnetAlphaIn` / `SubnetAlphaOut` / `Kappa`) |

## License

MIT — see [LICENSE](LICENSE).
