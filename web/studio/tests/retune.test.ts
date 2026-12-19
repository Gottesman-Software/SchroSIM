// Retuning the couplers to new process figures: every coupler gets back the split it was designed for.
import { describe, expect, it } from "vitest";
import { emptyDoc, validate } from "../src/engine/circuit";
import { dcTheta, makeComponent, value } from "../src/engine/photonic";
import { retuneCouplers, withRetune } from "../src/engine/retune";
import { pairSource } from "../src/examples";

function circuit() {
  const doc = emptyDoc(4, 6);
  doc.components = [
    makeComponent("directional_coupler", 0, 0, { label: "dc", params: { gap_um: 0.4, coupling_length_um: 7.5 } }),
    makeComponent("mzi", 2, 0, { label: "mzi", params: { dc1_gap_um: 0.3, dc1_length_um: 4, dc2_gap_um: 0.6, dc2_length_um: 30 } }),
    makeComponent("waveguide", 0, 1, { label: "wg" }),
  ];
  return doc;
}

describe("retuning couplers", () => {
  it("keeps every coupler's designed split when the coupling gets stronger", () => {
    const doc = circuit(), to = { ...doc.process, dc_kappa0_per_um: doc.process.dc_kappa0_per_um * 1.15 };
    const r = retuneCouplers(doc, doc.process, to);
    expect(r.map((x) => `${x.label} ${x.coupler}`)).toEqual(["dc coupler", "mzi coupler 1", "mzi coupler 2"]);
    for (const x of r) {
      expect(x.newLengthUm).toBeCloseTo(x.oldLengthUm / 1.15, 3);
      expect(x.splitRetuned).toBeCloseTo(x.designSplit, 5);
      expect(x.clamped).toBe(false);
      if (x.designSplit > 0.01) expect(Math.abs(x.splitUntuned - x.designSplit)).toBeGreaterThan(1e-3);
    }
  });

  it("allows for a different fall-off with the gap: each gap is scaled by its own factor", () => {
    const doc = circuit(), to = { ...doc.process, dc_g_decay_um: doc.process.dc_g_decay_um * 1.3 };
    const r = retuneCouplers(doc, doc.process, to);
    const factors = r.map((x) => x.newLengthUm / x.oldLengthUm);
    expect(new Set(factors.map((f) => f.toFixed(2))).size).toBe(3);
    for (const x of r) {
      expect(x.newLengthUm / x.oldLengthUm).toBeCloseTo(dcTheta(doc.process, x.gapUm, 1) / dcTheta(to, x.gapUm, 1), 3);
      expect(x.splitRetuned).toBeCloseTo(x.designSplit, 5);
    }
  });

  it("stops at the parameter's limit and says so", () => {
    const doc = circuit();
    doc.components[0].params.coupling_length_um = 900;
    const r = retuneCouplers(doc, doc.process, { ...doc.process, dc_kappa0_per_um: doc.process.dc_kappa0_per_um / 2 });
    expect(r[0]).toMatchObject({ newLengthUm: 1000, clamped: true });
  });

  it("gives one document with the new figures and lengths, leaving everything else alone", () => {
    const doc = circuit(), to = { ...doc.process, dc_kappa0_per_um: 0.12, propagation_loss_dB_per_cm: 0.9 };
    const r = retuneCouplers(doc, doc.process, to), next = withRetune(doc, to, r);
    expect(next.process).toEqual(to);
    expect(value(next.components[0], "coupling_length_um")).toBe(r[0].newLengthUm);
    expect(value(next.components[1], "dc2_length_um")).toBe(r[2].newLengthUm);
    expect(value(next.components[1], "dc1_gap_um")).toBe(0.3);
    expect(next.components[2]).toBe(doc.components[2]);
    expect(doc.process.dc_kappa0_per_um).not.toBe(0.12);
  });

  it("fixes the pair source's demultiplexer after a stronger measured coupling", () => {
    const doc = pairSource(), to = { ...doc.process, dc_kappa0_per_um: doc.process.dc_kappa0_per_um * 1.15 };
    const crosstalk = (d: typeof doc) => validate(d).filter((i) => i.code === "PHOTONIC_AMZI_CROSSTALK");
    expect(crosstalk(doc)).toHaveLength(0);
    expect(crosstalk({ ...doc, process: to })).toHaveLength(1);
    expect(crosstalk(withRetune(doc, to, retuneCouplers(doc, doc.process, to)))).toHaveLength(0);
  });
});
