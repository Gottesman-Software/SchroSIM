// Gaussian phase-space simulator, matching the SchroSIM runtime (core-swift/Sources/SchroSIM):
// hbar = 1, vacuum covariance I/2, xp-interleaved ordering (q0, p0, q1, p1, ...),
// phase(theta): (q, p) -> (q cos - p sin, q sin + p cos),
// beam_splitter(theta) on (a, b): q_a' = c q_a - s q_b, q_b' = s q_a + c q_b (same for p),
// squeeze(r): q -> e^-r q, p -> e^r p, displace adds (q, p) to the mean,
// loss(eta): V' = K V K + (1 - eta) I/2 with K = sqrt(eta) on the mode,
// thermal_loss(eta, n_th): noise (1 - eta)(2 n_th + 1)/2.
// measure_homodyne(theta): samples x = q cos(theta) + p sin(theta) and conditions the state on it;
// measure_heterodyne: samples (q, p) with one unit of vacuum noise (I/2) added and conditions on both.
// Outcomes are drawn as the runtime draws them (SplitMix64, Box-Muller), so a seed gives the same shot.
//
// Gates touch only their own rows and columns, so a gate costs O(modes) instead of a full
// 2n x 2n matrix product. Results agree with `schrosim-cli run --compute-backend cpu` to ~1e-15.

export type IRGate =
  | { type: "phase"; theta: number; mode: number }
  | { type: "squeeze"; r: number; mode: number }
  | { type: "beam_splitter"; theta: number; mode_a: number; mode_b: number }
  | { type: "displace"; q: number; p: number; mode: number }
  | { type: "loss"; eta: number; mode: number }
  | { type: "thermal_loss"; eta: number; n_th: number; mode: number }
  /** The runtime's effective GKP model: Gaussian noise of variance delta^2 added to q and p. Not a grid state. */
  | { type: "inject_gkp"; delta: number; mode: number }
  /** Fock-path gates (src/engine/fock.ts); the Gaussian engine refuses them, as the runtime's does. */
  | { type: "inject_fock"; n: number; mode: number }
  | { type: "inject_cat"; alpha: number; mode: number }
  | { type: "measure_homodyne"; theta: number; mode: number }
  | { type: "measure_heterodyne"; mode: number }
  /** Displacement set by an earlier outcome y = measurement[on][source_value_index]: q += gain_q y + bias_q, p += gain_p y + bias_p. */
  | { type: "feedback_displace"; on: number; source_value_index?: number; gain_q?: number; gain_p?: number; bias_q?: number; bias_p?: number; mode: number }
  /** A gate applied if an earlier outcome meets a condition (always, when no condition is given). */
  | ({ type: "if_then" | "classical_control"; on: number; on_value_index?: number; on_comparator?: Comparator; on_threshold?: number } & ControlledGate);

export type Comparator = "lt" | "le" | "gt" | "ge" | "eq" | "ne";
export type ControlledGate =
  | { apply_type: "phase"; apply_mode: number; apply_theta: number }
  | { apply_type: "squeeze"; apply_mode: number; apply_r: number }
  | { apply_type: "displace"; apply_mode: number; apply_q: number; apply_p: number }
  | { apply_type: "beam_splitter"; apply_mode_a: number; apply_mode_b: number; apply_theta: number };

/** The runtime's comparison (ClassicalComparator.evaluate), with its 1e-12 tolerance for eq and ne. */
export function compare(value: number, comparator: Comparator, threshold: number): boolean {
  switch (comparator) {
    case "lt": return value < threshold;
    case "le": return value <= threshold;
    case "gt": return value > threshold;
    case "ge": return value >= threshold;
    case "eq": return Math.abs(value - threshold) <= 1e-12;
    case "ne": return Math.abs(value - threshold) > 1e-12;
  }
}

/** What a feed-forward gate did in this shot. */
export interface FeedForwardRecord {
  /** Index of the gate in the IR gate list. */
  index: number;
  /** Index of the measurement it read, and the outcome value used. */
  on: number;
  value: number;
  mode: number;
  kind: "displace" | "conditional";
  /** False when the condition was not met (conditional gates only). */
  applied: boolean;
  /** Displacement applied (feedback displacement only). */
  q?: number;
  p?: number;
}

