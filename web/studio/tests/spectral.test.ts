// Spectral model of the ring sources (joint spectral amplitude, Schmidt decomposition, purity) and
// the multi-spectral-mode detection statistics, against:
//  1. SciPy / NumPy references (scripts/make-spectral-goldens.py): Faddeeva function, the pump
//     integral by direct quadrature, and a singular value decomposition on a 1400-point grid;
//  2. closed forms (broadband pump with equal linewidths: purity 11/12);
//  3. an explicit simulation with one pair of modes per Schmidt mode.
// With VALIDATION_REPORT=1 the measured errors are written to docs/validation/web-studio-spectral.md.
import { afterAll, describe, expect, it } from "vitest";
import { type IRGate, simulate } from "../src/engine/gaussian";
import { clickStatisticsMulti } from "../src/engine/clicks";
import { heraldedStatisticsMulti, pnrStatisticsMulti, totalPhotonDistribution } from "../src/engine/pnr";
import { emptyDoc, monteCarlo, run } from "../src/engine/circuit";
import { type Detector, makeComponent, ringSqueezing } from "../src/engine/photonic";
import { faddeeva, jointSpectralIntensity, pumpFunction, schmidtDecomposition, simulationWeights } from "../src/engine/spectral";
import { writeReport } from "./write-report.mjs";
import goldens from "./goldens/spectral.json";

const report: { group: string; check: string; points: number; error: number; tolerance: number }[] = [];
const record = (group: string, check: string, points: number, error: number, tolerance: number) => {
  report.push({ group, check, points, error, tolerance });
  expect(error, `${group}: ${check}`).toBeLessThan(tolerance);
};
const det = (mode: number, dark = 0): Detector => ({ componentId: `d${mode}`, label: `d${mode}`, mode, darkClickProbability: dark });

const FUNCTION_TOL = 1e-12;
const QUADRATURE_TOL = 1e-9;
const SCHMIDT_TOL = 2e-5;
const STATISTICS_TOL = 1e-11;

