// The in-browser foundry rule check (src/engine/drc.ts) against KLayout's engine. KLayout's results
// are recorded by scripts/check-drc-cornerstone.py from the stored .gds files, which this test pins
// to today's export.
import { describe, expect, it } from "vitest";
import { emptyDoc } from "../src/engine/circuit";
import { foundryRules, hasFoundryRules } from "../src/engine/drc";
import { execute } from "../src/engine/jobs";
import { type Layout, layoutOf, writeGDS } from "../src/engine/gds";
import { importNetlist } from "../src/engine/netlist";
import { makeComponent } from "../src/engine/photonic";
import { calibrationChip } from "../src/engine/testchip";
import qpp8Netlist from "../public/examples/qpp8.netlist.json";
import { FUZZ_TILES, fuzzLayout, fuzzSheet, violationsLayout } from "./drc-cases";
import golden from "./goldens/drc-cornerstone.json";
import { readFixture, writeFixture } from "./write-report.mjs";

const DATE = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
const counts = (layout: Layout) => Object.fromEntries(foundryRules(layout)!.rules.map((r) => [r.name, r.count]));
const pairSource = () => {
  const d = emptyDoc(2, 6);
  d.name = "Pair source";
  d.components.push(makeComponent("ring_sfwm", 0, 0), makeComponent("bragg_filter", 0, 1), makeComponent("amzi_demux", 0, 2), makeComponent("snspd", 0, 3), makeComponent("snspd", 1, 3));
  return d;
};
const stored = (layout: Layout, file: string) => {
  const bytes = writeGDS(layout, DATE);
  writeFixture("GDS_FIXTURE", `goldens/${file}`, bytes);
  const fixture = readFixture(`goldens/${file}`);
  expect(fixture, "run GDS_FIXTURE=1 npm test, then scripts/check-drc-cornerstone.py").not.toBeNull();
  expect(bytes.length).toBe(fixture!.length);
  expect(bytes.every((v, i) => v === fixture![i])).toBe(true);
};

