# TaoPulse — HackQuest Submission Pack

- **Hackathon:** 2026 Bittensor Global Hackathon
- **Direct Submission URL:** https://www.hackquest.io/hackathons/2026-Bittensor-Global-Hackathon
- **Deadline:** January 19, 2027
- **Target Track:** **Track 2: Tools and Infrastructure ($3,000 USDC track pool / $17,000 total hackathon pool)**
- **Architecture Diagram:** [docs/architecture.svg](docs/architecture.svg)
- **License:** MIT ([LICENSE](LICENSE))

---

## 1. Required HackQuest Submission Links

| Field | Value |
|---|---|
| **Project Name** | `TaoPulse` |
| **Tagline** | `Zero-dependency Bittensor dTAO AMM simulator, Yuma v3 weight auditor, and live Subtensor RPC toolkit.` |
| **Selected Track** | `Track 2: Tools and Infrastructure` |
| **Target Users** | `Bittensor Subnet Owners, Validators, Quant/Tokenomics Engineers, Subnet CI Developers` |
| **GitHub Repository** | `https://github.com/liaojunkainiuboyi/taopulse-devtools` |
| **Live Web Workbench URL** | `https://liaojunkainiuboyi.github.io/taopulse-devtools/` |
| **Demo Video URL** | `[PASTE_YOUTUBE_URL_AFTER_UPLOADING_6-TaoPulse-Bittensor-1080p.mp4]` |
| **Tech Stack Tags** | `Bittensor`, `Subtensor`, `dTAO`, `Yuma Consensus`, `Liquid Alpha`, `Substrate`, `Python`, `JavaScript` |

---

## 2. HackQuest Project Description (Copy-Paste Ready)

### Elevator Pitch
Launching or operating a Bittensor Dynamic TAO (dTAO) subnet requires navigating constant-product Alpha AMM liquidity, Root Proportion buyback caps, Yuma Consensus v3 clipping, and Liquid Alpha EMA bonds. **TaoPulse** is a zero-dependency developer suite—combining a pure-Python stdlib CLI, pure-Python Substrate storage decoder, `pytest` harness generator, and interactive HTML5 Canvas web workbench—that lets subnet builders stress-test tokenomics and audit validator `set_weights` payloads *before* risking real TAO or emissions.

### Problem
Bittensor subnet owners and validators face three recurring operational blind spots:
1. **dTAO Pool & Buyback Dynamics:** Young subnets with thin Alpha pools suffer severe stake/unstake slippage, whale entry/exit shocks, and non-obvious price lift once emissions hit the Root Proportion Injection Cap.
2. **Silent Validator Dividend Loss:** Misconfigured `set_weights` calls (exceeding `max_weight_limit`, falling below `min_allowed_weights`, heavy consensus clipping, high Gini concentration, or accidental cosine-similarity weight copying) quietly slash validator dividends under Yuma Consensus v3 and Liquid Alpha.
3. **Heavy Local Tooling Friction:** Running quick economic checks or querying Subtensor storage typically requires heavyweight SDK installs and compiled native dependencies.

### Solution — TaoPulse
TaoPulse delivers a full-stack Track 2 developer toolkit with **zero external `pip` or `npm` dependencies**:

1. **dTAO AMM & Buyback Simulator (`core/dtao_engine.py`, Web Tab 1):**
   - Exact constant-product AMM ($k = \text{TAO}_{\text{in}} \cdot \alpha_{\text{in}}$, $p = \text{TAO}_{\text{in}} / \alpha_{\text{in}}$) with stake/unstake slippage and 20-point price impact curves.
   - Multi-tempo simulator (360 blocks/tempo) modeling price-neutral liquidity injection ($\alpha_{\text{inject}} = \text{TAO}_{\text{emit}} / p$), exact 18% subnet owner / 41% miners / 41% validators+stakers `alpha_out` distribution, and **Root Proportion Injection Cap** automatic chain buybacks.
   - Built-in whale entry/exit rug-pull stress tester.

2. **Yuma Consensus v3 + Liquid Alpha Engine (`core/yuma_engine.py`, Web Tab 2):**
   - Computes stake-weighted consensus thresholds $C_j$ at parameter $\kappa$, clipped weights $\bar{W}_{ij} = \min(W_{ij}, C_j)$, miner ranks $R_j$, trust $T_j$, normalized incentives $I_j$, dynamic Liquid Alpha EMA bonds $B_{ij}$, and normalized validator dividends $D_i$.
   - Interactive Validator-vs-Miner Canvas heatmap comparing Healthy Diverse Subnets, Cartel Weight-Copying Attacks, and Outlier Clipping Loss scenarios.

3. **7-Point Pre-Flight Validator `set_weights` Auditor (`core/yuma_engine.py`, Web Tab 3):**
   - Runs 7 automated safety checks before on-chain submission: (1) finite/non-negative/sum normalization, (2) `min_allowed_weights` compliance, (3) `max_weight_limit` compliance, (4) consensus clipping loss percentage, (5) cosine-similarity weight-copying / cartel detection, (6) Gini concentration risk, and (7) commit-reveal tempo staleness.
   - Outputs structured `PASS` / `WARN` / `FAIL` diagnostics, remediation hints, a 0–100 Health Score, and a copyable `python taopulse.py audit-weights` CLI command for CI pipelines.