/**
 * The runtime's seeded generator (schrosim-cli SeededGenerator): SplitMix64, uniform numbers from
 * the low 53 bits as Swift's Double.random(in: 0..<1) takes them, normals by Box-Muller (cosine branch).
 */
export class SplitMix64 {
  private state: bigint;
  constructor(seed: number | bigint) {
    this.state = BigInt.asUintN(64, typeof seed === "bigint" ? seed : BigInt(Math.trunc(Number.isFinite(seed) ? seed : 0)));
  }
  next(): bigint {
    this.state = BigInt.asUintN(64, this.state + 0x9e3779b97f4a7c15n);
    let z = this.state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return z ^ (z >> 31n);
  }
  uniform(): number {
    return Number(this.next() & 0x1fffffffffffffn) * 2 ** -53;
  }
  normal(): number {
    let u1 = this.uniform();
    const u2 = this.uniform();
    if (u1 < 1e-16) u1 = 1e-16;
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
}

export const defaultSeed = 42;

/** Lanes an IR gate acts on. */
export function gateModes(g: IRGate): number[] {
  if (g.type === "beam_splitter") return [g.mode_a, g.mode_b];
  if ("apply_type" in g) return g.apply_type === "beam_splitter" ? [g.apply_mode_a, g.apply_mode_b] : [g.apply_mode];
  return [g.mode];
}

const controlledMode = (g: ControlledGate): number => (g.apply_type === "beam_splitter" ? g.apply_mode_a : g.apply_mode);

/** One measurement of a run: what was measured, the sampled outcome and the distribution it came from. */
export interface MeasurementRecord {
  /** Index of the gate in the IR gate list. */
  index: number;
  mode: number;
  kind: "homodyne" | "heterodyne";
  /** Quadrature angle (homodyne only). */
  theta?: number;
  /** Sampled outcome: [x] for homodyne, [q, p] for heterodyne. */
  values: number[];
  /** Mean of the outcome distribution, given the earlier outcomes of the run. */
  mean: number[];
  /** Its covariance, row-major (1 number for homodyne, 2 x 2 for heterodyne, vacuum unit included). */
  cov: number[];
}

export class GaussianState {
  readonly modes: number;
  readonly dim: number;
  /** Mean vector, length 2n. */
  readonly mean: Float64Array;
  /** Covariance, 2n x 2n row-major. */
  readonly cov: Float64Array;
  /** Measurements made so far, in gate order. */
  readonly measurements: MeasurementRecord[] = [];
  /** Feed-forward gates applied so far, in gate order. */
  readonly feedForward: FeedForwardRecord[] = [];

  constructor(modes: number) {
    if (!Number.isInteger(modes) || modes < 1) throw new Error(`modes must be a positive integer (got ${modes})`);
    this.modes = modes;
    this.dim = 2 * modes;
    this.mean = new Float64Array(this.dim);
    this.cov = new Float64Array(this.dim * this.dim);
    for (let i = 0; i < this.dim; i++) this.cov[i * this.dim + i] = 0.5;
  }

  covariance(): number[][] {
    const out: number[][] = [];
    for (let i = 0; i < this.dim; i++) out.push(Array.from(this.cov.subarray(i * this.dim, (i + 1) * this.dim)));
    return out;
  }

  private checkMode(mode: number, what: string): void {
    if (!Number.isInteger(mode) || mode < 0 || mode >= this.modes) {
      throw new Error(`${what}: mode ${mode} is outside 0...${this.modes - 1}`);
    }
  }

  /** Apply a symplectic map that acts only on phase-space indices `idx` (local matrix s). */
  private applyLocal(idx: number[], s: number[][]): void {
    const n = this.dim;
    const k = idx.length;
    const cov = this.cov;
    const tmp = new Float64Array(k);
    // Rows: cov[idx, :] = s cov[idx, :]
    for (let col = 0; col < n; col++) {
      for (let a = 0; a < k; a++) {
        let acc = 0;
        for (let b = 0; b < k; b++) acc += s[a][b] * cov[idx[b] * n + col];
        tmp[a] = acc;
      }
      for (let a = 0; a < k; a++) cov[idx[a] * n + col] = tmp[a];
    }
    // Columns: cov[:, idx] = cov[:, idx] s^T
    for (let row = 0; row < n; row++) {
      for (let a = 0; a < k; a++) {
        let acc = 0;
        for (let b = 0; b < k; b++) acc += cov[row * n + idx[b]] * s[a][b];
        tmp[a] = acc;
      }
      for (let a = 0; a < k; a++) cov[row * n + idx[a]] = tmp[a];
    }
    for (let a = 0; a < k; a++) {
      let acc = 0;
      for (let b = 0; b < k; b++) acc += s[a][b] * this.mean[idx[b]];
      tmp[a] = acc;
    }
    for (let a = 0; a < k; a++) this.mean[idx[a]] = tmp[a];
  }