describe("spectral model vs SciPy / NumPy", () => {
  it("Faddeeva function w(z)", () => {
    let worst = 0;
    for (const g of goldens.faddeeva) {
      const [re, im] = faddeeva(g.re, g.im);
      worst = Math.max(worst, Math.abs(re - g.w_re), Math.abs(im - g.w_im));
    }
    record("Special function", "Faddeeva function w(z) vs scipy.special.wofz", 2 * goldens.faddeeva.length, worst, FUNCTION_TOL);
  });

  for (const c of goldens.cases) {
    it(c.name, () => {
      const p = { linewidthGHz: c.linewidthGHz, pumpLinewidthGHz: c.pumpLinewidthGHz, pulseFwhmPs: c.pulseFwhmPs };
      let worst = 0;
      for (const s of c.pump) {
        const [re, im] = pumpFunction(p, s.s);
        worst = Math.max(worst, Math.abs(re - s.re), Math.abs(im - s.im));
      }
      record(c.name, "pump function F(s), closed form vs direct quadrature of the pump integral", 2 * c.pump.length, worst, QUADRATURE_TOL);

      const d = schmidtDecomposition(p);
      record(c.name, "heralded-photon purity vs NumPy SVD", 1, Math.abs(d.purity - c.purity), SCHMIDT_TOL);
      let w = 0;
      for (let k = 0; k < c.weights.length; k++) w = Math.max(w, Math.abs(d.weights[k] - c.weights[k]));
      record(c.name, "leading Schmidt weights vs NumPy SVD", c.weights.length, w, SCHMIDT_TOL);
      expect(d.schmidtNumber).toBeCloseTo(1 / d.purity, 12);
    });
  }

  it("closed form: broadband pump, equal linewidths gives purity 11/12", () => {
    // In the time domain the amplitude is exp(-(t1 + t2)) min(t1, t2), whose purity is exactly 11/12.
    for (const dnu of [0.3, 1, 4.5]) {
      const d = schmidtDecomposition({ linewidthGHz: dnu, pumpLinewidthGHz: dnu, pulseFwhmPs: 0 });
      record("Closed form", `purity 11/12 for a broadband pump, linewidths ${dnu} GHz`, 1, Math.abs(d.purity - 11 / 12), SCHMIDT_TOL);
    }
  });

  it("limits and scaling", () => {
    // Only the ratios of the three frequency scales matter.
    const a = schmidtDecomposition({ linewidthGHz: 1, pumpLinewidthGHz: 2, pulseFwhmPs: 300 });
    const b = schmidtDecomposition({ linewidthGHz: 2.5, pumpLinewidthGHz: 5, pulseFwhmPs: 120 });
    expect(Math.abs(a.purity - b.purity)).toBeLessThan(SCHMIDT_TOL);
    // A long pulse (narrow pump) correlates signal and idler frequencies strongly.
    const narrow = schmidtDecomposition({ linewidthGHz: 1, pumpLinewidthGHz: 1, pulseFwhmPs: 3000 });
    const broad = schmidtDecomposition({ linewidthGHz: 1, pumpLinewidthGHz: 1, pulseFwhmPs: 30 });
    expect(narrow.purity).toBeLessThan(0.5);
    expect(broad.purity).toBeGreaterThan(narrow.purity);
    // A pump resonance much broader than the signal and idler resonances approaches a separable state.
    expect(schmidtDecomposition({ linewidthGHz: 1, pumpLinewidthGHz: 40, pulseFwhmPs: 0 }).purity).toBeGreaterThan(0.99);
    for (const d of [a, narrow, broad]) {
      expect(d.weights.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(1 + 1e-6);
      for (let k = 1; k < d.weights.length; k++) expect(d.weights[k]).toBeLessThanOrEqual(d.weights[k - 1] + 1e-12);
    }
    const w = simulationWeights(narrow);
    expect(w.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 12);
    expect(() => schmidtDecomposition({ linewidthGHz: 0, pumpLinewidthGHz: 1, pulseFwhmPs: 0 })).toThrow();
  });

  it("joint spectral intensity is symmetric and normalised", () => {
    const j = jointSpectralIntensity({ linewidthGHz: 1, pumpLinewidthGHz: 1, pulseFwhmPs: 200 }, 48);
    let max = 0, asym = 0;
    for (let a = 0; a < j.n; a++) for (let b = 0; b < j.n; b++) {
      max = Math.max(max, j.values[a * j.n + b]);
      asym = Math.max(asym, Math.abs(j.values[a * j.n + b] - j.values[b * j.n + a]));
    }
    expect(max).toBeCloseTo(1, 12);
    expect(asym).toBeLessThan(1e-12);
  });
});

describe("detection statistics with several spectral modes", () => {
  // Reference: one pair of modes (signal 2k, idler 2k + 1) per Schmidt mode in a single large state.
  const weights = simulationWeights(schmidtDecomposition({ linewidthGHz: 1, pumpLinewidthGHz: 1, pulseFwhmPs: 600 }));
  const r = 0.9, etaS = 0.71, etaI = 0.83;
  const pair = (rk: number, a: number, b: number): IRGate[] => [
    { type: "squeeze", r: rk, mode: a }, { type: "squeeze", r: -rk, mode: b }, { type: "beam_splitter", theta: Math.PI / 4, mode_a: a, mode_b: b },
    { type: "loss", eta: etaS, mode: a }, { type: "loss", eta: etaI, mode: b },
  ];
  const K = weights.length;
  const big = simulate(2 * K, weights.flatMap((w, k) => pair(r * Math.sqrt(w), 2 * k, 2 * k + 1)));
  const states = weights.map((w) => simulate(2, pair(r * Math.sqrt(w), 0, 1)));
  const signals = weights.map((_, k) => 2 * k), idlers = weights.map((_, k) => 2 * k + 1), all = [...signals, ...idlers];
  const cutoff = 16;
  const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
    let d = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) d = Math.max(d, Math.abs(a[i] - b[i]));
    return d;
  };

  it("uses more than one mode", () => expect(K).toBeGreaterThan(2));

  it("photon-number distributions match the explicit multi-mode state", () => {
    const pnr = pnrStatisticsMulti(states, [det(0), det(1)], cutoff)!;
    const name = `Ring with ${K} Schmidt modes`;
    record(name, "P(n) at the signal detector vs explicit multi-mode state", cutoff + 1,
      maxDiff(pnr.detectors[0].probabilities, totalPhotonDistribution(big.cov, big.mean, big.dim, signals, cutoff)), STATISTICS_TOL);
    record(name, "P(n) at the idler detector vs explicit multi-mode state", cutoff + 1,
      maxDiff(pnr.detectors[1].probabilities, totalPhotonDistribution(big.cov, big.mean, big.dim, idlers, cutoff)), STATISTICS_TOL);
    record(name, "total P(N) vs explicit multi-mode state", cutoff + 1,
      maxDiff(pnr.total.probabilities, totalPhotonDistribution(big.cov, big.mean, big.dim, all, cutoff)), STATISTICS_TOL);
    const mean = signals.reduce((a, m) => a + big.meanPhotonNumber(m), 0);
    record(name, "mean photon number at the signal detector", 1, Math.abs(pnr.detectors[0].mean - mean), STATISTICS_TOL);
    // Unheralded g2 of one arm: 1 + sum n_k^2 / (sum n_k)^2 for independent thermal modes.
    const nk = signals.map((m) => big.meanPhotonNumber(m));
    const g2 = 1 + nk.reduce((a, n) => a + n * n, 0) / mean ** 2;
    record(name, "unheralded g2(0) vs sum over thermal modes", 1, Math.abs(pnr.detectors[0].g2! - g2), STATISTICS_TOL);
  });

  it("click and heralded statistics match the explicit multi-mode state", () => {
    const name = `Ring with ${K} Schmidt modes`;
    const dark = 3e-3;
    const detectors = [det(0, dark), det(1, dark)];
    const clicks = clickStatisticsMulti(states, detectors)!;
    const p0 = (modes: number[]) => totalPhotonDistribution(big.cov, big.mean, big.dim, modes, 0)[0];
    const none = p0(all) * (1 - dark) ** 2, noS = p0(signals) * (1 - dark), noI = p0(idlers) * (1 - dark);
    const expected: Record<string, number> = { "00": none, "01": noS - none, "10": noI - none, "11": 1 - noS - noI + none };
    let worst = 0;
    for (const t of clicks.topPatterns) worst = Math.max(worst, Math.abs(t.probability - expected[t.bits]));
    record(name, "click pattern probabilities (with dark counts) vs explicit multi-mode state", 4, worst, STATISTICS_TOL);

    // Heralded signal distribution from the pair structure: per mode, P(n pairs) is geometric and the
    // idler stays dark with probability (1 - eta_i)^n; a signal photon survives with probability eta_s.
    const herald = heraldedStatisticsMulti(states, det(0), det(1), cutoff)!;
    const binom = (n: number, k: number) => { let c = 1; for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1); return c; };
    const conv = (a: number[], b: number[]) => a.map((_, n) => { let s = 0; for (let i = 0; i <= n; i++) s += a[i] * b[n - i]; return s; });
    const perMode = (w: number, silent: boolean) => {
      const lam = Math.tanh(r * Math.sqrt(w)) ** 2, out = new Array<number>(cutoff + 1).fill(0);
      for (let pairs = 0; pairs < 400; pairs++) {
        const pp = (1 - lam) * lam ** pairs * (silent ? (1 - etaI) ** pairs : 1);
        for (let n = 0; n <= Math.min(pairs, cutoff); n++) out[n] += pp * binom(pairs, n) * etaS ** n * (1 - etaS) ** (pairs - n);
      }
      return out;
    };
    const allP = weights.map((w) => perMode(w, false)).reduce(conv), silentP = weights.map((w) => perMode(w, true)).reduce(conv);
    const pHerald = 1 - p0(idlers);
    const reference = allP.map((p, n) => (p - silentP[n]) / pHerald);
    record(name, "heralding probability vs explicit multi-mode state", 1, Math.abs(herald.heraldProbability - pHerald), STATISTICS_TOL);
    record(name, "heralded P(n | click) vs pair-counting formula", cutoff + 1, maxDiff(herald.probabilities, reference), STATISTICS_TOL);
  });
});

