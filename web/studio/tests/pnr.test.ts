// Photon-number (PNR) statistics against two independent references:
//  1. The Walrus (hafnian-based Fock probabilities), goldens from scripts/make-walrus-goldens.py;
//  2. closed-form distributions (thermal, Poisson, squeezed vacuum, lossy two-mode squeezing).
// With VALIDATION_REPORT=1 the measured errors are written to docs/validation/web-studio-pnr.md.
import { afterAll, describe, expect, it } from "vitest";
import { type IRGate, simulate } from "../src/engine/gaussian";
import { clickStatistics, clickStatisticsMulti } from "../src/engine/clicks";
import { heraldedStatistics, heraldedStatisticsMulti, pnrStatistics, pnrStatisticsMulti, signalDistribution, symmetricEigen, totalPhotonDistribution } from "../src/engine/pnr";
import type { Detector } from "../src/engine/photonic";
import { defaultMaxPhotons, jointPatterns, patternCount, patternsCSV } from "../src/engine/patterns";
import { writeReport } from "./write-report.mjs";
import walrus from "./goldens/walrus.json";
import gatesState from "./goldens/gates.state.json";
import chainState from "./goldens/chain.state.json";
import qpp8State from "./goldens/qpp8.state.json";

type Golden = { covariance: number[][]; mean: number[] };
type WalrusCase = {
  modes: number;
  marginals: { mode: number; probabilities: number[] }[];
  conditionals: { signal: number; vacuum: number[]; probabilities: number[] }[];
  totals: { modes: number[]; probabilities: number[] }[];
  joint: { modes: number[]; max_photons: number; patterns: number[][] }[];
  photon_number_mean: number[];
  photon_number_covariance: number[][];
};

const TOL = 1e-11;
const report: { group: string; check: string; points: number; error: number }[] = [];
const record = (group: string, check: string, points: number, error: number) => {
  report.push({ group, check, points, error });
  expect(error, `${group}: ${check}`).toBeLessThan(TOL);
};
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return d;
};
const det = (mode: number, dark = 0): Detector => ({ componentId: `d${mode}`, label: `d${mode}`, mode, darkClickProbability: dark });
const flat = (g: Golden) => ({ cov: Float64Array.from(g.covariance.flat()), mean: Float64Array.from(g.mean), dim: g.mean.length });

describe("PNR statistics vs The Walrus", () => {
  const cases: [string, Golden, WalrusCase][] = [
    ["Gaussian gates (4 modes, displaced, mixed)", gatesState, walrus.gates],
    ["Heralded pair source (ring, Bragg, AMZI)", chainState, walrus.chain],
    ["QPP-8 chip (8 modes, 600 IR gates)", qpp8State, walrus.qpp8],
  ];
  for (const [name, golden, ref] of cases) {
    it(name, () => {
      const { cov, mean, dim } = flat(golden);
      let worst = 0, points = 0;
      for (const m of ref.marginals) {
        const p = signalDistribution(cov, mean, dim, m.mode, [], m.probabilities.length - 1);
        worst = Math.max(worst, maxDiff(p, m.probabilities));
        points += m.probabilities.length;
        // the eigenvalue route must agree with the single-mode route
        worst = Math.max(worst, maxDiff(totalPhotonDistribution(cov, mean, dim, [m.mode], m.probabilities.length - 1), m.probabilities));
      }
      record(name, "single-mode photon-number distributions P(n)", points, worst);

      worst = 0; points = 0;
      for (const c of ref.conditionals) {
        const p = signalDistribution(cov, mean, dim, c.signal, c.vacuum, c.probabilities.length - 1);
        worst = Math.max(worst, maxDiff(p, c.probabilities));
        points += c.probabilities.length;
      }
      record(name, "joint P(n on signal, vacuum on other detectors)", points, worst);

      worst = 0; points = 0;
      for (const t of ref.totals) {
        const p = totalPhotonDistribution(cov, mean, dim, t.modes, t.probabilities.length - 1);
        worst = Math.max(worst, maxDiff(p, t.probabilities));
        points += t.probabilities.length;
      }
      record(name, "total photon number P(N) over several modes", points, worst);

      const all = pnrStatistics(cov, mean, dim, Array.from({ length: ref.modes }, (_, m) => det(m)), 4)!;
      worst = maxDiff(all.detectors.map((d) => d.mean), ref.photon_number_mean);
      for (let i = 0; i < ref.modes; i++) {
        worst = Math.max(worst, Math.abs(all.detectors[i].variance - ref.photon_number_covariance[i][i]));
        for (let j = 0; j < ref.modes; j++) {
          if (i === j) continue;
          const g2 = ref.photon_number_covariance[i][j] / (ref.photon_number_mean[i] * ref.photon_number_mean[j]) + 1;
          worst = Math.max(worst, Math.abs(all.crossG2[i][j]! - g2));
        }
      }
      const totalVar = ref.photon_number_covariance.flat().reduce((a, b) => a + b, 0);
      worst = Math.max(worst, Math.abs(all.total.variance - totalVar));
      record(name, "photon-number means, variances and g2 cross-correlations", ref.modes * ref.modes + ref.modes, worst);
    });
  }
});

