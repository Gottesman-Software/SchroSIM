// GDSII export. The binary file is checked three ways: the 8-byte real encoding against known
// values, the record structure with a small parser, and the whole file against what gdstk (an
// independent GDSII library) reads back from it (scripts/check-gds.py -> goldens/gds.json).
import { describe, expect, it } from "vitest";
import { emptyDoc, makeGate } from "../src/engine/circuit";
import { makeComponent } from "../src/engine/photonic";
import { defaultGdsOptions, detourDepth, gdsLayers, gdsName, gdsReal, layoutOf, layoutProcesses, layoutSummary, sbendArc, sbendLength, sbendRadius, writeGDS } from "../src/engine/gds";
import { readFixture, writeFixture } from "./write-report.mjs";
import golden from "./goldens/gds.json";
import goldenCs from "./goldens/gds-cornerstone.json";
import goldenDrc from "./goldens/drc-cornerstone.json";
import { importNetlist } from "../src/engine/netlist";
import qpp8Netlist from "../public/examples/qpp8.netlist.json";

const DATE = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
const pairSource = () => {
  const doc = emptyDoc(2, 6);
  doc.name = "Heralded pair source";
  doc.components.push(
    makeComponent("ring_sfwm", 0, 0, { label: "ring" }),
    makeComponent("bragg_filter", 0, 1, { label: "bragg" }),
    makeComponent("amzi_demux", 0, 2, { label: "demux" }),
    makeComponent("snspd", 0, 3, { label: "signal" }),
    makeComponent("snspd", 1, 3, { label: "idler" }),
  );
  return doc;
};

/** Minimal GDSII record reader. */
function records(bytes: Uint8Array): { type: number; dataType: number; data: DataView }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = [];
  for (let at = 0; at < bytes.length;) {
    const len = view.getUint16(at);
    expect(len).toBeGreaterThanOrEqual(4);
    expect(len % 2).toBe(0);
    out.push({ type: bytes[at + 2], dataType: bytes[at + 3], data: new DataView(bytes.buffer, bytes.byteOffset + at + 4, len - 4) });
    at += len;
  }
  return out;
}
const realOf = (d: DataView, at = 0) => {
  let mantissa = 0;
  for (let i = 7; i >= 1; i--) mantissa = (mantissa + d.getUint8(at + i)) / 256;
  const b0 = d.getUint8(at);
  return (b0 & 0x80 ? -1 : 1) * mantissa * 16 ** ((b0 & 0x7f) - 64);
};

