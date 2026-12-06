import { describe, expect, it } from "vitest";
import { FockState, simulateFock, type FockGate } from "../src/engine/fock";
import { simulate, type IRGate } from "../src/engine/gaussian";
import { cutoffOf, emptyDoc, irDocument, isFockPath, makeGate, materialize, monteCarlo, openDocument, run, toSnapshot, validate } from "../src/engine/circuit";
import goldens from "./goldens/nongaussian.json";

describe("Fock path against schrosim-cli", () => {
  for (const c of goldens.fock) {
    it(c.name, () => {
      const s = simulateFock(c.gates as FockGate[], c.cutoff);
      const p = s.probabilities();
      expect(p.length).toBe(c.probabilities.length);
      p.forEach((v, n) => expect(v).toBeCloseTo(c.probabilities[n], 12));
      for (const t of c.top) {
        expect(s.re[t.n]).toBeCloseTo(t.re, 12);
        expect(s.im[t.n]).toBeCloseTo(t.im, 12);
      }
      expect(s.meanPhotonNumber()).toBeCloseTo(c.mean_photon_number, 11);
    });
  }
});

describe("effective GKP model against schrosim-cli", () => {
  it(goldens.gkp.name, () => {
    const s = simulate(goldens.gkp.modes, goldens.gkp.gates as IRGate[]);
    const cov = goldens.gkp.covariance as number[][];
    const got = s.covariance();
    cov.forEach((row, i) => row.forEach((v, j) => expect(got[i][j]).toBeCloseTo(v, 12)));
    (goldens.gkp.mean as number[]).forEach((v, i) => expect(s.mean[i]).toBeCloseTo(v, 12));
  });
});

describe("Fock path physics", () => {
  it("a displaced vacuum is a coherent state with Poisson statistics", () => {
    const s = simulateFock([{ type: "displace", q: 1.2, p: -0.5, mode: 0 }], 40);
    const nbar = (1.2 * 1.2 + 0.5 * 0.5) / 2;
    let poisson = Math.exp(-nbar);
    s.probabilities().slice(0, 12).forEach((p, n) => { if (n > 0) poisson *= nbar / n; expect(p).toBeCloseTo(poisson, 10); });
    const m = s.moments();
    expect(m.q).toBeCloseTo(1.2, 10); expect(m.p).toBeCloseTo(-0.5, 10);
    expect(m.cov[0]).toBeCloseTo(0.5, 9); expect(m.cov[1]).toBeCloseTo(0, 9); expect(m.cov[2]).toBeCloseTo(0.5, 9);
  });

  it("the even cat has only even photon numbers and <n> = alpha^2 tanh(alpha^2)", () => {
    const a = 1.7, s = simulateFock([{ type: "inject_cat", alpha: a, mode: 0 }], 40);
    s.probabilities().forEach((p, n) => { if (n % 2) expect(p).toBe(0); });
    expect(s.meanPhotonNumber()).toBeCloseTo(a * a * Math.tanh(a * a), 9);
    expect(s.parity()).toBeCloseTo(1, 12);
  });

  it("the Wigner function matches the closed forms for |0>, |1> and a coherent state", () => {
    const qs = [-1.5, -0.4, 0, 0.7, 2], ps = [-1, 0, 0.3, 1.8];
    const at = (w: Float64Array, i: number, j: number) => w[j * qs.length + i];
    const vac = new FockState(12).wigner(qs, ps);
    const one = simulateFock([{ type: "inject_fock", n: 1, mode: 0 }], 12).wigner(qs, ps);
    const coh = simulateFock([{ type: "displace", q: 0.8, p: -0.6, mode: 0 }], 40).wigner(qs, ps);
    qs.forEach((q, i) => ps.forEach((p, j) => {
      const r2 = q * q + p * p;
      expect(at(vac, i, j)).toBeCloseTo(Math.exp(-r2) / Math.PI, 12);
      expect(at(one, i, j)).toBeCloseTo(((2 * r2 - 1) * Math.exp(-r2)) / Math.PI, 12);
      expect(at(coh, i, j)).toBeCloseTo(Math.exp(-((q - 0.8) ** 2) - (p + 0.6) ** 2) / Math.PI, 9);
    }));
  });

  it("the Wigner function integrates to 1 and is negative at the origin for odd Fock states", () => {
    const s = simulateFock([{ type: "inject_fock", n: 3, mode: 0 }], 12);
    const n = 161, L = 6, step = (2 * L) / (n - 1), axis = Array.from({ length: n }, (_, i) => -L + i * step);
    const w = s.wigner(axis, axis);
    expect(w.reduce((a, v) => a + v, 0) * step * step).toBeCloseTo(1, 6);
    expect(s.wigner([0], [0])[0]).toBeCloseTo(-1 / Math.PI, 12);
  });

  it("rotates a coherent state the same way as the Gaussian engine", () => {
    const gates = [{ type: "displace" as const, q: 0.9, p: -0.4, mode: 0 }, { type: "phase" as const, theta: 0.5, mode: 0 }];
    const m = simulateFock(gates, 40).moments(), g = simulate(1, gates);
    expect(m.q).toBeCloseTo(g.mean[0], 10); expect(m.p).toBeCloseTo(g.mean[1], 10);
    // counter-clockwise
    expect(simulateFock([{ type: "displace", q: 1, p: 0, mode: 0 }, { type: "phase", theta: 0.5, mode: 0 }], 30).moments().p).toBeCloseTo(Math.sin(0.5), 9);
  });

  it("refuses a Fock number at or above the cutoff", () => {
    expect(() => simulateFock([{ type: "inject_fock", n: 8, mode: 0 }], 8)).toThrow(/cutoff/);
  });
});

