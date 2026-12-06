// Feed-forward: displacement set by a measurement outcome, and gates applied on a condition.
// (The seeded shots against schrosim-cli are in measurement.test.ts.)
import { describe, expect, it } from "vitest";
import {
  type CircuitDoc, controlSource, emptyDoc, irDocument, makeGate, openDocument, run, toSnapshot, validate,
} from "../src/engine/circuit";
import { type IRGate, SplitMix64, compare, simulate } from "../src/engine/gaussian";

const near = (a: number, b: number, tol = 1e-12) => expect(Math.abs(a - b)).toBeLessThan(tol);
const r = 1.0;
/** Two-mode squeezed vacuum on lanes a < b with q_a - q_b and p_a + p_b squeezed (variance e^-2r each). */
const epr = (a: number, b: number): IRGate[] => [
  { type: "squeeze", r, mode: a }, { type: "phase", theta: Math.PI / 2, mode: a }, { type: "squeeze", r, mode: b },
  { type: "beam_splitter", theta: Math.PI / 4, mode_a: a, mode_b: b },
];

describe("feed-forward displacement", () => {
  it("cancels the outcome-dependent mean in every shot and leaves the covariance alone", () => {
    const before = simulate(2, epr(0, 1));
    const gain = -before.cov[2 * 4 + 0] / before.cov[0]; // -Cov(q1, q0) / Var(q0)
    near(Math.abs(gain), Math.tanh(2 * r));
    for (const seed of [1, 2, 3, 4, 5]) {
      const measured = simulate(2, [...epr(0, 1), { type: "measure_homodyne", theta: 0, mode: 0 }], seed);
      const corrected = simulate(2, [...epr(0, 1), { type: "measure_homodyne", theta: 0, mode: 0 },
        { type: "feedback_displace", on: 0, gain_q: gain, gain_p: 0, mode: 1 }], seed);
      expect(Math.abs(measured.mean[2])).toBeGreaterThan(1e-3);
      near(corrected.mean[2], 0); near(corrected.mean[3], 0);
      near(corrected.cov[2 * 4 + 2], 1 / (2 * Math.cosh(2 * r)));
      for (let i = 0; i < 16; i++) near(corrected.cov[i], measured.cov[i]);
      const ff = corrected.feedForward[0];
      near(ff.q!, gain * corrected.measurements[0].values[0]);
      expect(ff.p).toBe(0);
    }
  });

  it("reads the q or the p outcome of a heterodyne measurement, with the runtime's defaults", () => {
    const base: IRGate[] = [...epr(0, 1), { type: "measure_heterodyne", mode: 0 }];
    const plain = simulate(2, base, 8);
    const [yq, yp] = plain.measurements[0].values;
    const a = simulate(2, [...base, { type: "feedback_displace", on: 0, mode: 1 }], 8); // gain_q 1, gain_p 0, value 0
    near(a.mean[2], plain.mean[2] + yq); near(a.mean[3], plain.mean[3]);
    const b = simulate(2, [...base, { type: "feedback_displace", on: 0, source_value_index: 1, gain_q: 0.5, gain_p: -2, bias_q: 0.1, bias_p: 0.2, mode: 1 }], 8);
    near(b.mean[2], plain.mean[2] + 0.5 * yp + 0.1); near(b.mean[3], plain.mean[3] - 2 * yp + 0.2);
  });

  it("teleports a coherent state with unity gain: the mean arrives and each quadrature gains e^-2r of noise", () => {
    const q0 = 0.9, p0 = -0.5;
    const gates: IRGate[] = [
      { type: "displace", q: q0, p: p0, mode: 0 }, ...epr(1, 2),
      { type: "beam_splitter", theta: Math.PI / 4, mode_a: 0, mode_b: 1 },
      { type: "measure_homodyne", theta: 0, mode: 0 }, { type: "measure_homodyne", theta: Math.PI / 2, mode: 1 },
      { type: "feedback_displace", on: 0, gain_q: Math.SQRT2, gain_p: 0, mode: 2 },
      { type: "feedback_displace", on: 1, gain_q: 0, gain_p: Math.SQRT2, mode: 2 },
    ];
    const rng = new SplitMix64(31), shots = 20000;
    let mq = 0, mp = 0, mq2 = 0, mp2 = 0, cq = 0, cp = 0;
    for (let k = 0; k < shots; k++) {
      const s = simulate(3, gates, rng);
      mq += s.mean[4]; mp += s.mean[5]; mq2 += s.mean[4] ** 2; mp2 += s.mean[5] ** 2; cq = s.cov[4 * 6 + 4]; cp = s.cov[5 * 6 + 5];
    }
    const expected = 0.5 + Math.exp(-2 * r); // input vacuum noise plus two units of e^-2r / 2
    const sigma = Math.sqrt(expected / shots);
    expect(Math.abs(mq / shots - q0)).toBeLessThan(5 * sigma);
    expect(Math.abs(mp / shots - p0)).toBeLessThan(5 * sigma);
    // variance over the ensemble of shots = spread of the conditional mean + conditional variance
    expect(Math.abs((mq2 / shots - (mq / shots) ** 2 + cq) / expected - 1)).toBeLessThan(0.05);
    expect(Math.abs((mp2 / shots - (mp / shots) ** 2 + cp) / expected - 1)).toBeLessThan(0.05);
  });

  it("refuses to read a measurement that has not been made", () => {
    expect(() => simulate(1, [{ type: "feedback_displace", on: 0, mode: 0 }])).toThrow(/has not been made/);
    expect(() => simulate(2, [{ type: "measure_homodyne", theta: 0, mode: 0 }, { type: "feedback_displace", on: 0, source_value_index: 1, mode: 1 }])).toThrow(/no value 1/);
  });
});

