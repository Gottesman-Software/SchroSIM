// Statistics over shots: the exact average against closed forms, against the state without the
// measurement, and against brute-force sampling of the runtime's shots.
import { describe, expect, it } from "vitest";
import { type CircuitDoc, emptyDoc, makeGate, materialize, run } from "../src/engine/circuit";
import { type IRGate, SplitMix64, simulate } from "../src/engine/gaussian";
import { makeComponent } from "../src/engine/photonic";
import { coherentFidelity, defaultFidelityTarget, ensembleMoments, exactShots, shotStatistics } from "../src/engine/shots";
import { sweepParameter, sweepTargets } from "../src/engine/paramsweep";

const near = (a: number, b: number, tol = 1e-12) => expect(Math.abs(a - b)).toBeLessThan(tol);

function teleport(r: number, q0 = 0.9, p0 = -0.5, gain = Math.SQRT2): CircuitDoc {
  const doc = emptyDoc(3, 9);
  doc.gates.push(
    makeGate("source_coherent", 0, 0, { a: q0, b: p0 }),
    makeGate("source_squeezed", 1, 0, { a: r }), makeGate("phase", 1, 1, { a: Math.PI / 2 }), makeGate("source_squeezed", 2, 0, { a: r }),
    makeGate("beam_splitter", 1, 2, { mode2: 2, a: Math.PI / 4 }), makeGate("beam_splitter", 0, 3, { mode2: 1, a: Math.PI / 4 }),
    makeGate("measure_homodyne", 0, 4, { a: 0, id: "mq" }), makeGate("measure_homodyne", 1, 4, { a: Math.PI / 2, id: "mp" }),
    makeGate("feedback_displace", 2, 5, { a: gain, b: 0, control: { source: "mq", valueIndex: 0 } }),
    makeGate("feedback_displace", 2, 6, { a: 0, b: gain, control: { source: "mp", valueIndex: 0 } }),
  );
  return doc;
}

/** Average of the runtime's shots: mean of the means, and mean covariance plus the spread of the means. */
function bruteForce(modes: number, gates: IRGate[], shots: number, seed: number) {
  const n = 2 * modes, rng = new SplitMix64(seed);
  const mean = new Float64Array(n), second = new Float64Array(n * n);
  for (let k = 0; k < shots; k++) {
    const s = simulate(modes, gates, rng);
    for (let i = 0; i < n; i++) { mean[i] += s.mean[i] / shots; for (let j = 0; j < n; j++) second[i * n + j] += (s.cov[i * n + j] + s.mean[i] * s.mean[j]) / shots; }
  }
  const cov = second.map((v, k) => v - mean[Math.floor(k / n)] * mean[k % n]);
  return { mean, cov };
}