describe("non-Gaussian tiles on the canvas", () => {
  const cat = () => ({ ...emptyDoc(1, 4), gates: [makeGate("inject_cat", 0, 0, { a: 1.5 }), makeGate("phase", 0, 1, { a: 0.9 }), makeGate("displace", 0, 2, { a: -0.3, b: 0.8 })], cutoff: 30 });

  it("a cat circuit runs on the Fock path and matches the CLI golden", () => {
    const doc = cat();
    expect(isFockPath(doc)).toBe(true);
    expect(validate(doc).filter((i) => i.severity === "error")).toEqual([]);
    const r = run(doc), g = goldens.fock[1];
    expect(r.fock!.cutoff).toBe(30);
    r.fock!.probabilities.forEach((p, n) => expect(p).toBeCloseTo(g.probabilities[n], 12));
    expect(r.meanPhotonNumber).toBeCloseTo(g.mean_photon_number, 11);
    expect(r.perMode).toEqual([{ mode: 0, meanPhotons: r.meanPhotonNumber, purity: 1, measured: false }]);
    expect(r.fock!.edge).toBeLessThan(1e-9);
  });

  it("writes the IR the runtime routes to its Fock path, and reads it back", () => {
    const ir = irDocument(cat()) as { backend: string; cutoff: number; foundry: { allow_non_gaussian: boolean }; gates: unknown[] };
    expect(ir.backend).toBe("fock"); expect(ir.cutoff).toBe(30); expect(ir.foundry.allow_non_gaussian).toBe(true);
    expect(ir.gates).toEqual(goldens.fock[1].gates);
    const back = openDocument(ir);
    expect(cutoffOf(back)).toBe(30);
    expect(materialize(back)).toEqual(ir.gates);
    const snap = openDocument(JSON.parse(JSON.stringify(toSnapshot(cat()))));
    expect(cutoffOf(snap)).toBe(30);
    expect(materialize(snap)).toEqual(ir.gates);
  });

  it("a Gaussian circuit still exports as before", () => {
    const ir = irDocument({ ...emptyDoc(2, 4), gates: [makeGate("squeeze", 0, 0)] }) as { backend: string; cutoff?: number; foundry: { allow_non_gaussian: boolean } };
    expect(ir.backend).toBe("gaussian"); expect(ir.cutoff).toBeUndefined(); expect(ir.foundry.allow_non_gaussian).toBe(false);
  });

  it("applies the runtime's Fock-path limits", () => {
    const codes = (doc: ReturnType<typeof emptyDoc>) => validate(doc).filter((i) => i.severity === "error").map((i) => i.code);
    expect(codes({ ...emptyDoc(2, 4), gates: [makeGate("inject_fock", 0, 0)] })).toEqual(["FOCK_SINGLE_MODE"]);
    expect(codes({ ...emptyDoc(1, 4), gates: [makeGate("inject_fock", 0, 0), makeGate("squeeze", 0, 1)] })).toEqual(["FOCK_UNSUPPORTED_GATE"]);
    expect(codes({ ...emptyDoc(1, 4), gates: [makeGate("inject_cat", 0, 0), makeGate("inject_gkp", 0, 1)] })).toEqual(["FOCK_UNSUPPORTED_GATE"]);
    expect(codes({ ...emptyDoc(1, 4), gates: [makeGate("inject_cat", 0, 0), makeGate("measure_homodyne", 0, 1)] })).toEqual(["FOCK_UNSUPPORTED_GATE"]);
    expect(codes({ ...emptyDoc(1, 4), gates: [makeGate("inject_fock", 0, 0, { a: 20 })] })).toEqual(["FOCK_CUTOFF"]);
    expect(codes({ ...emptyDoc(1, 4), gates: [makeGate("inject_fock", 0, 0, { a: 20 })], cutoff: 21 })).toEqual([]);
    expect(codes({ ...emptyDoc(1, 4), gates: [makeGate("source_coherent", 0, 0), makeGate("inject_fock", 0, 1), makeGate("phase", 0, 2), makeGate("displace", 0, 3)] })).toEqual([]);
  });

  it("reports when the state reaches the cutoff", () => {
    const r = run({ ...emptyDoc(1, 4), gates: [makeGate("inject_fock", 0, 0, { a: 2 }), makeGate("displace", 0, 1, { a: 2, b: 2 })], cutoff: 10 });
    expect(r.fock!.edge).toBeGreaterThan(1e-3);
  });

  it("rounds the photon number as the desktop Studio does", () => {
    expect(materialize({ ...emptyDoc(1, 2), gates: [makeGate("inject_fock", 0, 0, { a: 2.6 })] })).toEqual([{ type: "inject_fock", n: 3, mode: 0 }]);
    expect(materialize({ ...emptyDoc(1, 2), gates: [makeGate("inject_fock", 0, 0, { a: 0 })] })).toEqual([{ type: "inject_fock", n: 1, mode: 0 }]);
  });

  it("Gaussian-only analyses say so on the Fock path", () => {
    expect(() => monteCarlo(cat(), { samples: 4, phaseSigma: 0.01, etaSigma: 0.01, seed: 1 })).toThrow(/Gaussian engine/);
  });

  it("the GKP tile is Gaussian noise: any number of lanes, <n> grows by delta^2, V -> V + delta^2 I", () => {
    const base = { ...emptyDoc(2, 4), gates: [makeGate("squeeze", 0, 0, { a: 0.5 }), makeGate("beam_splitter", 0, 1, { a: 0.6 })] };
    const doc = { ...base, gates: [...base.gates, makeGate("inject_gkp", 1, 2, { a: 0.4 })] };
    expect(isFockPath(doc)).toBe(false);
    expect(validate(doc).filter((i) => i.severity === "error")).toEqual([]);
    const a = run(base), b = run(doc);
    expect(b.fock).toBeNull();
    expect(b.perMode[1].meanPhotons - a.perMode[1].meanPhotons).toBeCloseTo(0.16, 12);
    expect(b.perMode[0].meanPhotons).toBeCloseTo(a.perMode[0].meanPhotons, 12);
    const va = a.state.covariance(), vb = b.state.covariance();
    va.forEach((row, i) => row.forEach((v, j) => expect(vb[i][j] - v).toBeCloseTo(i === j && i >= 2 ? 0.16 : 0, 12)));
    expect(Array.from(b.state.mean)).toEqual(Array.from(a.state.mean));
  });

  it("the statements in the Fock and cat definitions hold", () => {
    for (const n of [1, 2, 5]) {
      const r = run({ ...emptyDoc(1, 2), gates: [makeGate("displace", 0, 0, { a: 1, b: 1 }), makeGate("inject_fock", 0, 1, { a: n })] }).fock!;
      expect(r.probabilities[n]).toBe(1); // replaces what came before
      expect(r.moments.cov[0]).toBeCloseTo(n + 0.5, 12); expect(r.moments.cov[2]).toBeCloseTo(n + 0.5, 12);
      expect(r.state.wigner([0], [0])[0]).toBeCloseTo((n % 2 ? -1 : 1) / Math.PI, 12);
    }
    // cat: blobs at q = ± sqrt 2 alpha
    const a = 2, cat2 = run({ ...emptyDoc(1, 2), gates: [makeGate("inject_cat", 0, 0, { a })], cutoff: 40 }).fock!;
    const qs = Array.from({ length: 241 }, (_, i) => -6 + i * 0.05), w = cat2.state.wigner(qs, [0]);
    const peak = qs.reduce((best, q, i) => (q > 1 && w[i] > best.w ? { q, w: w[i] } : best), { q: 0, w: -Infinity });
    expect(peak.q).toBeCloseTo(Math.SQRT2 * a, 1);
    expect(cat2.parity).toBeCloseTo(1, 12);
  });
});
