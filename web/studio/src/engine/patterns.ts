// Joint photon-number patterns: P(n_1, ..., n_k) at k photon-number-resolving detectors, the
// quantity a Gaussian boson sampling experiment records.
//
// For a Gaussian state with complex covariance sigma in the (a, a^dagger) basis and complex mean
// beta, with Q = sigma + I/2, A = X (I - Q^-1) and gamma = conj(Q^-1 beta)
// (Hamilton et al., PRL 119, 170501 (2017); Quesada et al., PRA 100, 022341 (2019)):
//
//   P(n) = exp(-beta^dagger Q^-1 beta / 2) / sqrt(det Q) * lhaf(A_n, gamma_n) / (n_1! ... n_k!)
//
// where A_n repeats rows and columns j and j + k of A n_j times and lhaf is the loop hafnian.
// Instead of evaluating one loop hafnian per pattern, all of them are built together: write
// L(m) for the loop hafnian with multiplicities m = (m_1 ... m_2k). Removing one copy of the first
// index i that is present gives
//
//   L(m) = gamma_i L(m - e_i) + sum_j A_ij (m - e_i)_j L(m - e_i - e_j),      L(0) = 1,
//
// (that copy is either a loop or paired with one of the remaining copies), so every pattern with
// at most N photons in total comes out of one table. Patterns are truncated by total photon
// number, not per detector, which is the usual convention for GBS.

import { type PhaseSpaceState } from "./clicks";
import type { Detector } from "./photonic";
import { darkMean } from "./pnr";

export interface PhotonPattern { counts: number[]; probability: number }

export interface JointPatterns {
  labels: string[];
  modes: number[];
  /** Largest total photon number included. */
  maxPhotons: number;
  /** Every pattern with at most `maxPhotons` photons in total, most probable first. */
  patterns: PhotonPattern[];
  /** P(total = N) for N = 0 ... maxPhotons, summed over the patterns. */
  totals: number[];
  /** Sum of all listed probabilities, i.e. P(total <= maxPhotons). */
  captured: number;
}

/** Number of patterns of `k` detectors with at most `n` photons in total: C(k + n, n). */
export function patternCount(k: number, n: number): number {
  let c = 1;
  for (let i = 1; i <= n; i++) c = (c * (k + i)) / i;
  return Math.round(c);
}

export const maxPatternDetectors = 16;
const TABLE_BUDGET = 1.6e6;

/** Largest total photon number whose table fits the budget (at most 12), or 0 if none does. */
export function defaultMaxPhotons(k: number): number {
  let n = 0;
  while (n < 12 && patternCount(k, n + 1) ** 2 <= TABLE_BUDGET) n++;
  return n;
}

/** All count vectors of length k with total <= n, ordered by total, with the index of each vector minus e_i. */
function enumerate(k: number, n: number): { list: number[][]; lower: Int32Array } {
  const list: number[][] = [];
  const build = (prefix: number[], left: number, total: number) => {
    if (prefix.length === k - 1) { list.push([...prefix, left]); return; }
    for (let v = 0; v <= left; v++) build([...prefix, v], left - v, total);
  };
  for (let total = 0; total <= n; total++) build([], total, total);
  const index = new Map(list.map((p, i) => [p.join(","), i]));
  const lower = new Int32Array(list.length * k).fill(-1);
  list.forEach((p, i) => {
    for (let j = 0; j < k; j++) {
      if (p[j] === 0) continue;
      p[j]--;
      lower[i * k + j] = index.get(p.join(","))!;
      p[j]++;
    }
  });
  return { list, lower };
}

/** Inverse and determinant of a complex n x n matrix (Gauss-Jordan with partial pivoting). */
function invert(re: Float64Array, im: Float64Array, n: number): { re: Float64Array; im: Float64Array; detRe: number; detIm: number } | null {
  const w = 2 * n, ar = new Float64Array(n * w), ai = new Float64Array(n * w);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) { ar[i * w + j] = re[i * n + j]; ai[i * w + j] = im[i * n + j]; }
    ar[i * w + n + i] = 1;
  }
  let dr = 1, di = 0;
  for (let c = 0; c < n; c++) {
    let pivot = c, best = 0;
    for (let r = c; r < n; r++) {
      const mag = ar[r * w + c] ** 2 + ai[r * w + c] ** 2;
      if (mag > best) { best = mag; pivot = r; }
    }
    if (!(best > 1e-300)) return null;
    if (pivot !== c) {
      for (let j = 0; j < w; j++) {
        [ar[c * w + j], ar[pivot * w + j]] = [ar[pivot * w + j], ar[c * w + j]];
        [ai[c * w + j], ai[pivot * w + j]] = [ai[pivot * w + j], ai[c * w + j]];
      }
      dr = -dr; di = -di;
    }
    const pr = ar[c * w + c], pi = ai[c * w + c];
    [dr, di] = [dr * pr - di * pi, dr * pi + di * pr];
    const ir = pr / best, ii = -pi / best;
    for (let j = 0; j < w; j++) {
      const xr = ar[c * w + j], xi = ai[c * w + j];
      ar[c * w + j] = xr * ir - xi * ii; ai[c * w + j] = xr * ii + xi * ir;
    }
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const fr = ar[r * w + c], fi = ai[r * w + c];
      if (fr === 0 && fi === 0) continue;
      for (let j = 0; j < w; j++) {
        const xr = ar[c * w + j], xi = ai[c * w + j];
        ar[r * w + j] -= fr * xr - fi * xi; ai[r * w + j] -= fr * xi + fi * xr;
      }
    }
  }
  const outR = new Float64Array(n * n), outI = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { outR[i * n + j] = ar[i * w + n + j]; outI[i * n + j] = ai[i * w + n + j]; }
  return { re: outR, im: outI, detRe: dr, detIm: di };
}