describe("exact average over shots", () => {
  it("teleportation: the input mean arrives, each quadrature gains e^-2r, F = 1/(1 + e^-2r)", () => {
    for (const r of [0, 0.4, 1.2]) {
      const s = shotStatistics(teleport(r))!;
      expect(s.method).toBe("exact");
      const out = s.perMode[2];
      near(out.q, 0.9); near(out.p, -0.5);
      near(out.varQ, 0.5 + Math.exp(-2 * r)); near(out.varP, 0.5 + Math.exp(-2 * r)); near(out.covQP, 0);
      expect(s.fidelity).toMatchObject({ mode: 2, q: 0.9, p: -0.5, stderr: null });
      near(s.fidelity!.value, 1 / (1 + Math.exp(-2 * r)));
    }
    // without entanglement the best classical strategy gives 1/2
    near(shotStatistics(teleport(0))!.fidelity!.value, 0.5);
  });

  it("without feed-forward the average is the state with the measurements left out", () => {
    const doc = teleport(0.8);
    doc.gates = doc.gates.filter((g) => g.kind !== "feedback_displace");
    const s = shotStatistics(doc)!;
    const plain = { ...doc, gates: doc.gates.filter((g) => g.kind !== "measure_homodyne") };
    const ref = run(plain).state;
    for (let i = 0; i < 6; i++) { near(s.mean[i], ref.mean[i]); for (let j = 0; j < 6; j++) near(s.cov[i][j], ref.cov[i * 6 + j]); }
    expect(s.perMode.map((p) => p.measured)).toEqual([true, true, false]);
  });

  it("gives the distribution of every outcome over all shots", () => {
    const r = 0.7, doc = emptyDoc(2, 6);
    doc.gates.push(makeGate("source_squeezed", 0, 0, { a: r }), makeGate("source_squeezed", 1, 0, { a: r }), makeGate("phase", 1, 1, { a: Math.PI / 2 }),
      makeGate("beam_splitter", 0, 2, { mode2: 1, a: Math.PI / 4 }), makeGate("measure_homodyne", 0, 3, { a: 0 }), makeGate("measure_heterodyne", 1, 4));
    const s = shotStatistics(doc)!;
    // over all shots each arm is thermal with variance cosh(2r)/2, whatever was measured first
    near(s.outcomes[0].cov[0], Math.cosh(2 * r) / 2);
    near(s.outcomes[1].cov[0], Math.cosh(2 * r) / 2 + 0.5); near(s.outcomes[1].cov[3], Math.cosh(2 * r) / 2 + 0.5); near(s.outcomes[1].cov[1], 0);
    // in a single shot the second measurement is conditioned on the first: its q variance is smaller
    expect(run(doc).measurements[1].cov[0]).toBeLessThan(s.outcomes[1].cov[0]);
    expect(s.outcomes.map((o) => o.kind)).toEqual(["homodyne", "heterodyne"]);
  });

  it("agrees with the average of sampled shots, heterodyne, loss and gains included", () => {
    const gates: IRGate[] = [
      { type: "displace", q: 0.6, p: 0.2, mode: 0 }, { type: "squeeze", r: 0.9, mode: 1 }, { type: "squeeze", r: 0.5, mode: 2 },
      { type: "beam_splitter", theta: 0.7, mode_a: 1, mode_b: 2 }, { type: "beam_splitter", theta: 0.9, mode_a: 0, mode_b: 1 },
      { type: "loss", eta: 0.85, mode: 1 }, { type: "thermal_loss", eta: 0.9, n_th: 0.3, mode: 2 },
      { type: "measure_heterodyne", mode: 0 },
      { type: "feedback_displace", on: 0, source_value_index: 0, gain_q: 0.8, gain_p: -0.3, bias_q: 0.1, mode: 2 },
      { type: "feedback_displace", on: 0, source_value_index: 1, gain_q: 0.2, gain_p: 0.6, bias_p: -0.2, mode: 2 },
      { type: "phase", theta: 0.4, mode: 2 }, { type: "measure_homodyne", theta: 0.5, mode: 1 },
      { type: "feedback_displace", on: 1, gain_q: -0.7, gain_p: 0.4, mode: 2 },
      { type: "if_then", on: 1, apply_type: "squeeze", apply_mode: 2, apply_r: 0.2 },
    ];
    expect(exactShots(gates)).toBe(true);
    const exact = ensembleMoments(3, gates)!;
    const shots = 60000, sampled = bruteForce(3, gates, shots, 77);
    for (let i = 0; i < 6; i++) {
      expect(Math.abs(exact.mean[i] - sampled.mean[i])).toBeLessThan(5 * Math.sqrt(exact.cov[i * 6 + i] / shots));
      for (let j = 0; j < 6; j++) {
        const scale = Math.sqrt(exact.cov[i * 6 + i] * exact.cov[j * 6 + j]);
        expect(Math.abs(exact.cov[i * 6 + j] - sampled.cov[i * 6 + j])).toBeLessThan(0.03 * scale + 1e-9);
      }
    }
  });
});