describe("PNR statistics vs closed forms", () => {
  const cutoff = 30;
  const dist = (modes: number, gates: IRGate[], mode = 0) => {
    const s = simulate(modes, gates);
    return { s, p: signalDistribution(s.cov, s.mean, s.dim, mode, [], cutoff) };
  };

  it("coherent state is Poissonian", () => {
    const q = 1.3, p0 = -0.7, nbar = (q * q + p0 * p0) / 2;
    const { p } = dist(1, [{ type: "displace", q, p: p0, mode: 0 }]);
    const expected = [Math.exp(-nbar)];
    for (let n = 1; n <= cutoff; n++) expected.push((expected[n - 1] * nbar) / n);
    record("Closed forms", "coherent state: Poisson distribution", cutoff + 1, maxDiff(p, expected));
  });

  it("squeezed vacuum has only even photon numbers", () => {
    const r = 0.9;
    const { p } = dist(1, [{ type: "squeeze", r, mode: 0 }]);
    const expected = new Array(cutoff + 1).fill(0);
    expected[0] = 1 / Math.cosh(r);
    for (let m = 1; 2 * m <= cutoff; m++) expected[2 * m] = (expected[2 * m - 2] * Math.tanh(r) ** 2 * (2 * m - 1)) / (2 * m);
    record("Closed forms", "squeezed vacuum: P(2m) = C(2m,m) (tanh r / 2)^2m / cosh r", cutoff + 1, maxDiff(p, expected));
  });

  const tmsv = (r: number, etaA = 1, etaB = 1): IRGate[] => [
    { type: "squeeze", r, mode: 0 },
    { type: "squeeze", r: -r, mode: 1 },
    { type: "beam_splitter", theta: Math.PI / 4, mode_a: 0, mode_b: 1 },
    { type: "loss", eta: etaA, mode: 0 },
    { type: "loss", eta: etaB, mode: 1 },
  ];

  it("one arm of a lossy two-mode squeezed state is thermal", () => {
    const r = 0.8, eta = 0.6, nbar = eta * Math.sinh(r) ** 2;
    const { s, p } = dist(2, tmsv(r, eta, 0.9));
    const expected = Array.from({ length: cutoff + 1 }, (_, n) => nbar ** n / (1 + nbar) ** (n + 1));
    record("Closed forms", "two-mode squeezing with loss: thermal marginal", cutoff + 1, maxDiff(p, expected));
    const stats = pnrStatistics(s.cov, s.mean, s.dim, [det(0), det(1)], cutoff)!;
    record("Closed forms", "thermal light: g2(0) = 2", 2, Math.max(Math.abs(stats.detectors[0].g2! - 2), Math.abs(stats.detectors[1].g2! - 2)));
  });

  it("lossless two-mode squeezing has perfectly correlated photon numbers", () => {
    const r = 0.7, lambda = Math.tanh(r) ** 2;
    const s = simulate(2, tmsv(r));
    // P(n_a = n, n_b = 0) vanishes for n > 0, and the total is 2n with P(n) = (1 - lambda) lambda^n
    const joint = signalDistribution(s.cov, s.mean, s.dim, 0, [1], cutoff);
    const expectedJoint = [1 - lambda, ...new Array(cutoff).fill(0)];
    const total = totalPhotonDistribution(s.cov, s.mean, s.dim, [0, 1], cutoff);
    const expectedTotal = Array.from({ length: cutoff + 1 }, (_, n) => (n % 2 ? 0 : (1 - lambda) * lambda ** (n / 2)));
    record("Closed forms", "two-mode squeezing: photon-number correlation and pair distribution", 2 * (cutoff + 1), Math.max(maxDiff(joint, expectedJoint), maxDiff(total, expectedTotal)));
  });

  it("heralded statistics of a lossy pair source", () => {
    const r = 0.5, etaS = 0.8, etaH = 0.6, lambda = Math.tanh(r) ** 2;
    const s = simulate(2, tmsv(r, etaS, etaH));
    const h = heraldedStatistics(s.cov, s.mean, s.dim, det(0), det(1), 40)!;
    // Pair number k has P(k) = (1 - lambda) lambda^k; herald clicks with 1 - (1 - etaH)^k; signal is binomial(k, etaS).
    let pHerald = 0, m1 = 0, m2 = 0, p1 = 0, p0 = 0;
    for (let k = 0; k < 400; k++) {
      const w = (1 - lambda) * lambda ** k * (1 - (1 - etaH) ** k);
      pHerald += w;
      m1 += w * k * etaS;
      m2 += w * k * (k - 1) * etaS * etaS;
      p1 += w * k * etaS * (1 - etaS) ** Math.max(k - 1, 0);
      p0 += w * (1 - etaS) ** k;
    }
    const error = Math.max(
      Math.abs(h.heraldProbability - pHerald),
      Math.abs(h.mean - m1 / pHerald),
      Math.abs(h.g2! - (m2 / pHerald) / (m1 / pHerald) ** 2),
      Math.abs(h.singlePhotonProbability - p1 / pHerald),
      Math.abs(h.heraldingEfficiency - (1 - p0 / pHerald)),
    );
    record("Closed forms", "heralded source: herald rate, heralded g2(0), single-photon probability, Klyshko efficiency", 5, error);
  });

  it("dark counts are a Poisson background consistent with the threshold model", () => {
    const dark = 0.03;
    const s = simulate(2, tmsv(0.6, 0.7, 0.7));
    const stats = pnrStatistics(s.cov, s.mean, s.dim, [det(0, dark), det(1, dark)], cutoff)!;
    const clicks = clickStatistics(s.cov, s.mean, s.dim, [det(0, dark), det(1, dark)])!;
    // P(N = 0) with PNR detectors equals P(no click) with threshold detectors
    const clean = pnrStatistics(s.cov, s.mean, s.dim, [det(0), det(1)], cutoff)!;
    const error = Math.max(
      Math.abs(stats.total.probabilities[0] - clicks.noClickProbability),
      Math.abs(stats.detectors[0].mean - (clean.detectors[0].mean - Math.log(1 - dark))),
      Math.abs(1 - stats.total.tail - stats.total.probabilities.reduce((a, b) => a + b, 0)),
    );
    record("Closed forms", "dark counts: P(N=0) equals threshold P(no click); mean shifts by -ln(1 - p_dark)", 3, error);
  });

  it("Jacobi eigen-decomposition reconstructs the matrix", () => {
    const { cov, dim } = flat(qpp8State);
    const { values, vectors } = symmetricEigen(cov, dim);
    let worst = 0;
    for (let i = 0; i < dim; i++) for (let j = 0; j < dim; j++) {
      let acc = 0;
      for (let k = 0; k < dim; k++) acc += vectors[i * dim + k] * values[k] * vectors[j * dim + k];
      worst = Math.max(worst, Math.abs(acc - cov[i * dim + j]));
    }
    expect(worst).toBeLessThan(1e-12);
  });
});

