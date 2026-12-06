// Gaussian phase-space simulator, matching the SchroSIM runtime (core-swift/Sources/SchroSIM):
// hbar = 1, vacuum covariance I/2, xp-interleaved ordering (q0, p0, q1, p1, ...),
// phase(theta): (q, p) -> (q cos - p sin, q sin + p cos),
// beam_splitter(theta) on (a, b): q_a' = c q_a - s q_b, q_b' = s q_a + c q_b (same for p),
// squeeze(r): q -> e^-r q, p -> e^r p, displace adds (q, p) to the mean,
// loss(eta): V' = K V K + (1 - eta) I/2 with K = sqrt(eta) on the mode,
// thermal_loss(eta, n_th): noise (1 - eta)(2 n_th + 1)/2.
//
// Gates touch only their own rows and columns, so a gate costs O(modes) instead of a full
// 2n x 2n matrix product. Results agree with `schrosim-cli run --compute-backend cpu` to ~1e-15.

export type IRGate =
  | { type: "phase"; theta: number; mode: number }
  | { type: "squeeze"; r: number; mode: number }
  | { type: "beam_splitter"; theta: number; mode_a: number; mode_b: number }
  | { type: "displace"; q: number; p: number; mode: number }
  | { type: "loss"; eta: number; mode: number }
  | { type: "thermal_loss"; eta: number; n_th: number; mode: number };

export class GaussianState {
  readonly modes: number;
  readonly dim: number;
  /** Mean vector, length 2n. */
  readonly mean: Float64Array;
  /** Covariance, 2n x 2n row-major. */
  readonly cov: Float64Array;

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

  apply(gate: IRGate): void {
    switch (gate.type) {
      case "phase": return this.phase(gate.theta, gate.mode);
      case "squeeze": return this.squeeze(gate.r, gate.mode);
      case "beam_splitter": return this.beamSplitter(gate.theta, gate.mode_a, gate.mode_b);
      case "displace": return this.displace(gate.q, gate.p, gate.mode);
      case "loss": return this.thermalLoss(gate.eta, 0, gate.mode);
      case "thermal_loss": return this.thermalLoss(gate.eta, gate.n_th, gate.mode);
      default: {
        const unknown: never = gate;
        throw new Error(`unsupported gate ${JSON.stringify(unknown)}`);
      }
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

export function simulate(modes: number, gates: IRGate[]): GaussianState {
  const state = new GaussianState(modes);
  gates.forEach((g, i) => {
    try {
      state.apply(g);
    } catch (e) {
      throw new Error(`gate ${i} (${g.type}): ${(e as Error).message}`);
    }
  });
  return state;
}