describe("conditional gates", () => {
  it("apply exactly when the condition holds", () => {
    let applied = 0;
    for (let seed = 0; seed < 40; seed++) {
      const base: IRGate[] = [...epr(0, 1), { type: "measure_homodyne", theta: 0, mode: 0 }];
      const plain = simulate(2, base, seed), y = plain.measurements[0].values[0];
      const s = simulate(2, [...base, { type: "if_then", on: 0, on_value_index: 0, on_comparator: "gt", on_threshold: 0.2, apply_type: "phase", apply_mode: 1, apply_theta: Math.PI }], seed);
      expect(s.feedForward[0].applied).toBe(y > 0.2);
      near(s.mean[2], (y > 0.2 ? -1 : 1) * plain.mean[2]);
      if (y > 0.2) applied++;
    }
    expect(applied).toBeGreaterThan(5);
    expect(applied).toBeLessThan(35);
  });

  it("without a condition the gate is always applied", () => {
    const base: IRGate[] = [{ type: "displace", q: 1, p: 0, mode: 1 }, { type: "measure_homodyne", theta: 0, mode: 0 }];
    const s = simulate(2, [...base, { type: "if_then", on: 0, apply_type: "phase", apply_mode: 1, apply_theta: Math.PI / 2 }], 3);
    near(s.mean[2], 0); near(s.mean[3], 1);
    expect(() => simulate(2, [...base, { type: "if_then", on: 0, on_comparator: "gt", apply_type: "phase", apply_mode: 1, apply_theta: 1 }], 3)).toThrow(/condition needs/);
  });

  it("compares as the runtime does", () => {
    expect(compare(1, "ge", 1)).toBe(true); expect(compare(1, "gt", 1)).toBe(false);
    expect(compare(1 + 1e-13, "eq", 1)).toBe(true); expect(compare(1 + 1e-13, "ne", 1)).toBe(false);
    expect(compare(0, "lt", 1)).toBe(true); expect(compare(1, "le", 1)).toBe(true);
  });
});