describe("GDSII export", () => {
  it("encodes 8-byte reals", () => {
    const hex = (v: number) => Array.from(gdsReal(v), (b) => b.toString(16).padStart(2, "0")).join("");
    expect(hex(0)).toBe("0000000000000000");
    expect(hex(1)).toBe("4110000000000000");
    expect(hex(-2)).toBe("c120000000000000");
    expect(hex(0.5)).toBe("4080000000000000");
    expect(hex(1e-3)).toBe("3e4189374bc6a7f0");   // the double nearest 0.001, exactly (base-16 exponent -2)
    for (const v of [1e-9, 0.001, 10, 1234.5678, -3.25e-7]) expect(realOf(new DataView(gdsReal(v).buffer))).toBeCloseTo(v, 14 - Math.ceil(Math.log10(Math.abs(v))));
  });

  it("writes a well-formed stream", () => {
    const layout = layoutOf(pairSource());
    const recs = records(writeGDS(layout, DATE));
    const types = recs.map((r) => r.type);
    expect(types.slice(0, 6)).toEqual([0x00, 0x01, 0x02, 0x03, 0x05, 0x06]);
    expect(types.slice(-2)).toEqual([0x07, 0x04]);
    expect(recs[0].data.getInt16(0)).toBe(600);
    expect(realOf(recs[3].data, 0)).toBeCloseTo(1e-3, 15);
    expect(realOf(recs[3].data, 8)).toBeCloseTo(1e-9, 21);
    const count = (t: number) => types.filter((x) => x === t).length;
    expect(count(0x08) + count(0x09) + count(0x0c)).toBe(layout.shapes.length);
    expect(count(0x11)).toBe(layout.shapes.length);
    // boundaries are closed and paths have at least two points
    recs.forEach((r, i) => {
      if (r.type !== 0x10) return;
      let k = i;
      while (![0x08, 0x09, 0x0c].includes(recs[k].type)) k--;
      const n = r.data.byteLength / 8;
      if (recs[k].type === 0x08) {
        expect(n).toBeGreaterThanOrEqual(4);
        expect(r.data.getInt32(0)).toBe(r.data.getInt32(8 * (n - 1)));
        expect(r.data.getInt32(4)).toBe(r.data.getInt32(8 * (n - 1) + 4));
      } else if (recs[k].type === 0x09) expect(n).toBeGreaterThanOrEqual(2);
    });
  });

  it("is read back correctly by gdstk", () => {
    const layout = layoutOf(pairSource());
    const bytes = writeGDS(layout, DATE);
    writeFixture("GDS_FIXTURE", "goldens/pair-source.gds", bytes);
    const fixture = readFixture("goldens/pair-source.gds");
    expect(fixture, "run GDS_FIXTURE=1 npm test, then scripts/check-gds.py").not.toBeNull();
    // the stored file is what the exporter writes today, so gdstk's reading of it applies
    expect(Array.from(bytes)).toEqual(Array.from(fixture!));

    expect(golden.cell).toBe(gdsName(layout.name));
    expect(golden.unit_m).toBeCloseTo(1e-6, 18);
    expect(golden.precision_m).toBeCloseTo(1e-9, 21);
    const summary = layoutSummary(layout);
    const seen = golden.layers as Record<string, { layer: number; datatype: number; paths: number; polygons: number; texts: number; pathLengthUm: number }>;
    expect(Object.keys(seen)).toHaveLength(Object.keys(summary).length);
    for (const row of Object.values(summary)) {
      const g = seen[`${row.layer}/${row.datatype}`];
      expect(g, `layer ${row.layer}/${row.datatype}`).toBeDefined();
      expect(g.paths).toBe(row.paths);
      expect(g.polygons).toBe(row.polygons);
      expect(g.texts).toBe(row.texts);
      expect(Math.abs(g.pathLengthUm - row.pathLengthUm)).toBeLessThan(0.05); // 1 nm grid snapping per vertex
    }
    // the die outline is the bounding box (text has no extent)
    layout.bbox.forEach((v, i) => expect(golden.bbox_um[i]).toBeCloseTo(v, 3));
    expect((golden.path_widths_um as Record<string, number[]>)["34/0"]).toEqual([1]);
    // the ring radius is the component's parameter (a 256-gon: mean vertex radius = R, to the 1 nm grid)
    expect(golden.ring_radius_um).toBeCloseTo(113, 2);
    expect(golden.labels).toEqual(layout.shapes.flatMap((s) => (s.kind === "text" ? [s.text] : [])).sort());
  });

  it("draws the model's dimensions to scale", () => {
    const doc = emptyDoc(2, 3);
    doc.components.push(makeComponent("directional_coupler", 0, 0, { params: { gap_um: 0.42, coupling_length_um: 77 } }));
    const layout = layoutOf(doc, { ...defaultGdsOptions(), waveguideWidthUm: 1.2 });
    const paths = layout.shapes.filter((s) => s.kind === "path" && s.layer === "waveguide") as { points: [number, number][]; width: number }[];
    expect(paths).toHaveLength(2);
    // in the coupling section the two centre lines are gap + width apart, over the coupling length
    const flat = (p: { points: [number, number][] }) => { const ys = p.points.map((q) => q[1]); const y = p === paths[0] ? Math.min(...ys) : Math.max(...ys); return p.points.filter((q) => Math.abs(q[1] - y) < 1e-9); };
    const a = flat(paths[0]), b = flat(paths[1]);
    expect(a[0][1] - b[0][1]).toBeCloseTo(0.42 + 1.2, 9);
    expect(a[a.length - 1][0] - a[0][0]).toBeCloseTo(77, 9);
    expect(paths.every((p) => p.width === 1.2)).toBe(true);
  });

  it("handles gates, empty circuits and names", () => {
    const doc = emptyDoc(2, 3);
    doc.gates.push(makeGate("squeeze", 0, 0));
    const layout = layoutOf(doc);
    expect(layout.notes.join(" ")).toContain("no physical layout");
    expect(layout.notes.join(" ")).toContain("no photonic components");
    expect(writeGDS(layout, DATE).length).toBeGreaterThan(100);
    expect(gdsName("Two sources into an MZI mesh")).toBe("TWO_SOURCES_INTO_AN_MZI_MESH");
    expect(gdsName("...")).toBe("TOP");
    expect(new Set(Object.values(gdsLayers).map((l) => `${l.layer}/${l.datatype}`)).size).toBe(Object.keys(gdsLayers).length);
  });

  it("reports the area of every component, inside the die", () => {
    const doc = pairSource(), layout = layoutOf(doc);
    expect(layout.footprints.map((f) => f.id).sort()).toEqual(doc.components.map((c) => c.id).sort());
    const [x0, y0, x1, y1] = layout.bbox;
    for (const f of layout.footprints) {
      expect(f.bbox[0]).toBeGreaterThanOrEqual(x0); expect(f.bbox[2]).toBeLessThanOrEqual(x1);
      expect(f.bbox[1]).toBeGreaterThanOrEqual(y0); expect(f.bbox[3]).toBeLessThanOrEqual(y1);
      expect(f.bbox[2]).toBeGreaterThan(f.bbox[0]); expect(f.bbox[3]).toBeGreaterThan(f.bbox[1]);
    }
    expect(layout.waveguideWidthUm).toBe(1);
  });

});