  phase(theta: number, mode: number): void {
    this.checkMode(mode, "phase");
    const c = Math.cos(theta), s = Math.sin(theta);
    this.applyLocal([2 * mode, 2 * mode + 1], [[c, -s], [s, c]]);
  }

  squeeze(r: number, mode: number): void {
    this.checkMode(mode, "squeeze");
    this.applyLocal([2 * mode, 2 * mode + 1], [[Math.exp(-r), 0], [0, Math.exp(r)]]);
  }

  beamSplitter(theta: number, modeA: number, modeB: number): void {
    this.checkMode(modeA, "beam_splitter");
    this.checkMode(modeB, "beam_splitter");
    if (modeA === modeB) throw new Error("beam_splitter: mode_a and mode_b must differ");
    const c = Math.cos(theta), s = Math.sin(theta);
    const qa = 2 * modeA, qb = 2 * modeB;
    this.applyLocal([qa, qb], [[c, -s], [s, c]]);
    this.applyLocal([qa + 1, qb + 1], [[c, -s], [s, c]]);
  }

  displace(q: number, p: number, mode: number): void {
    this.checkMode(mode, "displace");
    this.mean[2 * mode] += q;
    this.mean[2 * mode + 1] += p;
  }

  /** V -> V + variance * I on one lane (q and p alike). */
  additiveNoise(variance: number, mode: number): void {
    this.checkMode(mode, "inject_gkp");
    if (!(variance >= 0)) throw new Error(`inject_gkp: the noise variance must be >= 0 (got ${variance})`);
    for (const i of [2 * mode, 2 * mode + 1]) this.cov[i * this.dim + i] += variance;
  }

  thermalLoss(eta: number, nTh: number, mode: number): void {
    this.checkMode(mode, "loss");
    if (!(eta >= 0 && eta <= 1)) throw new Error(`loss: eta must be in [0, 1] (got ${eta})`);
    if (!(nTh >= 0)) throw new Error(`thermal_loss: n_th must be >= 0 (got ${nTh})`);
    const n = this.dim;
    const k = Math.sqrt(eta);
    for (const i of [2 * mode, 2 * mode + 1]) {
      for (let j = 0; j < n; j++) {
        this.cov[i * n + j] *= k;
        this.cov[j * n + i] *= k;
      }
      this.cov[i * n + i] += (1 - eta) * (2 * nTh + 1) * 0.5;
      this.mean[i] *= k;
    }
  }

  /**
   * Condition on outcomes y of the quadratures in `idx`, measured with added noise `r` (k x k, row-major):
   * m -> m + V_i S^-1 (y - m_i), V -> V - V_i S^-1 V_i^T, with S = V_ii + r. k is 1 or 2.
   */
  private condition(idx: number[], sInv: number[], residual: number[]): void {
    const n = this.dim, k = idx.length;
    // gain[row][a] = sum_b V[row, idx[b]] sInv[b][a]
    const cols = idx.map((i) => { const c = new Float64Array(n); for (let row = 0; row < n; row++) c[row] = this.cov[row * n + i]; return c; });
    const gain = Array.from({ length: k }, (_, a) => {
      const g = new Float64Array(n);
      for (let b = 0; b < k; b++) { const w = sInv[b * k + a]; for (let row = 0; row < n; row++) g[row] += cols[b][row] * w; }
      return g;
    });
    for (let a = 0; a < k; a++) for (let row = 0; row < n; row++) this.mean[row] += gain[a][row] * residual[a];
    for (let a = 0; a < k; a++) for (let row = 0; row < n; row++) {
      const g = gain[a][row];
      if (g === 0) continue;
      for (let col = 0; col < n; col++) this.cov[row * n + col] -= g * cols[a][col];
    }
  }

