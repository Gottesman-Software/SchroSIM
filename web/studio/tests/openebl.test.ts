// The SiEPIC openEBL target (220 nm silicon, passive): layers, area, rules, and what is left to the kit.
import { describe, expect, it } from "vitest";
import { emptyDoc } from "../src/engine/circuit";
import { foundryRules, hasFoundryRules } from "../src/engine/drc";
import { layoutOf, layoutProcesses, layoutSummary } from "../src/engine/gds";
import { makeComponent } from "../src/engine/photonic";

const one = (kind: Parameters<typeof makeComponent>[0], params: Record<string, number> = {}) => {
  const d = emptyDoc(2, 2);
  d.components.push(makeComponent(kind, 0, 0, { params }));
  return d;
};
const count = (layout: ReturnType<typeof layoutOf>, rule: RegExp) => foundryRules(layout)!.rules.find((r) => rule.test(r.name))!.count;

describe("SiEPIC openEBL target", () => {
  it("writes only the run's layers: Si 1/0, Text 10/0, FloorPlan 99/0", () => {
    const layout = layoutOf(one("mzi"), null, "siepic_ebeam");
    const layers = Object.values(layoutSummary(layout)).map((l) => `${l.layer}/${l.datatype}`);
    expect(layers.sort()).toEqual(["1/0", "10/0", "99/0"]);
    // a passive run: no heater and no pad is drawn, and no pad check is made
    expect(layout.shapes.some((s) => s.layer === "heater" || s.layer === "metal")).toBe(false);
    expect(layout.checks.some((c) => /pad|heater/i.test(c.name))).toBe(false);
    expect(layout.notes.join(" ")).toMatch(/passive: it has no heater/);
  });

  it("a coupler and a small ring fit the 605 x 410 um area and pass the silicon rules", () => {
    expect(hasFoundryRules("siepic_ebeam")).toBe(true);
    expect(layoutProcesses.siepic_ebeam.designAreaUm).toEqual([605, 410]);
    for (const doc of [one("directional_coupler"), one("ring_sfwm", { radius_um: 20 })]) {
      const layout = layoutOf(doc, null, "siepic_ebeam"), report = foundryRules(layout)!;
      expect(layout.checks.filter((c) => !c.ok)).toEqual([]);
      expect(report.rules.map((r) => r.name)).toEqual(["grid (1 nm)", "design area (99/0 is 605 x 410 um)", "1 width < 69 nm", "1 gap < 69 nm"]);
      expect(report.violations).toBe(0);
      expect(layout.waveguideWidthUm).toBe(0.5);
    }
  });

  it("flags a 50 nm coupler gap and a layout that is too large", () => {
    const narrow = layoutOf(one("directional_coupler", { gap_um: 0.05 }), null, "siepic_ebeam");
    expect(count(narrow, /gap < 69 nm/)).toBeGreaterThan(0);
    expect(narrow.checks.find((c) => c.name === "Smallest gap")!.ok).toBe(false);
    // the default interferometer has nitride-sized couplers and heater sections: about 1 mm long
    const long = layoutOf(one("mzi"), null, "siepic_ebeam");
    expect(long.checks.find((c) => c.name === "Layout long side")!.ok).toBe(false);
    expect(count(long, /design area/)).toBe(1);
  });

  it("draws no grating: each lane ends in a stub that names the kit's cell", () => {
    const layout = layoutOf(one("directional_coupler"), null, "siepic_ebeam");
    const labels = layout.shapes.filter((s) => s.kind === "text" && s.text === "GC_TE_1550_8degOxide_BB");
    expect(labels).toHaveLength(4); // two lanes, in and out
    expect(layout.notes[0]).toMatch(/No grating is drawn.*127 µm pitch.*opt_in/);
  });

  it("paths that meet overlap by 100 nm, so no wedge is left between them", () => {
    const layout = layoutOf(one("directional_coupler"), null, "siepic_ebeam");
    const paths = layout.shapes.filter((s) => s.kind === "path");
    const ends = paths.flatMap((p) => (p.kind === "path" ? [p.points[0][0], p.points[p.points.length - 1][0]] : []));
    // the lane starts 100 nm before the stub's start, and the coupler paths reach 100 nm into their neighbours
    expect(Math.min(...ends)).toBeCloseTo(-10.1, 6);
    expect(ends.filter((x) => Math.abs(x - 0.1) < 1e-6 || Math.abs(x + 0.1) < 1e-6).length).toBeGreaterThan(0);
  });
});
