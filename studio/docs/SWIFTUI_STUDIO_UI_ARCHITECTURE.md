# SwiftUI Studio UI Architecture

## Goal

Define a production-grade SwiftUI application for photonic quantum circuit authoring with:

- drag-and-drop circuit construction
- strict policy and foundry governance integration
- deterministic reproducibility and provenance visibility
- auditability and role-based action controls

This document specifies the component tree, domain contracts, and operational constraints needed to implement the open-source SchroSIM Studio UI.

## 1) App-Level Component Tree

```text
SchroSIMApp
└── StudioAppShell
    ├── GlobalTopBar
    │   ├── WorkspaceSwitcher
    │   ├── ProjectSelector
    │   ├── EnvironmentBadge (dev/stage/prod)
    │   ├── UserRoleBadge (viewer/editor/approver/admin)
    │   ├── RunActions (Validate, Compile, Run, Export)
    │   └── GlobalStatus (dirty, autosave, sync state)
    │
    ├── LeftRail
    │   ├── PaletteSearch
    │   ├── PaletteFilters (Gaussian, Non-Gaussian, Channels, Measurement, Control)
    │   ├── PaletteSection.SourceAndStatePrep
    │   ├── PaletteSection.GaussianOps
    │   ├── PaletteSection.NonGaussianOps
    │   ├── PaletteSection.Channels
    │   ├── PaletteSection.Measurements
    │   ├── PaletteSection.ClassicalControl
    │   └── PaletteCapabilitiesOverlay (disabled-by-backend or disabled-by-policy)
    │
    ├── CenterWorkspace
    │   ├── TimelineHeader
    │   ├── ModeCanvas
    │   │   ├── ModeLaneView[modeIndex]
    │   │   ├── TimeGridOverlay
    │   │   ├── CircuitNodeView[nodeID]
    │   │   ├── InterModeConnectorView (beam splitter/control links)
    │   │   ├── DropTargets (lane, inter-mode, end-of-line)
    │   │   ├── SelectionOverlay
    │   │   └── ValidationAnnotations (errors, warnings, policy violations)
    │   └── MinimapView
    │
    ├── RightInspector
    │   ├── SelectionInspector
    │   │   ├── GateParameterForm
    │   │   ├── ConstraintHints
    │   │   └── PolicyStatusChip
    │   ├── CircuitConfigInspector
    │   │   ├── BackendSelector
    │   │   ├── SeedControl
    │   │   ├── CutoffControl
    │   │   ├── SchemaVersionControl
    │   │   └── FoundryProfileSelector (profile_id/version)
    │   └── ProvenanceInspector
    │       ├── FoundryHash
    │       ├── GitSHA
    │       ├── BackendVersion
    │       └── SignatureStatus
    │
    └── BottomPanel
        ├── ValidationConsole
        ├── RunOutputPanel
        ├── MetricsPanel (latency, backend routing, execution result)
        └── AuditTrailPanel
```

## 2) Drag-and-Drop Circuit Components (Authoring Palette)

These are the authoring components users drag into the canvas:

- `Mode Line`
  - Adds or removes circuit mode lanes
  - Studio rule: lane count edits require validation rerun and policy recheck

- `Phase` (`theta`, `mode`)
- `Squeeze` (`r`, `mode`)
- `Beam Splitter` (`theta`, `mode_a`, `mode_b`)
- `Displace` (`q`, `p`, `mode`)
- `Loss` (`eta`, `mode`)
- `Thermal Loss` (`eta`, `n_th`, `mode`)
- `Measure Homodyne` (`theta`, `mode`)
- `Measure Heterodyne` (`mode`)
- `Feedback Displace` (`on`, `source_value_index`, `gain_q`, `gain_p`, `bias_q`, `bias_p`, `mode`)
- `GKP Decode Displace` (`on`, `source_value_index`, `lattice_spacing`, `target_lattice_index`, `gain_q`, `gain_p`, `bias_q`, `bias_p`, `mode`)
- `Inject Non-Gaussian`
  - `fock` (`n`, `mode`)
  - `cat` (`alpha`, `mode`)
  - `gkp` (`delta`, `mode`)

Studio behavior per palette item:

- availability depends on backend capability + foundry policy + RBAC
- disabled items remain visible with exact reason and remediation
- drag payload carries gate template, schema version, and policy context

## 2.1) Canonical Compiler And Contraction Standard

The UI must treat these as platform defaults and display them in run configuration:

- Compiler pipeline: `foundry-aware-ir-v1`
- Contraction policy: `hybrid_auto`
- Gaussian contraction type: `symplectic_covariance`
- Fock contraction type: `state_vector_left_to_right`

Studio rule:

- In prod environments, these defaults are policy-controlled and not user-editable without approved policy override.

## 3) Studio Interaction Components

Required non-MVP interaction primitives:

- `MultiSelectTool` for bulk node operations
- `CommandPalette` for keyboard-driven insert/search/edit
- `UndoRedoTimeline` with immutable command history
- `ChangeReviewDrawer` for pre-run diff versus last approved circuit
- `PolicyOverrideFlow` requiring approver role and reason
- `SimulationRunTicket` with traceable `run_id`
- `LivePropagationPlayer` for continuous gate-by-gate playback with pause/seek/speed control

`LivePropagationPlayer` contract:

- consumes `trace` frames from execution service (`frame_index`, `gate_index`, `gate_type`, `mean_photon_number`, `measurement_count`)
- supports deterministic replay (same `seed` + same foundry profile hash => identical frame sequence)
- records playback actions (play, pause, seek, speed change) to audit trail

Implemented studio stack controls:

- streaming trace transport (`NDJSON`/`SSE`) for long-running traces
- signed trace artifacts with replay checksum
- RBAC model for trace actions (`view`, `export`, `share`)
- bounded-memory ring buffer + adaptive downsampling for large traces
- CI SLO gate for max gates and max per-frame latency

## 4) Domain Model Contracts (UI-side)

Core model types the SwiftUI app should own:

- `CircuitDocument`
  - `id`, `name`, `schemaVersion`, `modes`, `backend`, `seed`, `cutoff`
  - `foundryProfileRef` (`profileID`, `version`) for prod mode
  - `nodes: [CircuitNode]`, `edges: [CircuitEdge]`
  - `metadata` (`createdBy`, `createdAt`, `updatedAt`, `revision`)

- `CircuitNode`
  - `nodeID`, `kind`, `timeSlot`, `modeRefs`, `parameters`
  - `validationState`, `policyState`

- `ValidationIssue`
  - severity, code, message, nodeRefs, suggestedFix

- `RunProvenance`
  - `foundryProfileHash`, `gitSHA`, `backendVersion`, `seed`
  - `profileID`, `profileVersion`, `profileStatus`, `signatureVerified`

## 5) Service Layer Contracts

Use protocols (injectable for tests):

- `CircuitCompilationService`
  - compile UI graph to CLI JSON schema payload

- `SimulationExecutionService`
  - run/validate calls against `schrosim-cli`
  - supports deterministic run replay by seed

- `FoundryGovernanceService`
  - list/select profiles from registry
  - verify status/signature
  - enforce prod-mode registry constraints

- `PolicyService`
  - RBAC checks (`canInsertGate`, `canRunProd`, `canApproveOverride`)

- `AuditService`
  - append immutable user actions and run events

- `TelemetryService`
  - structured events and latency metrics per run/validation

## 6) State Management Boundaries

Use explicit store separation, not a single global mutable store:

- `WorkspaceStore`: project/workspace/session state
- `CanvasStore`: node graph, selection, drag/drop, zoom
- `InspectorStore`: focused node/forms/validation
- `ExecutionStore`: run queue, output, provenance, metrics
- `GovernanceStore`: foundry profiles, signatures, policy/RBAC decisions

Each store should expose:

- immutable `State`
- typed `Action`
- reducer-like transition function
- side effects delegated to service layer

## 7) Validation and Policy UX (must-have)

- Live validation on edit with debounced compile checks
- Blocking violations:
  - schema incompatibility
  - forbidden gate under current foundry profile
  - invalid profile status/signature in prod mode
- Warnings:
  - backend mismatch fallbacks
  - performance-risk patterns (high mode count, non-gaussian heavy paths)

All issues must include:

- machine code (`POLICY_...`, `SCHEMA_...`, `GATE_...`)
- user-facing explanation
- one-click remediation when possible

## 8) Security and Compliance Hooks

- No prod run without approved/signed foundry profile
- User identity and role attached to run/approval actions
- Audit entries must include: actor, action, timestamp, before/after summary
- Protect secret material:
  - no raw HMAC keys stored in document
  - use keychain/secure env resolution only

## 9) Performance and Reliability Standards

Target UX and reliability gates:

- canvas interaction latency < 16ms at 1k nodes
- validation feedback < 250ms for local edits
- run request to first status < 500ms (local)
- autosave snapshot every 2s with crash recovery
- deterministic replay must reproduce run outputs for same seed + same profile hash

## 10) Implementation Phases (Studio Order)

Phase A: Foundation

- app shell, state stores, command bus, audit event model

Phase B: Canvas + DnD Core

- mode lanes, node placement, connectors, inspector forms

Phase C: Validation + Compilation

- schema checks, gate checks, compile preview, issue console

Phase D: Governance + Prod Controls

- foundry registry selector, signature status, prod run guards

Phase E: Observability + Hardening

- telemetry, run trace IDs, performance budgets, error taxonomy

Phase F: Role-Based Workflows

- approval flow, override flow, change-review, immutable audit export

## 11) SwiftUI Module Layout Recommendation

```text
core-swiftui/
├── AppShell/
├── Canvas/
├── Palette/
├── Inspector/
├── Validation/
├── Execution/
├── Governance/
├── Audit/
├── SharedDesignSystem/
└── Infrastructure/
```

This module split prevents canvas complexity from leaking into governance/security code and keeps testability high.
