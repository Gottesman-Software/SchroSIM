// Probe-station results read back and compared with the design: readings made up from known losses and
// coupling must give those losses and that coupling back.
import { describe, expect, it } from "vitest";
import { analyseMeasurements, comparisonCsv, fitLine, guessUnit, parseMeasurementsCsv } from "../src/engine/measured";
import { sentioSites } from "../src/engine/sentio";
import { calibrationChip } from "../src/engine/testchip";
import { writeFixture } from "./write-report.mjs";

const chip = calibrationChip();
const loop = chip.structures.find((s) => s.kind === "loopback")!;
const TRUE_DB_PER_CM = 0.9, BEND_DB = 0.04, REFERENCE_DBM = -21.5, ANGLE_SCALE = 1.15;

/** What a station would read, in the script's CSV format, from known losses: watts or dBm. */
function syntheticCsv(unit: "W" | "dBm"): string {
  const lines = ["subsite_index,subsite,structure,column,row,intensity_ch1,intensity_ch2,fibre_channels,time"];
  sentioSites(chip).forEach((site, i) => {
    const s = chip.structures.find((x) => x.number === site.number)!;
    let excess = (TRUE_DB_PER_CM * (s.lengthUm - loop.lengthUm)) / 1e4;
    if (s.kind === "bends") excess += BEND_DB * (s.halfTurns - loop.halfTurns);
    const total = REFERENCE_DBM - excess;
    let out: number[];
    if (s.kind === "coupler" || s.kind === "mzi") {
      const cross = Math.sin(s.params.expected_angle_rad * ANGLE_SCALE) ** 2, mw = 10 ** (total / 10);
      out = [mw * cross, mw * (1 - cross)].map((v) => 10 * Math.log10(Math.max(v, 1e-12)));
    } else out = [total, -90];
    const value = (dBm: number) => (unit === "dBm" ? dBm.toFixed(4) : (10 ** (dBm / 10) / 1000).toExponential(6));
    lines.push([i, site.id, site.number, 3, 4, value(out[0]), value(out[1]), `"${site.channels}"`, "2026-12-19T10:00:00"].join(","));
  });
  return lines.join("\n") + "\n";
}

describe("probe-station results", () => {
  it("reads the script's CSV and guesses the unit", () => {
    const dbm = parseMeasurementsCsv(syntheticCsv("dBm")), w = parseMeasurementsCsv(syntheticCsv("W"));
    expect(dbm).toHaveLength(chip.structures.length);
    expect(dbm[0]).toMatchObject({ index: 0, subsite: "S07_loopback", structure: 7 });
    expect(guessUnit(dbm)).toBe("dBm");
    expect(guessUnit(w)).toBe("W");
  });

  it("gives back the propagation loss, the bend loss and the coupling the readings were made from", () => {
    for (const unit of ["dBm", "W"] as const) {
      const a = analyseMeasurements(chip, parseMeasurementsCsv(syntheticCsv(unit)));
      expect(a.unit).toBe(unit);
      expect(a.missing).toEqual([]);
      expect(a.referenceDBm).toBeCloseTo(REFERENCE_DBM, 6);
      expect(a.cutback.points).toHaveLength(4);
      expect(a.cutback.dBPerCm!).toBeCloseTo(TRUE_DB_PER_CM, 6);
      expect(a.cutback.fit!.r2).toBeCloseTo(1, 9);
      expect(a.cutback.assumedDBPerCm).toBeGreaterThan(0);
      expect(a.bendDBPerHalfTurn!).toBeCloseTo(BEND_DB, 6);
      expect(a.couplerSweep).toHaveLength(6);
      expect(a.couplerSweep.map((c) => c.lengthUm)).toEqual([...a.couplerSweep.map((c) => c.lengthUm)].sort((x, y) => x - y));
      for (const c of [...a.couplerSweep, ...a.couplerGaps]) {
        const s = chip.structures.find((x) => x.number === c.number)!;
        expect(c.measured).toBeCloseTo(Math.sin(s.params.expected_angle_rad * ANGLE_SCALE) ** 2, 4); // the readings are rounded to 0.1 mdB
        expect(c.expected).toBe(s.params.expected_cross_fraction);
      }
      // the two couplers at other gaps and the main-gap one at the same split
      expect(a.couplerGaps).toHaveLength(3);
      expect(new Set(a.couplerGaps.map((c) => c.gapUm)).size).toBe(3);
      const mzi = a.structures.find((s) => s.kind === "mzi")!;
      expect(mzi.crossFraction).toBeDefined();
      expect(mzi.expectedCross).toBeUndefined();
    }
  });

  it("writes the comparison as CSV", () => {
    const a = analyseMeasurements(chip, parseMeasurementsCsv(syntheticCsv("dBm")));
    const csv = comparisonCsv(a), lines = csv.trim().split("\n");
    expect(lines[0]).toMatch(/^# reference: mean of loop-backs 07, 08 = -21\.500 dBm; readings taken as dBm$/);
    expect(lines[1]).toContain("0.900 dB/cm");
    expect(lines).toHaveLength(2 + 1 + chip.structures.length);
    expect(lines[3].startsWith("01,cutback,")).toBe(true);
    writeFixture("MEASURED_SAMPLE", "../dist-samples/calibration_chip_measurements_synthetic.csv", new TextEncoder().encode(syntheticCsv("dBm")));
  });

  it("says plainly what is wrong with a file it cannot use", () => {
    expect(() => parseMeasurementsCsv("")).toThrow(/empty/);
    expect(() => parseMeasurementsCsv("a,b\n1,2\n")).toThrow(/not a results file.*subsite_index/);
    expect(() => parseMeasurementsCsv("subsite_index,subsite,structure,intensity_ch1,intensity_ch2\n")).toThrow(/no measurements/);
    expect(() => parseMeasurementsCsv("subsite_index,subsite,structure,intensity_ch1,intensity_ch2\n0,S07,7,abc,1\n")).toThrow(/line 2/);
    const noLoop = "subsite_index,subsite,structure,intensity_ch1,intensity_ch2\n0,S01,1,-30,-90\n";
    expect(() => analyseMeasurements(chip, parseMeasurementsCsv(noLoop))).toThrow(/loop-back/);
    const partial = analyseMeasurements(chip, parseMeasurementsCsv("subsite_index,subsite,structure,intensity_ch1,intensity_ch2\n0,S07,7,-20,-90\n1,S99,99,-20,-90\n"));
    expect(partial.missing).toHaveLength(chip.structures.length - 1);
    expect(partial.unknown).toEqual([99]);
    expect(partial.cutback.dBPerCm).toBeNull();
  });

  it("fits a line", () => {
    expect(fitLine([0, 1, 2], [1, 3, 5])).toEqual({ slope: 2, intercept: 1, r2: 1 });
    expect(fitLine([1], [1])).toBeNull();
  });
});
