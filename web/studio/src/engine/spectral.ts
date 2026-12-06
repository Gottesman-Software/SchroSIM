// Spectral (frequency) structure of the photon pairs from a ring resonator: joint spectral amplitude,
// Schmidt decomposition and heralded-photon purity.
//
// Model (low gain, no time-ordering corrections; e.g. Helt et al., Opt. Lett. 35, 3006 (2010);
// Vernon et al., Opt. Lett. 42, 3638 (2017)). With detunings in GHz from each resonance:
//
//   f(x, y) = F(x + y) l_s(x) l_i(y),     l(x) = 1 / (1 - 2i x / dnu)   (field response, FWHM dnu)
//   F(s)    = integral du A(s/2 + u) A(s/2 - u),   A(x) = g(x) l_p(x)
//
// g is the spectrum of a transform-limited Gaussian pump pulse (intensity FWHM tau) and l_p the pump
// resonance: two pump photons at s/2 +- u make a signal/idler pair with x + y = s. The pump integral
// has the closed form
//
//   F(s) = (pi dnu_p / 2) exp(-c s^2 / 2) w(sqrt(c / 2) (s + i dnu_p)) / (1 - i s / dnu_p),
//   c = pi^2 tau^2 / (2 ln 2),
//
// with w the Faddeeva function. The Schmidt decomposition f = sum_k s_k u_k(x) v_k(y) gives the
// purity of a heralded photon, P = sum_k s_k^4 (with sum_k s_k^2 = 1), and K = 1 / P.

import { symmetricEigen } from "./pnr";

export interface SpectralParams {
  /** Loaded linewidth (intensity FWHM) of the signal and idler resonances, GHz. */
  linewidthGHz: number;
  /** Loaded linewidth of the pump resonance, GHz. */
  pumpLinewidthGHz: number;
  /** Pump pulse duration (intensity FWHM), ps. 0 means a pump much broader than the resonances. */
  pulseFwhmPs: number;
}

export interface SchmidtDecomposition {
  /** Heralded single-photon purity, 1 / K. */
  purity: number;
  /** Schmidt number K. */
  schmidtNumber: number;
  /** Largest normalised Schmidt weights s_k^2 (they sum to 1 over all modes), in decreasing order. */
  weights: number[];
}

// ---------------------------------------------------------------- Faddeeva function

const W_N = 40;
const W_L = Math.sqrt(W_N / Math.SQRT2);
let wCoefficients: Float64Array | null = null;

/** Weideman's rational approximation of w(z) = exp(-z^2) erfc(-iz), valid for Im z >= 0 (SIAM J. Numer. Anal. 31, 1497 (1994)). */
export function faddeeva(re: number, im: number): [number, number] {
  if (!wCoefficients) {
    const M = 2 * W_N, a = new Float64Array(W_N);
    for (let n = 1; n <= W_N; n++) {
      let acc = 0;
      for (let j = -M + 1; j < M; j++) {
        const theta = (j * Math.PI) / M, t = W_L * Math.tan(theta / 2);
        acc += Math.exp(-t * t) * (W_L * W_L + t * t) * Math.cos(n * theta);
      }
      a[n - 1] = acc / (2 * M);
    }
    wCoefficients = a;
  }
  // d = L - i z, Z = (L + i z) / d
  const dr = W_L + im, di = -re, nr = W_L - im, ni = re;
  const d2 = dr * dr + di * di;
  const zr = (nr * dr + ni * di) / d2, zi = (ni * dr - nr * di) / d2;
  let pr = 0, pi = 0;
  for (let n = W_N - 1; n >= 0; n--) {
    const tr = pr * zr - pi * zi + wCoefficients[n];
    pi = pr * zi + pi * zr;
    pr = tr;
  }
  // w = 2 p / d^2 + (1 / sqrt(pi)) / d
  const ir = dr / d2, ii = -di / d2; // 1 / d
  const i2r = ir * ir - ii * ii, i2i = 2 * ir * ii; // 1 / d^2
  return [2 * (pr * i2r - pi * i2i) + ir / Math.sqrt(Math.PI), 2 * (pr * i2i + pi * i2r) + ii / Math.sqrt(Math.PI)];
}

// ---------------------------------------------------------------- pump function and JSA

const pulseC = (pulseFwhmPs: number) => (Math.PI * Math.PI * (pulseFwhmPs * 1e-3) ** 2) / (2 * Math.LN2);