  /** Sample x = q cos(theta) + p sin(theta) of one mode and condition the state on the outcome. */
  measureHomodyne(theta: number, mode: number, rng: SplitMix64, index = -1): MeasurementRecord {
    this.checkMode(mode, "measure_homodyne");
    const n = this.dim, i = 2 * mode, c = Math.cos(theta), s = Math.sin(theta);
    const mu = c * this.mean[i] + s * this.mean[i + 1];
    const vh = new Float64Array(n);
    for (let row = 0; row < n; row++) vh[row] = this.cov[row * n + i] * c + this.cov[row * n + i + 1] * s;
    const s2 = c * vh[i] + s * vh[i + 1];
    if (!(s2 > 0)) throw new Error(`measure_homodyne: the measured quadrature has no variance left (s2 = ${s2})`);
    const y = mu + Math.sqrt(s2) * rng.normal();
    const gain = (y - mu) / s2;
    for (let row = 0; row < n; row++) this.mean[row] += vh[row] * gain;
    for (let row = 0; row < n; row++) {
      const g = vh[row] / s2;
      if (g === 0) continue;
      for (let col = 0; col < n; col++) this.cov[row * n + col] -= g * vh[col];
    }
    const record: MeasurementRecord = { index, mode, kind: "homodyne", theta, values: [y], mean: [mu], cov: [s2] };
    this.measurements.push(record);
    return record;
  }

  /** Sample (q, p) of one mode with a vacuum unit of added noise (I/2) and condition on both. */
  measureHeterodyne(mode: number, rng: SplitMix64, index = -1): MeasurementRecord {
    this.checkMode(mode, "measure_heterodyne");
    const n = this.dim, i = 2 * mode;
    const a = this.cov[i * n + i] + 0.5, b = this.cov[i * n + i + 1], b2 = this.cov[(i + 1) * n + i], d = this.cov[(i + 1) * n + i + 1] + 0.5;
    const tol = 1e-14;
    if (!(a > tol)) throw new Error("measure_heterodyne: outcome covariance is not positive definite");
    const l00 = Math.sqrt(a), l10 = b / l00, t = d - l10 * l10;
    if (!(t > tol)) throw new Error("measure_heterodyne: outcome covariance is not positive definite");
    const l11 = Math.sqrt(t);
    const z0 = rng.normal(), z1 = rng.normal();
    const mu = [this.mean[i], this.mean[i + 1]];
    const y = [mu[0] + l00 * z0, mu[1] + l10 * z0 + l11 * z1];
    const det = a * d - b * b2;
    this.condition([i, i + 1], [d / det, -b / det, -b2 / det, a / det], [y[0] - mu[0], y[1] - mu[1]]);
    const record: MeasurementRecord = { index, mode, kind: "heterodyne", values: y, mean: mu, cov: [a, b, b2, d] };
    this.measurements.push(record);
    return record;
  }

  /** Lanes that have been measured. */
  measuredModes(): number[] {
    return [...new Set(this.measurements.map((m) => m.mode))].sort((x, y) => x - y);
  }

  /** Outcome `valueIndex` of measurement `on`, as a feed-forward gate reads it. */
  private outcome(on: number, valueIndex: number, what: string): number {
    if (!Number.isInteger(on) || on < 0 || on >= this.measurements.length) throw new Error(`${what} refers to measurement ${on}, which has not been made`);
    const values = this.measurements[on].values;
    if (!Number.isInteger(valueIndex) || valueIndex < 0 || valueIndex >= values.length) throw new Error(`${what}: measurement ${on} has no value ${valueIndex}`);
    return values[valueIndex];
  }

