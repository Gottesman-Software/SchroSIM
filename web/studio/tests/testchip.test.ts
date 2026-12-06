// The calibration chip: what it carries, that its numbers are the geometry's, and that the stored
// file passes the foundry's pre-DRC rules (recorded by scripts/check-drc-cornerstone.py).
import { describe, expect, it } from "vitest";
import { defaultGdsOptions, layoutProcesses, writeGDS } from "../src/engine/gds";
import { calibrationChip, structuresCsv } from "../src/engine/testchip";
import { readFixture, writeFixture } from "./write-report.mjs";
import goldenDrc from "./goldens/drc-cornerstone.json";

const DATE = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
const chip = calibrationChip();
const of = (kind: string) => chip.structures.filter((s) => s.kind === kind);

describe("calibration chip (CORNERSTONE SiN 300 nm)", () => {
  it("carries the structures a first run needs, numbered in order", () => {
    expect(chip.structures.map((s) => s.number)).toEqual(Array.from({ length: 19 }, (_, i) => i + 1));
    expect(Object.fromEntries(["loopback", "cutback", "bends", "coupler", "ring", "mzi"].map((k) => [k, of(k).length])))
      .toEqual({ loopback: 2, cutback: 4, bends: 1, coupler: 7, ring: 4, mzi: 1 });
    expect(chip.layout.process).toBe("cornerstone_sin300");
  });

  it("cut-backs differ only in straight length, so the slope of loss against length is the propagation loss", () => {
    const cut = of("cutback");
    expect(new Set(cut.map((s) => s.halfTurns)).size).toBe(1);
    expect(new Set(cut.map((s) => s.params.radius_um)).size).toBe(1);
    // 12 straight runs each (11 in the serpentine and the way back): the length difference is exactly 12 times the difference in straight length
    for (let i = 1; i < cut.length; i++) {
      expect(cut[i].lengthUm - cut[0].lengthUm).toBeCloseTo(12 * (cut[i].params.straight_um - cut[0].params.straight_um), 6);
    }
    // enough range to see the foundry's 0.6 dB/cm: more than 3 dB between the shortest and the longest
    expect(((cut[3].lengthUm - cut[0].lengthUm) / 1e4) * 0.6).toBeGreaterThan(3);
  });

  it("the bend structure has many more bends than the cut-backs, at the minimum radius", () => {
    const [bends] = of("bends");
    expect(bends.params.radius_um).toBe(defaultGdsOptions("cornerstone_sin300").minBendRadiusUm);
    expect(bends.halfTurns).toBeGreaterThan(3 * of("cutback")[0].halfTurns);
  });

  it("reported path lengths are those of the drawn waveguides", () => {
    // a loop-back is two 200 um straights and a half circle that spans one fibre pitch
    expect(of("loopback")[0].lengthUm).toBeCloseTo(400 + Math.PI * 63.5, 6);
    // the drawn polyline of a turn is shorter than the arc by less than a part in ten thousand
    const paths = chip.layout.shapes.filter((s) => s.kind === "path" && s.layer === "waveguide");
    const drawn = paths.reduce((sum, p) => sum + (p.kind === "path" ? p.points.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - p.points[i][0], q[1] - p.points[i][1]), 0) : 0), 0);
    const rings = of("ring").reduce((a, s) => a + 2 * Math.PI * s.params.radius_um, 0);
    const coupled = [...of("coupler"), ...of("mzi")].length; // each has a second waveguide that is not the reported path
    expect(coupled).toBe(8);
    const reported = chip.structures.reduce((a, s) => a + s.lengthUm, 0) + rings;
    expect(drawn).toBeGreaterThan(reported); // the second waveguides add to it
    expect(drawn - reported).toBeLessThan(coupled * 3500);
  });

  it("sweeps the coupler in length and in gap, and the ring in gap", () => {
    const c = of("coupler");
    expect(c.filter((s) => s.params.gap_um === 0.3).map((s) => s.params.coupling_length_um)).toEqual([0, 15, 30, 60, 120]);
    expect(c.filter((s) => s.params.coupling_length_um === 30).map((s) => s.params.gap_um).sort()).toEqual([0.25, 0.3, 0.4]);
    expect(of("ring").map((s) => s.params.gap_um)).toEqual([0.3, 0.4, 0.5, 0.6]);
    for (const s of [...c, ...of("mzi")]) expect(Object.values(s.channels).sort()).toEqual(["cross", "in", "through"]);
  });

  it("keeps to the process rules and fits the design area", () => {
    for (const check of chip.layout.checks) expect(check.ok, check.name).toBe(true);
    const [x0, y0, x1, y1] = chip.layout.bbox, [long, short] = layoutProcesses.cornerstone_sin300.designAreaUm!;
    expect(x1 - x0).toBeLessThan(long);
    expect(y1 - y0).toBeLessThan(short);
    // blocks do not overlap
    const b = chip.structures.map((s) => s.bbox);
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
      expect(b[i][0] < b[j][2] && b[j][0] < b[i][2] && b[i][1] < b[j][3] && b[j][1] < b[i][3], `${i + 1} and ${j + 1}`).toBe(false);
    }
  });

  it("routes the heater to two bond pads in a row at the top edge of the die", () => {
    const [mzi] = of("mzi"), metal = chip.layout.shapes.filter((s) => s.layer === "metal"), box = (pts: [number, number][]) => [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
    expect(mzi.number).toBe(6); // first in its column, so that it is at the top
    expect(metal).toHaveLength(6); // per side: a trace up from the heater lead, a sideways run, a pad
    const boxes = metal.map((s) => box(s.kind === "polygon" ? s.points : [])), pads = boxes.filter((b) => Math.abs(b[2] - b[0] - 100) < 1e-6 && Math.abs(b[3] - b[1] - 100) < 1e-6);
    expect(pads).toHaveLength(2);
    expect(Math.abs(pads[1][0] - pads[0][0])).toBeCloseTo(200, 6); // pitch
    for (const p of pads) expect(chip.layout.bbox[3] - p[3]).toBeCloseTo(100, 6); // 100 um from the edge of the design area
    // every metal shape is inside the interferometer's block and no trace is thinner than 20 um
    for (const b of boxes) {
      expect(b[0] >= mzi.bbox[0] && b[2] <= mzi.bbox[2] && b[1] >= mzi.bbox[1] && b[3] <= mzi.bbox[3]).toBe(true);
      expect(Math.min(b[2] - b[0], b[3] - b[1])).toBeGreaterThanOrEqual(20 - 1e-9);
    }
    // each heater lead is covered by its trace over more than the 2 um the foundry asks for
    const leads = chip.layout.shapes.filter((s) => s.layer === "heater" && s.kind === "polygon").map((s) => box(s.kind === "polygon" ? s.points : []));
    expect(leads).toHaveLength(2);
    for (const l of leads) {
      const over = boxes.map((b) => [Math.min(b[2], l[2]) - Math.max(b[0], l[0]), Math.min(b[3], l[3]) - Math.max(b[1], l[1])]).filter(([dx, dy]) => dx > 0 && dy > 0);
      expect(over.some(([dx, dy]) => dx >= 2 && dy >= 2)).toBe(true);
    }
  });

  it("lists every structure in the CSV that goes with the file", () => {
    const lines = structuresCsv(chip).trim().split("\n");
    expect(lines).toHaveLength(20);
    expect(lines[0]).toMatch(/^number,kind,description,parameters,path_length_um/);
    expect(lines[7]).toBe("07,loopback,Loop-back: two gratings and the shortest waveguide,,599.491,1,0:in 1:out");
    expect(lines[6]).toMatch(/^06,mzi,.*pad_um=100 pad_pitch_um=200/);
  });

  it("the stored file is today's export and passes the foundry's pre-DRC rules", () => {
    const bytes = writeGDS(chip.layout, DATE);
    writeFixture("GDS_FIXTURE", "goldens/calibration-chip.gds", bytes);
    const fixture = readFixture("goldens/calibration-chip.gds");
    expect(fixture, "run GDS_FIXTURE=1 npm test, then scripts/check-drc-cornerstone.py").not.toBeNull();
    expect(bytes.length).toBe(fixture!.length);
    expect(bytes.every((v, i) => v === fixture![i])).toBe(true);
    expect(goldenDrc.calibration_chip.fixture).toBe("calibration-chip.gds");
    expect(Object.keys(goldenDrc.calibration_chip.rules)).toHaveLength(16);
    for (const [rule, count] of Object.entries(goldenDrc.calibration_chip.rules)) expect(count, rule).toBe(0);
  });
});