describe("foundry rules in the browser (CORNERSTONE SiN pre-DRC)", () => {
  it("has the same 16 rules as the KLayout script, and only for a process with a rule set", () => {
    const report = foundryRules(layoutOf(pairSource(), null, "cornerstone_sin300"))!;
    expect(report.rules.map((r) => r.name)).toEqual(Object.keys(golden.rules));
    expect(hasFoundryRules("generic")).toBe(false);
    expect(foundryRules(layoutOf(pairSource()))).toBeNull();
  });

  it("agrees with KLayout that the circuit export and the calibration chip pass every rule", () => {
    // the stored files are pinned to today's export in gds.test.ts and testchip.test.ts
    expect(counts(layoutOf(pairSource(), null, "cornerstone_sin300"))).toEqual(golden.rules);
    expect(counts(calibrationChip().layout)).toEqual(golden.calibration_chip.rules);
    expect(Object.values(golden.rules).every((v) => v === 0)).toBe(true);
  });

  it("counts the same violations as KLayout, rule by rule, on a layout made to break every rule", () => {
    const layout = violationsLayout();
    stored(layout, "drc-violations.gds");
    const report = foundryRules(layout)!;
    expect(counts(layout)).toEqual(golden.violations.rules);
    // every rule that this tool can break is broken there (it draws nothing on the cladding-opening layer, and snaps to the grid)
    const unbroken = report.rules.filter((r) => r.count === 0).map((r) => r.name);
    expect(unbroken).toEqual(["grid (1 nm)", "22 width < 20 um", "22 gap < 20 um"]);
    expect(report.violations).toBe(49);
    // a violation is reported where it is: the 200 nm gap between two waveguides, um
    const gap = report.rules.find((r) => r.name === "203 gap < 250 nm")!;
    expect(gap.where.some(([x, y]) => Math.abs(x - 125) < 1e-6 && Math.abs(y - (-700 + 1.3)) < 1e-6)).toBe(true);
  });

  it("agrees with KLayout on which rules pass in 40 random layouts of overlapping shapes", () => {
    stored(fuzzSheet(), "drc-fuzz.gds");
    expect(golden.fuzz.tiles).toHaveLength(FUZZ_TILES);
    let exact = 0, violations = 0;
    for (let k = 0; k < FUZZ_TILES; k++) {
      const mine = counts(fuzzLayout(k)), theirs = golden.fuzz.tiles[k] as Record<string, number>;
      for (const rule of Object.keys(theirs)) expect(mine[rule] > 0, `square ${k}, ${rule}: ${mine[rule]} here, ${theirs[rule]} in KLayout`).toBe(theirs[rule] > 0);
      if (Object.keys(theirs).every((rule) => mine[rule] === theirs[rule])) exact++;
      violations += Object.values(theirs).reduce((a, b) => a + b, 0);
    }
    expect(violations).toBeGreaterThan(400); // the layouts do break rules
    // the number of violations is the same in most squares; in the rest KLayout reports one stretch of a gap as two pairs
    expect(exact).toBeGreaterThanOrEqual(36);
  });

  it("passes the folded 8-mode processor, the largest example", { timeout: 60000 }, () => {
    const im = importNetlist(qpp8Netlist as Record<string, unknown>);
    const doc = emptyDoc(im.modeCount, Math.max(...im.components.map((c) => c.slot)) + 1);
    doc.components.push(...im.components);
    const report = foundryRules(layoutOf(doc, null, "cornerstone_sin300"))!;
    expect(report.violations).toBe(0);
    expect(report.sharpCorners.count).toBe(0);
  });

  it("gives the same report as a job, which is how the app runs it in a Web Worker", () => {
    const layout = violationsLayout(), direct = foundryRules(layout)!, ticks: number[] = [];
    // a worker receives a structured clone of the layout: plain data, as JSON carries it
    const job = execute({ kind: "foundryRules", layout: JSON.parse(JSON.stringify(layout)) as Layout }, (done, total) => ticks.push(done / total))!;
    expect(job.rules).toEqual(direct.rules);
    expect(ticks[0]).toBe(0);
    expect(ticks[ticks.length - 1]).toBe(1);
  });

  it("points out path corners sharper than 90 degrees, which the comparison with KLayout does not cover", () => {
    // none in what the tool draws
    expect(foundryRules(layoutOf(pairSource(), null, "cornerstone_sin300"))!.sharpCorners.count).toBe(0);
    expect(foundryRules(calibrationChip().layout)!.sharpCorners.count).toBe(0);
    // a right angle is not sharp; a hairpin is, and is reported where it is
    const layout = violationsLayout();
    expect(foundryRules(layout)!.sharpCorners.count).toBe(0);
    layout.shapes.push({ kind: "path", layer: "waveguide", width: 1.2, points: [[500, -50], [540, -50], [500, -40]] });
    layout.shapes.push({ kind: "path", layer: "floorplan", width: 1.2, points: [[600, -50], [640, -50], [600, -40]] }); // not a checked layer
    expect(foundryRules(layout)!.sharpCorners).toEqual({ count: 1, where: [[540, -50]] });
  });

  it("flags a coupler drawn with a 200 nm gap and a heater too short for its pads", () => {
    const doc = emptyDoc(2, 3);
    doc.components.push(makeComponent("directional_coupler", 0, 0, { params: { gap_um: 0.2 } }), makeComponent("phase_shifter", 0, 1, { params: { length_um: 6 } }));
    const report = foundryRules(layoutOf(doc, null, "cornerstone_sin300"))!;
    expect(Object.fromEntries(report.rules.filter((r) => r.count).map((r) => [r.name, r.count]))).toEqual({ "203 gap < 250 nm": 1, "39 gap < 10 um": 1, "41 gap < 10 um": 1 });
  });
});
