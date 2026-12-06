// Circuit document for the web Studio: canvas gates plus photonic components on a lane x slot grid.
// `materialize` emits IR gates in the desktop Studio's order (components of a slot go before the
// gates of that slot, both sorted by lane), and the snapshot format is the desktop's
// `schrosim_circuit_snapshot_v1`, so files move between the two Studios.

import { type FockGate, FockState, defaultCutoff, maxCutoff } from "./fock";
import { type Comparator, type FeedForwardRecord, type IRGate, type MeasurementRecord, GaussianState, SplitMix64, defaultSeed, simulate } from "./gaussian";
import {
  type Issue,
  type NoiseSample,
  type PhotonicComponent,
  type PhotonicProcess,
  componentGates,
  componentIssues,
  defaultProcess,
  type Detector,
  type Detuning,
  detectorsOf,
  isComponentKind,
  kindInfo,
  lanes,
  makeComponent,
  newId,
  perturbComponents,
  spectralParams,
} from "./photonic";
import { type ClickStatistics, clickStatisticsMulti } from "./clicks";
import { type PNRStatistics, pnrStatisticsMulti } from "./pnr";
import { schmidtDecomposition, simulationWeights } from "./spectral";
import { importNetlist, isNetlist } from "./netlist";

export type GateKind =
  | "source_vacuum"
  | "source_coherent"
  | "source_squeezed"
  | "phase"
  | "squeeze"
  | "beam_splitter"
  | "displace"
  | "loss"
  | "thermal_loss"
  | "inject_fock"
  | "inject_cat"
  | "inject_gkp"
  | "measure_homodyne"
  | "measure_heterodyne"
  | "feedback_displace"
  | "if_then";

export type PaletteSection = "source" | "gaussian" | "nonGaussian" | "channels" | "measurements" | "control";

export interface ParamInfo { label: string; default: number; min: number; max: number; integer?: boolean }

export interface GateInfo {
  kind: GateKind;
  name: string;
  hoverName: string;
  /** Short typeset symbol shown under the tile. */
  symbol: string;
  /** Icon key (src/ui/icons.tsx). */
  icon: string;
  section: PaletteSection;
  paramA?: ParamInfo;
  paramB?: ParamInfo;
  summary: string;
  /**
   * What the gate does to the state, as the engine applies it (tests/gates.test.ts checks every line).
   * Convention: hbar = 1, q = (a + a†)/√2, p = (a − a†)/(i√2), vacuum covariance I/2.
   */
  definition: string[];
}

