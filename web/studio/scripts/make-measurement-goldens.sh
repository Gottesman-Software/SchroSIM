#!/usr/bin/env bash
# Regenerate tests/goldens/measurement.json: seeded homodyne, heterodyne and feed-forward runs of `schrosim-cli run
# --compute-backend cpu`. The final state depends on the sampled outcomes, so matching it checks the
# generator, the sampling and the conditioning together. Needs a built schrosim-cli.
#
#   bash web/studio/scripts/make-measurement-goldens.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
web="$(cd "$here/.." && pwd)"
repo="$(cd "$web/../.." && pwd)"
cli="${SCHROSIM_CLI:-$repo/.build/debug/schrosim-cli}"
[ -x "$cli" ] || { echo "schrosim-cli not found at $cli (run: swift build --product schrosim-cli)" >&2; exit 1; }
python3 - "$cli" "$web/tests/goldens/measurement.json" <<'PY'
import json, subprocess, sys, tempfile, os
cli, out = sys.argv[1], sys.argv[2]
foundry = {"name": "golden", "max_modes": 32, "max_squeezing_r": 5, "allow_non_gaussian": True, "allow_measurements": True, "inject_mode_loss": False}
epr = [{"type": "squeeze", "r": 0.7, "mode": 0}, {"type": "squeeze", "r": 0.7, "mode": 1},
       {"type": "phase", "theta": 1.5707963267948966, "mode": 1}, {"type": "beam_splitter", "theta": 0.7853981633974483, "mode_a": 0, "mode_b": 1}]
cases = [
    ("homodyne on a coherent state", 1, "2026", [{"type": "displace", "q": 0.2, "p": 0.0, "mode": 0}, {"type": "measure_homodyne", "theta": 0.0, "mode": 0}]),
    ("homodyne on one arm of a two-mode squeezed state", 2, "7", epr + [{"type": "measure_homodyne", "theta": 0.4, "mode": 0}]),
    ("heterodyne on one arm of a two-mode squeezed state", 2, "123456789", epr + [{"type": "displace", "q": 0.3, "p": -0.2, "mode": 1}, {"type": "measure_heterodyne", "mode": 1}]),
    ("three modes, three measurements, 64-bit seed", 3, "18446744073709551557", [
        {"type": "squeeze", "r": 0.5, "mode": 0}, {"type": "squeeze", "r": 0.9, "mode": 1}, {"type": "displace", "q": -0.4, "p": 0.6, "mode": 2},
        {"type": "beam_splitter", "theta": 0.6, "mode_a": 0, "mode_b": 1}, {"type": "beam_splitter", "theta": 1.1, "mode_a": 1, "mode_b": 2},
        {"type": "loss", "eta": 0.8, "mode": 0}, {"type": "thermal_loss", "eta": 0.9, "n_th": 0.2, "mode": 2},
        {"type": "measure_homodyne", "theta": 0.0, "mode": 0}, {"type": "beam_splitter", "theta": 0.3, "mode_a": 1, "mode_b": 2},
        {"type": "phase", "theta": 0.7, "mode": 1}, {"type": "measure_heterodyne", "mode": 1}, {"type": "measure_homodyne", "theta": 1.1, "mode": 2}]),
    ("feed-forward displacement with gains and a constant part", 2, "99", epr + [
        {"type": "measure_homodyne", "theta": 0.0, "mode": 0},
        {"type": "feedback_displace", "on": 0, "source_value_index": 0, "gain_q": 0.9, "gain_p": -0.3, "bias_q": 0.1, "bias_p": -0.05, "mode": 1}]),
    ("heterodyne, feed-forward on the p outcome, conditional and unconditional gates", 3, "5", epr + [
        {"type": "squeeze", "r": 0.3, "mode": 2}, {"type": "beam_splitter", "theta": 0.5, "mode_a": 1, "mode_b": 2},
        {"type": "measure_heterodyne", "mode": 0},
        {"type": "feedback_displace", "on": 0, "source_value_index": 1, "gain_q": 0.0, "gain_p": 1.2, "mode": 1},
        {"type": "if_then", "on": 0, "on_value_index": 0, "on_comparator": "gt", "on_threshold": 0.0, "apply_type": "phase", "apply_mode": 1, "apply_theta": 0.7},
        {"type": "if_then", "on": 0, "on_value_index": 0, "on_comparator": "le", "on_threshold": 0.0, "apply_type": "phase", "apply_mode": 2, "apply_theta": -0.4},
        {"type": "if_then", "on": 0, "apply_type": "squeeze", "apply_mode": 2, "apply_r": 0.2},
        {"type": "classical_control", "on": 0, "on_value_index": 1, "on_comparator": "lt", "on_threshold": 0.3, "apply_type": "displace", "apply_mode": 1, "apply_q": 0.4, "apply_p": -0.1},
        {"type": "measure_homodyne", "theta": 0.3, "mode": 2},
        {"type": "classical_control", "on": 1, "on_value_index": 0, "on_comparator": "ge", "on_threshold": -0.2, "apply_type": "beam_splitter", "apply_mode_a": 0, "apply_mode_b": 1, "apply_theta": 0.3}]),
]
result = []
for name, modes, seed, gates in cases:
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump({"schema_version": 1, "modes": modes, "backend": "gaussian", "foundry": foundry, "gates": gates}, f)
    d = json.loads(subprocess.run([cli, "run", f.name, "--compute-backend", "cpu", "--seed", seed], capture_output=True, text=True, check=True).stdout)
    os.unlink(f.name)
    assert d["status"] == "success", d
    assert d["measurement_count"] == sum(g["type"].startswith("measure") for g in gates), d
    result.append({"name": name, "modes": modes, "seed": seed, "gates": gates, "mean": d["final_state"]["mean"], "covariance": d["final_state"]["covariance"]})