describe("sampled shots", () => {
  it("are used when a gate is applied on a condition, and match the closed form", () => {
    // a coherent state on lane 1 is flipped (R(pi)) in the half of the shots where vacuum on lane 0 reads y > 0
    const doc = emptyDoc(2, 4);
    doc.gates.push(makeGate("source_coherent", 1, 0, { a: 1, b: 0 }), makeGate("measure_homodyne", 0, 1, { a: 0 }),
      makeGate("if_then", 1, 2, { a: Math.PI, control: { valueIndex: 0, comparator: "gt", threshold: 0 } }));
    expect(exactShots(materialize(doc))).toBe(false);
    const shots = 20000, s = shotStatistics(doc, { shots, seed: 5, target: { mode: 1, q: 1, p: 0 } })!;
    expect(s.method).toBe("sampled");
    expect(s.shots).toBe(shots);
    const out = s.perMode[1];
    expect(Math.abs(out.q)).toBeLessThan(5 / Math.sqrt(shots));
    expect(Math.abs(out.varQ - 1.5)).toBeLessThan(0.02); // 1/2 of vacuum noise plus the spread of +-1
    near(out.varP, 0.5, 1e-9);
    expect(out.purity).toBeNull();
    // fidelity with |alpha>: 1 in the unflipped half, exp(-|2 alpha|^2 / ... ) = e^-2 in the flipped half
    const expected = (1 + Math.exp(-2)) / 2;
    expect(Math.abs(s.fidelity!.value - expected)).toBeLessThan(5 * s.fidelity!.stderr! + 1e-9);
    expect(s.fidelity!.stderr!).toBeGreaterThan(0);
  });

  it("agree with the exact average when both are available", () => {
    const doc = teleport(0.6);
    const exact = shotStatistics(doc)!, sampled = shotStatistics(doc, { method: "sampled", shots: 20000, seed: 9 })!;
    expect(sampled.method).toBe("sampled");
    expect(Math.abs(sampled.fidelity!.value - exact.fidelity!.value)).toBeLessThan(5 * sampled.fidelity!.stderr!);
    expect(Math.abs(sampled.perMode[2].varQ / exact.perMode[2].varQ - 1)).toBeLessThan(0.05);
    expect(Math.abs(sampled.outcomes[0].cov[0] / exact.outcomes[0].cov[0] - 1)).toBeLessThan(0.05);
  });
});

describe("helpers", () => {
  it("coherent-state fidelity", () => {
    near(coherentFidelity(0.5, 0, 0.5, 0.3, -0.2, 0.3, -0.2), 1);
    near(coherentFidelity(0.5, 0, 0.5, 1, 0, 0, 0), Math.exp(-0.5)); // |<alpha|0>|^2 = e^-|alpha|^2, alpha = 1/sqrt 2
    near(coherentFidelity(1.5, 0, 1.5, 0, 0, 0, 0), 0.5); // thermal state with n = 1: 1/(1 + n)
  });

  it("default fidelity target, and nothing to report without measurements or with spectral modes", () => {
    expect(defaultFidelityTarget(teleport(1))).toEqual({ mode: 2, q: 0.9, p: -0.5 });
    expect(shotStatistics(emptyDoc(2, 4))).toBeNull();
    const doc = teleport(1);
    doc.components.push(makeComponent("ring_sfwm", 0, 7));
    doc.process = { ...doc.process, spectral_modes: true };
    expect(shotStatistics(doc)).toBeNull();
  });

  it("the parameter sweep plots the fidelity", () => {
    const doc = teleport(0.5);
    const target = sweepTargets(doc).find((t) => t.group.startsWith("Feed-forward Displacement") && t.label.startsWith("g_q"))!;
    const sw = sweepParameter(doc, target, { from: 1, to: 1.8, points: 5 });
    const f = sw.groups.find((g) => g.id === "fidelity")!.series[0].values as number[];
    sw.values.forEach((v, i) => near(f[i], shotStatistics(target.apply(doc, v))!.fidelity!.value));
    expect(f.every((v) => v > 0.5 && v < 1)).toBe(true);
  });
});
