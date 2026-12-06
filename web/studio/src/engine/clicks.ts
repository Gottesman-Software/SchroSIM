// Threshold-detector (SNSPD) click statistics on a Gaussian state, ported from the desktop Studio.
// P(no click on set A) = prod_{k in A}(1 - p_dark,k) exp(-1/2 mu_A^T Q_A^-1 mu_A) / sqrt(det Q_A),
// Q_A = sigma_A + I/2; exact click patterns by a superset Moebius transform (inclusion-exclusion).

import type { Detector } from "./photonic";

export const maxDetectors = 16;

export interface ClickPattern { bits: string; probability: number }

export interface ClickStatistics {
  labels: string[];
  modes: number[];
  /** P(k clicks), k = 0 ... n. */
  distribution: number[];
  topPatterns: ClickPattern[];
  totalProbability: number;
  noClickProbability: number;
  meanClicks: number;
}

export function choleskySolve(a: Float64Array, m: number, b: Float64Array): { logDet: number; x: Float64Array } | null {
  const l = new Float64Array(m * m);
  let logDet = 0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i * m + j];
      for (let k = 0; k < j; k++) s -= l[i * m + k] * l[j * m + k];
      if (i === j) {
        if (!(s > 0)) return null;
        l[i * m + i] = Math.sqrt(s);
        logDet += 2 * Math.log(l[i * m + i]);
      } else {
        l[i * m + j] = s / l[j * m + j];
      }
    }
  }
  const y = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= l[i * m + k] * y[k];
    y[i] = s / l[i * m + i];
  }
  const x = new Float64Array(m);
  for (let i = m - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < m; k++) s -= l[k * m + i] * x[k];
    x[i] = s / l[i * m + i];
  }
  return { logDet, x };
}

export interface PhaseSpaceState { cov: Float64Array; mean: Float64Array; dim: number }

/**
 * P(no photon on detector subset `mask`) for every subset, without dark counts. Returns null if the
 * covariance is not positive definite.
 */
export function noClickTable(cov: Float64Array, mean: Float64Array, dim: number, detectors: Detector[]): Float64Array | null {
  const n = detectors.length;
  const full = 1 << n;
  const noClick = new Float64Array(full);
  noClick[0] = 1;
  for (let mask = 1; mask < full; mask++) {
    const idx: number[] = [];
    for (let k = 0; k < n; k++) if (mask & (1 << k)) idx.push(2 * detectors[k].mode, 2 * detectors[k].mode + 1);
    const m = idx.length;
    const q = new Float64Array(m * m);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) q[i * m + j] = cov[idx[i] * dim + idx[j]] + (i === j ? 0.5 : 0);
    }
    const v = new Float64Array(idx.map((i) => mean[i]));
    const solved = choleskySolve(q, m, v);
    if (!solved) return null;
    let quad = 0;
    for (let i = 0; i < m; i++) quad += v[i] * solved.x[i];
    noClick[mask] = Math.exp(-0.5 * quad - 0.5 * solved.logDet);
  }
  return noClick;
}

/** `cov` is 2n x 2n row-major, `mean` length 2n. Returns null if there are no detectors or too many. */
export function clickStatistics(cov: Float64Array, mean: Float64Array, dim: number, detectors: Detector[], top = 8): ClickStatistics | null {
  return clickStatisticsMulti([{ cov, mean, dim }], detectors, top);
}

/**
 * Click statistics when the light is spread over several independent (spectral) modes, one Gaussian
 * state per mode: a detector stays silent only if it sees no photon in any of them, so the no-click
 * probabilities multiply.
 */
export function clickStatisticsMulti(states: PhaseSpaceState[], detectors: Detector[], top = 8): ClickStatistics | null {
  const n = detectors.length;
  if (n === 0 || n > maxDetectors || states.length === 0) return null;
  if (detectors.some((d) => states.some((s) => 2 * d.mode + 1 >= s.dim))) return null;
  const full = 1 << n;
  const noClick = new Float64Array(full).fill(1);
  for (const s of states) {
    const table = noClickTable(s.cov, s.mean, s.dim, detectors);
    if (!table) return null;
    for (let mask = 0; mask < full; mask++) noClick[mask] *= table[mask];
  }
  for (let mask = 1; mask < full; mask++) {
    for (let k = 0; k < n; k++) if (mask & (1 << k)) noClick[mask] *= 1 - detectors[k].darkClickProbability;
  }
  // f[S] = P(no click exactly on S, clicks everywhere else).
  const f = Float64Array.from(noClick);
  for (let k = 0; k < n; k++) {
    const bit = 1 << k;
    for (let mask = 0; mask < full; mask++) if (!(mask & bit)) f[mask] -= f[mask | bit];
  }
  const distribution = new Array<number>(n + 1).fill(0);
  const patterns: ClickPattern[] = [];
  let total = 0;
  for (let s = 0; s < full; s++) {
    const p = Math.max(f[s], 0);
    let bits = "";
    let clicks = 0;
    for (let k = 0; k < n; k++) {
      const click = !(s & (1 << k));
      bits += click ? "1" : "0";
      if (click) clicks++;
    }
    distribution[clicks] += p;
    total += f[s];
    patterns.push({ bits, probability: p });
  }
  patterns.sort((x, y) => y.probability - x.probability);
  return {
    labels: detectors.map((d) => d.label),
    modes: detectors.map((d) => d.mode),
    distribution,
    topPatterns: patterns.slice(0, top),
    totalProbability: total,
    noClickProbability: distribution[0],
    meanClicks: distribution.reduce((acc, p, k) => acc + k * p, 0),
  };
}