// Kinds, parameters and ranges are the desktop Studio's (AppModels.swift GateKind); names and symbols
// follow the usual continuous-variable notation.
export const gateKinds: GateInfo[] = [
  { kind: "source_vacuum", name: "Vacuum", hoverName: "Vacuum |0⟩", symbol: "|0⟩", icon: "ps.vacuum", section: "source",
    summary: "Vacuum input (no operation)",
    definition: ["Every lane starts in vacuum: mean 0, covariance I/2, ⟨n⟩ = 0.", "This tile marks the input and applies nothing."] },
  { kind: "source_coherent", name: "Coherent State", hoverName: "Coherent State |α⟩", symbol: "|α⟩", icon: "ps.coherent", section: "source",
    summary: "Coherent state: vacuum displaced by (q, p)",
    paramA: { label: "q (mean)", default: 0.3, min: -2, max: 2 }, paramB: { label: "p (mean)", default: 0, min: -2, max: 2 },
    definition: ["Adds (q, p) to the mean; the covariance is unchanged.", "On vacuum this is the coherent state |α⟩ with α = (q + i p)/√2 and ⟨n⟩ = |α|²."] },
  { kind: "source_squeezed", name: "Squeezed Vacuum", hoverName: "Squeezed Vacuum S(r)|0⟩", symbol: "S|0⟩", icon: "ps.squeezed", section: "source",
    summary: "Squeezed vacuum, squeezed along q",
    paramA: { label: "r (squeezing)", default: 0.6, min: 0, max: 1.5 },
    definition: ["q → e^(−r) q, p → e^(r) p.", "On vacuum: Var(q) = e^(−2r)/2, Var(p) = e^(2r)/2, ⟨n⟩ = sinh² r."] },
  { kind: "phase", name: "Phase Rotation", hoverName: "Phase Rotation R(θ)", symbol: "R(θ)", icon: "ps.rotate", section: "gaussian",
    summary: "Rotates one mode in phase space by θ",
    paramA: { label: "θ (rotation, rad)", default: 0, min: -Math.PI, max: Math.PI },
    definition: ["a → e^(iθ) a.", "(q, p) → (q cos θ − p sin θ, q sin θ + p cos θ): counter-clockwise for θ > 0."] },
  { kind: "squeeze", name: "Squeezer", hoverName: "Squeezer S(r)", symbol: "S(r)", icon: "ps.squeeze", section: "gaussian",
    summary: "Single-mode squeezing along q",
    paramA: { label: "r (squeezing)", default: 0.8, min: 0, max: 1.5 },
    definition: ["q → e^(−r) q, p → e^(r) p.", "a → a cosh r − a† sinh r. Noise reduction in q: 20 r log₁₀ e dB."] },
  { kind: "beam_splitter", name: "Beam Splitter", hoverName: "Beam Splitter BS(θ)", symbol: "BS(θ)", icon: "opt.bs", section: "gaussian",
    summary: "Mixes two modes; θ = π/4 is 50:50",
    paramA: { label: "θ (mixing angle, rad)", default: 0.25, min: 0, max: Math.PI / 2 },
    definition: ["a → a cos θ − b sin θ, b → a sin θ + b cos θ (a is the lower lane number).", "Transmission cos² θ, reflection sin² θ; real coefficients, so add phase rotations for other splitter phases."] },
  { kind: "displace", name: "Displacement", hoverName: "Displacement D(α)", symbol: "D(α)", icon: "ps.displace", section: "gaussian",
    summary: "Shifts the state in phase space by (q, p)",
    paramA: { label: "q shift", default: 0.35, min: -2, max: 2 }, paramB: { label: "p shift", default: 0.2, min: -2, max: 2 },
    definition: ["(q, p) → (q + q₀, p + p₀); the covariance is unchanged.", "This is D(α) with α = (q₀ + i p₀)/√2."] },
  { kind: "loss", name: "Loss", hoverName: "Loss η", symbol: "η", icon: "opt.loss", section: "channels",
    summary: "Pure loss: a beam splitter of transmission η to vacuum",
    paramA: { label: "η (transmission)", default: 0.9, min: 0, max: 1 },
    definition: ["a → √η a + √(1 − η) v, with v in vacuum.", "Mean → √η · mean, V → η V + (1 − η) I/2, ⟨n⟩ → η ⟨n⟩."] },
  { kind: "inject_fock", name: "Fock State", hoverName: "Fock State |n⟩", symbol: "|n⟩", icon: "ps.fock", section: "nonGaussian",
    summary: "Photon-number state with exactly n photons (Fock path: one lane)",
    paramA: { label: "n (photons)", default: 1, min: 1, max: 30, integer: true },
    definition: [
      "Sets the lane to the number state |n⟩, replacing whatever came before. n is rounded to a whole number ≥ 1.",
      "P(n) = 1, ⟨n⟩ = n, Var(q) = Var(p) = n + ½. The Wigner function at the origin is (−1)ⁿ/π, negative for odd n.",
      "Runs on the runtime's Fock path: a single lane as a state vector in the number basis up to the cutoff, with only phase rotation and displacement gates.",
      "On this path the runtime rotates the other way: R(θ) takes a → e^(−iθ) a (clockwise), opposite to its Gaussian path.",
    ] },
  { kind: "inject_cat", name: "Cat State", hoverName: "Even Cat State |α⟩ + |−α⟩", symbol: "|cat⟩", icon: "ps.cat", section: "nonGaussian",
    summary: "Even superposition of the coherent states |α⟩ and |−α⟩ (Fock path: one lane)",
    paramA: { label: "α (real amplitude)", default: 1.5, min: -4, max: 4 },
    definition: [
      "Sets the lane to the even cat state (|α⟩ + |−α⟩)/N with α real, replacing whatever came before. The two blobs sit at q = ±√2 α.",
      "Only even photon numbers occur: parity ⟨(−1)ⁿ⟩ = 1, ⟨n⟩ = α² tanh α².",
      "Runs on the runtime's Fock path: a single lane as a state vector in the number basis up to the cutoff, with only phase rotation and displacement gates.",
      "On this path the runtime rotates the other way: R(θ) takes a → e^(−iθ) a (clockwise), opposite to its Gaussian path.",
    ] },
  { kind: "inject_gkp", name: "GKP Noise Model", hoverName: "GKP State, effective noise model δ", symbol: "GKP δ", icon: "ps.gkp", section: "nonGaussian",
    summary: "The runtime's effective GKP model: Gaussian noise of variance δ² on q and p. Not a grid state.",
    paramA: { label: "δ (noise standard deviation)", default: 0.3, min: 0.001, max: 2 },
    definition: [
      "Adds Gaussian noise of variance δ² to both quadratures of the lane: V → V + δ² I. The mean is unchanged and ⟨n⟩ grows by δ².",
      "This is how the runtime's Gaussian simulator treats a GKP injection: the finite-energy noise of a GKP state, without the state. No grid of peaks and no Wigner negativity is simulated.",
      "It does not replace the lane's state, and it works with any number of lanes and every Gaussian gate.",
    ] },
  { kind: "thermal_loss", name: "Thermal Loss", hoverName: "Thermal Loss η, n̄", symbol: "η,n̄", icon: "opt.thermal", section: "channels",
    summary: "Loss into an environment holding n̄ thermal photons",
    paramA: { label: "η (transmission)", default: 0.85, min: 0, max: 1 }, paramB: { label: "n̄ (thermal photons)", default: 0.1, min: 0, max: 5 },
    definition: ["a → √η a + √(1 − η) e, with e in a thermal state of n̄ photons.", "Mean → √η · mean, V → η V + (1 − η)(n̄ + ½) I, ⟨n⟩ → η ⟨n⟩ + (1 − η) n̄."] },
  { kind: "measure_homodyne", name: "Homodyne Measurement", hoverName: "Homodyne Measurement x(φ)", symbol: "x(φ)", icon: "ps.homodyne", section: "measurements",
    summary: "Measures one quadrature and conditions the other lanes on the result",
    paramA: { label: "φ (quadrature angle, rad)", default: 0, min: -Math.PI, max: Math.PI },
    definition: [
      "Measures x = q cos φ + p sin φ (φ = 0 is q, φ = π/2 is p). One shot is drawn from N(⟨x⟩, Var x) with the run's seed.",
      "The other lanes are conditioned on the outcome y: mean → mean + C (y − ⟨x⟩)/Var x, V → V − C Cᵀ/Var x, with C their covariance with x.",
      "The measured lane is used up: what the engine keeps there is a record of the outcome, not a physical state.",
    ] },
  { kind: "measure_heterodyne", name: "Heterodyne Measurement", hoverName: "Heterodyne Measurement (q, p)", symbol: "q,p", icon: "ps.heterodyne", section: "measurements",
    summary: "Measures both quadratures with one unit of vacuum noise and conditions the other lanes",
    definition: [
      "Measures q and p together. One shot is drawn from N(mean, V + I/2): the extra I/2 is the vacuum noise of measuring both.",
      "The other lanes are conditioned on the outcome y: mean → mean + C (V + I/2)⁻¹ (y − mean), V → V − C (V + I/2)⁻¹ Cᵀ.",
      "The measured lane is used up: what the engine keeps there is a record of the outcome, not a physical state.",
    ] },
  { kind: "feedback_displace", name: "Feed-forward Displacement", hoverName: "Feed-forward Displacement D(g·y)", symbol: "D(gy)", icon: "ckt.feedforward", section: "control",
    summary: "Displaces this lane in proportion to an earlier measurement outcome",
    paramA: { label: "g_q (gain on q)", default: 1, min: -3, max: 3 }, paramB: { label: "g_p (gain on p)", default: 0, min: -3, max: 3 },
    definition: [
      "Reads one outcome y of an earlier measurement and displaces this lane: q → q + g_q y, p → p + g_p y.",
      "The covariance is unchanged, so with the right gain the outcome-dependent mean of a conditioned lane is cancelled in every shot.",
    ] },
  { kind: "if_then", name: "Conditional Phase", hoverName: "Conditional Phase: if y, R(θ)", symbol: "if R(θ)", icon: "ckt.control", section: "control",
    summary: "Applies a phase rotation when an earlier measurement outcome meets a condition",
    paramA: { label: "θ (rotation, rad)", default: Math.PI, min: -Math.PI, max: Math.PI },
    definition: [
      "Reads one outcome y of an earlier measurement and applies R(θ) to this lane if the condition holds (y > t, y ≥ t, y < t or y ≤ t).",
      "With the condition set to Always the rotation is applied in every shot, as the desktop Studio does.",
    ] },
];