describe("joint photon-number patterns vs The Walrus", () => {
  const cases: [string, Golden, WalrusCase][] = [
    ["Gaussian gates (4 modes, displaced, mixed)", gatesState, walrus.gates],
    ["Heralded pair source (ring, Bragg, AMZI)", chainState, walrus.chain],
    ["QPP-8 chip (8 modes, 600 IR gates)", qpp8State, walrus.qpp8],
  ];
  for (const [name, golden, ref] of cases) {
    it(name, () => {
      const state = flat(golden);
      for (const j of ref.joint) {
        const res = jointPatterns([state], j.modes.map((m) => det(m)), j.max_photons)!;
        expect(res.patterns).toHaveLength(j.patterns.length);
        expect(res.patterns).toHaveLength(patternCount(j.modes.length, j.max_photons));
        const mine = new Map(res.patterns.map((p) => [p.counts.join(","), p.probability]));
        let worst = 0;
        for (const row of j.patterns) worst = Math.max(worst, Math.abs(mine.get(row.slice(0, -1).join(","))! - row[row.length - 1]));
        record(name, `joint patterns on ${j.modes.length} detector${j.modes.length > 1 ? "s" : ""}, up to ${j.max_photons} photons in total`, j.patterns.length, worst);
        // and against the generating-function engine, which shares no code with the pattern table
        const totals = totalPhotonDistribution(state.cov, state.mean, state.dim, j.modes, j.max_photons);
        record(name, `pattern sums per total photon number vs generating function (${j.modes.length} detector${j.modes.length > 1 ? "s" : ""})`, totals.length, maxDiff(res.totals, totals));
        expect(res.captured).toBeCloseTo(totals.reduce((a, b) => a + b, 0), 11);
      }
    });
  }

  it("marginals of the patterns are the single-detector distributions", () => {
    const state = flat(gatesState), modes = [0, 1, 2, 3], n = 8;
    const res = jointPatterns([state], modes.map((m) => det(m)), n)!;
    // P(n_0 = a, others vacuum) and P(total): two cuts through the table that the PNR engine gives directly
    const p = signalDistribution(state.cov, state.mean, state.dim, 0, [1, 2, 3], n);
    let worst = 0;
    for (const pat of res.patterns) if (pat.counts.slice(1).every((c) => c === 0)) worst = Math.max(worst, Math.abs(pat.probability - p[pat.counts[0]]));
    record("Gaussian gates (4 modes, displaced, mixed)", "patterns with one lit detector vs P(n, vacuum elsewhere)", n + 1, worst);
  });

  it("adds spectral modes and dark counts like the other statistics", () => {
    const states = [0.9, 0.5, 0.2].map((r) => simulate(2, [
      { type: "squeeze", r, mode: 0 }, { type: "squeeze", r: -r, mode: 1 }, { type: "beam_splitter", theta: Math.PI / 4, mode_a: 0, mode_b: 1 },
      { type: "loss", eta: 0.8, mode: 0 }, { type: "loss", eta: 0.6, mode: 1 },
    ] as IRGate[]));
    const detectors = [det(0, 0.02), det(1, 0.005)], n = 10;
    const res = jointPatterns(states, detectors, n)!;
    const pnr = pnrStatisticsMulti(states, detectors, n)!;
    // marginal of detector 0, for the counts whose partner patterns are all inside the truncation
    const clicks = clickStatisticsMulti(states, detectors)!;
    const p00 = res.patterns.find((p) => p.counts.join() === "0,0")!.probability;
    record("Three spectral modes, dark counts", "P(0, 0) vs threshold no-click probability", 1, Math.abs(p00 - clicks.noClickProbability));
    record("Three spectral modes, dark counts", "pattern sums per total photon number vs PNR total distribution", n + 1, maxDiff(res.totals, pnr.total.probabilities));
    const heralded = heraldedStatisticsMulti(states, detectors[0], detectors[1], n)!;
    // P(n_0 = 1, n_1 = 0) = P(n_0 = 1) - P(n_0 = 1, herald click)
    const p10 = res.patterns.find((p) => p.counts.join() === "1,0")!.probability;
    record("Three spectral modes, dark counts", "P(1, 0) vs heralded statistics", 1, Math.abs(p10 - (pnr.detectors[0].probabilities[1] - heralded.probabilities[1] * heralded.heraldProbability)));
  });

  it("limits, ordering and CSV", () => {
    const state = flat(chainState);
    const res = jointPatterns([state], [det(0), det(1)])!;
    expect(res.maxPhotons).toBe(defaultMaxPhotons(2));
    for (let i = 1; i < res.patterns.length; i++) expect(res.patterns[i].probability).toBeLessThanOrEqual(res.patterns[i - 1].probability);
    expect(res.captured).toBeLessThanOrEqual(1 + 1e-12);
    expect(defaultMaxPhotons(8)).toBe(4);
    expect(defaultMaxPhotons(16)).toBeGreaterThanOrEqual(2);
    expect(jointPatterns([state], [])).toBeNull();
    expect(jointPatterns([state], Array.from({ length: 17 }, () => det(0)))).toBeNull();
    const lines = patternsCSV(res).trim().split("\n");
    expect(lines[0]).toBe('"d0","d1",probability');
    expect(lines).toHaveLength(res.patterns.length + 1);
  });
});