/** F(s) up to a constant factor; s = signal + idler detuning in GHz. */
export function pumpFunction(p: SpectralParams, s: number): [number, number] {
  const c = pulseC(p.pulseFwhmPs), d = p.pumpLinewidthGHz;
  const k = Math.sqrt(c / 2);
  const [wr, wi] = faddeeva(k * s, k * d);
  const g = Math.exp((-c * s * s) / 2);
  // divide by (1 - i s / d)
  const qr = 1, qi = -s / d, q2 = qr * qr + qi * qi;
  return [(g * (wr * qr + wi * qi)) / q2, (g * (wi * qr - wr * qi)) / q2];
}

/** Joint spectral intensity |f(x, y)|^2 on a uniform n x n grid over +-span GHz (row = signal), normalised to a maximum of 1. */
export function jointSpectralIntensity(p: SpectralParams, n = 96, spanLinewidths = 3): { values: Float64Array; spanGHz: number; n: number } {
  const span = spanLinewidths * p.linewidthGHz, out = new Float64Array(n * n);
  const lor = (x: number) => 1 / (1 + (2 * x / p.linewidthGHz) ** 2);
  let max = 0;
  for (let a = 0; a < n; a++) {
    const x = -span + ((a + 0.5) * 2 * span) / n;
    for (let b = 0; b < n; b++) {
      const y = -span + ((b + 0.5) * 2 * span) / n;
      const [fr, fi] = pumpFunction(p, x + y);
      const v = (fr * fr + fi * fi) * lor(x) * lor(y);
      out[a * n + b] = v;
      if (v > max) max = v;
    }
  }
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] /= max;
  return { values: out, spanGHz: span, n };
}

// ---------------------------------------------------------------- Schmidt decomposition

/**
 * Discretisation: x = (dnu / 2) sinh(t) with t uniform on [-T, T] and trapezoid weights
 * w = (dnu / 2) cosh(t) h. The Lorentzian weight |l|^2 dx becomes sech(t) dt, which is smooth and
 * decays exponentially, so the rule converges quickly and the 1/x^2 tails are covered out to
 * x ~ dnu exp(T) / 4. The kernel is M_ab = f(x_a, x_b) sqrt(w_a w_b).
 */
const GRID_T = 12;

function kernel(p: SpectralParams, n: number): { re: Float64Array; im: Float64Array } {
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  const h = (2 * GRID_T) / (n - 1);
  const x = new Float64Array(n), gr = new Float64Array(n), gi = new Float64Array(n);
  for (let a = 0; a < n; a++) {
    const t = -GRID_T + a * h;
    x[a] = (p.linewidthGHz / 2) * Math.sinh(t);
    // l(x) sqrt(w) with l = 1 / (1 - i sinh t)
    const sw = Math.sqrt((p.linewidthGHz / 2) * Math.cosh(t) * h), den = 1 + Math.sinh(t) ** 2;
    gr[a] = sw / den;
    gi[a] = (sw * Math.sinh(t)) / den;
  }
  for (let a = 0; a < n; a++) {
    for (let b = a; b < n; b++) {
      const [fr, fi] = pumpFunction(p, x[a] + x[b]);
      const lr = gr[a] * gr[b] - gi[a] * gi[b], li = gr[a] * gi[b] + gi[a] * gr[b];
      const r = fr * lr - fi * li, i = fr * li + fi * lr;
      re[a * n + b] = re[b * n + a] = r;
      im[a * n + b] = im[b * n + a] = i;
    }
  }
  return { re, im };
}

const cache = new Map<string, SchmidtDecomposition>();

/**
 * Purity, Schmidt number and the leading Schmidt weights of the ring's photon pairs.
 *
 * The grid rule converges as h^3 (the pump ridge along x + y = const is under-resolved in the far
 * Lorentzian wings), so the result is Richardson-extrapolated from grids of `n` and `2n - 1` points.
 */