/** Numbers that follow from a gate's current parameters, for the inspector. */
export function gateDerived(g: CanvasGate): { label: string; value: string }[] {
  const f = (x: number, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : "∞");
  const dB = (eta: number) => (eta > 0 ? `${f(-10 * Math.log10(eta), 3)} dB` : "∞ dB");
  switch (g.kind) {
    case "source_vacuum": return [];
    case "source_coherent":
    case "displace": {
      const n = (g.a * g.a + g.b * g.b) / 2;
      const rows = [{ label: "α", value: `${f(g.a / Math.SQRT2)} ${g.b < 0 ? "−" : "+"} ${f(Math.abs(g.b) / Math.SQRT2)} i` }, { label: "|α|²", value: f(n) }];
      return rows;
    }
    case "source_squeezed":
    case "squeeze":
      return [
        { label: "Squeezing", value: `${f(20 * Math.log10(Math.E) * g.a, 3)} dB` },
        { label: "Var(q) / Var(p) on vacuum", value: `${f(Math.exp(-2 * g.a) / 2)} / ${f(Math.exp(2 * g.a) / 2)}` },
        { label: "⟨n⟩ on vacuum", value: f(Math.sinh(g.a) ** 2) },
      ];
    case "phase": return [{ label: "Rotation", value: `${f((g.a * 180) / Math.PI, 2)}°` }];
    case "beam_splitter":
      return [{ label: "Transmission cos² θ", value: f(Math.cos(g.a) ** 2) }, { label: "Reflection sin² θ", value: f(Math.sin(g.a) ** 2) }];
    case "loss": return [{ label: "Loss", value: dB(g.a) }];
    case "thermal_loss":
      return [{ label: "Loss", value: dB(g.a) }, { label: "Photons added (1 − η) n̄", value: f((1 - g.a) * g.b) }];
    case "inject_fock": {
      const n = fockNumber(g);
      return [{ label: "Photons", value: String(n) }, { label: "Var(q) = Var(p)", value: f(n + 0.5) }, { label: "Wigner function at the origin", value: f((n % 2 ? -1 : 1) / Math.PI) }];
    }
    case "inject_cat": {
      const a2 = g.a * g.a;
      return [{ label: "⟨n⟩ = α² tanh α²", value: f(a2 * Math.tanh(a2)) }, { label: "Blob centres q", value: `± ${f(Math.SQRT2 * Math.abs(g.a))}` }, { label: "Overlap ⟨α|−α⟩", value: Math.exp(-2 * a2).toExponential(3) }];
    }
    case "inject_gkp": {
      const d = gkpDelta(g);
      return [{ label: "Added variance δ²", value: f(d * d) }, { label: "Relative to vacuum (½)", value: `${f(10 * Math.log10((0.5 + d * d) / 0.5), 3)} dB` }, { label: "Photons added", value: f(d * d) }];
    }
    case "measure_homodyne":
      return [{ label: "Quadrature", value: `${f(Math.cos(g.a))} q ${Math.sin(g.a) < 0 ? "−" : "+"} ${f(Math.abs(Math.sin(g.a)))} p` }, { label: "Vacuum variance", value: "0.5000" }];
    case "measure_heterodyne":
      return [{ label: "Vacuum variance of each outcome", value: "1.0000" }];
    case "feedback_displace":
      return [{ label: "Displacement for y = 1", value: `(${f(g.a)}, ${f(g.b)})` }];
    case "if_then": return [{ label: "Rotation when applied", value: `${f((g.a * 180) / Math.PI, 2)}°` }];
  }
}

/** Desktop gates the web Studio cannot run (none at present). */
export const desktopOnlyGates: { kind: string; name: string; symbol: string; icon: string; section: PaletteSection; summary: string }[] = [];

/** Photon number of a Fock tile, as the desktop Studio emits it: rounded, at least 1. */
export const fockNumber = (g: CanvasGate): number => Math.max(1, Math.round(g.a));
/** Noise standard deviation of a GKP tile, as the desktop Studio emits it. */
export const gkpDelta = (g: CanvasGate): number => Math.max(0.001, Math.abs(g.a));

const gateMap = new Map(gateKinds.map((g) => [g.kind, g]));
export const gateInfo = (k: GateKind): GateInfo => gateMap.get(k)!;
export const isGateKind = (k: string): k is GateKind => gateMap.has(k as GateKind);

export interface CanvasGate {
  id: string;
  kind: GateKind;
  mode: number;
  /** Second lane of a beam splitter (any other lane). */
  mode2?: number;
  slot: number;
  a: number;
  b: number;
  /** Feed-forward gates only: which outcome they read and when they act. */
  control?: GateControl;
}

export interface GateControl {
  /** Id of the measurement gate to read; the latest earlier measurement when not set. */
  source?: string;
  /** 0 = homodyne outcome or heterodyne q, 1 = heterodyne p. */
  valueIndex?: number;
  /** Conditional gates: when to act. */
  comparator?: Comparator | "always";
  threshold?: number;
}

export const isControl = (g: CanvasGate): boolean => g.kind === "feedback_displace" || g.kind === "if_then";

export function makeGate(kind: GateKind, mode: number, slot: number, opts: Partial<CanvasGate> = {}): CanvasGate {
  const info = gateInfo(kind);
  return {
    id: opts.id ?? newId(),
    kind,
    mode,
    slot,
    mode2: kind === "beam_splitter" ? (opts.mode2 ?? mode + 1) : undefined,
    a: opts.a ?? info.paramA?.default ?? 0,
    b: opts.b ?? info.paramB?.default ?? 0,
    ...(kind === "feedback_displace" ? { control: opts.control ?? { valueIndex: 0 } } : {}),
    ...(kind === "if_then" ? { control: opts.control ?? { valueIndex: 0, comparator: "gt" as const, threshold: 0 } } : {}),
  };
}

export function gateLanes(g: CanvasGate): number[] {
  if (g.kind !== "beam_splitter" || g.mode2 === undefined) return [g.mode];
  const lo = Math.min(g.mode, g.mode2), hi = Math.max(g.mode, g.mode2);
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}

export interface CircuitDoc {
  name: string;
  modes: number;
  slots: number;
  gates: CanvasGate[];
  components: PhotonicComponent[];
  process: PhotonicProcess;
  notes: string[];
  /** Seed of the measurement outcomes (set by the app for a run; not stored in snapshots). */
  seed?: number;
  /** Size of the number basis on the Fock path (levels 0 ... cutoff − 1); the runtime's default of 20 when not set. */
  cutoff?: number;
}

/** A circuit with a Fock or cat state runs on the Fock path (the runtime routes it the same way). */
export const isFockPath = (doc: CircuitDoc): boolean => doc.gates.some((g) => g.kind === "inject_fock" || g.kind === "inject_cat");
export const cutoffOf = (doc: CircuitDoc): number => doc.cutoff ?? defaultCutoff;
const fockTypes: readonly string[] = ["phase", "displace", "inject_fock", "inject_cat"];

export const emptyDoc = (modes = 4, slots = 10): CircuitDoc => ({
  name: "Untitled circuit",
  modes,
  slots,
  gates: [],
  components: [],
  process: defaultProcess(),
  notes: [],
});

export const maxModes = 32;
export const maxSlots = 160;

// ---------------------------------------------------------------- materialize

/** Gates in the order they run: by slot, then by lane. */
export const orderedGates = (doc: CircuitDoc): CanvasGate[] =>
  [...doc.gates].sort((x, y) => (x.slot === y.slot ? Math.min(...gateLanes(x)) - Math.min(...gateLanes(y)) : x.slot - y.slot));

/**
 * The measurement a feed-forward gate reads: the one it names, or the latest one in an earlier slot.
 * `index` is the measurement's position among the measurements of the run; null when there is none
 * (or the named one is not an earlier measurement).
 */
