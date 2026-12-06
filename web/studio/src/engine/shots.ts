// Statistics over many shots of a circuit with measurements: the state of the lanes averaged over
// all outcomes, the distribution of every outcome, and the fidelity of a lane with a coherent state.
//
// Exact when the only feed-forward is linear (displacements proportional to an outcome): every
// outcome is then jointly Gaussian with the quadratures, so the average state is Gaussian too. It is
// computed by carrying each outcome as an extra classical variable y = h.x + noise next to the
// quadratures: gates act on the quadratures as usual, and a feed-forward displacement adds g y.
// A gate applied on a condition makes the average a mixture of Gaussians; then shots are sampled.

import { type CircuitDoc, type Progress, hasMeasurements, materialize, spectralSummary } from "./circuit";
import { type IRGate, GaussianState, SplitMix64, defaultSeed, simulate } from "./gaussian";

export interface FidelityTarget { mode: number; q: number; p: number }

export interface OutcomeStatistics {
  /** Index of the measurement gate in the IR gate list. */
  index: number;
  mode: number;
  kind: "homodyne" | "heterodyne";
  theta?: number;
  /** Mean and covariance (row-major) of the outcome over all shots. */
  mean: number[];
  cov: number[];
}

export interface ShotStatistics {
  method: "exact" | "sampled";
  /** Number of shots sampled (0 when exact). */
  shots: number;
  /** Mean and covariance of the quadratures over all shots, (q, p) interleaved. */
  mean: number[];
  cov: number[][];
  perMode: { mode: number; measured: boolean; q: number; p: number; varQ: number; varP: number; covQP: number; meanPhotons: number; purity: number | null }[];
  outcomes: OutcomeStatistics[];
  /** Fidelity of one lane with the coherent state of mean (q, p); `stderr` is set when sampled. */
  fidelity: (FidelityTarget & { value: number; stderr: number | null }) | null;
  elapsedMs: number;
}

export interface ShotOptions { shots?: number; seed?: number; target?: FidelityTarget | null; method?: "auto" | "sampled" }

const isConditional = (g: IRGate): boolean => (g.type === "if_then" || g.type === "classical_control") && g.on_comparator !== undefined;

/** True when the average over shots can be computed exactly (no gate is applied on a condition). */
export const exactShots = (gates: IRGate[]): boolean => !gates.some(isConditional);

/** <beta| rho |beta> for a single-mode Gaussian state (covariance a, b, d; mean mq, mp) and the coherent state of mean (q, p). */
export function coherentFidelity(a: number, b: number, d: number, mq: number, mp: number, q: number, p: number): number {
  const A = a + 0.5, D = d + 0.5, det = A * D - b * b;
  const dq = mq - q, dp = mp - p;
  return Math.exp(-(D * dq * dq - 2 * b * dq * dp + A * dp * dp) / (2 * det)) / Math.sqrt(det);
}

interface Moments { mean: Float64Array; cov: Float64Array; outcomes: OutcomeStatistics[] }

