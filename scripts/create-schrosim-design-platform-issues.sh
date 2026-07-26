#!/usr/bin/env bash
set -euo pipefail

REPO="Gottesman-Software/SchroSIM"
APPLY=0

usage() {
  cat <<'USAGE'
Create SchroSIM design-platform GitHub issues.

Dry run:
  bash scripts/create-schrosim-design-platform-issues.sh

Create issues:
  bash scripts/create-schrosim-design-platform-issues.sh --apply --repo Gottesman-Software/SchroSIM

Options:
  --apply        Actually call gh issue create. Default is dry-run.
  --repo OWNER/REPO
  -h, --help
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --apply)
      APPLY=1
      shift
      ;;
    --repo)
      REPO="${2:?missing repo after --repo}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ "$APPLY" -eq 1 ]] && ! command -v gh >/dev/null 2>&1; then
  echo "gh is required when --apply is used." >&2
  exit 2
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/schrosim-design-issues.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

create_issue() {
  local title="$1"
  local labels="$2"
  local body_file="$3"

  if [[ "$APPLY" -eq 1 ]]; then
    local label_args=()
    IFS=',' read -ra split_labels <<< "$labels"
    for label in "${split_labels[@]}"; do
      label="${label#"${label%%[![:space:]]*}"}"
      label="${label%"${label##*[![:space:]]}"}"
      [[ -n "$label" ]] && label_args+=(--label "$label")
    done
    gh issue create --repo "$REPO" --title "$title" --body-file "$body_file" "${label_args[@]}"
  else
    printf '\n[DRY RUN] %s\n' "$title"
    printf 'repo: %s\nlabels: %s\nbody: %s\n' "$REPO" "$labels" "$body_file"
  fi
}

write_body() {
  local slug="$1"
  local path="$TMP_DIR/${slug}.md"
  cat > "$path"
  printf '%s\n' "$path"
}

body="$(write_body ci-gates <<'EOF'
### Problem Statement

SchroSIM is already positioned as reproducible research software, but the main CI workflow only builds the Python source distribution, checks package metadata, installs the package, and runs `schrosim --help`. That misses the Swift simulator, the SwiftUI Studio target, the Rust runtime, cross-runtime validation, trace SLOs, and benchmark smoke gates described in the developer docs.

### Proposed Solution

Expand `.github/workflows/ci.yml` into a real public confidence gate:

- macOS Swift job: `bash scripts/swift-test.sh`, `swift build --product schrosim-cli`, `swift build --product schrosim-studio`, `swift run schrosim-cli version`.
- Rust job: `cargo test -p schrosim-core`, `cargo run -q -p schrosim-core -- version`.
- Validation job: `bash scripts/cv-validation-suite.sh --runtime both` and `bash scripts/trace-slo-check.sh --max-gates 512 --max-frame-ms 50`.
- Benchmark smoke job with a short `compute-benchmark.sh` run and explicit p95 budget.

### Acceptance Criteria

- Pull requests fail if Swift tests, Rust tests, Studio build, validation suite, or trace SLO fail.
- CI uploads validation and benchmark JSON outputs as artifacts.
- CI status names are stable enough to become branch protection checks.
- The developer guide points to the workflow instead of describing this as a mostly manual release preflight.

### Validation

```bash
bash scripts/swift-test.sh
cargo test -p schrosim-core
bash scripts/cv-validation-suite.sh --runtime both
bash scripts/trace-slo-check.sh --max-gates 512 --max-frame-ms 50
```

### Evidence

- `.github/workflows/ci.yml`
- `docs/13-developer-guide.md`
- `docs/09-validation-and-benchmarks.md`
EOF
)"
create_issue "Add CI gates for Swift, Rust, Studio, validation, and benchmark smoke" "enhancement,good first issue" "$body"

body="$(write_body studio-modules <<'EOF'
### Problem Statement

The Studio architecture document calls for separate Workspace, Canvas, Inspector, Execution, Governance, Audit, and infrastructure boundaries. The current implementation is functional but heavily concentrated in `StudioStore.swift` and `StudioViews.swift`, which makes it harder to evolve SchroSIM from simulator UI into a design tool without regressions.

### Proposed Solution

Refactor Studio into explicit modules that match the design-tool architecture:

- `WorkspaceStore`
- `CanvasStore`
- `InspectorStore`
- `ExecutionStore`
- `GovernanceStore`
- `AuditStore`
- `SharedDesignSystem`
- service protocols for compilation, runtime execution, foundry registry, policy checks, audit, and telemetry.