export function controlSource(doc: CircuitDoc, g: CanvasGate): { gate: CanvasGate; index: number } | null {
  const measurements = orderedGates(doc).filter(isMeasurement);
  const earlier = measurements.filter((m) => m.slot < g.slot);
  const gate = g.control?.source ? earlier.find((m) => m.id === g.control!.source) : earlier[earlier.length - 1];
  return gate ? { gate, index: measurements.indexOf(gate) } : null;
}

/** `on` is the index of the measurement a feed-forward gate reads (see controlSource). */
export function gateToIR(g: CanvasGate, on = -1): IRGate | null {
  switch (g.kind) {
    case "feedback_displace":
      return { type: "feedback_displace", on, source_value_index: g.control?.valueIndex ?? 0, gain_q: g.a, gain_p: g.b, bias_q: 0, bias_p: 0, mode: g.mode };
    case "if_then": {
      const c = g.control?.comparator ?? "always";
      const condition = c === "always" ? {} : { on_value_index: g.control?.valueIndex ?? 0, on_comparator: c, on_threshold: g.control?.threshold ?? 0 };
      return { type: "if_then", on, ...condition, apply_type: "phase", apply_mode: g.mode, apply_theta: g.a };
    }
    case "source_vacuum": return null;
    case "source_coherent": return { type: "displace", q: g.a, p: g.b, mode: g.mode };
    case "source_squeezed": return { type: "squeeze", r: g.a, mode: g.mode };
    case "phase": return { type: "phase", theta: g.a, mode: g.mode };
    case "squeeze": return { type: "squeeze", r: g.a, mode: g.mode };
    case "beam_splitter": {
      const other = g.mode2 ?? g.mode + 1;
      // Desktop convention: mode_a is the lower lane index.
      return { type: "beam_splitter", theta: g.a, mode_a: Math.min(g.mode, other), mode_b: Math.max(g.mode, other) };
    }
    case "displace": return { type: "displace", q: g.a, p: g.b, mode: g.mode };
    case "loss": return { type: "loss", eta: g.a, mode: g.mode };
    case "thermal_loss": return { type: "thermal_loss", eta: g.a, n_th: g.b, mode: g.mode };
    case "inject_fock": return { type: "inject_fock", n: fockNumber(g), mode: g.mode };
    case "inject_cat": return { type: "inject_cat", alpha: g.a, mode: g.mode };
    case "inject_gkp": return { type: "inject_gkp", delta: gkpDelta(g), mode: g.mode };
    case "measure_homodyne": return { type: "measure_homodyne", theta: g.a, mode: g.mode };
    case "measure_heterodyne": return { type: "measure_heterodyne", mode: g.mode };
  }
}

export function isMeasurement(g: CanvasGate): boolean { return g.kind === "measure_homodyne" || g.kind === "measure_heterodyne"; }
export const hasMeasurements = (doc: CircuitDoc): boolean => doc.gates.some(isMeasurement);

/**
 * One spectral (Schmidt) mode of the ring sources: every ring's squeezing is scaled by `ringScale`
 * (the Schmidt coefficient), and outside the first mode the canvas sources and thermal noise are
 * left out, so that they are counted once.
 */
export interface SpectralSlice {
  ringScale: number;
  primary: boolean;
  detuning?: Detuning;
  /**
   * Outside the first mode: whether each conditional gate was applied in the first mode's shot, in
   * gate order. The decision is classical, so the gate acts on every spectral mode alike.
   */
  decisions?: boolean[];
}

function sliceGate(g: IRGate, slice: SpectralSlice): IRGate | null {
  if (slice.primary) return g;
  if (g.type === "squeeze" || g.type === "displace" || g.type === "measure_homodyne" || g.type === "measure_heterodyne") return null;
  if (g.type === "feedback_displace" || g.type === "if_then" || g.type === "classical_control") return null;
  if (g.type === "thermal_loss") return { type: "loss", eta: g.eta, mode: g.mode };
  // added noise, like the thermal photons, is counted once
  if (g.type === "inject_gkp") return null;
  return g;
}

export function materialize(doc: CircuitDoc, components = doc.components, slice: SpectralSlice = { ringScale: 1, primary: true }): IRGate[] {
  const out: IRGate[] = [];
  const nodes = orderedGates(doc);
  const pending = [...components].sort((x, y) => (x.slot === y.slot ? x.mode - y.mode : x.slot - y.slot));
  const flush = (slot: number) => {
    while (pending.length > 0 && pending[0].slot <= slot) out.push(...componentGates(pending.shift()!, doc.process, slice.ringScale, slice.detuning));
  };
  let conditional = 0;
  for (const g of nodes) {
    flush(g.slot);
    const ir = gateToIR(g, isControl(g) ? (controlSource(doc, g)?.index ?? -1) : -1);
    if (!slice.primary && g.kind === "if_then") {
      // the phase rotation is applied to this spectral mode whenever the first mode's shot applied it
      if (slice.decisions?.[conditional++]) out.push({ type: "phase", theta: g.a, mode: g.mode });
      continue;
    }
    const kept = ir && sliceGate(ir, slice);
    if (kept) out.push(kept);
  }
  flush(Number.POSITIVE_INFINITY);
  return out;
}

export function irDocument(doc: CircuitDoc): Record<string, unknown> {
  return {
    schema_version: 1,
    // the seed fixes the measurement outcomes, so it is written only when there is something to sample
    ...(hasMeasurements(doc) ? { seed: doc.seed ?? defaultSeed } : {}),
    modes: doc.modes,
    backend: isFockPath(doc) ? "fock" : "gaussian",
    ...(isFockPath(doc) ? { cutoff: cutoffOf(doc) } : {}),
    initial_state: "vacuum",
    foundry: {
      name: "web-studio",
      max_modes: Math.max(doc.modes, 1),
      max_squeezing_r: 3,
      allow_non_gaussian: doc.gates.some((g) => gateInfo(g.kind).section === "nonGaussian"),
      allow_measurements: true,
      inject_mode_loss: false,
    },
    metadata: { source: "schrosim-web-studio", circuit: doc.name },
    gates: materialize(doc),
  };
}

// ---------------------------------------------------------------- validation

