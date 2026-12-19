// Probe-station results for the calibration chip: the CSV that the SENTIO script (sentio.ts) writes, read back and
// set against what the Studio assumed when it designed the chip.
//
// Every reading is compared with the loop-backs (two gratings and the shortest waveguide), so the unknown laser
// power and grating loss cancel: a structure's excess loss is how much less light it passes than a loop-back.
//   cut-backs   excess loss against extra length: the slope is the propagation loss, compared with the process figure
//   bends       what is left of the excess loss after propagation, per extra half turn
//   couplers    the share of the light that crosses over, compared with what the design expects
//   rings       one reading at one wavelength: the transmission only (a quality factor needs a wavelength sweep)
//
// Which detector reads which grating depends on the station: here detector 1 reads the structure's first output
// grating (the one nearest the input) and detector 2 the second, as the script's channel list orders them.

import { calibrationProcess, type TestChip, type TestStructure } from "./testchip";

export type PowerUnit = "dBm" | "W";

export interface MeasuredRow { index: number; subsite: string; structure: number; ch1: number; ch2: number; time: string }

const HEADER = ["subsite_index", "subsite", "structure", "intensity_ch1", "intensity_ch2"];

/** Splits one CSV line, with quoted fields. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** Reads the measurement CSV. Throws with a plain message when it is not one. */
export function parseMeasurementsCsv(text: string): MeasuredRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
  if (!lines.length) throw new Error("the file is empty");
  const head = cells(lines[0]), col = (name: string) => head.indexOf(name);
  const missing = HEADER.filter((h) => col(h) < 0);
  if (missing.length) throw new Error(`not a results file from the probe-station test plan: no ${missing.join(", ")} column`);
  const rows: MeasuredRow[] = [];
  lines.slice(1).forEach((line, k) => {
    const c = cells(line), num = (name: string) => Number(c[col(name)]);
    const row = { index: num("subsite_index"), subsite: c[col("subsite")], structure: num("structure"), ch1: num("intensity_ch1"), ch2: num("intensity_ch2"), time: col("time") >= 0 ? c[col("time")] ?? "" : "" };
    if (![row.structure, row.ch1, row.ch2].every(Number.isFinite)) throw new Error(`line ${k + 2} has a value that is not a number`);
    rows.push(row);
  });
  if (!rows.length) throw new Error("the file has a header but no measurements");
  return rows;
}

/** Power meters report dBm (mostly negative) or watts (never negative): any reading at or below zero means dBm. */
export const guessUnit = (rows: MeasuredRow[]): PowerUnit => (rows.some((r) => r.ch1 <= 0 || r.ch2 <= 0) ? "dBm" : "W");

const toDBm = (v: number, unit: PowerUnit) => (unit === "dBm" ? v : v > 0 ? 10 * Math.log10(v * 1000) : Number.NEGATIVE_INFINITY);
const toMilliwatt = (dBm: number) => 10 ** (dBm / 10);

export interface StructureResult {
  number: number; kind: TestStructure["kind"]; title: string;
  /** Output gratings in detector order, with what each read, dBm. */
  outputs: { channel: number; role: string; dBm: number }[];
  /** Total light out against a loop-back, dB (positive = more loss). */
  excessDB: number;
  /** Two-output structures: the share of the light that left by the cross port. */
  crossFraction?: number;
  /** What the design expects of that share. */
  expectedCross?: number;
}

export interface LineFit { slope: number; intercept: number; r2: number }

export interface MeasuredAnalysis {
  unit: PowerUnit;
  /** Mean loop-back output, dBm: the reference every excess loss is measured from. */
  referenceDBm: number;
  loopbacks: number[];
  structures: StructureResult[];
  /** Structures on the chip with no reading in the file. */
  missing: number[];
  /** Rows whose structure is not on the chip. */
  unknown: number[];
  /** Cut-backs: extra length (um) and excess loss (dB), the fitted line, and the process figure. */
  cutback: { points: { number: number; extraUm: number; excessDB: number }[]; fit: LineFit | null; dBPerCm: number | null; assumedDBPerCm: number };
  /** Loss per extra half turn at the smallest radius, dB, after taking off propagation. */
  bendDBPerHalfTurn: number | null;
  /** Couplers at the main gap, by coupling length: measured and expected cross share. */
  couplerSweep: { number: number; lengthUm: number; gapUm: number; measured: number; expected: number }[];
  /** The two couplers at other gaps (and the main-gap coupler at the same angle), for the coupling against gap. */
  couplerGaps: { number: number; lengthUm: number; gapUm: number; measured: number; expected: number }[];
}

export function fitLine(xs: number[], ys: number[]): LineFit | null {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); syy += (ys[i] - my) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx, intercept = my - slope * mx;
  return { slope, intercept, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) };
}

