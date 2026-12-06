// The runtime's Fock path (core-swift backends/fock): one mode as a state vector in the number
// basis up to a cutoff. Gates, as the runtime has them:
//   inject_fock(n): the state becomes |n>;  inject_cat(alpha): the even cat |alpha> + |-alpha>, alpha real;
//   displace(q, p): D(alpha) with alpha = (q + i p)/sqrt 2, as exp(alpha a† - alpha* a) by a 60-term Taylor series;
//   phase(theta): psi_n -> exp(-i theta n) psi_n.
// The state is renormalised after every gate. Note the phase: on this path the runtime rotates
// a -> exp(-i theta) a, the opposite sense of its Gaussian path (a -> exp(+i theta) a).

export type FockGate =
  | { type: "phase"; theta: number; mode: number }
  | { type: "displace"; q: number; p: number; mode: number }
  | { type: "inject_fock"; n: number; mode: number }
  | { type: "inject_cat"; alpha: number; mode: number };

export const defaultCutoff = 20;
export const maxCutoff = 60;
const TAYLOR_TERMS = 60;

export class FockState {
  readonly cutoff: number;
  readonly re: Float64Array;
  readonly im: Float64Array;

  constructor(cutoff: number) {
    if (!Number.isInteger(cutoff) || cutoff < 1) throw new Error(`cutoff must be a positive integer (got ${cutoff})`);
    this.cutoff = cutoff;
    this.re = new Float64Array(cutoff);
    this.im = new Float64Array(cutoff);
    this.re[0] = 1;
  }

  private set(re: ArrayLike<number>, im: ArrayLike<number>): void {
    let norm2 = 0;
    for (let n = 0; n < this.cutoff; n++) norm2 += re[n] * re[n] + im[n] * im[n];
    const norm = Math.sqrt(Math.max(norm2, 1e-300));
    for (let n = 0; n < this.cutoff; n++) { this.re[n] = re[n] / norm; this.im[n] = im[n] / norm; }
  }

  injectFock(n: number): void {
    if (!Number.isInteger(n) || n < 0 || n >= this.cutoff) throw new Error(`inject_fock: n = ${n} needs a cutoff above ${n} (cutoff is ${this.cutoff})`);
    this.re.fill(0); this.im.fill(0);
    this.re[n] = 1;
  }

  /** Even cat state |alpha> + |-alpha> (alpha real), from two truncated coherent states. */
  injectCat(alpha: number): void {
    const plus = coherent(alpha, this.cutoff), minus = coherent(-alpha, this.cutoff);
    this.set(plus.map((v, n) => v + minus[n]), new Float64Array(this.cutoff));
  }

  phase(theta: number): void {
    const re = new Float64Array(this.cutoff), im = new Float64Array(this.cutoff);
    for (let n = 0; n < this.cutoff; n++) {
      const c = Math.cos(-theta * n), s = Math.sin(-theta * n);
      re[n] = this.re[n] * c - this.im[n] * s;
      im[n] = this.re[n] * s + this.im[n] * c;
    }
    this.set(re, im);
  }

  /** D(alpha) psi = sum_k G^k psi / k!, G = alpha a† - alpha* a on the truncated space. */
  displace(q: number, p: number): void {
    const ar = q / Math.SQRT2, ai = p / Math.SQRT2, N = this.cutoff;
    let tr = Float64Array.from(this.re), ti = Float64Array.from(this.im);
    const outR = Float64Array.from(tr), outI = Float64Array.from(ti);
    for (let k = 1; k <= TAYLOR_TERMS; k++) {
      const nr = new Float64Array(N), ni = new Float64Array(N);
      for (let n = 0; n < N; n++) {
        let xr = 0, xi = 0;
        if (n > 0) { const s = Math.sqrt(n); xr += s * (ar * tr[n - 1] - ai * ti[n - 1]); xi += s * (ar * ti[n - 1] + ai * tr[n - 1]); }
        // -alpha* a: (a psi)_n = sqrt(n + 1) psi_{n + 1}
        if (n + 1 < N) { const s = Math.sqrt(n + 1); xr -= s * (ar * tr[n + 1] + ai * ti[n + 1]); xi -= s * (ar * ti[n + 1] - ai * tr[n + 1]); }
        nr[n] = xr / k; ni[n] = xi / k;
      }
      tr = nr; ti = ni;
      for (let n = 0; n < N; n++) { outR[n] += tr[n]; outI[n] += ti[n]; }
    }
    this.set(outR, outI);
  }

  apply(g: FockGate): void {
    if (g.mode !== 0) throw new Error(`${g.type}: the Fock path has a single mode (got mode ${g.mode})`);
    switch (g.type) {
      case "phase": return this.phase(g.theta);
      case "displace": return this.displace(g.q, g.p);
      case "inject_fock": return this.injectFock(g.n);
      case "inject_cat": return this.injectCat(g.alpha);
    }
  }