export function validate(doc: CircuitDoc): Issue[] {
  const issues: Issue[] = [];
  const gateCells = new Map<string, string>();
  for (const g of doc.gates) {
    const info = gateInfo(g.kind);
    const err = (code: string, message: string, severity: Issue["severity"] = "error") => issues.push({ severity, code, message, itemId: g.id });
    for (const m of gateLanes(g)) {
      if (m < 0 || m >= doc.modes) err("GATE_MODE_OUT_OF_RANGE", `${info.name} on lane ${m} is outside the ${doc.modes} lanes.`);
      const key = `${m}:${g.slot}`;
      if (gateCells.has(key)) err("GATE_OVERLAP", `${info.name} overlaps another gate at lane ${m}, slot ${g.slot}.`);
      gateCells.set(key, g.id);
    }
    if (g.kind === "beam_splitter" && (g.mode2 === undefined || g.mode2 === g.mode)) err("GATE_BS_LANES", "Beam splitter needs two different lanes.");
    if ((g.kind === "loss" || g.kind === "thermal_loss") && !(g.a >= 0 && g.a <= 1)) err("GATE_ETA_RANGE", `${info.name}: η must be in [0, 1].`);
    if (g.kind === "thermal_loss" && !(g.b >= 0)) err("GATE_NTH_RANGE", "Thermal loss: n̄ must be ≥ 0.");
    if (!Number.isFinite(g.a) || !Number.isFinite(g.b)) err("GATE_PARAM_NAN", `${info.name}: parameter is not a number.`);
  }
  // Fock path: what the runtime's router accepts
  if (isFockPath(doc)) {
    const first = doc.gates.find((g) => g.kind === "inject_fock" || g.kind === "inject_cat")!;
    const cutoff = cutoffOf(doc);
    if (doc.modes !== 1) {
      issues.push({ severity: "error", code: "FOCK_SINGLE_MODE", itemId: first.id,
        message: `Fock and cat states run on the Fock path, which has a single lane (this circuit has ${doc.modes}). Set Mode Count to 1, or remove the state.` });
    }
    if (!Number.isInteger(cutoff) || cutoff < 1 || cutoff > maxCutoff) {
      issues.push({ severity: "error", code: "FOCK_CUTOFF", itemId: first.id, message: `The Fock cutoff must be a whole number from 1 to ${maxCutoff}.` });
    }
    for (const g of doc.gates) {
      const ir = gateToIR(g);
      if (ir && !fockTypes.includes(ir.type)) {
        issues.push({ severity: "error", code: "FOCK_UNSUPPORTED_GATE", itemId: g.id,
          message: `${gateInfo(g.kind).name} is not available on the Fock path. It supports phase rotation, displacement, Fock and cat states.` });
      }
      if (g.kind === "inject_fock" && fockNumber(g) >= cutoff) {
        issues.push({ severity: "error", code: "FOCK_CUTOFF", itemId: g.id, message: `|${fockNumber(g)}⟩ needs a cutoff above ${fockNumber(g)} (the cutoff is ${cutoff}).` });
      }
    }
    for (const c of doc.components) {
      const types = [...new Set(componentGates(c, doc.process).map((g) => g.type))].filter((t) => !fockTypes.includes(t));
      if (types.length > 0) {
        issues.push({ severity: "error", code: "FOCK_UNSUPPORTED_GATE", itemId: c.id,
          message: `${c.label} is not available on the Fock path (it needs ${types.join(", ")}). The Fock path supports phase rotation and displacement only.` });
      }
    }
  }
  // Measurements
  const measured = new Map<number, CanvasGate>();
  for (const g of doc.gates) if (isMeasurement(g) && (!measured.has(g.mode) || measured.get(g.mode)!.slot > g.slot)) measured.set(g.mode, g);
  if (measured.size > 0) {
    const late = (lanes: number[], slot: number, id: string, name: string) => {
      for (const m of lanes) {
        const first = measured.get(m);
        if (first && slot > first.slot && first.id !== id) {
          issues.push({ severity: "warning", code: "AFTER_MEASUREMENT", itemId: id,
            message: `${name} comes after the measurement of lane ${m} (slot ${first.slot}). A measured lane is used up, so results on it are not physical.` });
          return;
        }
      }
    };
    for (const g of doc.gates) late(gateLanes(g), g.slot, g.id, gateInfo(g.kind).name);
    for (const c of doc.components) late(Array.from({ length: c.span }, (_, i) => c.mode + i), c.slot, c.id, c.label);
  }
  // Feed-forward
  for (const g of doc.gates) {
    if (!isControl(g)) continue;
    const name = gateInfo(g.kind).name;
    const err = (code: string, message: string) => issues.push({ severity: "error", code, message, itemId: g.id });
    const source = controlSource(doc, g);
    if (!source) {
      err("FEEDFORWARD_NO_MEASUREMENT", g.control?.source
        ? `${name}: the measurement it reads is missing or not in an earlier slot.`
        : `${name} needs a measurement in an earlier slot to read.`);
      continue;
    }
    const index = g.control?.valueIndex ?? 0;
    if (index !== 0 && !(index === 1 && source.gate.kind === "measure_heterodyne")) {
      err("FEEDFORWARD_VALUE", `${name}: a homodyne measurement has one outcome; the p outcome exists only for heterodyne.`);
    }
    if (g.kind === "if_then" && (g.control?.comparator ?? "always") !== "always" && !Number.isFinite(g.control?.threshold ?? 0)) {
      err("FEEDFORWARD_THRESHOLD", `${name}: the threshold is not a number.`);
    }
    if (source.gate.mode === g.mode) {
      issues.push({ severity: "warning", code: "FEEDFORWARD_SAME_LANE", itemId: g.id, message: `${name} acts on the lane it reads from, which was used up by the measurement.` });
    }
  }
  issues.push(...componentIssues(doc.components, doc.process, doc.modes, (m, s) => gateCells.has(`${m}:${s}`)));
  for (const c of doc.components) {
    if (c.slot >= doc.slots) issues.push({ severity: "error", code: "PHOTONIC_SLOT_OUT_OF_RANGE", message: `${c.label} is past the last slot.`, itemId: c.id });
  }
  return issues;
}

// ---------------------------------------------------------------- run

export interface SpectralSummary {
  purity: number;
  schmidtNumber: number;
  /** Normalised Schmidt weights of the simulated modes (they sum to 1). */
  weights: number[];
  /** Share of the photon pairs carried by the simulated modes before renormalisation. */
  captured: number;
}

/**
 * Schmidt weights to simulate, or null when the circuit runs as a single spectral mode (the option
 * is off or there is no ring source).
 */
export function spectralSummary(doc: CircuitDoc): SpectralSummary | null {
  if (!doc.process.spectral_modes || !doc.components.some((c) => c.kind === "ring_sfwm")) return null;
  const d = schmidtDecomposition(spectralParams(doc.process));
  const weights = simulationWeights(d);
  return { purity: d.purity, schmidtNumber: d.schmidtNumber, weights, captured: d.weights.slice(0, weights.length).reduce((a, b) => a + b, 0) };
}

/** Final state of every simulated spectral mode (one state when `spectral` is null). */
export function simulateModes(doc: CircuitDoc, spectral: SpectralSummary | null, components = doc.components, detuning?: Detuning, generator?: SplitMix64): GaussianState[] {
  if (isFockPath(doc)) throw new Error("This analysis runs on the Gaussian engine and is not available for a circuit with a Fock or cat state.");
  const rng = generator ?? new SplitMix64(doc.seed ?? defaultSeed);
  if (!spectral) return [simulate(doc.modes, materialize(doc, components, { ringScale: 1, primary: true, detuning }), rng)];
  // Measurements and feed-forward displacements act on the first spectral mode: that is the mode the
  // local oscillator is matched to, and the other modes are orthogonal to it.
  const first = simulate(doc.modes, materialize(doc, components, { ringScale: Math.sqrt(spectral.weights[0]), primary: true, detuning }), rng);
  const decisions = first.feedForward.filter((f) => f.kind === "conditional").map((f) => f.applied);
  return [first, ...spectral.weights.slice(1).map((w) => simulate(doc.modes, materialize(doc, components, { ringScale: Math.sqrt(w), primary: false, detuning, decisions }), rng))];
}

