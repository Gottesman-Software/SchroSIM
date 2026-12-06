// Homodyne and heterodyne measurement: the runtime's seeded shots (goldens from schrosim-cli), and the
// conditioning checked against closed forms and an independent Schur complement.
import { describe, expect, it } from "vitest";
import { type IRGate, SplitMix64, simulate } from "../src/engine/gaussian";
import goldenFile from "./goldens/measurement.json";

interface Case { name: string; modes: number; seed: string; gates: IRGate[]; mean: number[]; covariance: number[][] }
const golden = goldenFile as unknown as { cases: Case[] };

describe("seeded generator", () => {
  it("is SplitMix64", () => {
    const g = new SplitMix64(0);
    expect(g.next()).toBe(0xe220a8397b1dcdafn);
    expect(g.next()).toBe(0x6e789e6aa1b965f4n);
  });
});

describe("measurements vs schrosim-cli (same seed, same shot)", () => {
  for (const c of golden.cases) {
    it(c.name, () => {
      const s = simulate(c.modes, c.gates, new SplitMix64(BigInt(c.seed)));
      let worst = 0;
      c.mean.forEach((v, i) => { worst = Math.max(worst, Math.abs(s.mean[i] - v)); });
      c.covariance.forEach((row, i) => row.forEach((v, j) => { worst = Math.max(worst, Math.abs(s.cov[i * s.dim + j] - v)); }));
      expect(worst).toBeLessThan(1e-12);
      expect(s.measurements.length).toBe(c.gates.filter((g) => g.type.startsWith("measure")).length);
    });
  }
});

// ---------------------------------------------------------------- physics
import { type CircuitDoc, emptyDoc, gateInfo, hasMeasurements, irDocument, makeGate, monteCarlo, openDocument, run, toSnapshot, validate } from "../src/engine/circuit";
import { makeComponent } from "../src/engine/photonic";
import { sweepParameter, sweepTargets } from "../src/engine/paramsweep";
import { GaussianState } from "../src/engine/gaussian";

const r = 0.7;
/** Two-mode squeezed vacuum on lanes 0 and 1: q0 + q1 and p0 - p1 are squeezed. */
const epr: IRGate[] = [
  { type: "squeeze", r, mode: 0 }, { type: "squeeze", r, mode: 1 }, { type: "phase", theta: Math.PI / 2, mode: 1 },
  { type: "beam_splitter", theta: Math.PI / 4, mode_a: 0, mode_b: 1 },
];
const near = (a: number, b: number, tol = 1e-12) => expect(Math.abs(a - b)).toBeLessThan(tol);
const block = (s: GaussianState, m: number) => { const i = 2 * m, n = s.dim; return [s.cov[i * n + i], s.cov[i * n + i + 1], s.cov[(i + 1) * n + i], s.cov[(i + 1) * n + i + 1]]; };

