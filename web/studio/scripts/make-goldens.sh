#!/usr/bin/env bash
# Regenerate the web Studio goldens from the Swift reference implementation (macOS, from the repo root
# or anywhere). Needs swiftc and a built schrosim-cli (swift build --product schrosim-cli).
#
#   bash web/studio/scripts/make-goldens.sh
#
# Outputs tests/goldens/*.json: reference gates from the desktop Studio's photonic layer, final
# states from `schrosim-cli run --compute-backend cpu`, and click statistics from the desktop code.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
web="$(cd "$here/.." && pwd)"
repo="$(cd "$web/../.." && pwd)"
studio="$repo/core-swift/Sources/schrosim-studio"
out="$web/tests/goldens"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cli="${SCHROSIM_CLI:-$repo/.build/debug/schrosim-cli}"
[ -x "$cli" ] || { echo "schrosim-cli not found at $cli (run: swift build --product schrosim-cli)" >&2; exit 1; }

swiftc -O "$studio/AppModels.swift" "$studio/PhotonicComponents.swift" "$here/swift-reference/main.swift" -o "$work/reference"

foundry='{"name":"golden","max_modes":32,"max_squeezing_r":5,"allow_non_gaussian":true,"allow_measurements":true,"inject_mode_loss":false}'

# Wrap a gate list in an IR document and run it through the CLI on the CPU backend.
run_ir() { # $1 modes, $2 gates json file, $3 output
  python3 - "$1" "$2" "$foundry" > "$work/ir.json" <<'PY'
import json, sys
print(json.dumps({"schema_version": 1, "modes": int(sys.argv[1]), "foundry": json.loads(sys.argv[3]),
                  "gates": json.load(open(sys.argv[2]))}))
PY
  "$cli" run "$work/ir.json" --compute-backend cpu > "$work/cli.json"
  python3 - "$work/cli.json" > "$3" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
assert d["status"] == "success", d
s = d["final_state"]
print(json.dumps({"covariance": s["covariance"], "mean": s["mean"], "mean_photon_number": d["mean_photon_number"]}))
PY
}

# 1. Plain gates, every supported type, including a reversed and a non-adjacent beam splitter.
cat > "$work/gates.json" <<'JSON'
[
  {"type": "squeeze", "r": 0.4, "mode": 0},
  {"type": "squeeze", "r": -0.25, "mode": 2},
  {"type": "displace", "q": 0.7, "p": -0.3, "mode": 1},
  {"type": "beam_splitter", "theta": 0.785398163397448, "mode_a": 0, "mode_b": 1},
  {"type": "phase", "theta": 1.1, "mode": 1},
  {"type": "beam_splitter", "theta": 0.3, "mode_a": 2, "mode_b": 0},
  {"type": "beam_splitter", "theta": -0.9, "mode_a": 1, "mode_b": 3},
  {"type": "loss", "eta": 0.8, "mode": 0},
  {"type": "thermal_loss", "eta": 0.7, "n_th": 0.2, "mode": 3},
  {"type": "phase", "theta": -0.4, "mode": 2},
  {"type": "squeeze", "r": 0.15, "mode": 3},
  {"type": "displace", "q": -0.2, "p": 0.5, "mode": 3}
]
JSON
cp "$work/gates.json" "$out/gates.circuit.json"
run_ir 4 "$work/gates.json" "$out/gates.state.json"

# 2. QPP-8 netlist: desktop expansion, CLI state and click statistics.
qpp8="$repo/docs/examples/photonic/qpp8.netlist.json"
"$work/reference" gates "$qpp8" > "$out/qpp8.reference.json"
python3 -c "import json,sys; json.dump(json.load(open(sys.argv[1]))['gates'], open(sys.argv[2],'w'))" "$out/qpp8.reference.json" "$work/qpp8.gates.json"
run_ir 8 "$work/qpp8.gates.json" "$out/qpp8.state.json"
"$cli" run "$work/ir.json" --compute-backend cpu > "$work/qpp8.cli.json"
"$work/reference" clicks "$qpp8" "$work/qpp8.cli.json" > "$out/qpp8.clicks.json"

# 3. A hand-built chain with every component kind (non-default parameters).
layout="$here/../tests/goldens/chain.layout.json"
"$work/reference" gates "$layout" > "$out/chain.reference.json"
python3 -c "import json,sys; json.dump(json.load(open(sys.argv[1]))['gates'], open(sys.argv[2],'w'))" "$out/chain.reference.json" "$work/chain.gates.json"
run_ir 4 "$work/chain.gates.json" "$out/chain.state.json"
"$cli" run "$work/ir.json" --compute-backend cpu > "$work/chain.cli.json"
"$work/reference" clicks "$layout" "$work/chain.cli.json" > "$out/chain.clicks.json"

echo "goldens written to $out"