describe("feed-forward in a circuit", () => {
  const circuit = (): CircuitDoc => {
    const doc = emptyDoc(3, 10);
    doc.gates.push(
      makeGate("source_squeezed", 0, 0, { a: 0.8 }), makeGate("phase", 0, 1, { a: Math.PI / 2 }), makeGate("source_squeezed", 1, 0, { a: 0.8 }),
      makeGate("beam_splitter", 0, 2, { mode2: 1, a: Math.PI / 4 }),
      makeGate("measure_homodyne", 0, 3, { a: 0, id: "m0" }), makeGate("measure_heterodyne", 2, 4, { id: "m1" }),
      makeGate("feedback_displace", 1, 5, { a: 0.7, b: 0, id: "ff" }),
    );
    return doc;
  };
  const ffOf = (doc: CircuitDoc) => doc.gates.find((g) => g.id === "ff")!;

  it("reads the latest earlier measurement unless one is named", () => {
    const doc = circuit();
    expect(validate(doc).filter((i) => i.severity === "error")).toEqual([]);
    expect(controlSource(doc, ffOf(doc))!.gate.id).toBe("m1");
    ffOf(doc).control = { source: "m0", valueIndex: 0 };
    expect(controlSource(doc, ffOf(doc))).toMatchObject({ index: 0 });
    const ir = irDocument({ ...doc, seed: 4 }) as { gates: IRGate[] };
    expect(ir.gates[ir.gates.length - 1]).toEqual({ type: "feedback_displace", on: 0, source_value_index: 0, gain_q: 0.7, gain_p: 0, bias_q: 0, bias_p: 0, mode: 1 });
    const result = run({ ...doc, seed: 4 });
    expect(result.feedForward).toHaveLength(1);
    near(result.feedForward[0].q!, 0.7 * result.measurements[0].values[0]);
  });

  it("validates the source, the outcome index and the lane", () => {
    const doc = circuit();
    const codes = (d: CircuitDoc) => validate(d).filter((i) => i.itemId === "ff").map((i) => i.code);
    ffOf(doc).control = { source: "m0", valueIndex: 1 };
    expect(codes(doc)).toEqual(["FEEDFORWARD_VALUE"]);
    ffOf(doc).control = { source: "m1", valueIndex: 1 };
    expect(codes(doc)).toEqual([]);
    ffOf(doc).control = { source: "gone" };
    expect(codes(doc)).toEqual(["FEEDFORWARD_NO_MEASUREMENT"]);
    ffOf(doc).control = {};
    ffOf(doc).slot = 3; // no measurement in an earlier slot
    expect(codes(doc)).toEqual(["FEEDFORWARD_NO_MEASUREMENT"]);
    const same = circuit();
    ffOf(same).mode = 2; // the lane measured by m1
    expect(validate(same).filter((i) => i.itemId === "ff").map((i) => i.code).sort()).toEqual(["AFTER_MEASUREMENT", "FEEDFORWARD_SAME_LANE"]);
  });

  it("keeps the control settings through snapshots and IR files", () => {
    const doc = circuit();
    ffOf(doc).control = { source: "m1", valueIndex: 1 };
    doc.gates.push(makeGate("if_then", 1, 6, { a: 0.5, id: "c", control: { source: "m0", valueIndex: 0, comparator: "le", threshold: -0.1 } }));
    const reference = run({ ...doc, seed: 12 });
    for (const reopened of [openDocument(toSnapshot(doc)), openDocument(irDocument({ ...doc, seed: 12 }))]) {
      const again = run({ ...reopened, seed: 12 });
      expect(again.feedForward.map((f) => [f.on, f.applied, f.kind])).toEqual(reference.feedForward.map((f) => [f.on, f.applied, f.kind]));
      for (let i = 0; i < reference.state.mean.length; i++) near(again.state.mean[i], reference.state.mean[i]);
    }
    expect(openDocument(toSnapshot(doc)).gates.find((g) => g.id === "c")!.control).toEqual({ source: "m0", valueIndex: 0, comparator: "le", threshold: -0.1 });
  });

  it("opens a desktop if-then node as an unconditional phase and a new tile as a condition", () => {
    const snap = toSnapshot(circuit()) as { nodes: Record<string, unknown>[] };
    snap.nodes.push({ id: "d", kind: "if_then", mode: 1, slot: 7, param_a: 0.2, param_b: 0 });
    const opened = openDocument(snap);
    expect(opened.gates.find((g) => g.id === "d")!.control).toEqual({ valueIndex: 0, comparator: "always" });
    const ir = irDocument(opened) as { gates: IRGate[] };
    expect(ir.gates[ir.gates.length - 1]).toEqual({ type: "if_then", on: 1, apply_type: "phase", apply_mode: 1, apply_theta: 0.2 });
    expect(makeGate("if_then", 0, 0).control).toEqual({ valueIndex: 0, comparator: "gt", threshold: 0 });
  });
});
