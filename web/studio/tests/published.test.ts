// The examples taken from published papers: each shows the result its paper states.
import { describe, expect, it } from "vitest";
import { run, validate } from "../src/engine/circuit";
import { examples, gaussianBosonSampling, nanophotonicChip, squeezedInterferometer, su11Interferometer, universalInterferometer } from "../src/examples";

const VACUUM = 0.5; // variance of a quadrature of the vacuum in this simulator's units

describe("published circuits", () => {
  it("every reference has a citation, a DOI and a stated result, and its example loads and runs", async () => {
    const cited = examples.filter((e) => e.reference);
    expect(cited.map((e) => e.id)).toEqual(["epr", "teleport", "gbs", "clements", "caves", "su11", "x8"]);
    for (const e of cited) {
      expect(e.reference!.doi).toMatch(/^10\.\d{4}\/\S+$/);
      expect(e.reference!.citation).toMatch(/\(\d{4}\)$/);
      expect(e.reference!.result.length).toBeGreaterThan(20);
      const doc = await e.load();
      expect(doc.name).toBe(e.name);
      // what the app checks before it runs a circuit
      expect(validate(doc).filter((i) => i.severity === "error")).toEqual([]);
      expect(Number.isFinite(run(doc).meanPhotonNumber)).toBe(true);
    }
  });

  it("Gaussian boson sampling: the chance of no click is 1/cosh(r) per lane, whatever the interferometer", () => {
    const expected = Math.pow(1 / Math.cosh(0.8), 4);
    const doc = gaussianBosonSampling();
    expect(run(doc).clicks!.noClickProbability).toBeCloseTo(expected, 10);
    for (const g of doc.gates) if (g.kind === "beam_splitter" || g.kind === "phase") g.a += 0.37;
    const moved = run(doc);
    expect(moved.clicks!.noClickProbability).toBeCloseTo(expected, 10);
    expect(moved.meanPhotonNumber).toBeCloseTo(4 * Math.sinh(0.8) ** 2, 10);
    expect(moved.clicks!.totalProbability).toBeCloseTo(1, 10);
  });

  it("universal interferometer: six lossless MZIs only redistribute the light", () => {
    const doc = universalInterferometer(), r = run(doc);
    expect(doc.components.filter((c) => c.kind === "mzi")).toHaveLength(6);
    expect(r.meanPhotonNumber).toBeCloseTo(2, 10);
    expect(r.perMode.every((m) => m.meanPhotons > 0.05)).toBe(true); // light reaches every lane
    doc.components.forEach((c, i) => { c.params.theta_rad = 0.3 + 0.4 * i; });
    expect(run(doc).meanPhotonNumber).toBeCloseTo(2, 10);
  });

  it("squeezed-light interferometer: the phase readout has exp(-2r) of the vacuum noise", () => {
    const doc = squeezedInterferometer(), m = run(doc).measurements[0];
    // the two arms differ by 0.1 rad: the dark port reads 3 sin(0.05)
    expect(Math.abs(m.mean[0])).toBeCloseTo(3 * Math.sin(0.05), 8);
    expect(m.cov[0] / VACUUM).toBeGreaterThan(Math.exp(-1.6));
    expect(m.cov[0] / VACUUM).toBeLessThan(Math.exp(-1.6) * 1.02); // the small arm phase mixes in a little of the other quadrature
    doc.gates.find((g) => g.kind === "source_squeezed")!.a = 0;
    expect(run(doc).measurements[0].cov[0]).toBeCloseTo(VACUUM, 10);
  });

  it("SU(1,1) interferometer: dark at phase 0, sinh(2r)^2 (1 - cos(phase)) / 2 photons per lane otherwise", () => {
    for (const phase of [0, 0.4, Math.PI / 2, Math.PI]) {
      const doc = su11Interferometer();
      doc.gates.find((g) => g.kind === "phase")!.a = phase;
      const r = run(doc), expected = (Math.sinh(1.6) ** 2 * (1 - Math.cos(phase))) / 2;
      for (const lane of r.perMode) expect(lane.meanPhotons).toBeCloseTo(expected, 9);
      if (phase === 0) expect(r.clicks!.noClickProbability).toBeCloseTo(1, 9);
    }
  });

  it("programmable chip: the signal half and the idler half carry the same number of photons", () => {
    const doc = nanophotonicChip(), r = run(doc), half = (from: number) => r.perMode.slice(from, from + 4).reduce((s, m) => s + m.meanPhotons, 0);
    expect(half(0)).toBeCloseTo(4 * Math.sinh(0.5) ** 2, 10);
    expect(half(4)).toBeCloseTo(half(0), 10);
    expect(r.clicks!.labels).toEqual(["s0", "s1", "s2", "s3", "i0", "i1", "i2", "i3"]);
    expect(r.clicks!.totalProbability).toBeCloseTo(1, 9);
  });
});