  apply(gate: IRGate, rng?: SplitMix64, index = -1): void {
    switch (gate.type) {
      case "feedback_displace": {
        const value = this.outcome(gate.on, gate.source_value_index ?? 0, "feedback_displace");
        const q = (gate.gain_q ?? 1) * value + (gate.bias_q ?? 0), p = (gate.gain_p ?? 0) * value + (gate.bias_p ?? 0);
        this.displace(q, p, gate.mode);
        this.feedForward.push({ index, on: gate.on, value, mode: gate.mode, kind: "displace", applied: true, q, p });
        return;
      }
      case "if_then":
      case "classical_control": {
        if (gate.on_value_index === undefined && gate.on_comparator === undefined && gate.on_threshold === undefined) {
          this.outcome(gate.on, 0, gate.type);
          this.applyControlled(gate);
          this.feedForward.push({ index, on: gate.on, value: this.measurements[gate.on].values[0], mode: controlledMode(gate), kind: "conditional", applied: true });
          return;
        }
        if (gate.on_value_index === undefined || gate.on_comparator === undefined || gate.on_threshold === undefined) {
          throw new Error(`${gate.type}: a condition needs on_value_index, on_comparator and on_threshold`);
        }
        const value = this.outcome(gate.on, gate.on_value_index, gate.type);
        const applied = compare(value, gate.on_comparator, gate.on_threshold);
        if (applied) this.applyControlled(gate);
        this.feedForward.push({ index, on: gate.on, value, mode: controlledMode(gate), kind: "conditional", applied });
        return;
      }
      case "measure_homodyne": this.measureHomodyne(gate.theta, gate.mode, rng ?? new SplitMix64(defaultSeed), index); return;
      case "measure_heterodyne": this.measureHeterodyne(gate.mode, rng ?? new SplitMix64(defaultSeed), index); return;
      case "phase": return this.phase(gate.theta, gate.mode);
      case "squeeze": return this.squeeze(gate.r, gate.mode);
      case "beam_splitter": return this.beamSplitter(gate.theta, gate.mode_a, gate.mode_b);
      case "displace": return this.displace(gate.q, gate.p, gate.mode);
      case "loss": return this.thermalLoss(gate.eta, 0, gate.mode);
      case "thermal_loss": return this.thermalLoss(gate.eta, gate.n_th, gate.mode);
      case "inject_gkp": return this.additiveNoise(gate.delta * gate.delta, gate.mode);
      case "inject_fock":
      case "inject_cat": throw new Error("a Fock or cat state needs the Fock path (a single lane with phase and displacement gates only)");
      default: {
        const unknown: never = gate;
        throw new Error(`unsupported gate ${JSON.stringify(unknown)}`);
      }
    }
  }

  private applyControlled(g: ControlledGate): void {
    switch (g.apply_type) {
      case "phase": return this.phase(g.apply_theta, g.apply_mode);
      case "squeeze": return this.squeeze(g.apply_r, g.apply_mode);
      case "displace": return this.displace(g.apply_q, g.apply_p, g.apply_mode);
      case "beam_splitter": return this.beamSplitter(g.apply_theta, g.apply_mode_a, g.apply_mode_b);
      default: throw new Error(`unsupported if_then apply_type '${(g as { apply_type: string }).apply_type}'`);
    }
  }

  /** <n> of one mode: (V_qq + V_pp + q^2 + p^2) / 2 - 1/2. */
  meanPhotonNumber(mode: number): number {
    const n = this.dim, i = 2 * mode;
    const q = this.mean[i], p = this.mean[i + 1];
    return (this.cov[i * n + i] + this.cov[(i + 1) * n + i + 1] + q * q + p * p) / 2 - 0.5;
  }

  totalMeanPhotonNumber(): number {
    let total = 0;
    for (let m = 0; m < this.modes; m++) total += this.meanPhotonNumber(m);
    return total;
  }

  /** Purity of one mode's reduced state: 1 / (2 sqrt(det V_mode)). */
  modePurity(mode: number): number {
    const n = this.dim, i = 2 * mode;
    const det = this.cov[i * n + i] * this.cov[(i + 1) * n + i + 1] - this.cov[i * n + i + 1] * this.cov[(i + 1) * n + i];
    return 1 / (2 * Math.sqrt(Math.max(det, 1e-300)));
  }
}

/** Runs the gates on vacuum. Measurement outcomes are drawn from `rng` (a seed or a generator to continue). */
export function simulate(modes: number, gates: IRGate[], rng: SplitMix64 | number = defaultSeed): GaussianState {
  const state = new GaussianState(modes);
  const generator = typeof rng === "number" ? new SplitMix64(rng) : rng;
  gates.forEach((g, i) => {
    try {
      state.apply(g, generator, i);
    } catch (e) {
      throw new Error(`gate ${i} (${g.type}): ${(e as Error).message}`);
    }
  });
  return state;
}