/** Exact average over shots, or null when a gate is applied on a condition. */
export function ensembleMoments(modes: number, gates: IRGate[]): Moments | null {
  if (!exactShots(gates)) return null;
  const values = gates.reduce((k, g) => k + (g.type === "measure_homodyne" ? 1 : g.type === "measure_heterodyne" ? 2 : 0), 0);
  // each outcome value lives in the q quadrature of an extra mode
  const s = new GaussianState(modes + values);
  const D = s.dim, cov = s.cov, mean = s.mean;
  const registers: number[][] = [];
  const records: { index: number; mode: number; kind: "homodyne" | "heterodyne"; theta?: number; registers: number[] }[] = [];
  let next = 2 * modes;
  const record = (terms: [number, number][], noise: number): number => {
    const reg = next;
    next += 2;
    const row = new Float64Array(D);
    for (const [i, c] of terms) for (let j = 0; j < D; j++) row[j] += c * cov[i * D + j];
    let variance = noise, mu = 0;
    for (const [i, c] of terms) { variance += c * row[i]; mu += c * mean[i]; }
    for (let j = 0; j < D; j++) { cov[reg * D + j] = row[j]; cov[j * D + reg] = row[j]; }
    cov[reg * D + reg] = variance;
    mean[reg] = mu;
    return reg;
  };
  const shear = (target: number, reg: number, gain: number) => {
    if (gain === 0) return;
    for (let j = 0; j < D; j++) cov[target * D + j] += gain * cov[reg * D + j];
    for (let j = 0; j < D; j++) cov[j * D + target] += gain * cov[j * D + reg];
    mean[target] += gain * mean[reg];
  };
  gates.forEach((g, index) => {
    switch (g.type) {
      case "measure_homodyne": {
        const regs = [record([[2 * g.mode, Math.cos(g.theta)], [2 * g.mode + 1, Math.sin(g.theta)]], 0)];
        registers.push(regs);
        records.push({ index, mode: g.mode, kind: "homodyne", theta: g.theta, registers: regs });
        return;
      }
      case "measure_heterodyne": {
        const regs = [record([[2 * g.mode, 1]], 0.5), record([[2 * g.mode + 1, 1]], 0.5)];
        registers.push(regs);
        records.push({ index, mode: g.mode, kind: "heterodyne", registers: regs });
        return;
      }
      case "feedback_displace": {
        const reg = registers[g.on]?.[g.source_value_index ?? 0];
        if (reg === undefined) throw new Error(`gate ${index} (feedback_displace) reads a measurement outcome that has not been made`);
        shear(2 * g.mode, reg, g.gain_q ?? 1);
        shear(2 * g.mode + 1, reg, g.gain_p ?? 0);
        mean[2 * g.mode] += g.bias_q ?? 0;
        mean[2 * g.mode + 1] += g.bias_p ?? 0;
        return;
      }
      case "if_then":
      case "classical_control": {
        if (!registers[g.on]) throw new Error(`gate ${index} (${g.type}) reads a measurement that has not been made`);
        switch (g.apply_type) {
          case "phase": return s.phase(g.apply_theta, g.apply_mode);
          case "squeeze": return s.squeeze(g.apply_r, g.apply_mode);
          case "displace": return s.displace(g.apply_q, g.apply_p, g.apply_mode);
          case "beam_splitter": return s.beamSplitter(g.apply_theta, g.apply_mode_a, g.apply_mode_b);
        }
        return;
      }
      default: s.apply(g);
    }
  });
  const n = 2 * modes;
  const outMean = new Float64Array(n), outCov = new Float64Array(n * n);
  for (let i = 0; i < n; i++) { outMean[i] = mean[i]; for (let j = 0; j < n; j++) outCov[i * n + j] = cov[i * D + j]; }
  const outcomes = records.map((r) => ({
    index: r.index, mode: r.mode, kind: r.kind, theta: r.theta,
    mean: r.registers.map((a) => mean[a]),
    cov: r.registers.flatMap((a) => r.registers.map((b) => cov[a * D + b])),
  }));
  return { mean: outMean, cov: outCov, outcomes };
}

/** A sensible default for the fidelity: the lane the feed-forward acts on, against the first coherent source. */
export function defaultFidelityTarget(doc: CircuitDoc): FidelityTarget | null {
  if (!hasMeasurements(doc)) return null;
  const measured = new Set(doc.gates.filter((g) => g.kind === "measure_homodyne" || g.kind === "measure_heterodyne").map((g) => g.mode));
  const corrected = [...doc.gates].filter((g) => g.kind === "feedback_displace" || g.kind === "if_then").sort((x, y) => y.slot - x.slot)[0];
  const free = Array.from({ length: doc.modes }, (_, m) => m).filter((m) => !measured.has(m));
  const mode = corrected && !measured.has(corrected.mode) ? corrected.mode : free[free.length - 1];
  if (mode === undefined) return null;
  const source = [...doc.gates].filter((g) => g.kind === "source_coherent").sort((x, y) => x.slot - y.slot || x.mode - y.mode)[0];
  return { mode, q: source?.a ?? 0, p: source?.b ?? 0 };
}

/**
 * Statistics over shots; null when the circuit has no measurement or simulates spectral modes.
 * Exact when possible, otherwise `shots` shots are sampled (default 2000).
 */