/** Pattern probabilities of one Gaussian state on the given modes, indexed like `list`. Null if Q is singular. */
function statePatterns(state: PhaseSpaceState, modes: number[], list: number[][], lower: Int32Array): Float64Array | null {
  const k = modes.length, d = 2 * k, s = Math.SQRT1_2;
  // xi = (a_1 ... a_k, a_1^* ... a_k^*) = W r on the measured quadratures r = (q_1, p_1, ...): W = wr + i wi
  const v = new Float64Array(d * d), mu = new Float64Array(d);
  for (let a = 0; a < k; a++) {
    mu[2 * a] = state.mean[2 * modes[a]]; mu[2 * a + 1] = state.mean[2 * modes[a] + 1];
    for (let b = 0; b < k; b++) {
      for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) v[(2 * a + x) * d + 2 * b + y] = state.cov[(2 * modes[a] + x) * state.dim + 2 * modes[b] + y];
    }
  }
  const wr = new Float64Array(d * d), wi = new Float64Array(d * d);
  for (let j = 0; j < k; j++) {
    wr[j * d + 2 * j] = s; wi[j * d + 2 * j + 1] = s;
    wr[(k + j) * d + 2 * j] = s; wi[(k + j) * d + 2 * j + 1] = -s;
  }
  // Q = W V W^dagger + I/2, beta = W mu
  const tr = new Float64Array(d * d), ti = new Float64Array(d * d);
  for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) {
    let xr = 0, xi = 0;
    for (let m = 0; m < d; m++) { xr += wr[i * d + m] * v[m * d + j]; xi += wi[i * d + m] * v[m * d + j]; }
    tr[i * d + j] = xr; ti[i * d + j] = xi;
  }
  const qr = new Float64Array(d * d), qi = new Float64Array(d * d);
  for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) {
    let xr = 0, xi = 0;
    for (let m = 0; m < d; m++) {
      // (t)(W^dagger)_mj = t_im conj(W_jm)
      xr += tr[i * d + m] * wr[j * d + m] + ti[i * d + m] * wi[j * d + m];
      xi += ti[i * d + m] * wr[j * d + m] - tr[i * d + m] * wi[j * d + m];
    }
    qr[i * d + j] = xr + (i === j ? 0.5 : 0); qi[i * d + j] = xi;
  }
  const br = new Float64Array(d), bi = new Float64Array(d);
  for (let i = 0; i < d; i++) for (let m = 0; m < d; m++) { br[i] += wr[i * d + m] * mu[m]; bi[i] += wi[i * d + m] * mu[m]; }
  const inv = invert(qr, qi, d);
  if (!inv || !(inv.detRe > 0)) return null;
  // u = Q^-1 beta, gamma = conj(u), exponent = beta^dagger u
  const gr = new Float64Array(d), gi = new Float64Array(d);
  let quad = 0;
  for (let i = 0; i < d; i++) {
    let ur = 0, ui = 0;
    for (let j = 0; j < d; j++) { ur += inv.re[i * d + j] * br[j] - inv.im[i * d + j] * bi[j]; ui += inv.re[i * d + j] * bi[j] + inv.im[i * d + j] * br[j]; }
    gr[i] = ur; gi[i] = -ui;
    quad += br[i] * ur + bi[i] * ui;
  }
  const p0 = Math.exp(-0.5 * quad) / Math.sqrt(inv.detRe);
  // A = X (I - Q^-1): row i of A is row (i + k mod 2k) of I - Q^-1
  const aR = new Float64Array(d * d), aI = new Float64Array(d * d);
  for (let i = 0; i < d; i++) {
    const src = (i + k) % d;
    for (let j = 0; j < d; j++) { aR[i * d + j] = (src === j ? 1 : 0) - inv.re[src * d + j]; aI[i * d + j] = -inv.im[src * d + j]; }
  }
  // Table L[a][b]: a = multiplicities of indices 0 ... k-1, b = of k ... 2k-1.
  const P = list.length, lr = new Float64Array(P * P), li = new Float64Array(P * P);
  lr[0] = 1;
  for (let a = 0; a < P; a++) {
    const ca = list[a];
    for (let b = 0; b < P; b++) {
      if (a === 0 && b === 0) continue;
      const cb = list[b];
      let sr = 0, si = 0;
      const add = (xr: number, xi: number, idx: number, mult: number) => {
        const yr = lr[idx], yi = li[idx];
        sr += mult * (xr * yr - xi * yi); si += mult * (xr * yi + xi * yr);
      };
      if (a !== 0) {
        let i = 0;
        while (ca[i] === 0) i++;
        const a1 = lower[a * k + i];
        add(gr[i], gi[i], a1 * P + b, 1);
        const c1 = list[a1];
        for (let j = 0; j < k; j++) {
          if (c1[j] > 0) add(aR[i * d + j], aI[i * d + j], lower[a1 * k + j] * P + b, c1[j]);
          if (cb[j] > 0) add(aR[i * d + k + j], aI[i * d + k + j], a1 * P + lower[b * k + j], cb[j]);
        }
      } else {
        let i = 0;
        while (cb[i] === 0) i++;
        const b1 = lower[b * k + i], c1 = list[b1];
        add(gr[k + i], gi[k + i], b1, 1);
        for (let j = 0; j < k; j++) if (c1[j] > 0) add(aR[(k + i) * d + k + j], aI[(k + i) * d + k + j], lower[b1 * k + j], c1[j]);
      }
      lr[a * P + b] = sr; li[a * P + b] = si;
    }
  }
  const out = new Float64Array(P);
  for (let a = 0; a < P; a++) {
    let fact = 1;
    for (const n of list[a]) for (let x = 2; x <= n; x++) fact *= x;
    out[a] = Math.max(0, (p0 * lr[a * P + a]) / fact);
  }
  return out;
}