describe("layout conventions and checks", () => {
  const length = (pts: [number, number][]) => pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
  /** Smallest radius of curvature along a polyline, from three-point circles. */
  const minRadius = (pts: [number, number][]) => {
    let r = Infinity;
    for (let i = 1; i + 1 < pts.length; i++) {
      const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
      const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
      if (area2 > 1e-9) r = Math.min(r, (Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]) * Math.hypot(c[0] - a[0], c[1] - a[1])) / (2 * area2));
    }
    return r;
  };

  it("uses the gdsfactory generic layer numbers", () => {
    const at = (k: keyof typeof gdsLayers) => [gdsLayers[k].name, gdsLayers[k].layer, gdsLayers[k].datatype];
    expect(at("waveguide")).toEqual(["WGN", 34, 0]);
    expect(at("heater")).toEqual(["HEATER", 47, 0]);
    expect(at("via1")).toEqual(["VIA1", 44, 0]);
    expect(at("m2")).toEqual(["M2", 45, 0]);
    expect(at("via2")).toEqual(["VIA2", 43, 0]);
    expect(at("metal")).toEqual(["MTOP", 49, 0]);
    expect(at("padopen")).toEqual(["PADOPEN", 46, 0]);
    expect(at("label")).toEqual(["TEXT", 66, 0]);
    expect(at("floorplan")).toEqual(["FLOORPLAN", 64, 0]);
    expect(at("devrec")).toEqual(["DEVREC", 68, 0]);
    expect(at("port")).toEqual(["PORT", 1, 10]);
  });

  it("an S-bend of the computed length has exactly the minimum radius", () => {
    for (const [dy, R] of [[63, 100], [118.35, 100], [12, 250]]) {
      const L = sbendLength(dy, R);
      expect(sbendRadius(L, dy)).toBeCloseTo(R, 9);
      // the same from the curve itself
      const pts = Array.from({ length: 4001 }, (_, i) => [L * (i / 4000), dy * (1 - Math.cos(Math.PI * i / 4000)) / 2] as [number, number]);
      expect(minRadius(pts) / R).toBeCloseTo(1, 3);
    }
  });

  it("every waveguide in the example meets the minimum bend radius", () => {
    const layout = layoutOf(pairSource());
    const paths = layout.shapes.filter((s) => s.kind === "path" && s.layer === "waveguide") as { points: [number, number][] }[];
    // polylines: allow the sampling error of a 48-segment S-bend
    for (const p of paths) expect(minRadius(p.points)).toBeGreaterThan(100 * 0.97);
  });

  it("draws the AMZI arm imbalance as path length", () => {
    const doc = emptyDoc(2, 2);
    doc.components.push(makeComponent("amzi_demux", 0, 0, { params: { delta_length_um: 59.167 } }));
    const paths = layoutOf(doc).shapes.filter((s) => s.kind === "path" && s.layer === "waveguide") as { points: [number, number][] }[];
    // the straight upper arm and the lower arm span the same x range between the couplers
    const upper = paths.find((p) => p.points.length === 2 && p.points[0][1] === 0)!;
    const lower = paths.find((p) => p.points.length > 50 && Math.abs(p.points[0][0] - upper.points[0][0]) < 1e-9)!;
    expect(lower.points[lower.points.length - 1][0]).toBeCloseTo(upper.points[1][0], 9);
    expect(length(lower.points) - length(upper.points)).toBeCloseTo(59.167, 1);
    const h = detourDepth(59.167, 100), L = sbendLength(h, 100);
    expect(2 * (sbendArc(L, h) - L)).toBeCloseTo(59.167, 6);
  });

  it("brings every lane to the facets through edge couplers, with pins", () => {
    const layout = layoutOf(pairSource());
    // both lanes end in detectors: two inputs, no outputs
    expect(layout.ports.map((p) => p.name)).toEqual(["in0", "in1"]);
    expect(layout.ports.every((p) => p.at[0] === layout.bbox[0])).toBe(true);
    const open = emptyDoc(2, 2);
    open.components.push(makeComponent("directional_coupler", 0, 0));
    const l2 = layoutOf(open);
    expect(l2.ports.map((p) => p.name)).toEqual(["in0", "out0", "in1", "out1"]);
    expect(l2.ports.filter((p) => p.side === "out").every((p) => p.at[0] === l2.bbox[2])).toBe(true);
    // tapers: from the tip width at the facet to the waveguide width
    const tapers = l2.shapes.filter((s) => s.kind === "polygon" && s.layer === "waveguide") as { points: [number, number][] }[];
    expect(tapers).toHaveLength(4);
    for (const t of tapers) {
      const xs = t.points.map((p) => p[0]), atX = (x: number) => t.points.filter((p) => p[0] === x).map((p) => p[1]);
      const facet = [l2.bbox[0], l2.bbox[2]].find((x) => xs.includes(x))!;
      const inner = xs.find((x) => x !== facet)!;
      expect(Math.abs(atX(facet)[0] - atX(facet)[1])).toBeCloseTo(0.2, 9);
      expect(Math.abs(atX(inner)[0] - atX(inner)[1])).toBeCloseTo(1, 9);
    }
    expect(l2.shapes.filter((s) => s.layer === "port")).toHaveLength(4);
  });

  it("draws the Bragg grating as corrugated side walls over its length", () => {
    const doc = emptyDoc(1, 2);
    doc.components.push(makeComponent("bragg_filter", 0, 0, { span: 1, params: { length_um: 550 } }));
    const teeth = layoutOf(doc).shapes.filter((s) => s.kind === "polygon" && s.layer === "waveguide" && s.points.length > 4) as { points: [number, number][] }[];
    const xs = teeth.flatMap((t) => t.points.map((p) => p[0]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(550, 6);
    for (const t of teeth) {
      expect(t.points.length).toBeLessThan(199); // the classic GDSII vertex limit
      const widths = new Set(t.points.map((p) => Math.abs(p[1]).toFixed(3)));
      expect([...widths].sort()).toEqual(["0.450", "0.550"]); // 1 um wide, 0.1 um corrugation
    }
    expect(teeth).toHaveLength(Math.ceil(1100 / 20));
  });

  it("passes its own checks on the example and reports a violation", () => {
    const good = layoutOf(pairSource());
    expect(good.checks.length).toBeGreaterThanOrEqual(5);
    expect(good.checks.filter((c) => !c.ok)).toEqual([]);
    const doc = emptyDoc(2, 2);
    doc.components.push(makeComponent("directional_coupler", 0, 0, { params: { gap_um: 0.1 } }));
    const bad = layoutOf(doc);
    expect(bad.checks.find((c) => c.name === "Smallest gap")).toMatchObject({ ok: false, value: 0.1, limit: 0.2 });
    expect(bad.notes.join(" ")).toContain("smallest gap");
    const small = layoutOf((() => { const d = emptyDoc(2, 2); d.components.push(makeComponent("ring_sfwm", 0, 0, { params: { radius_um: 40 } })); return d; })());
    expect(small.checks.find((c) => c.name === "Smallest bend radius")).toMatchObject({ ok: false, value: 40 });
  });

  it("gives every pad an opening and a via stack, and the detector a hairpin along the waveguide", () => {
    const layout = layoutOf(pairSource());
    const count = (layer: string, kind = "polygon") => layout.shapes.filter((s) => s.layer === layer && s.kind === kind).length;
    // one heater (2 pads) and two detectors (2 pads each)
    expect(count("metal")).toBe(6);
    for (const l of ["padopen", "via1", "m2", "via2"]) expect(count(l)).toBe(6);
    const wires = layout.shapes.filter((s) => s.layer === "detector" && s.kind === "path") as { points: [number, number][]; width: number }[];
    expect(wires).toHaveLength(2);
    for (const wire of wires) {
      expect(wire.width).toBe(0.1);
      // out along +x and back, 0.4 um apart, inside the 1 um waveguide
      expect(wire.points[1][0] - wire.points[0][0]).toBe(40);
      expect(wire.points[1][1] - wire.points[2][1]).toBeCloseTo(0.4, 9);
      expect(wire.points[3][0]).toBe(wire.points[0][0]);
    }
  });
});

