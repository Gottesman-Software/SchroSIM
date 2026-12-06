// Parameter sweep: every point must equal an independent run, and simple circuits must follow
// their closed forms.
import { describe, expect, it } from "vitest";
import { emptyDoc, makeGate, run } from "../src/engine/circuit";
import { makeComponent, ringSqueezing } from "../src/engine/photonic";
import { extrema, parameterSweepCSV, sweepParameter, sweepTargets } from "../src/engine/paramsweep";
import { transferColumn } from "../src/engine/sweep";

const source = () => {
  const doc = emptyDoc(2, 6);
  doc.components.push(
    makeComponent("ring_sfwm", 0, 0, { label: "ring" }), makeComponent("bragg_filter", 0, 1, { label: "bragg" }), makeComponent("amzi_demux", 0, 2, { label: "demux" }),
    makeComponent("snspd", 0, 3, { label: "signal", params: { dark_count_rate_Hz: 0 } }), makeComponent("snspd", 1, 3, { label: "idler", params: { dark_count_rate_Hz: 0 } }),
  );
  return doc;
};
const target = (doc: ReturnType<typeof source>, group: string, label: string) => {
  const t = sweepTargets(doc).find((x) => x.group.startsWith(group) && x.label === label);
  expect(t, `${group} / ${label}`).toBeDefined();
  return t!;
};
const seriesOf = (r: ReturnType<typeof sweepParameter>, group: string, name: string) => r.groups.find((g) => g.id === group)!.series.find((s) => s.name === name)!.values as number[];