4. **Pure-Python Substrate Storage Codec, Live Subtensor RPC & `pytest` Scaffolder (`core/subtensor_rpc.py`, `core/scaffold.py`, Web Tab 4):**
   - Direct HTTPS/WSS JSON-RPC client targeting **Finney Mainnet** (`entrypoint-finney.opentensor.ai:443`) and **Bittensor Testnet** (`test.finney.opentensor.ai:443`) for `system_chain`, `system_health`, `chain_getHeader`, and `state_getRuntimeVersion`.
   - Implements pure-Python **Twox64 / Twox128** (`xxhash64`) and **Blake2b-128Concat** storage key builders plus little-endian SCALE `u16`/`u64` RAO (`1e-9` TAO) decoding for `SubtensorModule::TotalNetworks`, `SubnetTAO`, `SubnetAlphaIn`, and `SubnetAlphaOut`.
   - One-click generator outputting a runnable `pytest` subnet validation and dTAO invariant harness for any `netuid`.

### Explicit Provenance Separation
The web workbench displays a persistent live Subtensor telemetry bar with clear provenance badges:
- **`LIVE SUBTENSOR RPC`** when connected live to Finney Mainnet or Bittensor Testnet endpoints.
- **`VERIFIED SNAPSHOT`** if browser network/CORS restrictions trigger fallback to a verified recorded snapshot (`node-subtensor v600`), never disguising cached values as live network state.

---

## 3. Verified Test & Live Subtensor Telemetry Summary

| Verification Check | Observed Result |
|---|---|
| Core Engine, Hashing & Live RPC Suite (`python -m unittest tests/test_taopulse.py -v`) | **39/39 PASSED in 6.64s (0 FAILED)** — Twox128 & Blake2b-128Concat live Substrate vectors, CPMM `k_drift < 1e-9`, price-neutral injection, Root Cap buybacks, Yuma v3 + Liquid Alpha, 7-point auditor, scaffold `compile()` + 7/7 generated test pass, live Finney & Testnet RPC |
| Live Finney Mainnet Probe (`python taopulse.py live --network finney --netuid 1`) | **LIVE Block `#9,773,069`** (`node-subtensor v600`, 132 peers, 143 subnets, 11.86M TAO issued) — Decoded SN-1: `SubnetTAO = 19,784.99 TAO`, `SubnetAlphaIn = 4,084,145.64 ALPHA`, `Spot = 0.00484434 TAO/ALPHA`, `Kappa = 0.5000`, `Commit-Reveal = True` |
| Live Testnet Probe (`python taopulse.py live --network testnet --netuid 1`) | **LIVE Block `#8,711,421`** (`node-subtensor v600`, 21 peers, 755 subnets) — Decoded SN-1: `SubnetTAO = 112.19 TAO`, `SubnetAlphaIn = 423,682.28 ALPHA`, `Spot = 0.00026480 TAO/ALPHA` |
| dTAO AMM & Root-Cap Buyback Simulation (`python taopulse.py sim-amm`) | **PASS** — Stake 200 TAO → `857.14 ALPHA` (`16.67%` slip, `k_drift = 0.00e+00`); 30 tempos (`root_prop=0.18`) triggered `30/30` cap buybacks (`114.28 TAO` buying `525.64 ALPHA`, spot `+17.28%`) |
| 7-Point Weight Audit Presets (`healthy` vs `whale-copy` vs `clipping-risk`) | **PASS** — `healthy = 100/100 PASS (7/7)`, `whale-copy = 67/100 FAIL (MaxCos=1.00000)`, `clipping-risk = 15/100 FAIL (93.0% clip loss, 4 FAILs)` |
| Web Workbench JS Syntax Validation (`node --check app/js/*.js`) | **5/5 PASSED** — 108/108 DOM IDs verified, 0 external CDNs, high-DPI HTML5 Canvas charts + Liquid Alpha & dTAO math parity verified |

### Judge Quickstart (Zero `pip install` Required)
```bash
# 1. Run full unit + live Subtensor RPC test suite
python -m unittest tests/test_taopulse.py -v

# 2. Query live Finney Mainnet block, runtime version, and decoded dTAO storage
python taopulse.py live --network finney --netuid 1

# 3. Simulate 30 tempos of dTAO emissions with Root Proportion Cap buybacks
python taopulse.py sim-amm --tao 1200 --alpha 6000 --stake 200 --tempos 30 --root-prop 0.18

# 4. Run 7-point pre-flight validator weight audits across risk scenarios
python taopulse.py audit-weights --preset healthy
python taopulse.py audit-weights --preset whale-copy
python taopulse.py audit-weights --preset clipping-risk

# 5. Generate a runnable pytest harness for Subnet 1
python taopulse.py scaffold --netuid 1 --out ./generated_tests
```

---

## 4. Alignment with Track 2 Judging Criteria

| Criterion | How TaoPulse Delivers |
|---|---|
| **Utility & Practicality** | Solves immediate validator dividend leakage (`set_weights` pre-flight CI audit) and subnet launch pool sizing (dTAO AMM + Root Cap buyback modeling) with zero install friction. |
| **Technical Quality** | Pure-Python Twox128/Blake2b-128Concat Substrate storage key derivation, SCALE RAO decoding, exact constant-product conservation, Yuma v3 + Liquid Alpha math, and full automated test coverage. |
| **Innovation & Originality** | Combines live Subtensor RPC telemetry, deterministic economic simulation, 7-point validator safety auditing, and automated `pytest` subnet scaffolding in one zero-dependency CLI + web workbench. |
| **Ecosystem Impact** | Lowers the barrier for new subnet owners and validators to test economics, verify commit-reveal/clipping resilience, and ship CI-tested subnets faster across Finney and Testnet. |