describe("records KLayout is strict about", () => {
  it("writes the text flag words as bit arrays, and every record with its standard data type", () => {
    // GDSII data types: 0 none, 1 bit array, 2 int16, 3 int32, 5 real8, 6 string. gdstk accepts
    // PRESENTATION and STRANS as integers; KLayout refuses the file ("XY record expected").
    const standard: Record<number, number> = { 0x00: 2, 0x01: 2, 0x02: 6, 0x03: 5, 0x04: 0, 0x05: 2, 0x06: 6, 0x07: 0, 0x08: 0, 0x09: 0, 0x0c: 0, 0x0d: 2, 0x0e: 2, 0x0f: 3, 0x10: 3, 0x11: 0, 0x16: 2, 0x17: 1, 0x19: 6, 0x1a: 1, 0x1b: 5, 0x21: 2 };
    const recs = records(writeGDS(layoutOf(pairSource()), DATE));
    expect(recs.some((r) => r.type === 0x17)).toBe(true);
    expect(recs.some((r) => r.type === 0x1a)).toBe(true);
    for (const r of recs) expect(r.dataType, `record 0x${r.type.toString(16)}`).toBe(standard[r.type]);
  });

  it("passes the foundry's pre-DRC rules as recorded by scripts/check-drc-cornerstone.py", () => {
    // the recorded run is of the stored fixture, which the gdstk test pins to today's export
    expect(goldenDrc.reference).toMatch(/^klayout /);
    expect(goldenDrc.fixture).toBe("pair-source-cornerstone.gds");
    expect(Object.keys(goldenDrc.rules)).toHaveLength(16);
    for (const [rule, count] of Object.entries(goldenDrc.rules)) expect(count, rule).toBe(0);
    // the same rules do flag a layout that breaks them
    expect(goldenDrc.self_test.gap_200nm_flagged).toBe(true);
  });
});