/** Result of the Fock path: the state vector of the single lane. */
export interface FockRun {
  cutoff: number;
  state: FockState;
  /** P(n) for n = 0 ... cutoff − 1. */
  probabilities: number[];
  /** ⟨(−1)ⁿ⟩ = π W(0, 0). */
  parity: number;
  /** Quadrature mean and covariance [Vqq, Vqp, Vpp]. They do not determine the state: it is not Gaussian. */
  moments: { q: number; p: number; cov: [number, number, number] };
  /**
   * Largest population found in the top two levels after any gate. The runtime renormalises the
   * truncated state, so this is the only sign that the cutoff is too small.
   */
  edge: number;
}

/** Above this population at the top of the number basis the result depends on the cutoff. */
export const fockEdgeTolerance = 1e-6;

function runFock(doc: CircuitDoc, gates: IRGate[], t0: number): RunResult {
  const cutoff = cutoffOf(doc);
  const fock = new FockState(cutoff);
  let edge = 0;
  gates.forEach((g, i) => {
    if (!fockTypes.includes(g.type)) throw new Error(`gate ${i} (${g.type}) is not available on the Fock path`);
    try { fock.apply(g as FockGate); } catch (e) { throw new Error(`gate ${i} (${g.type}): ${(e as Error).message}`); }
    const p = fock.probabilities();
    edge = Math.max(edge, p[cutoff - 1] + (cutoff > 2 ? p[cutoff - 2] : 0));
  });
  const moments = fock.moments(), nbar = fock.meanPhotonNumber();
  // the Gaussian state with the same first and second moments, for the parts of the app that read `state`
  const state = new GaussianState(1);
  state.mean[0] = moments.q; state.mean[1] = moments.p;
  state.cov[0] = moments.cov[0]; state.cov[1] = state.cov[2] = moments.cov[1]; state.cov[3] = moments.cov[2];
  return {
    state, states: [state], spectral: null, gateCount: gates.length, meanPhotonNumber: nbar,
    // a state vector is pure
    perMode: [{ mode: 0, meanPhotons: nbar, purity: 1, measured: false }],
    measurements: [], feedForward: [], clicks: null, detectors: [], pnr: null,
    fock: { cutoff, state: fock, probabilities: fock.probabilities(), parity: fock.parity(), moments, edge },
    elapsedMs: performance.now() - t0,
  };
}

export interface RunResult {
  /** Set when the circuit ran on the Fock path; `state` is then only the Gaussian state with the same first and second moments. */
  fock: FockRun | null;
  /** Final state; with spectral modes on, the state of the first (strongest) Schmidt mode. */
  state: GaussianState;
  /** One state per simulated spectral mode (`states[0] === state`). */
  states: GaussianState[];
  /** Set when the ring sources were simulated with their spectral modes. */
  spectral: SpectralSummary | null;
  gateCount: number;
  meanPhotonNumber: number;
  /** `measured` lanes are used up: their photon number and purity are not those of a physical state. */
  perMode: { mode: number; meanPhotons: number; purity: number; measured: boolean }[];
  /** Homodyne and heterodyne outcomes of this shot, in gate order. */
  measurements: MeasurementRecord[];
  /** What each feed-forward gate did in this shot, in gate order. */
  feedForward: FeedForwardRecord[];
  clicks: ClickStatistics | null;
  clickNote?: string;
  /** Detectors in lane order, as used for `clicks` and `pnr`. */
  detectors: Detector[];
  /** Photon-number-resolving statistics at the detectors (any number of detectors). */
  pnr: PNRStatistics | null;
  elapsedMs: number;
}

export function run(doc: CircuitDoc): RunResult {
  const t0 = performance.now();
  const gates = materialize(doc);
  if (isFockPath(doc)) return runFock(doc, gates, t0);
  const spectral = spectralSummary(doc);
  const states = simulateModes(doc, spectral);
  const state = states[0];
  const sum = (f: (s: GaussianState) => number) => states.reduce((a, s) => a + f(s), 0);
  const detectors = detectorsOf(doc.components);
  let clicks: ClickStatistics | null = null;
  let clickNote: string | undefined;
  if (detectors.length > 16) clickNote = `Click statistics need at most 16 detectors (this circuit has ${detectors.length}).`;
  else if (detectors.length > 0) {
    clicks = clickStatisticsMulti(states, detectors);
    if (!clicks) clickNote = "Click statistics could not be computed (covariance not positive definite).";
  }
  return {
    fock: null,
    state,
    states,
    spectral,
    gateCount: gates.length,
    meanPhotonNumber: sum((s) => s.totalMeanPhotonNumber()),
    perMode: Array.from({ length: doc.modes }, (_, m) => ({ mode: m, meanPhotons: sum((s) => s.meanPhotonNumber(m)), purity: state.modePurity(m), measured: state.measuredModes().includes(m) })),
    measurements: state.measurements,
    feedForward: state.feedForward,
    clicks,
    clickNote,
    detectors,
    pnr: pnrStatisticsMulti(states, detectors),
    elapsedMs: performance.now() - t0,
  };
}

// ---------------------------------------------------------------- Monte Carlo

/** Small seeded PRNG (mulberry32) with Box-Muller normals, so runs are reproducible. */
export function rng(seed: number): { uniform: () => number; normal: () => number } {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    const u = Math.max(uniform(), 1e-300), v = uniform();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { uniform, normal };
}

/** Called before each step of a long computation with the number of steps done and the total. */
export type Progress = (done: number, total: number) => void;

export interface MonteCarloOptions { samples: number; phaseSigma: number; etaSigma: number; seed: number }

export interface Stat { mean: number; std: number; min: number; max: number }

export interface MonteCarloResult {
  samples: number;
  meanPhotonNumber: Stat;
  noClickProbability: Stat | null;
  meanClicks: Stat | null;
  elapsedMs: number;
}

function stat(xs: number[]): Stat {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(xs.length - 1, 1);
  return { mean, std: Math.sqrt(variance), min: Math.min(...xs), max: Math.max(...xs) };
}

/** Per-lane phase and transmission errors perturb components (as in the desktop Studio) and the
 * phase and loss gates on the same lane. */