export function schmidtDecomposition(p: SpectralParams, n = 121, leading = 12): SchmidtDecomposition {
  const key = `${p.linewidthGHz}|${p.pumpLinewidthGHz}|${p.pulseFwhmPs}|${n}|${leading}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!(p.linewidthGHz > 0) || !(p.pumpLinewidthGHz > 0) || !(p.pulseFwhmPs >= 0)) {
    throw new Error("spectral model: linewidths must be positive and the pulse duration non-negative");
  }
  const coarse = schmidtOnGrid(p, n, leading), fine = schmidtOnGrid(p, 2 * n - 1, leading);
  const extrapolate = (c: number, f: number) => (8 * f - c) / 7;
  const purity = Math.min(1, extrapolate(coarse.purity, fine.purity));
  const result: SchmidtDecomposition = {
    purity,
    schmidtNumber: 1 / purity,
    weights: fine.weights.map((w, k) => Math.max(0, extrapolate(coarse.weights[k], w))),
  };
  if (cache.size > 64) cache.clear();
  cache.set(key, result);
  return result;
}

function schmidtOnGrid(p: SpectralParams, n: number, leading: number): { purity: number; weights: number[] } {
  const { re, im } = kernel(p, n);
  // H = M M^dagger (Hermitian, eigenvalues = squared singular values); M is complex symmetric.
  const hr = new Float64Array(n * n), hi = new Float64Array(n * n);
  for (let a = 0; a < n; a++) {
    for (let b = a; b < n; b++) {
      let sr = 0, si = 0;
      for (let c = 0; c < n; c++) {
        const ar = re[a * n + c], ai = im[a * n + c], br = re[b * n + c], bi = im[b * n + c];
        sr += ar * br + ai * bi;
        si += ai * br - ar * bi;
      }
      hr[a * n + b] = sr; hi[a * n + b] = si;
      hr[b * n + a] = sr; hi[b * n + a] = -si;
    }
  }
  let trace = 0, frob = 0;
  for (let a = 0; a < n; a++) trace += hr[a * n + a];
  for (let i = 0; i < n * n; i++) frob += hr[i] * hr[i] + hi[i] * hi[i];
  const purity = frob / (trace * trace);

  // Leading eigenvalues by subspace iteration and a Rayleigh-Ritz step.
  const k = Math.min(leading, n);
  let vr = new Float64Array(n * k), vi = new Float64Array(n * k);
  for (let j = 0; j < k; j++) for (let a = 0; a < n; a++) vr[a * k + j] = Math.cos(((a + 0.5) * (j + 1) * Math.PI) / n) + (a === j ? 1 : 0);
  const orthonormalise = () => {
    for (let j = 0; j < k; j++) {
      for (let q = 0; q < j; q++) {
        let dr = 0, di = 0;
        for (let a = 0; a < n; a++) {
          dr += vr[a * k + q] * vr[a * k + j] + vi[a * k + q] * vi[a * k + j];
          di += vr[a * k + q] * vi[a * k + j] - vi[a * k + q] * vr[a * k + j];
        }
        for (let a = 0; a < n; a++) {
          vr[a * k + j] -= dr * vr[a * k + q] - di * vi[a * k + q];
          vi[a * k + j] -= dr * vi[a * k + q] + di * vr[a * k + q];
        }
      }
      let norm = 0;
      for (let a = 0; a < n; a++) norm += vr[a * k + j] ** 2 + vi[a * k + j] ** 2;
      norm = Math.sqrt(norm) || 1;
      for (let a = 0; a < n; a++) { vr[a * k + j] /= norm; vi[a * k + j] /= norm; }
    }
  };
  const apply = () => {
    const outR = new Float64Array(n * k), outI = new Float64Array(n * k);
    for (let a = 0; a < n; a++) {
      for (let c = 0; c < n; c++) {
        const xr = hr[a * n + c], xi = hi[a * n + c];
        for (let j = 0; j < k; j++) {
          outR[a * k + j] += xr * vr[c * k + j] - xi * vi[c * k + j];
          outI[a * k + j] += xr * vi[c * k + j] + xi * vr[c * k + j];
        }
      }
    }
    return { outR, outI };
  };
  orthonormalise();
  for (let it = 0; it < 40; it++) {
    const { outR, outI } = apply();
    vr = outR; vi = outI;
    orthonormalise();
  }
  // Rayleigh-Ritz: T = V^dagger H V (k x k Hermitian) through its real symmetric embedding.
  const { outR, outI } = apply();
  const t = new Float64Array(4 * k * k);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      let sr = 0, si = 0;
      for (let a = 0; a < n; a++) {
        sr += vr[a * k + i] * outR[a * k + j] + vi[a * k + i] * outI[a * k + j];
        si += vr[a * k + i] * outI[a * k + j] - vi[a * k + i] * outR[a * k + j];
      }
      t[i * 2 * k + j] = sr; t[(i + k) * 2 * k + j + k] = sr;
      t[i * 2 * k + j + k] = -si; t[(i + k) * 2 * k + j] = si;
    }
  }
  const eig = Array.from(symmetricEigen(t, 2 * k).values).sort((a, b) => b - a);
  const weights = Array.from({ length: k }, (_, j) => Math.max(0, (eig[2 * j] + eig[2 * j + 1]) / 2) / trace);
  return { purity, weights };
}

/**
 * Schmidt weights to simulate with: the leading modes that carry all but `tolerance` of the pairs
 * (at most `max`), renormalised to sum to 1.
 */
export function simulationWeights(d: SchmidtDecomposition, tolerance = 1e-3, max = 8): number[] {
  const out: number[] = [];
  let acc = 0;
  for (const w of d.weights) {
    if (out.length >= max || (out.length > 0 && 1 - acc < tolerance)) break;
    out.push(w);
    acc += w;
  }
  return out.map((w) => w / acc);
}