Keep behavior stable while moving logic behind protocols so each area has focused unit tests.

### Acceptance Criteria

- `StudioStore` becomes an orchestration layer or is replaced by composable stores.
- Existing Studio behavior still passes tests.
- New unit tests cover store transitions without launching the full app.
- The architecture doc is updated with the implemented module paths.
- No public CLI or runtime JSON schema changes are introduced by the refactor.

### Validation

```bash
bash scripts/swift-test.sh
swift build --product schrosim-studio
```

### Evidence

- `studio/docs/SWIFTUI_STUDIO_UI_ARCHITECTURE.md`
- `core-swift/Sources/schrosim-studio/StudioStore.swift`
- `core-swift/Sources/schrosim-studio/StudioViews.swift`
EOF
)"
create_issue "Split Studio into testable stores and service modules" "enhancement" "$body"

body="$(write_body canvas-command-model <<'EOF'
### Problem Statement

SchroSIM Studio has a visible palette and grid canvas, but design work needs editor-grade actions. Current drops mutate a slot directly, replacing any existing node and resetting parameters. There is no command history, no multiselect, no bulk edit path, and beam-splitter relationships are inferred from slot position instead of explicit graph edges.

### Proposed Solution

Implement a command-driven canvas editing model:

- `CanvasCommand` values for insert, replace, move, delete, parameter edit, connect, disconnect, add mode, remove mode, add slot, remove slot.
- Undo/redo timeline backed by immutable command history.
- Multiselect for bulk delete, move, and copy.
- Explicit `CircuitEdge` or connector model for inter-mode gates and classical control links.
- Selection-safe mutations that preserve node parameters unless a user explicitly resets them.

### Acceptance Criteria

- Dragging onto an occupied slot offers replace/move behavior instead of silent replacement.
- Undo and redo work for at least insert, delete, move, and parameter edit.
- Beam splitters and feedback/control links are represented explicitly in the document model.
- Unit tests cover command replay and undo/redo determinism.
- UI tests or store tests cover multiselect delete and move.

### Validation

```bash
bash scripts/swift-test.sh
```

### Evidence

- `core-swift/Sources/schrosim-studio/StudioStore.swift`
- `core-swift/Sources/schrosim-studio/StudioViews.swift`
- `studio/docs/SWIFTUI_STUDIO_UI_ARCHITECTURE.md`
EOF
)"
create_issue "Add a canvas command model with undo, redo, multiselect, and stable graph edits" "enhancement" "$body"

body="$(write_body circuit-document-pdk <<'EOF'
### Problem Statement

Studio can save `.pdk`, `.json`, and `.pdf`, but `.pdk` and `.json` currently serialize the same JSON snapshot payload. For SchroSIM to become a design tool, the design artifact needs a stable schema that can carry nodes, edges, foundry references, policy selections, provenance, display layout, and future design-kit assets.

### Proposed Solution

Create a versioned `CircuitDocument`/PDK schema:

- top-level `document_type`, `schema_version`, and compatibility policy,
- graph nodes and explicit edges,
- foundry profile reference and profile hash,
- backend/runtime defaults,
- KPI policy reference,
- canvas layout state,
- provenance and audit metadata,
- optional packaged assets or future design-kit references.

Add load/save migrations and strict round-trip tests.

### Acceptance Criteria

- `.pdk` has a documented schema distinct from a loose snapshot.
- Loading an older document either migrates or returns a clear compatibility error.
- Save/load round-trip preserves node ids, params, edges, config, policy, and context.
- Invalid documents produce actionable errors.
- Docs include one minimal and one full example PDK payload.

### Validation

```bash
bash scripts/swift-test.sh
swift run schrosim-cli run docs/examples/runtime_default_foundry.json --backend hybrid
```

### Evidence

- `core-swift/Sources/schrosim-studio/CLIService.swift`
- `core-swift/Sources/schrosim-studio/AppModels.swift`
- `docs/04-circuit-ir-and-schema.md`
EOF
)"
create_issue "Define a versioned CircuitDocument and PDK package schema with round-trip tests" "enhancement" "$body"

body="$(write_body trace-playback <<'EOF'
### Problem Statement

The architecture describes a `LivePropagationPlayer` that consumes trace frames for deterministic gate-by-gate playback. The current Studio UI has a `Photon Live` toggle and visual overlays, and `runAction` loads trace output, but there is no playback controller that lets users pause, seek, scrub, change speed, inspect frame metrics, or replay the exact trace as evidence.

### Proposed Solution

Add a trace playback subsystem:

- parse and store trace frames from `schrosim-cli trace`,
- playback controls: play, pause, seek, step, speed,
- frame inspector: gate index, gate type, measurement count, mean photon number, backend, and dropped frame count,
- deterministic replay checksum,
- bounded-memory handling for large traces,
- audit entries for playback actions.

### Acceptance Criteria

- A completed run exposes an interactive frame timeline.
- Same seed and same foundry profile hash reproduce the same frame sequence.
- Playback state does not mutate the circuit design.
- Tests cover trace parsing, frame ordering, and checksum stability.
- The trace SLO script remains the CLI-side performance guard.

### Validation

```bash
bash scripts/trace-slo-check.sh --max-gates 512 --max-frame-ms 50
bash scripts/swift-test.sh
```

### Evidence

- `studio/docs/SWIFTUI_STUDIO_UI_ARCHITECTURE.md`
- `core-swift/Sources/schrosim-studio/StudioStore.swift`
- `core-swift/Sources/schrosim-studio/StudioViews.swift`
- `scripts/trace-slo-check.sh`
EOF
)"
create_issue "Build deterministic trace playback from CLI trace frames in Studio" "enhancement" "$body"

body="$(write_body foundry-remediation <<'EOF'
### Problem Statement

Studio already reads foundry profiles and can block invalid prod runs, but design-tool users need actionable remediation while authoring. Disabled palette entries and validation messages explain some failures, yet there is no guided flow to remap gates, switch backend, choose a compatible foundry profile, or request/record a policy override.

### Proposed Solution

Implement policy-aware remediation:

- validation issues include machine-readable suggested fixes,
- one-click actions for backend switch, profile switch, clamp parameter, remove unsupported gate, or add required measurement,
- policy override drawer for approver/admin roles with reason capture,
- foundry profile detail view with capabilities, max modes, allowed operations, signature status, and validity window,
- tests for prod guardrails and remediation actions.

### Acceptance Criteria

- Every blocking Studio validation error has a stable code and at least one suggested next step.
- Remediation actions append audit entries.
- Prod override requires approver/admin and a non-empty reason.
- Foundry profile selection shows capability differences before run.
- CLI runtime still enforces prod profile checks even if UI state is bypassed.

### Validation

```bash
bash scripts/swift-test.sh
swift run schrosim-cli run docs/examples/runtime_default_foundry.json --backend hybrid
```

### Evidence

- `docs/config/foundry_registry.json`
- `core-swift/Sources/schrosim-studio/StudioStore.swift`
- `core-swift/Sources/schrosim-studio/CLIService.swift`
- `core-rust/schrosim-core/src/main.rs`
EOF
)"
create_issue "Add foundry and policy-aware design remediation flows" "enhancement" "$body"

body="$(write_body preset-catalog <<'EOF'
### Problem Statement

Studio includes useful scientific circuit presets, but they are hard-coded in Swift. As SchroSIM becomes a design tool, presets should be public artifacts that can be reviewed, cited, versioned, validated in CI, and reused by docs, CLI examples, and the Gottesman software site.

### Proposed Solution

Create a public preset catalog under `docs/config` or `docs/examples/design-presets`:

- JSON schema for scientific presets,
- citation and DOI/source metadata,
- recommended backend, seed, mode count, slot count,
- nodes and edges,
- mapping notes and approximation boundaries,
- script to validate every preset compiles and runs.

Update Studio to load presets from the catalog with a fallback only for development.

### Acceptance Criteria

- Presets are data files, not hard-coded arrays.
- CI validates every preset for schema, compile, and at least one runtime backend.
- Studio shows citation, mapping note, and compatibility status from catalog data.
- Docs render a preset gallery from the same source files.
- Adding a new preset requires no Swift source edit.

### Validation

```bash
bash scripts/swift-test.sh
bash scripts/cv-validation-suite.sh --runtime both
```

### Evidence

- `core-swift/Sources/schrosim-studio/StudioStore.swift`
- `docs/examples/`
- `docs/config/`
EOF
)"
create_issue "Move scientific design presets into a public, validated preset catalog" "enhancement" "$body"

body="$(write_body runtime-parity <<'EOF'
### Problem Statement

Studio exposes Swift and Rust runtime choices and attempts a reference-runtime parity comparison after a run. However, the public automated test surface is not yet a broad parity corpus. Rust currently has a very small unit-test surface, while Swift has much broader simulator tests.

### Proposed Solution

Add a checked-in parity corpus and script:

- fixture circuits for Gaussian, loss, thermal, measurement, feedback, QEC, and supported Fock/hybrid paths,
- expected tolerance windows per metric,
- Swift and Rust execution for every supported fixture,
- JSON diff output for mean photon number, final state summary, measurement count, QEC metrics, backend used, and provenance,
- CI job that runs the fast subset on every PR.

### Acceptance Criteria

- `scripts/runtime-parity-suite.sh --runtime both` exists and produces machine-readable output.
- Parity failures identify fixture, metric, expected tolerance, and actual delta.
- Unsupported runtime/backend combinations are explicit skips, not silent passes.
- Rust and Swift version metadata is included in the parity report.
- Studio can reuse the same parity comparison model.

### Validation

```bash
cargo test -p schrosim-core
bash scripts/swift-test.sh
bash scripts/runtime-parity-suite.sh --runtime both
```

### Evidence

- `core-swift/Sources/schrosim-studio/CLIService.swift`
- `core-swift/Sources/schrosim-cli/main.swift`
- `core-rust/schrosim-core/src/main.rs`
- `docs/examples/`
EOF
)"
create_issue "Add a cross-runtime parity corpus for Swift and Rust" "enhancement" "$body"

body="$(write_body evidence-bundles <<'EOF'
### Problem Statement

The public site emphasizes lab-facing prototype evidence. Studio currently keeps run output and audit trail lines in memory with a capped ring buffer. That is useful for the UI, but it is not enough for reviewable design evidence, reproducible experiment handoff, or lab/pre-hardware signoff.

### Proposed Solution

Add an evidence bundle export:

- circuit document,
- runtime input JSON,
- run output JSON,
- trace metadata/checksum,
- foundry profile id/version/hash,
- KPI policy id/version,
- audit trail with actor/action/timestamp/before-after summary,
- bosonic signoff summary,
- environment/tool versions,
- optional PDF report.

Use a deterministic folder or archive layout and include a manifest checksum.

### Acceptance Criteria

- Exporting an evidence bundle creates a self-contained review artifact.
- Audit entries are structured objects, not only display strings.
- Bundle replay command is printed and documented.
- Tests verify manifest contents and checksum stability for a seeded example.
- Sensitive material such as signing keys is never included.

### Validation

```bash
bash scripts/swift-test.sh
swift run schrosim-cli run docs/examples/runtime_default_foundry.json --backend hybrid
```

### Evidence

- `core-swift/Sources/schrosim-studio/StudioStore.swift`
- `core-swift/Sources/schrosim-studio/CLIService.swift`
- `core-swift/Sources/schrosim-studio/CircuitReportPDFRenderer.swift`
- `docs/08-tracing-observability-reproducibility.md`
EOF
)"
create_issue "Persist audit, provenance, and signoff as exportable evidence bundles" "enhancement" "$body"

body="$(write_body docs-design-platform <<'EOF'
### Problem Statement

The README and docs already mention design, compilation, simulation, validation, and Studio. The Gottesman Software site positions the larger program around photonic circuit design, decoder validation, and lab-facing prototype evidence. SchroSIM should make that product direction obvious: it is not only a simulator, it is a design platform for photonic quantum circuit studies.

### Proposed Solution

Update the public narrative and docs structure:

- README language: "simulator plus design platform" with clear boundaries,
- docs landing page split into Design, Compile, Simulate, Validate, Replay,
- Studio quickstart with a design-first example,
- docs page for evidence bundles and foundry-aware workflows,
- screenshots/GIFs generated from current Studio behavior,
- comparison section updated to emphasize design workflow, not only backend execution.

### Acceptance Criteria

- `docs/index.md`, `README.md`, and `docs/14-schrosim-studio.md` tell the same story.
- New users can complete a design-to-result walkthrough without reading source code.
- Claims distinguish implemented behavior from roadmap items.
- `mkdocs build --strict` passes.
- Gottesman site links and SchroSIM docs do not contradict each other.

### Validation

```bash
mkdocs build --strict
```

### Evidence

- `README.md`
- `docs/index.md`
- `docs/14-schrosim-studio.md`
- `studio/docs/SWIFTUI_STUDIO_UI_ARCHITECTURE.md`
- https://gottesman-software.github.io/
EOF
)"
create_issue "Rework public docs and first-run experience around simulator plus design platform" "enhancement" "$body"

if [[ "$APPLY" -eq 0 ]]; then
  cat <<EOF

Dry run complete.
No GitHub issues were created.

To create them:
  bash scripts/create-schrosim-design-platform-issues.sh --apply --repo "$REPO"
EOF
fi
