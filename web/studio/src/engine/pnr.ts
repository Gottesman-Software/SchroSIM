// Photon-number-resolving (PNR) statistics of a Gaussian state.
//
// Conventions as in gaussian.ts: hbar = 1, vacuum covariance I/2, (q, p) interleaved.
//
// Everything follows from one identity. A detector of efficiency eta sees no photon with probability
// sum_n P(n) (1 - eta)^n, so the photon-number generating function G(x) = sum_n P(n) x^n is the vacuum
// probability after a loss channel of transmission (1 - x). For a Gaussian state restricted to the
// measured quadratures (covariance sigma, mean mu, B = sigma - I/2, H = diag of transmissions):
//
//   G = exp(-1/2 mu^T H (I + B H)^-1 mu) / sqrt(det(I + B H))
//
// which is analytic in the transmissions, so its Taylor coefficients in x are the probabilities.
// The coefficients are computed with real truncated power series: exact up to the cutoff, with no
// sampling, no aliasing and no Fock-space truncation of the state.
//
// Detector dark counts enter as an independent Poisson background with mean -ln(1 - p_dark), which
// reduces to the factor (1 - p_dark) used for threshold clicks in clicks.ts.

import { type PhaseSpaceState, choleskySolve } from "./clicks";
import type { Detector } from "./photonic";

export const defaultCutoff = 24;

export interface PhotonDistribution {
  /** P(n) for n = 0 ... cutoff. */
  probabilities: number[];
  /** 1 - sum of `probabilities`: the probability of more than `cutoff` photons. */
  tail: number;
  /** Exact mean and variance from the covariance matrix (not from the truncated distribution). */
  mean: number;
  variance: number;
  /** g2(0) = <n(n-1)> / <n>^2, or null when the mean is zero. */
  g2: number | null;
}

export interface DetectorDistribution extends PhotonDistribution { label: string; mode: number }

export interface PNRStatistics {
  cutoff: number;
  detectors: DetectorDistribution[];
  /** Total photon number over all detectors. */
  total: PhotonDistribution;
  /** g2 cross-correlation <n_j n_k> / (<n_j><n_k>) between detectors (diagonal: g2(0)); null where a mean is zero. */
  crossG2: (number | null)[][];
}

export interface HeraldedStatistics {
  signal: string;
  herald: string;
  /** P(click on the herald). */
  heraldProbability: number;
  /** P(n signal photons | herald click), n = 0 ... cutoff. */
  probabilities: number[];
  tail: number;
  mean: number;
  /** Heralded g2(0) of the signal. */
  g2: number | null;
  /** P(exactly one signal photon | herald click). */
  singlePhotonProbability: number;
  /** Klyshko (heralding) efficiency: P(at least one signal photon | herald click). */
  heraldingEfficiency: number;
}

// ---------------------------------------------------------------- power series

type Series = Float64Array;

function mul(a: Series, b: Series): Series {
  const n = a.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; i + j < n; j++) out[i + j] += a[i] * b[j];
  }
  return out;
}

/** 1 / a, a[0] != 0. */
function inv(a: Series): Series {
  const n = a.length, out = new Float64Array(n);
  out[0] = 1 / a[0];
  for (let k = 1; k < n; k++) {
    let s = 0;
    for (let j = 1; j <= k; j++) s += a[j] * out[k - j];
    out[k] = -s / a[0];
  }
  return out;
}

/** log a, a[0] > 0. */
function log(a: Series): Series {
  const n = a.length, out = new Float64Array(n);
  out[0] = Math.log(a[0]);
  for (let k = 1; k < n; k++) {
    let s = 0;
    for (let j = 1; j < k; j++) s += j * out[j] * a[k - j];
    out[k] = (a[k] - s / k) / a[0];
  }
  return out;
}

function exp(a: Series): Series {
  const n = a.length, out = new Float64Array(n);
  out[0] = Math.exp(a[0]);
  for (let k = 1; k < n; k++) {
    let s = 0;
    for (let j = 1; j <= k; j++) s += j * a[j] * out[k - j];
    out[k] = s / k;
  }
  return out;
}

const poly = (n: number, ...c: number[]): Series => {
  const out = new Float64Array(n);
  c.forEach((v, i) => { if (i < n) out[i] = v; });
  return out;
};

// ---------------------------------------------------------------- linear algebra