describe("circuit runs with spectral modes", () => {
  const source = (spectral: boolean, pump = 0.4) => {
    const doc = emptyDoc(2, 4);
    doc.components.push(
      makeComponent("ring_sfwm", 0, 0, { label: "ring" }),
      makeComponent("snspd", 0, 1, { label: "signal" }),
      makeComponent("snspd", 1, 1, { label: "idler" }),
    );
    doc.process.pump_energy_nJ_at_fibre = pump;
    doc.process.spectral_modes = spectral;
    return doc;
  };

  it("is off by default and then leaves the run unchanged", () => {
    const single = run(source(false));
    expect(emptyDoc().process.spectral_modes).toBe(false);
    expect(single.spectral).toBeNull();
    expect(single.states).toHaveLength(1);
    expect(single.states[0]).toBe(single.state);
  });

  it("gives the unheralded g2 = 1 + purity at low gain", () => {
    const doc = source(true, 0.02);
    const res = run(doc);
    const s = res.spectral!;
    expect(res.states).toHaveLength(s.weights.length);
    expect(s.captured).toBeGreaterThan(0.99);
    const g2 = res.pnr!.detectors[0].g2!;
    const modes = s.weights.reduce((a, w) => a + w * w, 0);
    // exact for the simulated modes up to O(r^2); the modes left out change the purity by < 2e-3
    expect(Math.abs(g2 - (1 + modes))).toBeLessThan(1e-3);
    expect(Math.abs(g2 - (1 + s.purity))).toBeLessThan(3e-3);
    report.push({ group: "Heralded pair source, low gain", check: "unheralded g2(0) - (1 + purity), truncated to the simulated modes", points: 1, error: Math.abs(g2 - (1 + s.purity)), tolerance: 3e-3 });
  });

  it("keeps the pair rate at low gain and lowers the heralded purity", () => {
    const single = run(source(false, 0.05)), multi = run(source(true, 0.05));
    // sum_k sinh^2(r s_k) = r^2 (1 + O(r^2))
    expect(multi.meanPhotonNumber / single.meanPhotonNumber).toBeCloseTo(1, 2);
    const r = ringSqueezing(source(true, 0.05).components[0], source(true, 0.05).process);
    expect(r).toBeLessThan(0.2);
    expect(multi.pnr!.detectors[0].g2!).toBeLessThan(single.pnr!.detectors[0].g2!);
    expect(single.pnr!.detectors[0].g2!).toBeCloseTo(2, 3); // thermal arm (dark counts lower it slightly)
    expect(multi.clicks!.totalProbability).toBeCloseTo(1, 10);
  });

  it("Monte Carlo runs over the same spectral modes", () => {
    const doc = source(true, 0.4);
    const mc = monteCarlo(doc, { samples: 3, phaseSigma: 0, etaSigma: 0, seed: 7 });
    const res = run(doc);
    expect(mc.meanPhotonNumber.mean).toBeCloseTo(res.meanPhotonNumber, 10);
    expect(mc.noClickProbability!.mean).toBeCloseTo(res.clicks!.noClickProbability, 10);
  });

  it("counts canvas sources once", () => {
    const doc = source(true, 0.4);
    doc.components = doc.components.filter((c) => c.kind !== "ring_sfwm");
    const noRing = run(doc);
    expect(noRing.spectral).toBeNull();
  });
});