export function shotStatistics(doc: CircuitDoc, options: ShotOptions = {}, onProgress?: Progress): ShotStatistics | null {
  if (!hasMeasurements(doc) || spectralSummary(doc)) return null;
  const t0 = performance.now();
  const gates = materialize(doc);
  const n = 2 * doc.modes;
  const measured = new Set(gates.flatMap((g) => (g.type === "measure_homodyne" || g.type === "measure_heterodyne" ? [g.mode] : [])));
  const target = options.target === undefined ? defaultFidelityTarget(doc) : options.target;
  const at = (cov: Float64Array, i: number, j: number) => cov[i * n + j];
  let moments = options.method === "sampled" ? null : ensembleMoments(doc.modes, gates);
  let shots = 0, fidelity: ShotStatistics["fidelity"] = null;
  const exact = moments !== null;
  if (moments && target) {
    const i = 2 * target.mode;
    fidelity = { ...target, stderr: null, value: coherentFidelity(at(moments.cov, i, i), at(moments.cov, i, i + 1), at(moments.cov, i + 1, i + 1), moments.mean[i], moments.mean[i + 1], target.q, target.p) };
  }
  if (!moments) {
    shots = Math.max(2, Math.round(options.shots ?? 2000));
    const rng = new SplitMix64(options.seed ?? doc.seed ?? defaultSeed);
    const mean = new Float64Array(n), second = new Float64Array(n * n);
    let f1 = 0, f2 = 0;
    const sums: { m: number[]; s: number[] }[] = [];
    let template: OutcomeStatistics[] = [];
    for (let k = 0; k < shots; k++) {
      onProgress?.(k, shots);
      const s = simulate(doc.modes, gates, rng);
      for (let i = 0; i < n; i++) {
        mean[i] += s.mean[i];
        for (let j = 0; j < n; j++) second[i * n + j] += s.cov[i * n + j] + s.mean[i] * s.mean[j];
      }
      s.measurements.forEach((m, a) => {
        const d = m.values.length;
        if (!sums[a]) { sums[a] = { m: new Array(d).fill(0), s: new Array(d * d).fill(0) }; template[a] = { index: m.index, mode: m.mode, kind: m.kind, theta: m.theta, mean: [], cov: [] }; }
        for (let x = 0; x < d; x++) { sums[a].m[x] += m.values[x]; for (let y = 0; y < d; y++) sums[a].s[x * d + y] += m.values[x] * m.values[y]; }
      });
      if (target) {
        const i = 2 * target.mode;
        const f = coherentFidelity(at(s.cov, i, i), at(s.cov, i, i + 1), at(s.cov, i + 1, i + 1), s.mean[i], s.mean[i + 1], target.q, target.p);
        f1 += f; f2 += f * f;
      }
    }
    for (let i = 0; i < n; i++) mean[i] /= shots;
    const cov = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cov[i * n + j] = second[i * n + j] / shots - mean[i] * mean[j];
    template = template.map((o, a) => {
      const d = sums[a].m.length, mu = sums[a].m.map((v) => v / shots);
      return { ...o, mean: mu, cov: sums[a].s.map((v, idx) => v / shots - mu[Math.floor(idx / d)] * mu[idx % d]) };
    });
    moments = { mean, cov, outcomes: template };
    if (target) {
      const value = f1 / shots;
      fidelity = { ...target, value, stderr: Math.sqrt(Math.max(f2 / shots - value * value, 0) / shots) };
    }
  }
  const { mean, cov } = moments;
  return {
    method: exact ? "exact" : "sampled",
    shots,
    mean: Array.from(mean),
    cov: Array.from({ length: n }, (_, i) => Array.from(cov.subarray(i * n, (i + 1) * n))),
    perMode: Array.from({ length: doc.modes }, (_, m) => {
      const i = 2 * m, varQ = at(cov, i, i), varP = at(cov, i + 1, i + 1), covQP = at(cov, i, i + 1), q = mean[i], p = mean[i + 1];
      return {
        mode: m, measured: measured.has(m), q, p, varQ, varP, covQP,
        meanPhotons: (varQ + varP + q * q + p * p) / 2 - 0.5,
        // the purity of a Gaussian state; a sampled average is a mixture, for which this formula does not hold
        purity: exact ? 1 / (2 * Math.sqrt(Math.max(varQ * varP - covQP * covQP, 1e-300))) : null,
      };
    }),
    outcomes: moments.outcomes,
    fidelity,
    elapsedMs: performance.now() - t0,
  };
}