/** Eigen-decomposition of a real symmetric matrix (cyclic Jacobi). Returns eigenvalues and row-major eigenvectors (columns). */
export function symmetricEigen(a: Float64Array, m: number): { values: Float64Array; vectors: Float64Array } {
  const s = Float64Array.from(a);
  const v = new Float64Array(m * m);
  for (let i = 0; i < m; i++) v[i * m + i] = 1;
  for (let sweep = 0; sweep < 64; sweep++) {
    let off = 0;
    for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) off += s[i * m + j] ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < m; p++) {
      for (let q = p + 1; q < m; q++) {
        const apq = s[p * m + q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (s[q * m + q] - s[p * m + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), sn = t * c;
        for (let k = 0; k < m; k++) {
          const akp = s[k * m + p], akq = s[k * m + q];
          s[k * m + p] = c * akp - sn * akq;
          s[k * m + q] = sn * akp + c * akq;
        }
        for (let k = 0; k < m; k++) {
          const apk = s[p * m + k], aqk = s[q * m + k];
          s[p * m + k] = c * apk - sn * aqk;
          s[q * m + k] = sn * apk + c * aqk;
        }
        for (let k = 0; k < m; k++) {
          const vkp = v[k * m + p], vkq = v[k * m + q];
          v[k * m + p] = c * vkp - sn * vkq;
          v[k * m + q] = sn * vkp + c * vkq;
        }
      }
    }
  }
  const values = new Float64Array(m);
  for (let i = 0; i < m; i++) values[i] = s[i * m + i];
  return { values, vectors: v };
}

function quadratures(modes: number[]): number[] {
  return modes.flatMap((m) => [2 * m, 2 * m + 1]);
}

function sub(cov: Float64Array, dim: number, idx: number[]): Float64Array {
  const m = idx.length, out = new Float64Array(m * m);
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) out[i * m + j] = cov[idx[i] * dim + idx[j]];
  return out;
}

/** Poisson mean of the dark-count background that gives a per-gate dark-click probability p. */
export const darkMean = (p: number) => (p > 0 ? -Math.log(1 - Math.min(p, 1 - 1e-15)) : 0);

// ---------------------------------------------------------------- moments

/** <n_j> on a mode (without dark counts). */
function modeMean(cov: Float64Array, mean: Float64Array, dim: number, m: number): number {
  const q = 2 * m, p = q + 1;
  return 0.5 * (cov[q * dim + q] + cov[p * dim + p] + mean[q] ** 2 + mean[p] ** 2 - 1);
}

/** Cov(n_j, n_k) for a Gaussian state: 1/2 tr(s_jk s_kj) + mu_j^T s_jk mu_k - delta_jk / 4. */
function numberCovariance(cov: Float64Array, mean: Float64Array, dim: number, j: number, k: number): number {
  const a = [2 * j, 2 * j + 1], b = [2 * k, 2 * k + 1];
  let tr = 0, quad = 0;
  for (const r of a) for (const c of b) {
    tr += cov[r * dim + c] ** 2;
    quad += mean[r] * cov[r * dim + c] * mean[c];
  }
  return 0.5 * tr + quad - (j === k ? 0.25 : 0);
}

function summary(probabilities: number[], mean: number, variance: number): PhotonDistribution {
  const clipped = probabilities.map((p) => (p < 0 && p > -1e-12 ? 0 : p));
  const total = clipped.reduce((a, b) => a + b, 0);
  return {
    probabilities: clipped,
    tail: Math.max(0, 1 - total),
    mean,
    variance,
    g2: mean > 1e-15 ? (variance - mean) / (mean * mean) + 1 : null,
  };
}

// ---------------------------------------------------------------- distributions

/** P(N = n), n = 0 ... cutoff, for the total photon number on `modes`, plus a Poisson background of mean `dark`. */
export function totalPhotonDistribution(cov: Float64Array, mean: Float64Array, dim: number, modes: number[], cutoff = defaultCutoff, dark = 0): number[] {
  const idx = quadratures(modes), m = idx.length, n = cutoff + 1;
  const b = sub(cov, dim, idx);
  for (let i = 0; i < m; i++) b[i * m + i] -= 0.5;
  const { values, vectors } = symmetricEigen(b, m);
  // log G = sum_i [-1/2 log(a_i (1 - t_i x)) - 1/2 nu_i^2 (1 - x) / (a_i (1 - t_i x))] - dark (1 - x)
  const lg = new Float64Array(n);
  for (let i = 0; i < m; i++) {
    const a = 1 + values[i], t = values[i] / a;
    let nu = 0;
    for (let k = 0; k < m; k++) nu += vectors[k * m + i] * mean[idx[k]];
    const w = (0.5 * nu * nu) / a;
    lg[0] += -0.5 * Math.log(a) - w;
    let tk = 1; // t^(k-1)
    for (let k = 1; k < n; k++) {
      const next = tk * t; // t^k
      lg[k] += (0.5 * next) / k - w * (next - tk);
      tk = next;
    }
  }
  lg[0] -= dark;
  if (n > 1) lg[1] += dark;
  return Array.from(exp(lg));
}