json.dump({"source": "schrosim-cli run --compute-backend cpu --seed <seed>", "cases": result}, open(out, "w"), indent=1)
print(f"wrote {out} ({len(result)} cases)")
PY

# Fock path and the effective GKP model: tests/goldens/nongaussian.json
python3 - "$cli" "$web/tests/goldens/nongaussian.json" <<'PY'
import json, subprocess, sys, tempfile, os
cli, out = sys.argv[1], sys.argv[2]
foundry = {"name": "golden", "max_modes": 32, "max_squeezing_r": 5, "allow_non_gaussian": True, "allow_measurements": True, "inject_mode_loss": False}
def run(doc):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump({"schema_version": 1, "foundry": foundry, **doc}, f)
    d = json.loads(subprocess.run([cli, "run", f.name, "--compute-backend", "cpu"], capture_output=True, text=True, check=True).stdout)
    os.unlink(f.name)
    assert d["status"] == "success", d
    return d
fock_cases = [
    ("Fock state, displaced and rotated", 20, [{"type": "inject_fock", "n": 3, "mode": 0}, {"type": "displace", "q": 0.6, "p": -0.4, "mode": 0}, {"type": "phase", "theta": 0.7, "mode": 0}]),
    ("even cat, rotated and displaced", 30, [{"type": "inject_cat", "alpha": 1.5, "mode": 0}, {"type": "phase", "theta": 0.9, "mode": 0}, {"type": "displace", "q": -0.3, "p": 0.8, "mode": 0}]),
    ("coherent state by displacement, then a rotation", 8, [{"type": "displace", "q": 1.0, "p": 0.0, "mode": 0}, {"type": "phase", "theta": 0.5, "mode": 0}]),
    ("displacement up to the editor's range", 40, [{"type": "inject_fock", "n": 1, "mode": 0}, {"type": "displace", "q": 2.0, "p": -2.0, "mode": 0}, {"type": "inject_cat", "alpha": -2.0, "mode": 0}, {"type": "displace", "q": 0.5, "p": 0.5, "mode": 0}]),
]
fock = []
for name, cutoff, gates in fock_cases:
    d = run({"modes": 1, "backend": "fock", "cutoff": cutoff, "gates": gates})
    assert d["backend"] == "fock", d["backend"]
    s = d["final_state"]
    fock.append({"name": name, "cutoff": cutoff, "gates": gates, "probabilities": s["probabilities"], "top": s["top_probabilities"], "mean_photon_number": d["mean_photon_number"]})
gkp_gates = [{"type": "squeeze", "r": 0.6, "mode": 0}, {"type": "inject_gkp", "delta": 0.35, "mode": 0}, {"type": "beam_splitter", "theta": 0.7, "mode_a": 0, "mode_b": 1},
             {"type": "inject_gkp", "delta": 0.2, "mode": 1}, {"type": "loss", "eta": 0.9, "mode": 0}]
d = run({"modes": 2, "backend": "auto", "gates": gkp_gates})
assert d["backend"] == "gaussian", d["backend"]
gkp = {"name": "effective GKP noise in a Gaussian circuit", "modes": 2, "gates": gkp_gates, "mean": d["final_state"]["mean"], "covariance": d["final_state"]["covariance"], "mean_photon_number": d["mean_photon_number"]}
json.dump({"source": "schrosim-cli run --compute-backend cpu", "fock": fock, "gkp": gkp}, open(out, "w"), indent=1)
print(f"wrote {out} ({len(fock)} Fock cases, 1 GKP case)")
PY