export function monteCarlo(doc: CircuitDoc, opts: MonteCarloOptions, onProgress?: Progress): MonteCarloResult {
  const t0 = performance.now();
  const r = rng(opts.seed);
  // one stream of measurement outcomes for the whole study, so every sample is a new shot
  const shots = new SplitMix64(opts.seed);
  const detectors = detectorsOf(doc.components);
  const spectral = spectralSummary(doc);
  const n: number[] = [], p0: number[] = [], clicks: number[] = [];
  for (let s = 0; s < opts.samples; s++) {
    onProgress?.(s, opts.samples);
    const noise: NoiseSample = {
      phase: Array.from({ length: doc.modes }, () => r.normal() * opts.phaseSigma),
      eta: Array.from({ length: doc.modes }, () => r.normal() * opts.etaSigma),
    };
    const components = perturbComponents(doc.components, doc.process, noise);
    const gates = doc.gates.map((g) => {
      if (g.kind === "phase") return { ...g, a: g.a + noise.phase[g.mode] };
      if (g.kind === "loss" || g.kind === "thermal_loss") return { ...g, a: Math.min(Math.max(g.a + noise.eta[g.mode], 0), 1) };
      return g;
    });
    const states = simulateModes({ ...doc, gates }, spectral, components, undefined, shots);
    n.push(states.reduce((a, s) => a + s.totalMeanPhotonNumber(), 0));
    if (detectors.length > 0 && detectors.length <= 16) {
      const perturbedDetectors = detectorsOf(components);
      const c = clickStatisticsMulti(states, perturbedDetectors);
      if (c) {
        p0.push(c.noClickProbability);
        clicks.push(c.meanClicks);
      }
    }
  }
  return {
    samples: opts.samples,
    meanPhotonNumber: stat(n),
    noClickProbability: p0.length ? stat(p0) : null,
    meanClicks: clicks.length ? stat(clicks) : null,
    elapsedMs: performance.now() - t0,
  };
}

// ---------------------------------------------------------------- files

type Json = Record<string, unknown>;
const dict = (x: unknown): Json => (x && typeof x === "object" && !Array.isArray(x) ? (x as Json) : {});
const num = (x: unknown, d = 0): number => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x)) ? Number(x) : d);

/** Desktop-compatible snapshot (`schrosim_circuit_snapshot_v1`). A beam splitter becomes two nodes in one slot. */
export function toSnapshot(doc: CircuitDoc): Json {
  const nodes: Json[] = [];
  for (const g of doc.gates) {
    if (g.kind === "beam_splitter") {
      const other = g.mode2 ?? g.mode + 1;
      for (const [i, m] of [Math.min(g.mode, other), Math.max(g.mode, other)].entries()) {
        nodes.push({ id: i === 0 ? g.id : newId(), kind: g.kind, mode: m, slot: g.slot, param_a: g.a, param_b: 0 });
      }
    } else {
      nodes.push({ id: g.id, kind: g.kind, mode: g.mode, slot: g.slot, param_a: g.a, param_b: g.b, ...(g.control ? { control: g.control } : {}) });
    }
  }
  return {
    document_type: "schrosim_circuit_snapshot_v1",
    saved_at: new Date().toISOString(),
    schema_version: "1",
    runtime_engine: "web",
    backend: isFockPath(doc) ? "fock" : "gaussian",
    seed: "123456789",
    cutoff: cutoffOf(doc),
    foundry_profile: "studio-default-v1",
    mode_count: doc.modes,
    slot_count: doc.slots,
    nodes,
    photonic: { process: doc.process, components: doc.components, netlist_name: doc.name },
    context: { project: doc.name },
  };
}

export class FileFormatError extends Error {}

const comparators: readonly string[] = ["lt", "le", "gt", "ge", "eq", "ne", "always"];
const comparatorAlias: Record<string, Comparator> = { "<": "lt", "<=": "le", ">": "gt", ">=": "ge", "==": "eq", "!=": "ne" };
function readControl(x: unknown): GateControl {
  const c = dict(x);
  const raw = String(c.comparator ?? "").trim().toLowerCase();
  const comparator = comparatorAlias[raw] ?? (comparators.includes(raw) ? (raw as GateControl["comparator"]) : undefined);
  return {
    ...(typeof c.source === "string" ? { source: c.source } : {}),
    valueIndex: Math.max(0, Math.round(num(c.valueIndex))),
    ...(comparator ? { comparator } : {}),
    ...(c.threshold !== undefined ? { threshold: num(c.threshold) } : {}),
  };
}

function fromSnapshot(payload: Json): CircuitDoc {
  const doc = emptyDoc(Math.max(1, Math.round(num(payload.mode_count, 4))), Math.max(1, Math.round(num(payload.slot_count, 10))));
  const notes: string[] = [];
  const nodes = (Array.isArray(payload.nodes) ? payload.nodes : []).map(dict);
  const skipped = new Set<string>();
  const bsBySlot = new Map<number, Json[]>();
  for (const n of nodes) {
    const kind = String(n.kind ?? "");
    const mode = Math.round(num(n.mode)), slot = Math.round(num(n.slot));
    if (kind === "beam_splitter") {
      const list = bsBySlot.get(slot) ?? [];
      list.push(n);
      bsBySlot.set(slot, list);
      continue;
    }
    if (!isGateKind(kind)) {
      skipped.add(kind);
      continue;
    }
    // an if-then node without a condition comes from the desktop Studio, which always applies it
    const control = n.control !== undefined ? readControl(n.control) : kind === "if_then" ? { valueIndex: 0, comparator: "always" as const } : undefined;
    doc.gates.push(makeGate(kind, mode, slot, { id: typeof n.id === "string" ? n.id : undefined, a: num(n.param_a), b: num(n.param_b), control }));
  }
  for (const [slot, list] of bsBySlot) {
    list.sort((x, y) => num(x.mode) - num(y.mode));
    for (let i = 0; i + 1 < list.length; i += 2) {
      doc.gates.push(makeGate("beam_splitter", Math.round(num(list[i].mode)), slot, {
        mode2: Math.round(num(list[i + 1].mode)), a: num(list[i].param_a),
        id: typeof list[i].id === "string" ? (list[i].id as string) : undefined,
      }));
    }
    if (list.length % 2 === 1) notes.push(`Unpaired beam splitter in slot ${slot} was dropped.`);
  }
  const photonic = dict(payload.photonic);
  doc.process = { ...defaultProcess(), ...(dict(photonic.process) as Partial<PhotonicProcess>) };
  for (const raw of Array.isArray(photonic.components) ? photonic.components : []) {
    const c = dict(raw);
    const kind = String(c.kind ?? "");
    if (!isComponentKind(kind)) {
      skipped.add(kind);
      continue;
    }
    doc.components.push(makeComponent(kind, Math.round(num(c.mode)), Math.round(num(c.slot)), {
      id: typeof c.id === "string" ? c.id : undefined,
      span: c.span === undefined ? undefined : Math.round(num(c.span)),
      params: Object.fromEntries(Object.entries(dict(c.params)).filter(([, v]) => typeof v === "number")) as Record<string, number>,
      label: typeof c.label === "string" ? c.label : undefined,
      sources: Array.isArray(c.source_instances) ? c.source_instances.map(String) : [],
    }));
  }
  if (skipped.size > 0) notes.push(`Not supported in the web Studio yet, skipped: ${[...skipped].join(", ")}.`);
  const context = dict(payload.context);
  doc.name = typeof context.project === "string" && context.project ? context.project : typeof photonic.netlist_name === "string" ? photonic.netlist_name : "Imported circuit";
  readCutoff(doc, payload.cutoff);
  fitGrid(doc);
  doc.notes = notes;
  return doc;
}

