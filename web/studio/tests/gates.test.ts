// Every statement in a gate's `definition` (src/engine/circuit.ts) is checked here against what the engine does,
// using independent formulas written in terms of mode amplitudes and photon numbers.
import { describe, expect, it } from "vitest";
import { desktopOnlyGates, gateDerived, gateKinds, gateToIR, makeGate } from "../src/engine/circuit";
import { GaussianState } from "../src/engine/gaussian";

type C = [number, number];
const amp = (s: GaussianState, m: number): C => [s.mean[2 * m] / Math.SQRT2, s.mean[2 * m + 1] / Math.SQRT2];
const v = (s: GaussianState, i: number, j: number) => s.cov[i * s.dim + j];
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-13);
const run = (modes: number, gates: ReturnType<typeof makeGate>[]) => {
  const s = new GaussianState(modes);
  for (const g of gates) { const ir = gateToIR(g); if (ir) s.apply(ir); }
  return s;
};
const q0 = 0.7, p0 = -0.4, r = 0.55, theta = 0.83;

describe("gate definitions", () => {
  it("every gate has a definition, a symbol and an icon", () => {
    for (const g of gateKinds) {
      expect(g.definition.length).toBeGreaterThan(0);
      expect(g.symbol).not.toMatch(/[<>_]/);
      expect(g.icon).toMatch(/^(ps|opt|ckt)\./);
    }
    for (const g of desktopOnlyGates) expect(g.summary.length).toBeGreaterThan(0);
  });

  it("vacuum: mean 0, covariance I/2, no photons", () => {
    const s = run(1, [makeGate("source_vacuum", 0, 0)]);
    close(s.mean[0], 0); close(s.mean[1], 0); close(v(s, 0, 0), 0.5); close(v(s, 1, 1), 0.5); close(v(s, 0, 1), 0);
    close(s.meanPhotonNumber(0), 0);
  });

  it("coherent state: alpha = (q + i p)/sqrt 2, <n> = |alpha|^2, covariance unchanged", () => {
    const s = run(1, [makeGate("source_coherent", 0, 0, { a: q0, b: p0 })]);
    close(s.mean[0], q0); close(s.mean[1], p0); close(v(s, 0, 0), 0.5); close(v(s, 1, 1), 0.5);
    const [re, im] = amp(s, 0);
    close(s.meanPhotonNumber(0), re * re + im * im);
    close(s.modePurity(0), 1);
  });

  it("squeezed vacuum: Var(q) = e^-2r/2, Var(p) = e^2r/2, <n> = sinh^2 r", () => {
    const s = run(1, [makeGate("source_squeezed", 0, 0, { a: r })]);
    close(v(s, 0, 0), Math.exp(-2 * r) / 2); close(v(s, 1, 1), Math.exp(2 * r) / 2); close(v(s, 0, 1), 0);
    close(s.meanPhotonNumber(0), Math.sinh(r) ** 2);
    close(v(s, 0, 0) * v(s, 1, 1), 0.25); // minimum uncertainty
  });

  it("phase rotation: a -> e^(i theta) a, counter-clockwise", () => {
    const s = run(1, [makeGate("displace", 0, 0, { a: q0, b: p0 }), makeGate("phase", 0, 1, { a: theta })]);
    const a0: C = [q0 / Math.SQRT2, p0 / Math.SQRT2];
    const [re, im] = amp(s, 0);
    close(re, a0[0] * Math.cos(theta) - a0[1] * Math.sin(theta));
    close(im, a0[0] * Math.sin(theta) + a0[1] * Math.cos(theta));
    // a point on the +q axis moves towards +p for a small positive angle
    const t = run(1, [makeGate("displace", 0, 0, { a: 1, b: 0 }), makeGate("phase", 0, 1, { a: 0.1 })]);
    expect(t.mean[1]).toBeGreaterThan(0);
  });

  it("squeezer: a -> a cosh r - a† sinh r", () => {
    const s = run(1, [makeGate("displace", 0, 0, { a: q0, b: p0 }), makeGate("squeeze", 0, 1, { a: r })]);
    const a0: C = [q0 / Math.SQRT2, p0 / Math.SQRT2];
    const [re, im] = amp(s, 0);
    close(re, a0[0] * Math.cosh(r) - a0[0] * Math.sinh(r));
    close(im, a0[1] * Math.cosh(r) + a0[1] * Math.sinh(r));
    close(s.mean[0], Math.exp(-r) * q0); close(s.mean[1], Math.exp(r) * p0);
    const dB = Number(gateDerived(makeGate("squeeze", 0, 0, { a: r }))[0].value.replace(" dB", ""));
    expect(Math.abs(dB - -10 * Math.log10(2 * v(s, 0, 0)))).toBeLessThan(1e-3);
  });

  it("beam splitter: a -> a cos - b sin, b -> a sin + b cos; transmission cos^2", () => {
    const s = run(2, [
      makeGate("displace", 0, 0, { a: q0, b: p0 }), makeGate("displace", 1, 0, { a: -0.2, b: 0.9 }),
      makeGate("beam_splitter", 0, 1, { mode2: 1, a: theta }),
    ]);
    const a: C = [q0 / Math.SQRT2, p0 / Math.SQRT2], b: C = [-0.2 / Math.SQRT2, 0.9 / Math.SQRT2];
    const c = Math.cos(theta), sn = Math.sin(theta);
    const [ar, ai] = amp(s, 0), [br, bi] = amp(s, 1);
    close(ar, c * a[0] - sn * b[0]); close(ai, c * a[1] - sn * b[1]);
    close(br, sn * a[0] + c * b[0]); close(bi, sn * a[1] + c * b[1]);
    // light entering one port only
    const one = run(2, [makeGate("displace", 0, 0, { a: q0, b: p0 }), makeGate("beam_splitter", 0, 1, { mode2: 1, a: theta })]);
    const n = (q0 * q0 + p0 * p0) / 2;
    close(one.meanPhotonNumber(0), c * c * n); close(one.meanPhotonNumber(1), sn * sn * n);
    // the lower lane is a, whichever end the gate was drawn from
    const flipped = run(2, [makeGate("displace", 0, 0, { a: q0, b: p0 }), makeGate("beam_splitter", 1, 1, { mode2: 0, a: theta })]);
    close(flipped.mean[0], one.mean[0]); close(flipped.mean[2], one.mean[2]);
    const half = run(2, [makeGate("displace", 0, 0, { a: q0, b: p0 }), makeGate("beam_splitter", 0, 1, { mode2: 1, a: Math.PI / 4 })]);
    close(half.meanPhotonNumber(0), half.meanPhotonNumber(1));
  });

  it("displacement: adds (q0, p0) to the mean and leaves the covariance alone", () => {
    const s = run(1, [makeGate("squeeze", 0, 0, { a: r }), makeGate("displace", 0, 1, { a: q0, b: p0 })]);
    close(s.mean[0], q0); close(s.mean[1], p0); close(v(s, 0, 0), Math.exp(-2 * r) / 2); close(v(s, 1, 1), Math.exp(2 * r) / 2);
  });

  it("loss: mean -> sqrt(eta) mean, V -> eta V + (1 - eta)/2, <n> -> eta <n>", () => {
    const eta = 0.63;
    const before = run(1, [makeGate("squeeze", 0, 0, { a: r }), makeGate("displace", 0, 1, { a: q0, b: p0 })]);
    const s = run(1, [makeGate("squeeze", 0, 0, { a: r }), makeGate("displace", 0, 1, { a: q0, b: p0 }), makeGate("loss", 0, 2, { a: eta })]);
    close(s.mean[0], Math.sqrt(eta) * q0); close(s.mean[1], Math.sqrt(eta) * p0);
    close(v(s, 0, 0), eta * v(before, 0, 0) + (1 - eta) / 2); close(v(s, 1, 1), eta * v(before, 1, 1) + (1 - eta) / 2);
    close(s.meanPhotonNumber(0), eta * before.meanPhotonNumber(0));
  });

  it("thermal loss: V -> eta V + (1 - eta)(nbar + 1/2), <n> -> eta <n> + (1 - eta) nbar", () => {
    const eta = 0.63, nbar = 0.4;
    const before = run(1, [makeGate("squeeze", 0, 0, { a: r }), makeGate("displace", 0, 1, { a: q0, b: p0 })]);
    const s = run(1, [makeGate("squeeze", 0, 0, { a: r }), makeGate("displace", 0, 1, { a: q0, b: p0 }), makeGate("thermal_loss", 0, 2, { a: eta, b: nbar })]);
    close(s.mean[0], Math.sqrt(eta) * q0);
    close(v(s, 0, 0), eta * v(before, 0, 0) + (1 - eta) * (nbar + 0.5));
    close(s.meanPhotonNumber(0), eta * before.meanPhotonNumber(0) + (1 - eta) * nbar);
    // fully absorbed light leaves the environment's thermal state
    const gone = run(1, [makeGate("displace", 0, 0, { a: q0, b: p0 }), makeGate("thermal_loss", 0, 1, { a: 0, b: nbar })]);
    close(gone.meanPhotonNumber(0), nbar); close(gone.modePurity(0), 1 / (2 * nbar + 1));
  });

  it("derived rows match the state", () => {
    const d = Object.fromEntries(gateDerived(makeGate("source_squeezed", 0, 0, { a: r })).map((x) => [x.label, x.value]));
    expect(d["⟨n⟩ on vacuum"]).toBe((Math.sinh(r) ** 2).toFixed(4));
    const bs = gateDerived(makeGate("beam_splitter", 0, 0, { mode2: 1, a: Math.PI / 4 }));
    expect(bs.map((x) => x.value)).toEqual(["0.5000", "0.5000"]);
    expect(gateDerived(makeGate("loss", 0, 0, { a: 0.5 }))[0].value).toBe("3.010 dB");
    expect(gateDerived(makeGate("displace", 0, 0, { a: 1, b: -1 }))[1].value).toBe("1.0000");
  });
});
