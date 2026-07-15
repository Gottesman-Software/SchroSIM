# core-rust

This folder contains Rust crates for SchroSIM.

Current crate:

- `schrosim-core` — Rust CLI runtime (`run`, `trace`, `bench`, `parity`) used for runtime parity checks and benchmark workflows
- `schrosim-core` now includes:
  - Gaussian simulation kernels (phase/squeeze/beam-splitter/displace/loss/thermal/measurement)
  - Measurement-driven feedback displacement (`feedback_displace`) for syndrome-based correction loops
  - GKP nearest-lattice decode correction gate (`gkp_decode_displace`) with per-round QEC logs and summary metrics (`logical_error_rate`, `suppression_factor`, `break_even_gain`)
  - Fock single-mode path (`phase`, `displace`, `inject_fock`, `inject_cat`)
  - Foundry compile step parity (validation + optional injected mode-loss)
  - `parity` command to compare Rust output against `schrosim-cli`
- Compiler/contraction recommendation is sourced from CLI policy:
  - compiler: `foundry-aware-ir-v1`
  - contraction policy: `hybrid_auto`

Build/test from repo root with:

```bash
cargo test -p schrosim-core
cargo run -p schrosim-core -- run docs/examples/foundry_loss_map.json --backend hybrid
cargo run -p schrosim-core -- trace docs/examples/foundry_loss_map.json --backend hybrid --trace-role editor
cargo run -p schrosim-core -- parity docs/examples/foundry_loss_map.json --backend hybrid --trace-role editor
```