describe("parameter sweep", () => {
  it("lists component, gate and process parameters with their current values", () => {
    const doc = source();
    doc.gates.push(makeGate("phase", 0, 4, { a: 0.3 }));
    const ts = sweepTargets(doc);
    expect(new Set(ts.map((t) => t.id)).size).toBe(ts.length);
    expect(target(doc, "ring", "SFWM gain").value).toBe(2);
    expect(target(doc, "Phase Rotation", "θ (rotation, rad)").value).toBe(0.3);
    expect(target(doc, "Process", "Pump pulse duration").value).toBe(200);
    // applying a value changes only that parameter and leaves the original document alone
    const t = target(doc, "ring", "Escape efficiency");
    const changed = t.apply(doc, 0.5);
    expect(changed.components[0].params.escape_efficiency).toBe(0.5);
    expect(doc.components[0].params.escape_efficiency).toBe(0.75);
    expect(changed.components[1]).toBe(doc.components[1]);
  });

  it("every point equals a normal run with that value", () => {
    const doc = source();
    const t = target(doc, "Process", "Pump energy at fibre");
    const res = sweepParameter(doc, t, { from: 0.05, to: 0.6, points: 5 });
    res.values.forEach((v, i) => {
      const r = run(t.apply(doc, v));
      expect(seriesOf(res, "photons", "signal")[i]).toBe(r.pnr!.detectors[0].mean);
      expect(seriesOf(res, "clicks", "Coincidence")[i]).toBeCloseTo(r.clicks!.topPatterns.find((p) => p.bits === "11")!.probability, 14);
      expect(seriesOf(res, "g2", "idler")[i]).toBe(r.pnr!.detectors[1].g2);
    });
    expect(res.invalid).toBe(0);
  });

  it("pump sweep of a pair source follows the thermal-state formulas", () => {
    // One arm of a two-mode squeezed state is thermal with n = sinh^2 r; behind a transmission eta,
    // P(click) = 1 - 1 / (1 + eta n), and the heralding efficiency is the signal arm's transmission.
    const doc = source();
    const t = target(doc, "Process", "Pump energy at fibre");
    const res = sweepParameter(doc, t, { from: 0.02, to: 0.5, points: 9 });
    const eta = [0, 1].map((m) => { const [re, im] = transferColumn(doc, m, { detuningGHz: 0, shiftNm: 0 })[m]; return re * re + im * im; });
    res.values.forEach((v, i) => {
      const d = t.apply(doc, v), n = Math.sinh(ringSqueezing(d.components[0], d.process)) ** 2;
      expect(seriesOf(res, "photons", "signal")[i]).toBeCloseTo(eta[0] * n, 12);
      expect(seriesOf(res, "clicks", "signal")[i]).toBeCloseTo(1 - 1 / (1 + eta[0] * n), 12);
      expect(seriesOf(res, "clicks", "idler")[i]).toBeCloseTo(1 - 1 / (1 + eta[1] * n), 12);
      expect(seriesOf(res, "g2", "signal")[i]).toBeCloseTo(2, 10);
    });
    // at low gain a herald click means one pair, so the signal detector fires with probability eta_signal
    expect(seriesOf(res, "heralded", "Heralding efficiency")[0]).toBeCloseTo(eta[0], 2);
    // more pump: more multi-pair events, so the heralded g2 rises monotonically
    const g2 = res.groups.find((g) => g.id === "heralded-g2")!.series[0].values as number[];
    for (let i = 1; i < g2.length; i++) expect(g2[i]).toBeGreaterThan(g2[i - 1]);
  });

  it("MZI phase sweep is a sinusoid that conserves photons", () => {
    const doc = emptyDoc(2, 4);
    doc.process.lossless = true;
    doc.gates.push(makeGate("source_coherent", 0, 0, { a: 1.2, b: 0 }));
    doc.components.push(
      makeComponent("mzi", 0, 1, { label: "mzi" }),
      makeComponent("snspd", 0, 2, { label: "d0", params: { efficiency: 1, dark_count_rate_Hz: 0 } }), makeComponent("snspd", 1, 2, { label: "d1", params: { efficiency: 1, dark_count_rate_Hz: 0 } }),
    );
    const res = sweepParameter(doc, target(doc, "mzi", "Internal phase theta"), { from: 0, to: 2 * Math.PI, points: 9 });
    const a = seriesOf(res, "photons", "d0"), b = seriesOf(res, "photons", "d1"), total = 1.2 ** 2 / 2;
    a.forEach((v, i) => expect(v + b[i]).toBeCloseTo(total, 12));
    // n(theta) = A + B cos(theta + phase): opposite phases average to A, and the period is 2 pi
    for (let i = 0; i < 4; i++) expect(a[i] + a[i + 4]).toBeCloseTo(a[1] + a[5], 12);
    expect(a[8]).toBeCloseTo(a[0], 12);
    const ex = extrema(res.values, res.groups.find((g) => g.id === "photons")!.series[0])!;
    expect(ex.max.y).toBeGreaterThan(ex.min.y);
    expect(res.values).toContain(ex.max.x);
  });

  it("skips values that do not validate and writes CSV", () => {
    const doc = source();
    doc.process.max_squeezing_r = 1.5;
    const t = target(doc, "Process", "Pump energy at fibre");
    const res = sweepParameter(doc, t, { from: 0.1, to: 2, points: 5 }); // r = 2 x pump: the last points exceed the limit
    expect(res.invalid).toBeGreaterThan(0);
    expect(seriesOf(res, "photons", "signal")[4]).toBeNull();
    expect(seriesOf(res, "photons", "signal")[0]).toBeGreaterThan(0);
    const lines = parameterSweepCSV(res).trim().split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain("Pump energy at fibre [nJ]");
    expect(lines[5].endsWith(",")).toBe(true);
  });

  it("sweeps the pump pulse through the spectral model", () => {
    const doc = source();
    doc.process.spectral_modes = true;
    const res = sweepParameter(doc, target(doc, "Process", "Pump pulse duration"), { from: 50, to: 2000, points: 4 });
    const purity = seriesOf(res, "purity", "Spectral purity");
    for (let i = 1; i < purity.length; i++) expect(purity[i]).toBeLessThan(purity[i - 1]);
    // a less pure source has a lower unheralded g2
    const g2 = seriesOf(res, "g2", "signal");
    expect(g2[3]).toBeLessThan(g2[0]);
  });
});