/** Distribution of the sum of two independent pattern variables, truncated to the listed patterns. */
function convolvePatterns(x: Float64Array, y: Float64Array, list: number[][], index: Map<string, number>, maxPhotons: number): Float64Array {
  const P = list.length, out = new Float64Array(P), k = list[0].length;
  const totals = list.map((p) => p.reduce((a, b) => a + b, 0));
  const sum = new Array<number>(k);
  for (let a = 0; a < P; a++) {
    if (x[a] === 0) continue;
    for (let b = 0; b < P; b++) {
      if (totals[a] + totals[b] > maxPhotons) break; // list is ordered by total
      if (y[b] === 0) continue;
      for (let j = 0; j < k; j++) sum[j] = list[a][j] + list[b][j];
      out[index.get(sum.join(","))!] += x[a] * y[b];
    }
  }
  return out;
}

/**
 * Joint photon-number patterns at the detectors. With several states (spectral modes) the
 * detectors add the photons of all of them; dark counts add an independent Poisson background.
 * Returns null without detectors, with too many, or if the covariance is not physical.
 */
export function jointPatterns(states: PhaseSpaceState[], detectors: Detector[], maxPhotons = defaultMaxPhotons(detectors.length)): JointPatterns | null {
  const k = detectors.length;
  if (k === 0 || k > maxPatternDetectors || states.length === 0) return null;
  if (detectors.some((d) => states.some((s) => 2 * d.mode + 1 >= s.dim))) return null;
  const n = Math.max(0, Math.min(Math.round(maxPhotons), 12));
  if (patternCount(k, n) ** 2 > 4 * TABLE_BUDGET) return null;
  const modes = detectors.map((d) => d.mode);
  const { list, lower } = enumerate(k, n);
  const index = new Map(list.map((p, i) => [p.join(","), i]));
  let acc: Float64Array | null = null;
  for (const s of states) {
    const p = statePatterns(s, modes, list, lower);
    if (!p) return null;
    acc = acc ? convolvePatterns(acc, p, list, index, n) : p;
  }
  const darks = detectors.map((d) => darkMean(d.darkClickProbability));
  if (darks.some((m) => m > 0)) {
    const background = Float64Array.from(list, (p) => p.reduce((prob, c, j) => {
      let term = Math.exp(-darks[j]);
      for (let x = 1; x <= c; x++) term *= darks[j] / x;
      return prob * term;
    }, 1));
    acc = convolvePatterns(acc!, background, list, index, n);
  }
  const totals = new Array<number>(n + 1).fill(0);
  const patterns = list.map((counts, i) => {
    totals[counts.reduce((a, b) => a + b, 0)] += acc![i];
    return { counts, probability: acc![i] };
  });
  patterns.sort((x, y) => y.probability - x.probability);
  return { labels: detectors.map((d) => d.label), modes, maxPhotons: n, patterns, totals, captured: totals.reduce((a, b) => a + b, 0) };
}

/** Patterns as CSV: one column per detector, then the probability. */
export function patternsCSV(j: JointPatterns): string {
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return [[...j.labels.map(quote), "probability"].join(","), ...j.patterns.map((p) => [...p.counts, p.probability].join(","))].join("\n") + "\n";
}