describe("conditioning", () => {
  it("homodyne on one arm of a two-mode squeezed state squeezes the other arm to 1/(2 cosh 2r)", () => {
    for (const [theta, squeezedIndex] of [[0, 0], [Math.PI / 2, 3]] as const) {
      const s = simulate(2, [...epr, { type: "measure_homodyne", theta, mode: 0 }], 5);
      const v = block(s, 1);
      near(v[squeezedIndex], 1 / (2 * Math.cosh(2 * r)));
      near(v[3 - squeezedIndex], Math.cosh(2 * r) / 2);
      near(v[1], 0);
      near(v[0] * v[3], 0.25); // the conditional state is pure
      // the mean follows the outcome with gain -/+ tanh 2r
      const y = s.measurements[0].values[0];
      near(Math.abs(s.mean[2 + (squeezedIndex === 0 ? 0 : 1)]), Math.abs(y) * Math.tanh(2 * r));
      near(s.measurements[0].cov[0], Math.cosh(2 * r) / 2);
    }
  });

  it("heterodyne on one arm of a two-mode squeezed state leaves a coherent state on the other", () => {
    const s = simulate(2, [...epr, { type: "measure_heterodyne", mode: 0 }], 11);
    const v = block(s, 1);
    near(v[0], 0.5); near(v[3], 0.5); near(v[1], 0);
    const [yq, yp] = s.measurements[0].values;
    const g = Math.tanh(r); // amplitude gain sinh 2r / (cosh 2r + 1)
    near(Math.abs(s.mean[2]), Math.abs(yq) * g); near(Math.abs(s.mean[3]), Math.abs(yp) * g);
    // outcome covariance: thermal variance cosh(2r)/2 plus the vacuum unit 1/2
    near(s.measurements[0].cov[0], Math.cosh(2 * r) / 2 + 0.5); near(s.measurements[0].cov[3], Math.cosh(2 * r) / 2 + 0.5);
  });

  it("matches an independent Schur complement on a three-mode state", () => {
    const prep: IRGate[] = [
      { type: "squeeze", r: 0.5, mode: 0 }, { type: "squeeze", r: 0.9, mode: 1 }, { type: "displace", q: -0.4, p: 0.6, mode: 2 },
      { type: "beam_splitter", theta: 0.6, mode_a: 0, mode_b: 1 }, { type: "beam_splitter", theta: 1.1, mode_a: 1, mode_b: 2 },
      { type: "phase", theta: 0.3, mode: 0 }, { type: "thermal_loss", eta: 0.9, n_th: 0.2, mode: 2 },
    ];
    const before = simulate(3, prep);
    const V = before.covariance(), m = Array.from(before.mean);
    const rest = [2, 3, 4, 5];
    // heterodyne on mode 0: S = V_AA + I/2
    const het = simulate(3, [...prep, { type: "measure_heterodyne", mode: 0 }], 3);
    const y = het.measurements[0].values;
    const S = [[V[0][0] + 0.5, V[0][1]], [V[1][0], V[1][1] + 0.5]];
    const det = S[0][0] * S[1][1] - S[0][1] * S[1][0];
    const Si = [[S[1][1] / det, -S[0][1] / det], [-S[1][0] / det, S[0][0] / det]];
    for (const i of rest) {
      const k = [V[i][0] * Si[0][0] + V[i][1] * Si[1][0], V[i][0] * Si[0][1] + V[i][1] * Si[1][1]];
      near(het.mean[i], m[i] + k[0] * (y[0] - m[0]) + k[1] * (y[1] - m[1]));
      for (const j of rest) near(het.cov[i * 6 + j], V[i][j] - (k[0] * V[0][j] + k[1] * V[1][j]));
    }
    // homodyne at an angle on mode 1
    const theta = 0.8, c = Math.cos(theta), sn = Math.sin(theta);
    const hom = simulate(3, [...prep, { type: "measure_homodyne", theta, mode: 1 }], 3);
    const x = hom.measurements[0].values[0];
    const s2 = c * c * V[2][2] + 2 * c * sn * V[2][3] + sn * sn * V[3][3];
    const mu = c * m[2] + sn * m[3];
    near(hom.measurements[0].cov[0], s2); near(hom.measurements[0].mean[0], mu);
    for (const i of [0, 1, 4, 5]) {
      const ci = c * V[i][2] + sn * V[i][3];
      near(hom.mean[i], m[i] + (ci * (x - mu)) / s2);
      for (const j of [0, 1, 4, 5]) near(hom.cov[i * 6 + j], V[i][j] - (ci * (c * V[j][2] + sn * V[j][3])) / s2);
    }
  });

  it("outcomes follow the stated distribution and average back to the unmeasured state", () => {
    const rng = new SplitMix64(2024);
    const shots = 40000;
    const before = simulate(2, epr);
    let sum = 0, sum2 = 0, mq = 0, mq2 = 0, condVar = 0;
    for (let k = 0; k < shots; k++) {
      const s = simulate(2, [...epr, { type: "measure_homodyne", theta: 0, mode: 0 }], rng);
      const y = s.measurements[0].values[0];
      sum += y; sum2 += y * y; mq += s.mean[2]; mq2 += s.mean[2] ** 2; condVar = s.cov[2 * 4 + 2];
    }
    const mean = sum / shots, variance = sum2 / shots - mean * mean;
    const expected = Math.cosh(2 * r) / 2;
    expect(Math.abs(mean)).toBeLessThan(5 * Math.sqrt(expected / shots));
    expect(Math.abs(variance / expected - 1)).toBeLessThan(5 * Math.sqrt(2 / shots));
    // law of total variance: Var(conditional mean) + conditional variance = variance before measuring
    const total = mq2 / shots - (mq / shots) ** 2 + condVar;
    expect(Math.abs(total / before.cov[2 * 4 + 2] - 1)).toBeLessThan(0.03);
  });

  it("homodyne on vacuum and on a squeezed state reports the right noise", () => {
    near(simulate(1, [{ type: "measure_homodyne", theta: 0.3, mode: 0 }]).measurements[0].cov[0], 0.5);
    const s = simulate(1, [{ type: "squeeze", r: 0.5, mode: 0 }, { type: "measure_homodyne", theta: 0, mode: 0 }]);
    near(10 * Math.log10(s.measurements[0].cov[0] / 0.5), -20 * 0.5 * Math.log10(Math.E));
    near(simulate(1, [{ type: "measure_heterodyne", mode: 0 }]).measurements[0].cov[0], 1);
  });

  it("a seed fixes the shot and another seed gives another", () => {
    const gates: IRGate[] = [...epr, { type: "measure_homodyne", theta: 0, mode: 0 }];
    expect(simulate(2, gates, 9).measurements[0].values[0]).toBe(simulate(2, gates, 9).measurements[0].values[0]);
    expect(simulate(2, gates, 9).measurements[0].values[0]).not.toBe(simulate(2, gates, 10).measurements[0].values[0]);
  });

  it("refuses to measure the same quadrature twice", () => {
    expect(() => simulate(1, [{ type: "measure_homodyne", theta: 0, mode: 0 }, { type: "measure_homodyne", theta: 0, mode: 0 }])).toThrow(/no variance/);
  });
});