describe("CORNERSTONE SiN 300 nm target", () => {
  const CS = "cornerstone_sin300" as const;
  const polys = (l: ReturnType<typeof layoutOf>, layer: string) => l.shapes.filter((s) => s.kind === "polygon" && s.layer === layer) as { points: [number, number][] }[];

  it("uses the foundry's layer numbers and nothing else", () => {
    const layers = layoutProcesses[CS].layers;
    const at = (k: keyof typeof layers) => [layers[k]!.name, layers[k]!.layer, layers[k]!.datatype];
    expect(at("waveguide")).toEqual(["NITRIDE", 203, 0]);
    expect(at("etch")).toEqual(["NITRIDE_ETCH", 204, 0]);
    expect(at("heater")).toEqual(["HEATER", 39, 0]);
    expect(at("metal")).toEqual(["PAD", 41, 0]);
    expect(at("floorplan")).toEqual(["FLOORPLAN", 99, 0]);
    expect(at("label")).toEqual(["LBL", 100, 0]);
    const doc = pairSource();
    doc.components.push(makeComponent("phase_shifter", 0, 4, { label: "ps" }));
    const layout = layoutOf(doc, null, CS);
    expect(layout.process).toBe(CS);
    // no via stack, pad opening, pins, device outlines or nanowire in this process
    expect(new Set(layout.shapes.map((s) => s.layer))).toEqual(new Set(["waveguide", "etch", "heater", "metal", "label", "floorplan"]));
    expect(Object.keys(layoutSummary(layout)).sort()).toEqual(["FLOORPLAN", "HEATER", "LBL", "NITRIDE", "NITRIDE_ETCH", "PAD"]);
  });

  it("uses the kit's waveguide and the guide's minimum sizes", () => {
    const o = defaultGdsOptions(CS);
    expect([o.waveguideWidthUm, o.minBendRadiusUm, o.minGapUm, o.minWidthUm]).toEqual([1.2, 30, 0.25, 0.25]);
    const layout = layoutOf(pairSource(), null, CS);
    expect(layout.waveguideWidthUm).toBe(1.2);
    for (const s of layout.shapes) if (s.kind === "path" && s.layer === "waveguide") expect(s.width).toBe(1.2);
  });

  it("brings light in and out through grating couplers", () => {
    const layout = layoutOf(pairSource(), null, CS);
    // two inputs and two detector lanes: four couplers of 22 trenches, 0.66 um wide and 11 um long, at a 1.32 um period
    const trenches = polys(layout, "etch");
    expect(trenches).toHaveLength(4 * 22);
    const xs = trenches.slice(0, 22).map((t) => Math.min(...t.points.map((p) => p[0]))).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeCloseTo(1.32, 9);
    for (const t of trenches) {
      const x = t.points.map((p) => p[0]), y = t.points.map((p) => p[1]);
      expect(Math.max(...x) - Math.min(...x)).toBeCloseTo(0.66, 9);
      expect(Math.max(...y) - Math.min(...y)).toBeCloseTo(11, 9);
    }
    expect(layout.ports.map((p) => p.name).sort()).toEqual(["det0", "det1", "in0", "in1"]);
    // every trench lies inside a nitride slab
    const slabs = polys(layout, "waveguide").filter((s) => s.points.length === 4).map((s) => [Math.min(...s.points.map((p) => p[0])), Math.min(...s.points.map((p) => p[1])), Math.max(...s.points.map((p) => p[0])), Math.max(...s.points.map((p) => p[1]))]);
    for (const t of trenches) {
      const [tx0, ty0, tx1, ty1] = [Math.min(...t.points.map((p) => p[0])), Math.min(...t.points.map((p) => p[1])), Math.max(...t.points.map((p) => p[0])), Math.max(...t.points.map((p) => p[1]))];
      expect(slabs.some(([x0, y0, x1, y1]) => tx0 >= x0 - 1e-9 && tx1 <= x1 + 1e-9 && ty0 >= y0 - 1e-9 && ty1 <= y1 + 1e-9)).toBe(true);
    }
    expect(layout.notes.join(" ")).toMatch(/detector is off the chip/);
  });

  it("puts the pads straight on the heater leads, at least 2 um over them", () => {
    const doc = emptyDoc(2, 2);
    doc.components.push(makeComponent("phase_shifter", 0, 0, { label: "ps" }));
    const layout = layoutOf(doc, null, CS);
    const pads = polys(layout, "metal"), leads = polys(layout, "heater");
    expect(pads).toHaveLength(2);
    expect(leads).toHaveLength(2);
    const box = (s: { points: [number, number][] }) => [Math.min(...s.points.map((p) => p[0])), Math.min(...s.points.map((p) => p[1])), Math.max(...s.points.map((p) => p[0])), Math.max(...s.points.map((p) => p[1]))];
    for (const lead of leads) {
      const [lx0, ly0, lx1, ly1] = box(lead);
      const over = pads.map(box).map(([x0, y0, x1, y1]) => Math.min(Math.min(lx1, x1) - Math.max(lx0, x0), Math.min(ly1, y1) - Math.max(ly0, y0)));
      expect(Math.max(...over)).toBeGreaterThanOrEqual(2);
    }
  });

  it("passes its checks for the pair source and reports what breaks the rules", () => {
    const good = layoutOf(pairSource(), null, CS);
    expect(good.checks.filter((c) => !c.ok)).toEqual([]);
    expect(good.checks.map((c) => c.name)).toEqual(expect.arrayContaining(["Smallest bend radius", "Smallest gap", "Smallest feature width", "Layout long side", "Layout short side"]));
    // a 0.2 um coupler gap is under the 250 nm rule
    const doc = emptyDoc(2, 2);
    doc.components.push(makeComponent("directional_coupler", 0, 0, { params: { gap_um: 0.2 } }));
    const bad = layoutOf(doc, null, CS);
    expect(bad.checks.find((c) => c.name === "Smallest gap")!.ok).toBe(false);
    expect(layoutOf(doc).checks.find((c) => c.name === "Smallest gap")!.ok).toBe(true);
    // a 6 um heater puts its two leads (and pads) 6 um apart, under the 10 um rules
    const short = emptyDoc(2, 2);
    short.components.push(makeComponent("phase_shifter", 0, 0, { params: { length_um: 6 } }));
    const shortChecks = layoutOf(short, null, CS).checks;
    expect(shortChecks.find((c) => c.name === "Smallest gap between heater leads")!.ok).toBe(false);
    expect(shortChecks.find((c) => c.name === "Smallest gap between pads")!.ok).toBe(false);
    // a 20 um ring is under the 30 um bend radius
    const ring = emptyDoc(2, 2);
    ring.components.push(makeComponent("ring_sfwm", 0, 0, { params: { radius_um: 20 } }));
    expect(layoutOf(ring, null, CS).checks.find((c) => c.name === "Smallest bend radius")!.ok).toBe(false);
  });

  it("draws the design area as the outline when the layout fits, and says so when it does not", () => {
    const small = layoutOf(pairSource(), null, CS);
    const outline = polys(small, "floorplan")[0].points;
    expect(Math.max(...outline.map((p) => p[0])) - Math.min(...outline.map((p) => p[0]))).toBeCloseTo(15450, 6);
    expect(Math.max(...outline.map((p) => p[1])) - Math.min(...outline.map((p) => p[1]))).toBeCloseTo(11470, 6);
    const imported = importNetlist(qpp8Netlist as Record<string, unknown>);
    const qpp = emptyDoc(imported.modeCount, Math.max(...imported.components.map((c) => c.slot)) + 1);
    qpp.components.push(...imported.components);
    // QPP-8 is 18.9 mm long in one row: it is folded, and then fits
    const big = layoutOf(qpp, null, CS);
    expect(big.rows).toBe(3);
    expect(big.checks.filter((c) => !c.ok)).toEqual([]);
    expect(big.bbox[2] - big.bbox[0]).toBeLessThanOrEqual(15450);
    expect(big.bbox[3] - big.bbox[1]).toBeLessThanOrEqual(11470);
    // a circuit too long for any folding still fails, with an upper-limit message
    const huge = emptyDoc(2, 1);
    huge.components.push(makeComponent("bragg_filter", 0, 0, { params: { length_um: 20000 } }));
    const failed = layoutOf(huge, null, CS), long = failed.checks.find((c) => c.name === "Layout long side")!;
    expect(failed.rows).toBe(1);
    expect(long.ok).toBe(false);
    expect(long.max).toBe(true);
    expect(failed.notes.join(" ")).toMatch(/layout long side is .* above 15.45 mm/);
  });

  it("folds without changing a row, and keeps every lane the same length", () => {
    const imported = importNetlist(qpp8Netlist as Record<string, unknown>);
    const qpp = emptyDoc(imported.modeCount, Math.max(...imported.components.map((c) => c.slot)) + 1);
    qpp.components.push(...imported.components);
    const folded = layoutOf(qpp, null, CS), flat = layoutOf(qpp, null, "generic");
    expect(flat.rows).toBe(1); // the generic target has no design area and is never folded
    // two turns; a lane that goes through both is inner once and outer once
    const byLane = new Map<number, number[]>();
    for (const t of folded.turns) byLane.set(t.lane, [...(byLane.get(t.lane) ?? []), t.radiusUm]);
    const through = [...byLane.values()].filter((r) => r.length === 2);
    expect(through.length).toBeGreaterThan(1);
    const sums = through.map((r) => r[0] + r[1]);
    for (const v of sums) expect(v).toBeCloseTo(sums[0], 6);
    expect(Math.min(...folded.turns.map((t) => t.radiusUm))).toBeGreaterThanOrEqual(30);
    // the turns are half circles of the stated radius, drawn as waveguide
    const arcs = folded.shapes.filter((s) => s.kind === "path" && s.layer === "waveguide" && s.points.length === 123) as { points: [number, number][] }[];
    expect(arcs).toHaveLength(folded.turns.length);
    arcs.forEach((arc, i) => {
      // a 2 um straight stub at each end overlaps the row's waveguide (no sliver at the joint), then the half circle
      const half = arc.points.slice(1, 122);
      for (const [a, b2] of [[arc.points[0], arc.points[1]], [arc.points[122], arc.points[121]]]) {
        expect(a[1]).toBeCloseTo(b2[1], 9);
        expect(Math.abs(a[0] - b2[0])).toBeCloseTo(2, 9);
      }
      const len = half.slice(1).reduce((acc, q, k) => acc + Math.hypot(q[0] - half[k][0], q[1] - half[k][1]), 0);
      expect(len / (Math.PI * folded.turns[i].radiusUm)).toBeCloseTo(1, 4);
      // start and end are one above the other: a 180 degree turn
      expect(half[120][0]).toBeCloseTo(half[0][0], 6);
    });
    // folding moves shapes rigidly: same shapes besides the turns, same sizes
    const unfolded = layoutOf(qpp, { ...defaultGdsOptions(CS) }, CS).shapes.length - folded.turns.length;
    const count = (l: typeof folded, layer: string) => l.shapes.filter((s) => s.layer === layer).length;
    expect(count(folded, "metal")).toBeGreaterThan(0);
    expect(unfolded).toBeGreaterThan(0);
    const size = (pts: [number, number][]) => [Math.max(...pts.map((q) => q[0])) - Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1])) - Math.min(...pts.map((q) => q[1]))];
    for (const sh of folded.shapes) if (sh.kind === "polygon" && sh.layer === "metal") { const [a, b2] = size(sh.points); expect(a).toBeCloseTo(100, 6); expect(b2).toBeCloseTo(100, 6); }
    // every footprint lies inside the die
    for (const f of folded.footprints) {
      expect(f.bbox[0]).toBeGreaterThanOrEqual(folded.bbox[0]);
      expect(f.bbox[2]).toBeLessThanOrEqual(folded.bbox[2]);
      expect(f.bbox[1]).toBeGreaterThanOrEqual(folded.bbox[1]);
      expect(f.bbox[3]).toBeLessThanOrEqual(folded.bbox[3]);
    }
  });

  it("is read back correctly by gdstk", () => {
    const layout = layoutOf(pairSource(), null, CS);
    const bytes = writeGDS(layout, DATE);
    writeFixture("GDS_FIXTURE", "goldens/pair-source-cornerstone.gds", bytes);
    const fixture = readFixture("goldens/pair-source-cornerstone.gds");
    expect(fixture, "run GDS_FIXTURE=1 npm test, then scripts/check-gds.py").not.toBeNull();
    expect(Array.from(bytes)).toEqual(Array.from(fixture!));
    const summary = layoutSummary(layout);
    const seen = goldenCs.layers as Record<string, { layer: number; datatype: number; paths: number; polygons: number; texts: number; pathLengthUm: number }>;
    expect(Object.keys(seen).sort()).toEqual(["100/0", "203/0", "204/0", "39/0", "41/0", "99/0"]);
    expect(Object.keys(seen)).toHaveLength(Object.keys(summary).length);
    for (const row of Object.values(summary)) {
      const g = seen[`${row.layer}/${row.datatype}`];
      expect(g.paths).toBe(row.paths);
      expect(g.polygons).toBe(row.polygons);
      expect(g.texts).toBe(row.texts);
      expect(Math.abs(g.pathLengthUm - row.pathLengthUm)).toBeLessThan(0.05);
    }
    expect((goldenCs.path_widths_um as Record<string, number[]>)["203/0"]).toEqual([1.2]);
    expect(goldenCs.ring_radius_um).toBeCloseTo(113, 2);
    // the outline is the 15.45 x 11.47 mm design area
    expect(goldenCs.bbox_um[2] - goldenCs.bbox_um[0]).toBeCloseTo(15450, 3);
    expect(goldenCs.bbox_um[3] - goldenCs.bbox_um[1]).toBeCloseTo(11470, 3);
  });
});