/** Keeps a cutoff other than the default (the desktop Studio writes 20 into every snapshot). */
function readCutoff(doc: CircuitDoc, x: unknown): void {
  const c = Math.round(num(x, defaultCutoff));
  if (c >= 1 && c !== defaultCutoff) doc.cutoff = c;
}

function fromIR(payload: Json): CircuitDoc {
  const gates = Array.isArray(payload.gates) ? payload.gates.map(dict) : [];
  const doc = emptyDoc(Math.max(1, Math.round(num(payload.modes, 1))), 1);
  const last = new Map<number, number>();
  const slotFor = (ls: number[]) => Math.max(...ls.map((m) => last.get(m) ?? -1)) + 1;
  const skipped = new Set<string>();
  const measured: CanvasGate[] = [];
  gates.forEach((g, i) => {
    const type = String(g.type ?? "");
    if (type === "feedback_displace" || type === "if_then" || type === "classical_control") {
      const source = measured[Math.round(num(g.on, -1))];
      if (!source) throw new FileFormatError(`gate ${i}: ${type} refers to a measurement that has not been made`);
      let gate: CanvasGate;
      if (type === "feedback_displace") {
        if (typeof g.decoder === "string" && g.decoder.trim() !== "") { skipped.add("feedback_displace with a decoder"); return; }
        if (num(g.bias_q) !== 0 || num(g.bias_p) !== 0) doc.notes.push(`Gate ${i}: the constant part (bias) of the feed-forward displacement was dropped.`);
        gate = makeGate("feedback_displace", Math.round(num(g.mode)), 0, { a: num(g.gain_q, 1), b: num(g.gain_p), control: { source: source.id, valueIndex: Math.round(num(g.source_value_index)) } });
      } else {
        if (String(g.apply_type ?? "").toLowerCase() !== "phase") { skipped.add(`${type} applying ${String(g.apply_type)}`); return; }
        const conditional = g.on_comparator !== undefined;
        gate = makeGate("if_then", Math.round(num(g.apply_mode)), 0, { a: num(g.apply_theta), control: readControl({
          source: source.id, valueIndex: num(g.on_value_index), comparator: conditional ? g.on_comparator : "always", threshold: conditional ? num(g.on_threshold) : undefined }) });
      }
      gate.slot = Math.max(slotFor([gate.mode]), source.slot + 1);
      last.set(gate.mode, gate.slot);
      doc.gates.push(gate);
      return;
    }
    if (type === "beam_splitter" || type === "beamsplitter") {
      const a = Math.round(num(g.mode_a)), b = Math.round(num(g.mode_b));
      if (a === b) throw new FileFormatError(`gate ${i}: beam splitter on one mode`);
      const theta = num(g.theta) * (a < b ? 1 : -1);
      const ls = Array.from({ length: Math.abs(a - b) + 1 }, (_, k) => Math.min(a, b) + k);
      const slot = slotFor(ls);
      doc.gates.push(makeGate("beam_splitter", Math.min(a, b), slot, { mode2: Math.max(a, b), a: theta }));
      for (const m of ls) last.set(m, slot);
      return;
    }
    const mode = Math.round(num(g.mode));
    let gate: CanvasGate | null = null;
    switch (type) {
      case "phase": gate = makeGate("phase", mode, 0, { a: num(g.theta) }); break;
      case "squeeze": gate = makeGate("squeeze", mode, 0, { a: num(g.r) }); break;
      case "displace": gate = makeGate("displace", mode, 0, { a: num(g.q), b: num(g.p) }); break;
      case "loss": gate = makeGate("loss", mode, 0, { a: num(g.eta, 1) }); break;
      case "thermal_loss": case "thermalloss": gate = makeGate("thermal_loss", mode, 0, { a: num(g.eta, 1), b: num(g.n_th) }); break;
      case "inject_fock": gate = makeGate("inject_fock", mode, 0, { a: num(g.n, 1) }); break;
      case "inject_cat": gate = makeGate("inject_cat", mode, 0, { a: num(g.alpha, 1) }); break;
      case "inject_gkp": gate = makeGate("inject_gkp", mode, 0, { a: num(g.delta, 0.3) }); break;
      case "measure_homodyne": case "homodyne": gate = makeGate("measure_homodyne", mode, 0, { a: num(g.theta) }); break;
      case "measure_heterodyne": case "heterodyne": gate = makeGate("measure_heterodyne", mode, 0); break;
      default: skipped.add(type);
    }
    if (!gate) return;
    gate.slot = slotFor([mode]);
    // measurements keep their order, because the outcomes are drawn in that order
    if (isMeasurement(gate) && measured.length > 0) gate.slot = Math.max(gate.slot, measured[measured.length - 1].slot + 1);
    last.set(mode, gate.slot);
    doc.gates.push(gate);
    if (isMeasurement(gate)) measured.push(gate);
  });
  if (skipped.size > 0) doc.notes.push(`Not supported in the web Studio yet, skipped: ${[...skipped].join(", ")}.`);
  const meta = dict(payload.metadata);
  doc.name = typeof meta.circuit === "string" ? meta.circuit : "IR circuit";
  if (typeof payload.seed === "number" && Number.isSafeInteger(payload.seed) && payload.seed >= 0) doc.seed = payload.seed;
  readCutoff(doc, payload.cutoff);
  fitGrid(doc);
  return doc;
}

/** Grow the grid to cover every item, plus a free column to drop into. */
export function fitGrid(doc: CircuitDoc): void {
  let modes = doc.modes, slots = 1;
  for (const g of doc.gates) {
    modes = Math.max(modes, ...gateLanes(g).map((m) => m + 1));
    slots = Math.max(slots, g.slot + 1);
  }
  for (const c of doc.components) {
    modes = Math.max(modes, ...lanes(c).map((m) => m + 1));
    slots = Math.max(slots, c.slot + 1);
  }
  doc.modes = Math.min(Math.max(modes, 1), maxModes);
  doc.slots = Math.min(Math.max(doc.slots, slots + 1), maxSlots);
}

/** Open a snapshot, an IR circuit or a qpp-netlist. */
export function openDocument(payload: unknown): CircuitDoc {
  const d = dict(payload);
  if (isNetlist(d)) {
    const imported = importNetlist(d);
    const doc = emptyDoc(imported.modeCount, imported.slotCount + 1);
    doc.name = imported.name ?? "Imported netlist";
    doc.process = imported.process;
    doc.components = imported.components;
    doc.notes = imported.notes;
    fitGrid(doc);
    return doc;
  }
  if (d.document_type === "schrosim_circuit_snapshot_v1" || Array.isArray(d.nodes) || d.photonic !== undefined) return fromSnapshot(d);
  if (Array.isArray(d.gates)) return fromIR(d);
  throw new FileFormatError("Not a SchroSIM snapshot, IR circuit or qpp-netlist.");
}

export { kindInfo };