/**
 * Joint probabilities P(n photons on `signal` and no photon on any of `vacuumModes`), n = 0 ... cutoff.
 * With no vacuum modes this is the photon-number distribution of the signal mode.
 */
export function signalDistribution(cov: Float64Array, mean: Float64Array, dim: number, signal: number, vacuumModes: number[] = [], cutoff = defaultCutoff, dark = 0): number[] {
  const idx = quadratures([signal, ...vacuumModes]), m = idx.length, n = cutoff + 1;
  const q = sub(cov, dim, idx);
  for (let i = 0; i < m; i++) q[i * m + i] += 0.5;
  const mu = new Float64Array(idx.map((i) => mean[i]));
  // Q^-1 column by column; C = I - Q^-1.
  const qinv = new Float64Array(m * m);
  let logDet = 0;
  for (let c = 0; c < m; c++) {
    const e = new Float64Array(m);
    e[c] = 1;
    const solved = choleskySolve(q, m, e);
    if (!solved) throw new Error("PNR statistics: covariance is not positive definite");
    logDet = solved.logDet;
    for (let r = 0; r < m; r++) qinv[r * m + c] = solved.x[r];
  }
  const C = (r: number, c: number) => (r === c ? 1 : 0) - qinv[r * m + c];
  const w = new Float64Array(m);
  for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) w[r] += qinv[r * m + c] * mu[c];
  const c11 = C(0, 0), c12 = C(0, 1), c21 = C(1, 0), c22 = C(1, 1);
  // det(I - x C_ss) and adj(I - x C_ss) w_s
  const qx = poly(n, 1, -(c11 + c22), c11 * c22 - c12 * c21);
  const u1 = poly(n, w[0], -c22 * w[0] + c12 * w[1]);
  const u2 = poly(n, w[1], c21 * w[0] - c11 * w[1]);
  // mu^T (I - x P) C E u, with P the projector on the signal quadratures
  const muCv = new Float64Array(n);
  for (let r = 0; r < m; r++) {
    for (let k = 0; k < Math.min(2, n); k++) {
      const v = C(r, 0) * u1[k] + C(r, 1) * u2[k];
      muCv[k] += mu[r] * v;
      if (r < 2 && k + 1 < n) muCv[k + 1] -= mu[r] * v;
    }
  }
  let muW = 0;
  for (let r = 0; r < m; r++) muW += mu[r] * w[r];
  const form = mul(mul(poly(n, 0, 1), muCv), inv(qx));
  form[0] += muW;
  if (n > 1) form[1] -= mu[0] * w[0] + mu[1] * w[1];
  const lq = log(qx);
  const lg = new Float64Array(n);
  for (let k = 0; k < n; k++) lg[k] = -0.5 * form[k] - 0.5 * lq[k];
  lg[0] += -0.5 * logDet - dark;
  if (n > 1) lg[1] += dark;
  return Array.from(exp(lg));
}

/** Distribution of a sum of independent photon numbers (truncated convolution). */
function convolve(a: number[], b: number[]): number[] {
  const out = new Array<number>(a.length).fill(0);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; i + j < a.length; j++) out[i + j] += a[i] * b[j];
  }
  return out;
}

const combine = (parts: number[][]) => parts.reduce((acc, p) => convolve(acc, p));

/** Per-detector and total photon-number distributions, with exact moments and g2 correlations. */
export function pnrStatistics(cov: Float64Array, mean: Float64Array, dim: number, detectors: Detector[], cutoff = defaultCutoff): PNRStatistics | null {
  return pnrStatisticsMulti([{ cov, mean, dim }], detectors, cutoff);
}