afterAll(() => {
  const rows = report.map((r) => `| ${r.group} | ${r.check} | ${r.points} | ${r.error === 0 ? "0" : r.error.toExponential(1)} | ${r.tolerance.toExponential(0)} |`);
  const cases = goldens.cases.map((c) => {
    const d = schmidtDecomposition({ linewidthGHz: c.linewidthGHz, pumpLinewidthGHz: c.pumpLinewidthGHz, pulseFwhmPs: c.pulseFwhmPs });
    return `| ${c.linewidthGHz} | ${c.pumpLinewidthGHz} | ${c.pulseFwhmPs} | ${d.purity.toFixed(6)} | ${c.purity.toFixed(6)} | ${d.schmidtNumber.toFixed(4)} |`;
  });
  writeReport("../../../docs/validation/web-studio-spectral.md", [
    "<!-- Generated by `VALIDATION_REPORT=1 npm test` in web/studio (tests/spectral.test.ts). Do not edit by hand. -->",
    "# Spectral Purity Validation",
    "",
    "The web Studio models the frequency structure of the photon pairs from a ring source: the joint spectral",
    "amplitude, its Schmidt decomposition, the purity of a heralded photon, and (optionally) detection statistics",
    "with every Schmidt mode simulated. This page states the model and compares the numbers with independent references.",
    "",
    "## Model",
    "",
    "Spontaneous four-wave mixing in a ring with three resonances (pump, signal, idler), in the low-gain limit.",
    "With x and y the signal and idler detunings from their resonances, the joint spectral amplitude is",
    "",
    "    f(x, y) = F(x + y) l(x) l(y),      l(x) = 1 / (1 - 2i x / dnu)",
    "    F(s)    = integral du A(s/2 + u) A(s/2 - u),      A = (Gaussian pump spectrum) x (pump resonance)",
    "",
    "where dnu is the loaded linewidth (FWHM). This is the standard result for resonant pair sources",
    "(Helt et al., Opt. Lett. 35, 3006 (2010); Vernon et al., Opt. Lett. 42, 3638 (2017)). The Schmidt decomposition",
    "f = sum_k s_k u_k(x) v_k(y), with sum_k s_k^2 = 1, gives the purity of a heralded photon P = sum_k s_k^4 and the",
    "Schmidt number K = 1 / P. The three inputs are in Circuit Config: ring linewidth (signal and idler), pump",
    "resonance linewidth, and pump pulse duration (intensity FWHM of a transform-limited Gaussian; 0 means a pump",
    "much broader than the resonances).",
    "",
    "## Result",
    "",
    `- Reference: ${goldens.reference} (\`web/studio/scripts/make-spectral-goldens.py\`).`,
    "- CI fails if any row exceeds its tolerance (job `web-studio`).",
    "",
    "| Case | Quantity | Values | Max abs. error | Tolerance |",
    "|---|---|---:|---:|---:|",
    ...rows,
    "",
    "Purity for the reference cases:",
    "",
    "| Ring linewidth (GHz) | Pump linewidth (GHz) | Pulse (ps) | Purity (SchroSIM) | Purity (NumPy SVD) | Schmidt number |",
    "|---:|---:|---:|---:|---:|---:|",
    ...cases,
    "",
    "## Method",
    "",
    "The two sides share the model but not the numerics.",
    "",
    "- **Pump function.** SchroSIM uses the closed form",
    "  F(s) = (pi dnu_p / 2) exp(-c s^2 / 2) w(sqrt(c / 2) (s + i dnu_p)) / (1 - i s / dnu_p), c = pi^2 tau^2 / (2 ln 2),",
    "  with its own implementation of the Faddeeva function w (Weideman's rational approximation), checked against",
    "  `scipy.special.wofz`. The reference values of F come from numerical integration of the pump integral, without the closed form.",
    "- **Schmidt decomposition.** The reference takes the singular values of the amplitude on a 1400-point grid with NumPy.",
    "  SchroSIM computes the purity as tr(H^2) / tr(H)^2 with H = M M^dagger on grids of 121 and 241 points and",
    "  Richardson-extrapolates (the rule converges as h^3); the leading weights come from subspace iteration.",
    "- **Closed form.** For a broadband pump and equal linewidths the amplitude in the time domain is",
    "  exp(-(t1 + t2)) min(t1, t2), whose purity is exactly 11/12.",
    "- **Several spectral modes.** With *Simulate spectral modes* on, each ring's squeezing r is split over the Schmidt",
    "  modes as r_k = r s_k, the circuit is run once per mode, and the detectors add the photons of all modes:",
    "  no-click probabilities multiply, photon-number distributions convolve, means and covariances add, and dark",
    "  counts are applied once. The check is an explicit simulation with one pair of modes per Schmidt mode in a",
    "  single large Gaussian state, plus a pair-counting formula for the heralded distribution.",
    "",
    "## Scope",
    "",
    "- Low-gain joint spectral amplitude: no time-ordering corrections, self- or cross-phase modulation, so the mode",
    "  shapes do not change with pump power. The squeezing itself is not restricted to low gain.",
    "- All rings share one set of linewidths and one pump pulse, so their Schmidt modes are identical and mode k of",
    "  one ring interferes only with mode k of another. Components act equally on all spectral modes (no filter",
    "  shapes within a resonance), and lanes that meet in a coupler are taken to carry the same frequency band, as in",
    "  the single-mode simulation.",
    "- The simulation keeps the leading Schmidt modes that carry 99.9% of the pairs (at most 8) and renormalises them.",
    "- Canvas sources (squeezed, coherent, displacement) and thermal noise are placed in the first spectral mode.",
    "- The option is off by default; the single-mode run is the one that matches `schrosim-cli` to 1e-12.",
    "",
    "## Reproduce",
    "",
    "```bash",
    "cd web/studio",
    "npm ci",
    "npm test                                   # compares against the stored reference values",
    "python3 -m venv .venv && .venv/bin/pip install numpy scipy",
    "PYTHONPATH= .venv/bin/python scripts/make-spectral-goldens.py   # regenerates tests/goldens/spectral.json",
    "VALIDATION_REPORT=1 npm test               # rewrites this page",
    "```",
    "",
  ].join("\n"));
});
