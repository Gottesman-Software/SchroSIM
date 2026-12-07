// The relief model for a 3D printer: a valid binary STL made of closed solids.
import { describe, expect, it } from "vitest";
import { emptyDoc } from "../src/engine/circuit";
import { layoutOf } from "../src/engine/gds";
import { makeComponent } from "../src/engine/photonic";
import { layoutStl, stlSummary, triangulate } from "../src/engine/stl";
import { calibrationChip } from "../src/engine/testchip";

const pairSource = () => {
  const d = emptyDoc(2, 6);
  d.components.push(makeComponent("ring_sfwm", 0, 0), makeComponent("bragg_filter", 0, 1), makeComponent("amzi_demux", 0, 2), makeComponent("snspd", 0, 3), makeComponent("snspd", 1, 3));
  return d;
};
/** Every edge of a set of closed, consistently wound solids is used once in each direction. */
const openEdges = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer), n = view.getUint32(80, true), edges = new Map<string, number>();
  const key = (i: number) => [0, 4, 8].map((o) => view.getFloat32(i + o, true).toFixed(4)).join(",");
  for (let t = 0; t < n; t++) {
    const off = 84 + 50 * t + 12, v = [key(off), key(off + 12), key(off + 24)];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1);
      edges.set(`${b}>${a}`, (edges.get(`${b}>${a}`) ?? 0) - 1);
    }
  }
  return [...edges.values()].filter((c) => c !== 0).length;
};

describe("STL relief model", () => {
  it("triangulates convex and concave polygons to their area", () => {
    const area = (p: [number, number][]) => triangulate(p).reduce((s, [a, b, c]) => s + Math.abs((p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0])) / 2, 0);
    expect(area([[0, 0], [2, 0], [2, 1], [0, 1]])).toBeCloseTo(2, 12);
    expect(area([[0, 0], [0, 1], [2, 1], [2, 0]])).toBeCloseTo(2, 12); // clockwise
    expect(area([[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [0, 1]])).toBeCloseTo(5, 12); // an L
  });

  it("is a binary STL of closed solids with the chosen long side", () => {
    const layout = layoutOf(pairSource(), null, "cornerstone_sin300"), m = layoutStl(layout);
    expect(m.bytes.length).toBe(84 + 50 * m.triangles);
    expect(new DataView(m.bytes.buffer).getUint32(80, true)).toBe(m.triangles);
    expect(m.triangles).toBeGreaterThan(500);
    expect(Math.max(m.sizeMm[0], m.sizeMm[1])).toBeCloseTo(150, 9);
    expect(m.sizeMm[2]).toBeCloseTo(3 + 2 * 1.2, 9); // plate, and pads twice the relief
    expect(openEdges(m.bytes)).toBe(0);
    // a 1.2 um waveguide would be far too thin to print, so it is widened, and the summary says so
    expect(m.waveguideToScaleMm).toBeLessThan(0.1);
    expect(m.waveguideMm).toBe(0.8);
    expect(stlSummary(m)).toMatch(/Waveguides are drawn 0\.8 mm wide .* not to scale/);
  });

  it("follows the options, and handles the passive process and the calibration chip", () => {
    const small = layoutStl(layoutOf(pairSource(), null, "siepic_ebeam"), { longSideMm: 80, minFeatureMm: 0.5, baseMm: 2, reliefMm: 1 });
    expect(Math.max(small.sizeMm[0], small.sizeMm[1])).toBeCloseTo(80, 9);
    expect(small.sizeMm[2]).toBeCloseTo(3, 9); // no heaters or pads in this process
    expect(openEdges(small.bytes)).toBe(0);
    const chip = layoutStl(calibrationChip().layout);
    expect(openEdges(chip.bytes)).toBe(0);
    expect(chip.bytes.length).toBeLessThan(40e6);
  });
});