describe("measurements in a circuit", () => {
  const circuit = (): CircuitDoc => {
    const doc = emptyDoc(2, 8);
    doc.gates.push(makeGate("source_squeezed", 0, 0, { a: r }), makeGate("squeeze", 1, 0, { a: r }), makeGate("phase", 1, 1, { a: Math.PI / 2 }),
      makeGate("beam_splitter", 0, 2, { mode2: 1, a: Math.PI / 4 }), makeGate("measure_homodyne", 0, 3, { a: 0 }));
    return doc;
  };

  it("runs, reports the shot and marks the measured lane", () => {
    const doc = circuit();
    expect(validate(doc)).toEqual([]);
    const a = run({ ...doc, seed: 1 }), b = run({ ...doc, seed: 2 });
    expect(a.measurements).toHaveLength(1);
    expect(a.measurements[0].values[0]).not.toBe(b.measurements[0].values[0]);
    expect(a.perMode.map((p) => p.measured)).toEqual([true, false]);
    // the conditional photon number of lane 1 depends on the shot, its squeezing does not
    near(a.state.cov[2 * 4 + 2], 1 / (2 * Math.cosh(2 * r)));
    expect(gateInfo("measure_homodyne").definition.length).toBeGreaterThan(0);
  });

  it("writes the seed into the IR only when there is a measurement, and reads both back", () => {
    const doc = circuit();
    const ir = irDocument({ ...doc, seed: 77 }) as { seed?: number; gates: IRGate[] };
    expect(ir.seed).toBe(77);
    expect(ir.gates[ir.gates.length - 1]).toEqual({ type: "measure_homodyne", theta: 0, mode: 0 });
    expect("seed" in irDocument(emptyDoc(2, 4))).toBe(false);
    const back = openDocument(ir);
    expect(back.seed).toBe(77);
    expect(hasMeasurements(back)).toBe(true);
    expect(run(back).measurements[0].values[0]).toBe(run({ ...doc, seed: 77 }).measurements[0].values[0]);
    const snap = openDocument(toSnapshot({ ...doc, gates: [...doc.gates, makeGate("measure_heterodyne", 1, 4)] }));
    expect(snap.gates.map((g) => g.kind).filter((k) => k.startsWith("measure"))).toEqual(["measure_homodyne", "measure_heterodyne"]);
  });

  it("warns about anything placed after a measurement on the same lane", () => {
    const doc = circuit();
    doc.gates.push(makeGate("phase", 0, 5, { a: 0.2 }), makeGate("phase", 1, 5, { a: 0.2 }));
    doc.components.push(makeComponent("snspd", 0, 6));
    const issues = validate(doc).filter((i) => i.code === "AFTER_MEASUREMENT");
    expect(issues).toHaveLength(2);
    expect(issues.every((i) => i.severity === "warning")).toBe(true);
  });

  it("with spectral modes, measures the first mode and leaves the others unmeasured", () => {
    const build = (extra: ReturnType<typeof makeGate>[]): CircuitDoc => {
      const doc = emptyDoc(2, 8);
      doc.components.push(makeComponent("ring_sfwm", 0, 0));
      doc.gates.push(...extra);
      doc.process = { ...doc.process, spectral_modes: true };
      return doc;
    };
    const measure = makeGate("measure_homodyne", 0, 3, { a: 0.3 });
    const doc = build([measure]);
    expect(validate(doc).filter((i) => i.severity === "error")).toEqual([]);
    const withM = run({ ...doc, seed: 6 }), without = run(build([]));
    expect(withM.states.length).toBeGreaterThan(1);
    expect(withM.states.map((s) => s.measurements.length)).toEqual([1, ...withM.states.slice(1).map(() => 0)]);
    // the other spectral modes are exactly as without the measurement
    for (let k = 1; k < withM.states.length; k++) for (let i = 0; i < 16; i++) near(withM.states[k].cov[i], without.states[k].cov[i]);
    // the first mode is conditioned: the idler lane's state changed
    expect(Math.abs(withM.states[0].cov[2 * 4 + 2] - without.states[0].cov[2 * 4 + 2])).toBeGreaterThan(1e-6);

    // a conditional phase is applied to every spectral mode when the first mode's shot applies it
    const phase = Math.PI / 2;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const cond = makeGate("if_then", 1, 5, { a: phase, control: { valueIndex: 0, comparator: "gt", threshold: 0 } });
      const squeezeFirst = makeGate("squeeze", 1, 4, { a: 0.4 });
      const r1 = run({ ...build([measure, squeezeFirst, cond]), seed });
      const applied = r1.feedForward[0].applied;
      const reference = run({ ...build([measure, squeezeFirst, ...(applied ? [makeGate("phase", 1, 5, { a: phase })] : [])]), seed });
      for (let k = 0; k < r1.states.length; k++) for (let i = 0; i < 16; i++) near(r1.states[k].cov[i], reference.states[k].cov[i]);
    }
  });

  it("Monte Carlo draws a new shot per sample; sweeps report the measured noise", () => {
    const doc = circuit();
    const mc = monteCarlo(doc, { samples: 200, phaseSigma: 0, etaSigma: 0, seed: 3 });
    expect(mc.meanPhotonNumber.std).toBeGreaterThan(0);
    const target = sweepTargets(doc).find((t) => t.group.startsWith("Squeezed Vacuum"))!;
    const sw = sweepParameter(doc, target, { from: 0.1, to: 1, points: 4 });
    const noise = sw.groups.find((g) => g.id === "noise")!.series[0].values as number[];
    sw.values.forEach((v, i) => near(noise[i], 10 * Math.log10((Math.exp(-2 * v) + Math.exp(2 * r)) / 2), 1e-9));
  });
});