afterAll(() => {
  const rows = report.map((r) => `| ${r.group} | ${r.check} | ${r.points} | ${r.error === 0 ? "0" : r.error.toExponential(1)} |`);
  const worst = Math.max(...report.map((r) => r.error));
  const points = report.reduce((a, r) => a + r.points, 0);
  writeReport("../../../docs/validation/web-studio-pnr.md", [
    "<!-- Generated by `VALIDATION_REPORT=1 npm test` in web/studio (tests/pnr.test.ts). Do not edit by hand. -->",
    "# Photon Statistics Validation",
    "",
    "The web Studio computes photon-number-resolving (PNR) statistics of the final Gaussian state:",
    "photon-number distributions per detector and in total, their means, variances and g2 correlations,",
    "and heralded statistics. This page compares those numbers with two independent references.",
    "",
    "## Result",
    "",
    `- Reference library: ${walrus.reference} (hafnian-based Fock probabilities of Gaussian states).`,
    `- ${points} compared values; largest absolute error ${worst.toExponential(1)}.`,
    `- CI fails if any value differs by more than ${TOL.toExponential(0)} (job \`web-studio\`).`,
    "",
    "| Circuit | Quantity | Values | Max abs. error |",
    "|---|---|---:|---:|",
    ...rows,
    "",
    "The three circuits are the final states of `schrosim-cli run --compute-backend cpu`, so the chain is:",
    "Swift runtime state (checked against the TypeScript engine to 1e-12) and then photon statistics",
    "(checked here against The Walrus).",
    "",
    "## Method",
    "",
    "The two sides use different algorithms, which is what makes the comparison meaningful.",
    "",
    "- **The Walrus** evaluates each Fock probability as a hafnian or loop hafnian of a matrix built from the covariance.",
    "- **SchroSIM** uses the photon-number generating function. A detector of efficiency eta sees no photon with",
    "  probability sum_n P(n) (1 - eta)^n, so G(x) = sum_n P(n) x^n is the vacuum probability after a loss channel of",
    "  transmission 1 - x. For a Gaussian state with covariance sigma and mean mu on the measured quadratures",
    "  (hbar = 1, vacuum I/2), with B = sigma - I/2 and H the diagonal matrix of transmissions,",
    "  G = exp(-1/2 mu^T H (I + B H)^-1 mu) / sqrt(det(I + B H)).",
    "  The Taylor coefficients of G are computed with real truncated power series, so they are exact up to the",
    "  requested photon number: there is no Fock-space truncation of the state, no sampling and no aliasing.",
    "- Means, variances and g2 correlations come directly from the covariance matrix (Wick's theorem), not from",
    "  the truncated distributions.",
    "- Heralded statistics condition on a threshold click: P(n, click) = P(n) - P(n, no click).",
    "- **Joint patterns** P(n_1, ..., n_k) use the loop-hafnian formula, as The Walrus does, but not its algorithm:",
    "  SchroSIM builds one table with the recurrence L(m) = gamma_i L(m - e_i) + sum_j A_ij (m - e_i)_j L(m - e_i - e_j)",
    "  over multiplicities m, which yields every pattern up to a total photon number at once. They are checked",
    "  pattern by pattern against The Walrus, and their sums per total photon number against the generating-function",
    "  engine above, which shares no code with the table.",
    "- Dark counts are an independent Poisson background with mean -ln(1 - p_dark), which reduces to the factor",
    "  (1 - p_dark) used for threshold clicks.",
    "",
    "Source: `web/studio/src/engine/pnr.ts`.",
    "",
    "## Reproduce",
    "",
    "```bash",
    "cd web/studio",
    "npm ci",
    "npm test                              # compares against the stored reference values",
    "VALIDATION_REPORT=1 npm test          # also rewrites this page",
    "```",
    "",
    "To regenerate the reference values themselves with The Walrus:",
    "",
    "```bash",
    "python3 -m venv .venv && .venv/bin/pip install thewalrus numpy",
    ".venv/bin/python scripts/make-walrus-goldens.py",
    "```",
    "",
    "## Scope",
    "",
    "- Covered: Gaussian states with loss, displacement and thermal noise; any number of detectors.",
    "- Joint patterns are exact probabilities of every pattern up to a chosen total photon number, for up to",
    "  16 detectors. The total is limited by table size (for example 12 photons on 2 detectors, 10 on 4, 4 on 8),",
    "  and the page reports how much probability the listed patterns carry. Drawing samples is not included.",
    "- Not covered yet: non-Gaussian states, which need the Fock or hybrid backend. Spectral (multi-mode) purity",
    "  is on its own page, [Spectral Purity Validation](web-studio-spectral.md).",
    "- Strawberry Fields is not a separate reference here: its Gaussian backend computes these quantities",
    "  with The Walrus.",
    "",
  ].join("\n"));
});