/** Sets the readings against the chip. `unit` defaults to the guess from the values. */
export function analyseMeasurements(chip: TestChip, rows: MeasuredRow[], unit: PowerUnit = guessUnit(rows)): MeasuredAnalysis {
  const byNumber = new Map<number, MeasuredRow>();
  const unknown: number[] = [];
  for (const r of rows) (chip.structures.some((s) => s.number === r.structure) ? byNumber.set(r.structure, r) : unknown.push(r.structure));
  const outputsOf = (s: TestStructure, r: MeasuredRow) => s.gratings.filter((g) => g.channel !== 0).sort((a, b) => a.channel - b.channel)
    .map((g, k) => ({ channel: g.channel, role: g.role, dBm: toDBm(k === 0 ? r.ch1 : r.ch2, unit) }));
  const totalDBm = (outs: { dBm: number }[]) => 10 * Math.log10(outs.reduce((a, o) => a + toMilliwatt(o.dBm), 0));

  const loops = chip.structures.filter((s) => s.kind === "loopback" && byNumber.has(s.number));
  if (!loops.length) throw new Error("the file has no reading of a loop-back (structures 07 and 08), which every other structure is compared with");
  const loopDBm = loops.map((s) => totalDBm(outputsOf(s, byNumber.get(s.number)!)));
  const referenceDBm = 10 * Math.log10(loopDBm.reduce((a, v) => a + toMilliwatt(v), 0) / loopDBm.length);
  const loop = loops[0];

  const structures: StructureResult[] = [];
  for (const s of chip.structures) {
    const r = byNumber.get(s.number);
    if (!r) continue;
    const outputs = outputsOf(s, r), res: StructureResult = { number: s.number, kind: s.kind, title: s.title, outputs, excessDB: referenceDBm - totalDBm(outputs) };
    const cross = outputs.find((o) => o.role === "cross"), through = outputs.find((o) => o.role === "through");
    if (cross && through) {
      const c = toMilliwatt(cross.dBm), t = toMilliwatt(through.dBm);
      res.crossFraction = c + t > 0 ? c / (c + t) : undefined;
      // an interferometer's split depends on its arms' phase, which is unknown with the heater off: no expectation
      if (s.kind === "coupler") res.expectedCross = s.params.expected_cross_fraction;
    }
    structures.push(res);
  }
  const result = (n: number) => structures.find((x) => x.number === n);

  const points = chip.structures.filter((s) => s.kind === "cutback" && result(s.number))
    .map((s) => ({ number: s.number, extraUm: s.lengthUm - loop.lengthUm, excessDB: result(s.number)!.excessDB }));
  const fit = points.length >= 2 ? fitLine(points.map((p) => p.extraUm), points.map((p) => p.excessDB)) : null;
  const assumedDBPerCm = calibrationProcess().propagation_loss_dB_per_cm;

  let bendDBPerHalfTurn: number | null = null;
  const bends = chip.structures.find((s) => s.kind === "bends"), br = bends && result(bends.number);
  if (bends && br && bends.halfTurns > loop.halfTurns) {
    const perUm = fit ? fit.slope : assumedDBPerCm / 1e4;
    bendDBPerHalfTurn = (br.excessDB - perUm * (bends.lengthUm - loop.lengthUm)) / (bends.halfTurns - loop.halfTurns);
  }

  const couplers = chip.structures.filter((s) => s.kind === "coupler" && result(s.number)?.crossFraction !== undefined)
    .map((s) => ({ number: s.number, lengthUm: s.params.coupling_length_um, gapUm: s.params.gap_um, measured: result(s.number)!.crossFraction!, expected: s.params.expected_cross_fraction }));
  // the gap most couplers share is the length sweep's
  const count = (g: number) => couplers.filter((c) => c.gapUm === g).length;
  const mainGap = couplers.map((c) => c.gapUm).reduce<number | undefined>((best, g) => (best === undefined || count(g) > count(best) ? g : best), undefined);
  const couplerSweep = couplers.filter((c) => c.gapUm === mainGap).sort((a, b) => a.lengthUm - b.lengthUm);
  const others = couplers.filter((c) => c.gapUm !== mainGap);
  // the main-gap coupler designed for the same split as the other-gap ones, so that the three show the trend with the gap
  const same = others.length ? couplerSweep.find((c) => Math.abs(c.expected - others[0].expected) < 0.05) : undefined;
  const couplerGaps = [...others, ...(same ? [same] : [])].sort((a, b) => a.gapUm - b.gapUm);

  return {
    unit, referenceDBm, loopbacks: loops.map((s) => s.number), structures,
    missing: chip.structures.filter((s) => !byNumber.has(s.number)).map((s) => s.number), unknown,
    cutback: { points, fit, dBPerCm: fit ? fit.slope * 1e4 : null, assumedDBPerCm },
    bendDBPerHalfTurn, couplerSweep, couplerGaps,
  };
}

/** The comparison as CSV, one row per structure. */
export function comparisonCsv(a: MeasuredAnalysis): string {
  const f = (v: number | undefined, d = 4) => (v === undefined || !Number.isFinite(v) ? "" : v.toFixed(d));
  const rows = [["structure", "kind", "excess_loss_dB_vs_loopback", "output_1_dBm", "output_2_dBm", "cross_fraction_measured", "cross_fraction_expected", "description"]];
  for (const s of a.structures) rows.push([String(s.number).padStart(2, "0"), s.kind, f(s.excessDB, 3), f(s.outputs[0]?.dBm, 3), f(s.outputs[1]?.dBm, 3), f(s.crossFraction), f(s.expectedCross), s.title]);
  const notes = [
    `# reference: mean of loop-backs ${a.loopbacks.map((n) => String(n).padStart(2, "0")).join(", ")} = ${a.referenceDBm.toFixed(3)} dBm; readings taken as ${a.unit}`,
    `# propagation loss from the cut-backs: ${a.cutback.dBPerCm === null ? "not enough cut-backs" : `${a.cutback.dBPerCm.toFixed(3)} dB/cm (fit r^2 ${a.cutback.fit!.r2.toFixed(3)})`}; the Studio assumed ${a.cutback.assumedDBPerCm} dB/cm`,
  ];
  return notes.join("\n") + "\n" + rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
}
