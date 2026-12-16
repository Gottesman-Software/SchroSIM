// The calibration chip: what it carries, that its numbers are the geometry's, and that the stored
// file passes the foundry's pre-DRC rules (recorded by scripts/check-drc-cornerstone.py).
import { describe, expect, it } from "vitest";
import { GC, defaultGdsOptions, layoutProcesses, writeGDS } from "../src/engine/gds";
import { COUPLER_ANGLES, RING_COUPLING_RATIOS, calibrationChip, calibrationProcess, couplerFor, partingLength, ringFor, structuresCsv } from "../src/engine/testchip";
import { dcTheta } from "../src/engine/photonic";
import { readFixture, writeFixture } from "./write-report.mjs";
import goldenDrc from "./goldens/drc-cornerstone.json";

const DATE = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
const chip = calibrationChip();
const of = (kind: string) => chip.structures.filter((s) => s.kind === kind);

describe("calibration chip (CORNERSTONE SiN 300 nm)", () => {
  it("carries the structures a first run needs, numbered in order", () => {
    expect(chip.structures.map((s) => s.number)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    expect(Object.fromEntries(["loopback", "cutback", "bends", "coupler", "ring", "mzi"].map((k) => [k, of(k).length])))
      .toEqual({ loopback: 2, cutback: 4, bends: 1, coupler: 8, ring: 5, mzi: 1 });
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
    expect(coupled).toBe(9);
    const reported = chip.structures.reduce((a, s) => a + s.lengthUm, 0) + rings;
    expect(drawn).toBeGreaterThan(reported); // the second waveguides add to it
    expect(drawn - reported).toBeLessThan(coupled * 3500);
  });

  it("computes the coupler lengths from the process figures: from almost no coupling through 50:50 to full transfer and past it", () => {
    const p = calibrationProcess(), c = of("coupler"), main = c.filter((s) => s.params.gap_um === 0.3);
    expect(p.propagation_loss_dB_per_cm).toBe(0.6); // the CORNERSTONE preset on the simulator's defaults
    expect(main).toHaveLength(COUPLER_ANGLES.length);
    // the first has no straight section: what the S-bends alone couple, a few percent
    expect(main[0].params.coupling_length_um).toBe(0);
    expect(main[0].params.expected_cross_fraction).toBeGreaterThan(0.005);
    expect(main[0].params.expected_cross_fraction).toBeLessThan(0.05);
    // the others hit their angles: the simulator's coupler model on the straight length plus the bends' equivalent length
    main.slice(1).forEach((s, i) => {
      const angle = dcTheta(p, s.params.gap_um, s.params.coupling_length_um + s.params.bend_equivalent_um);
      expect(angle).toBeCloseTo(COUPLER_ANGLES[i + 1], 3);
      expect(s.params.expected_angle_rad).toBeCloseTo(angle, 3);
      expect(s.params.expected_cross_fraction).toBeCloseTo(Math.sin(angle) ** 2, 3);
    });
    expect(main.map((s) => s.params.expected_cross_fraction)).toEqual([0.017, 0.146, 0.5, 0.854, 1, 0.5]);
    // lengths grow along the sweep
    for (let i = 1; i < main.length; i++) expect(main[i].params.coupling_length_um).toBeGreaterThan(main[i - 1].params.coupling_length_um);
    // 50:50 at two more gaps, the smallest allowed and a wider one: the closer gap needs the shorter coupler
    const others = c.filter((s) => s.params.gap_um !== 0.3);
    expect(others.map((s) => s.params.gap_um)).toEqual([0.25, 0.4]);
    for (const s of others) expect(s.params.expected_cross_fraction).toBeCloseTo(0.5, 3);
    expect(others[0].params.coupling_length_um).toBeLessThan(main[2].params.coupling_length_um);
    expect(others[1].params.coupling_length_um).toBeGreaterThan(main[2].params.coupling_length_um);
    // the interferometer's couplers are the 50:50 one
    expect(of("mzi")[0].params.coupling_length_um).toBe(main[2].params.coupling_length_um);
    for (const s of [...c, ...of("mzi")]) expect(Object.values(s.channels).sort()).toEqual(["cross", "in", "through"]);
  });

  it("the bends' equivalent length is the integral of the coupling over a gap that opens quadratically", () => {
    const p = calibrationProcess(), r = 30, gap = 0.3;
    // numerically: kappa0 exp(-(gap + z^2 / (2 r)) / decay) over z, against kappa(gap) * partingLength
    let sum = 0;
    for (let z = -40; z <= 40; z += 0.001) sum += dcTheta(p, gap + (z * z) / (2 * r), 0.001);
    expect(sum).toBeCloseTo(dcTheta(p, gap, partingLength(p, r)), 5);
    // a coupler's two waveguides each bend away, so the gap opens twice as fast as for one of them
    expect(couplerFor(p, gap, 0, 60).bends).toBeCloseTo(partingLength(p, 30), 9);
  });

  it("computes the ring gaps from the loss: coupling from four times the round-trip loss to a quarter of it", () => {
    const p = calibrationProcess(), rings = of("ring");
    expect(rings).toHaveLength(RING_COUPLING_RATIOS.length);
    expect(rings.map((s) => s.params.gap_um)).toEqual([0.35, 0.42, 0.49, 0.56, 0.63]);
    // loss per round trip of a 113 um ring at 0.6 dB/cm: just under 1 percent
    const critical = ringFor(p, 113, 1, 0.25);
    expect(critical.loss).toBeCloseTo(1 - 10 ** (-(0.6 * 2 * Math.PI * 113) / 1e5), 12);
    expect(critical.loss).toBeGreaterThan(0.009);
    expect(critical.loss).toBeLessThan(0.01);
    // after rounding the gaps to 5 nm the ratios are within 3 percent of the targets
    rings.forEach((s, i) => expect(Math.abs(s.params.expected_coupling_over_loss / RING_COUPLING_RATIOS[i] - 1)).toBeLessThan(0.03));
    // over-coupled rings have the lower loaded Q; the critically coupled one has the deepest dip
    for (let i = 1; i < rings.length; i++) expect(rings[i].params.expected_loaded_Q).toBeGreaterThan(rings[i - 1].params.expected_loaded_Q);
    expect(Math.max(...rings.map((s) => s.params.expected_extinction_dB))).toBe(rings[2].params.expected_extinction_dB);
    // the loaded Q at critical coupling is half the intrinsic Q, 2 pi n_g / (lambda alpha)
    const alpha = (0.6 * Math.LN10) / 10 / 1e4, intrinsic = (2 * Math.PI * p.group_index) / (1.55 * alpha);
    expect(Math.abs(critical.loadedQ / (intrinsic / 2) - 1)).toBeLessThan(0.02);
    // a gap is never drawn below the smallest allowed
    expect(ringFor(p, 113, 1000, 0.25).gap).toBe(0.25);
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

  it("records where the fibre lands on every grating: the middle of its 22 teeth, inside the die", () => {
    const box = (pts: [number, number][]) => [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
    const etch = chip.layout.shapes.filter((s) => s.layer === "etch" && s.kind === "polygon").map((s) => box(s.kind === "polygon" ? s.points : []));
    const span = GC.periods * GC.period, [x0, y0, x1, y1] = chip.die;
    for (const s of chip.structures) {
      expect(s.gratings.map((g) => g.channel)).toEqual(Object.keys(s.channels).map(Number));
      const input = s.gratings.find((g) => g.channel === 0)!;
      for (const g of s.gratings) {
        expect(g.role).toBe(s.channels[g.channel]);
        expect(g.x).toBeCloseTo(input.x, 6);
        expect(g.y).toBeCloseTo(input.y - g.channel * 127, 6);
        expect(g.x > x0 && g.x < x1 && g.y > y0 && g.y < y1).toBe(true);
        const teeth = etch.filter((b) => b[1] < g.y && b[3] > g.y && b[0] >= g.x - span / 2 - 1e-6 && b[2] <= g.x + span / 2 + 1e-6);
        expect(teeth, `structure ${s.number} channel ${g.channel}`).toHaveLength(GC.periods);
        const left = Math.min(...teeth.map((b) => b[0])), right = Math.max(...teeth.map((b) => b[2]));
        expect((left + right) / 2).toBeCloseTo(g.x - (GC.period * (1 - GC.fill)) / 2, 6);
      }
    }
  });

  it("lists every structure in the CSV that goes with the file, with grating positions from the die corner", () => {
    const all = structuresCsv(chip).trim().split("\n"), notes = all.filter((l) => l.startsWith("#")), lines = all.filter((l) => !l.startsWith("#"));
    expect(notes).toEqual([
      "# die: 15450.000 x 11470.000 um, lower-left corner at GDS (-100.000, -11370.000)",
      "# grating position = middle of the grating teeth; every waveguide leaves its grating towards +x; channels step down (-y) by 127 um",
    ]);
    expect(lines).toHaveLength(22);
    expect(lines[0]).toMatch(/^number,kind,description,parameters,path_length_um,.*,input_grating_x_um,input_grating_y_um,/);
    expect(lines[7]).toBe("07,loopback,Loop-back: two gratings and the shortest waveguide,,599.491,1,0:in 1:out,5943.160,10776.000,0:in@5943.160;10776.000 1:out@5943.160;10649.000,5843.160,-594.000");
    expect(lines[6]).toMatch(/^06,mzi,.*expected_cross_fraction=0.5 heater_length_um=300 pad_um=100 pad_pitch_um=200/);
    expect(lines[19]).toMatch(/^19,ring,.*gap_um=0.49 radius_um=113 expected_coupling_over_loss=0.989 expected_loaded_Q=289000/);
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