/**
 * PNR statistics when the light is spread over several independent (spectral) modes, one Gaussian
 * state per mode. A detector that does not resolve those modes counts the sum of their photons, so
 * distributions convolve and means and (co)variances add.
 */
export function pnrStatisticsMulti(states: PhaseSpaceState[], detectors: Detector[], cutoff = defaultCutoff): PNRStatistics | null {
  if (detectors.length === 0 || states.length === 0) return null;
  if (detectors.some((d) => states.some((s) => 2 * d.mode + 1 >= s.dim))) return null;
  const darks = detectors.map((d) => darkMean(d.darkClickProbability));
  const means = detectors.map((d, i) => states.reduce((a, s) => a + modeMean(s.cov, s.mean, s.dim, d.mode), 0) + darks[i]);
  const covar = (i: number, j: number) =>
    states.reduce((a, s) => a + numberCovariance(s.cov, s.mean, s.dim, detectors[i].mode, detectors[j].mode), 0) + (i === j ? darks[i] : 0);
  const perDetector: DetectorDistribution[] = detectors.map((d, i) => ({
    label: d.label,
    mode: d.mode,
    ...summary(combine(states.map((s, k) => signalDistribution(s.cov, s.mean, s.dim, d.mode, [], cutoff, k === 0 ? darks[i] : 0))), means[i], covar(i, i)),
  }));
  let totalVar = 0;
  for (let i = 0; i < detectors.length; i++) for (let j = 0; j < detectors.length; j++) totalVar += covar(i, j);
  const modes = detectors.map((d) => d.mode), darkTotal = darks.reduce((a, b) => a + b, 0);
  const total = summary(
    combine(states.map((s, k) => totalPhotonDistribution(s.cov, s.mean, s.dim, modes, cutoff, k === 0 ? darkTotal : 0))),
    means.reduce((a, b) => a + b, 0),
    totalVar,
  );
  const crossG2 = detectors.map((_, i) => detectors.map((_, j) => {
    if (means[i] <= 1e-15 || means[j] <= 1e-15) return null;
    return i === j ? perDetector[i].g2 : covar(i, j) / (means[i] * means[j]) + 1;
  }));
  return { cutoff, detectors: perDetector, total, crossG2 };
}

/** Photon statistics of `signal` conditioned on a threshold click at `herald`. */
export function heraldedStatistics(cov: Float64Array, mean: Float64Array, dim: number, signal: Detector, herald: Detector, cutoff = defaultCutoff): HeraldedStatistics | null {
  return heraldedStatisticsMulti([{ cov, mean, dim }], signal, herald, cutoff);
}

/** Heralded statistics over several independent (spectral) modes; see `pnrStatisticsMulti`. */
export function heraldedStatisticsMulti(states: PhaseSpaceState[], signal: Detector, herald: Detector, cutoff = defaultCutoff): HeraldedStatistics | null {
  if (signal.mode === herald.mode || states.length === 0) return null;
  const dark = darkMean(signal.darkClickProbability);
  const all = combine(states.map((s, k) => signalDistribution(s.cov, s.mean, s.dim, signal.mode, [], cutoff, k === 0 ? dark : 0)));
  const silent = combine(states.map((s, k) => signalDistribution(s.cov, s.mean, s.dim, signal.mode, [herald.mode], cutoff, k === 0 ? dark : 0)))
    .map((p) => p * (1 - herald.darkClickProbability));
  const noClick = states.reduce((a, s) => a * signalDistribution(s.cov, s.mean, s.dim, herald.mode, [], 0)[0], 1) * (1 - herald.darkClickProbability);
  const heraldProbability = 1 - noClick;
  if (!(heraldProbability > 1e-300)) return null;
  const probabilities = all.map((p, n) => Math.max(0, p - silent[n]) / heraldProbability);
  const total = probabilities.reduce((a, b) => a + b, 0);
  const m1 = probabilities.reduce((a, p, n) => a + n * p, 0);
  const m2 = probabilities.reduce((a, p, n) => a + n * (n - 1) * p, 0);
  return {
    signal: signal.label,
    herald: herald.label,
    heraldProbability,
    probabilities,
    tail: Math.max(0, 1 - total),
    mean: m1,
    g2: m1 > 1e-15 ? m2 / (m1 * m1) : null,
    singlePhotonProbability: probabilities[1] ?? 0,
    heraldingEfficiency: 1 - probabilities[0],
  };
}
