// GDSII export. The binary file is checked three ways: the 8-byte real encoding against known
// values, the record structure with a small parser, and the whole file against what gdstk (an
// independent GDSII library) reads back from it (scripts/check-gds.py -> goldens/gds.json).
import { describe, expect, it } from "vitest";
import { emptyDoc, makeGate } from "../src/engine/circuit";
import { makeComponent } from "../src/engine/photonic";
import { gdsLayers, gdsName, gdsReal, layoutOf, layoutSummary, writeGDS } from "../src/engine/gds";
import { readFixture, writeFixture } from "./write-report.mjs";
import golden from "./goldens/gds.json";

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
    expect((golden.path_widths_um as Record<string, number[]>)["1/0"]).toEqual([1]);
    // the ring radius is the component's parameter (a 128-gon: mean vertex radius = R, to the 1 nm grid)
    expect(golden.ring_radius_um).toBeCloseTo(113, 2);
    expect(golden.labels).toEqual(layout.shapes.flatMap((s) => (s.kind === "text" ? [s.text] : [])).sort());
  });

  it("draws the model's dimensions to scale", () => {
    const doc = emptyDoc(2, 3);
    doc.components.push(makeComponent("directional_coupler", 0, 0, { params: { gap_um: 0.42, coupling_length_um: 77 } }));
    const layout = layoutOf(doc, { waveguideWidthUm: 1.2, ringGapUm: 0.3 });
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