  probabilities(): number[] {
    return Array.from(this.re, (v, n) => v * v + this.im[n] * this.im[n]);
  }

  meanPhotonNumber(): number {
    return this.probabilities().reduce((a, p, n) => a + n * p, 0);
  }

  /** <(-1)^n>, which is pi W(0, 0). */
  parity(): number {
    return this.probabilities().reduce((a, p, n) => a + (n % 2 ? -p : p), 0);
  }

  /** Mean (q, p) and covariance [Vqq, Vqp, Vpp] of the quadratures (hbar = 1). The state need not be Gaussian. */
  moments(): { q: number; p: number; cov: [number, number, number] } {
    let a1r = 0, a1i = 0, a2r = 0, a2i = 0;
    for (let n = 0; n + 1 < this.cutoff; n++) {
      // <a> = sum sqrt(n + 1) conj(psi_n) psi_{n + 1}
      const s = Math.sqrt(n + 1);
      a1r += s * (this.re[n] * this.re[n + 1] + this.im[n] * this.im[n + 1]);
      a1i += s * (this.re[n] * this.im[n + 1] - this.im[n] * this.re[n + 1]);
    }
    for (let n = 0; n + 2 < this.cutoff; n++) {
      const s = Math.sqrt((n + 1) * (n + 2));
      a2r += s * (this.re[n] * this.re[n + 2] + this.im[n] * this.im[n + 2]);
      a2i += s * (this.re[n] * this.im[n + 2] - this.im[n] * this.re[n + 2]);
    }
    const nbar = this.meanPhotonNumber();
    return {
      q: Math.SQRT2 * a1r, p: Math.SQRT2 * a1i,
      cov: [nbar + 0.5 + a2r - 2 * a1r * a1r, a2i - 2 * a1r * a1i, nbar + 0.5 - a2r - 2 * a1i * a1i],
    };
  }

  /**
   * Wigner function W(q, p) (hbar = 1, integral 1) on a grid, from the number-basis expansion with
   * associated Laguerre polynomials. `values` is row-major with p as the row and q as the column.
   */
  wigner(qs: number[], ps: number[]): Float64Array {
    const N = this.cutoff, out = new Float64Array(qs.length * ps.length);
    const logFact = new Float64Array(N);
    for (let n = 1; n < N; n++) logFact[n] = logFact[n - 1] + Math.log(n);
    const L = new Float64Array(N);
    ps.forEach((p, row) => qs.forEach((q, col) => {
      const B = 2 * (q * q + p * p);
      // (2A)^d with A = (q + i p)/sqrt 2
      const zr = Math.SQRT2 * q, zi = Math.SQRT2 * p;
      let pr = 1, pi = 0, sum = 0;
      for (let d = 0; d < N; d++) {
        // L_m^d(B) for m = 0 ... N - 1 - d
        L[0] = 1;
        if (N - d > 1) L[1] = 1 + d - B;
        for (let m = 1; m + 1 < N - d; m++) L[m + 1] = ((2 * m + 1 + d - B) * L[m] - (m + d) * L[m - 1]) / (m + 1);
        for (let m = 0; m + d < N; m++) {
          const n = m + d;
          // rho_mn = psi_m conj(psi_n)
          const rr = this.re[m] * this.re[n] + this.im[m] * this.im[n], ri = this.im[m] * this.re[n] - this.re[m] * this.im[n];
          const sign = m % 2 ? -1 : 1;
          if (d === 0) sum += sign * rr * L[m];
          else sum += 2 * sign * (rr * pr - ri * pi) * Math.exp(0.5 * (logFact[m] - logFact[n])) * L[m];
        }
        const nr = pr * zr - pi * zi; pi = pr * zi + pi * zr; pr = nr;
      }
      out[row * qs.length + col] = (sum * Math.exp(-B / 2)) / Math.PI;
    }));
    return out;
  }
}

/** Real amplitudes of the truncated, normalised coherent state |alpha>, alpha real. */
function coherent(alpha: number, cutoff: number): Float64Array {
  const psi = new Float64Array(cutoff), pref = Math.exp(-0.5 * alpha * alpha);
  let power = 1, factorial = 1, norm2 = 0;
  for (let n = 0; n < cutoff; n++) {
    if (n > 0) { power *= alpha; factorial *= n; }
    psi[n] = (power * pref) / Math.sqrt(factorial);
    norm2 += psi[n] * psi[n];
  }
  const norm = Math.sqrt(Math.max(norm2, 1e-300));
  return psi.map((v) => v / norm);
}

export function simulateFock(gates: FockGate[], cutoff = defaultCutoff): FockState {
  const state = new FockState(cutoff);
  gates.forEach((g, i) => {
    try { state.apply(g); } catch (e) { throw new Error(`gate ${i} (${g.type}): ${(e as Error).message}`); }
  });
  return state;
}
