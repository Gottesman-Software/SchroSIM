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
  cutback: { points: { number: number; extraUm: number; excessDB: number }[]; fit: LineFit | null; dBPerCm: number | null; assumedDBPerCm: number;
    /** Cut-backs left out of the fit because they are far from the line through the others. */
    leftOut: number[] };
  /** Loss per extra half turn at the smallest radius, dB, after taking off propagation. */
  bendDBPerHalfTurn: number | null;
  /** Couplers at the main gap, by coupling length: measured and expected cross share. */
  couplerSweep: { number: number; lengthUm: number; gapUm: number; measured: number; expected: number }[];
  /** The two couplers at other gaps (and the main-gap coupler at the same angle), for the coupling against gap. */
  couplerGaps: { number: number; lengthUm: number; gapUm: number; measured: number; expected: number }[];
  /** The coupling law fitted to every coupler's cross share, or null with too few couplers. */
  coupling: CouplingFit | null;
  /** Each loop-back's own reading, dBm. */
  loopbackDBm: number[];
  /** Structures whose readings do not fit the others: possible defects, or things to check. */
  flags: DefectFlag[];
}

/** kappa(gap) = kappa0 exp(-gap / decay), fitted to the couplers; the Studio's figures beside it. */
export interface CouplingFit {
  kappa0: number; decayUm: number;
  /** Root-mean-square difference between the fitted and the measured cross share. */
  rms: number; couplers: number;
  /** Whether the decay was fitted (couplers at two or more gaps) or kept at the Studio's figure. */
  decayFitted: boolean;
  assumedKappa0: number; assumedDecayUm: number;
  /** The fitted law's cross share for each coupler. */
  predicted: Map<number, number>;
}

export interface DefectFlag {
  number: number;
  /** "defect": the reading is far from what the other structures predict; "check": worth a second look. */
  level: "defect" | "check";
  text: string;
}

interface CouplerPoint { number: number; gapUm: number; lengthUm: number; bendUm: number; measured: number }

/**
 * Cross share of a coupler with straight length L at gap g: sin^2 of kappa0 exp(-g / decay) (L + Lb), where Lb is the
 * S-bends' share of the coupling. Lb grows with the square root of the decay length (it was computed at `decay0`).
 */
const crossShare = (kappa0: number, decay: number, decay0: number, c: CouplerPoint) =>
  Math.sin(kappa0 * Math.exp(-c.gapUm / decay) * (c.lengthUm + c.bendUm * Math.sqrt(decay / decay0))) ** 2;

/** Least-squares fit of kappa0 (and the decay, with two or more gaps) by a search over a grid that is refined three times. */
export function fitCoupling(points: CouplerPoint[], assumedKappa0: number, assumedDecay: number): Omit<CouplingFit, "predicted" | "assumedKappa0" | "assumedDecayUm"> | null {
  if (points.length < 3) return null;
  const decayFitted = new Set(points.map((c) => c.gapUm)).size >= 2;
  const cost = (k: number, d: number) => points.reduce((a, c) => a + (crossShare(k, d, assumedDecay, c) - c.measured) ** 2, 0);
  let k = assumedKappa0, d = assumedDecay, best = cost(k, d);
  // log-spaced search: kappa0 over a factor 10 each way and the decay over a factor 4 each way, then closer around the best
  let kSpan = Math.log(10), dSpan = decayFitted ? Math.log(4) : 0;
  for (let round = 0; round < 4; round++) {
    const k0 = k, d0 = d, n = round === 0 ? 240 : 60, m = decayFitted ? (round === 0 ? 120 : 60) : 0;
    for (let i = 0; i <= n; i++) {
      const kk = k0 * Math.exp(kSpan * (2 * i / n - 1));
      for (let j = 0; j <= m; j++) {
        const dd = m ? d0 * Math.exp(dSpan * (2 * j / m - 1)) : d0, c = cost(kk, dd);
        if (c < best) { best = c; k = kk; d = dd; }
      }
    }
    kSpan *= round === 0 ? 2 / n * 4 : 0.1;
    dSpan *= round === 0 ? (m ? 2 / m * 4 : 0) : 0.1;
  }
  return { kappa0: k, decayUm: d, rms: Math.sqrt(best / points.length), couplers: points.length, decayFitted };
}

/** The Studio's process figures that the measurements give, ready to put into a circuit. */
export interface MeasuredFigures {
  propagation_loss_dB_per_cm?: number;
  dc_kappa0_per_um?: number;
  dc_g_decay_um?: number;
  /** Loss of one grating coupler, from the loop-backs and the laser power at the fibre (when given). */
  gratingLossDB?: number;
}

/** What the measurements say about the process. `laserDBm`, the power reaching the input fibre, is needed for the grating loss. */
export function measuredFigures(chip: TestChip, a: MeasuredAnalysis, laserDBm?: number): MeasuredFigures {
  const out: MeasuredFigures = {};
  if (a.cutback.dBPerCm !== null && a.cutback.dBPerCm > 0) out.propagation_loss_dB_per_cm = a.cutback.dBPerCm;
  if (a.coupling) { out.dc_kappa0_per_um = a.coupling.kappa0; if (a.coupling.decayFitted) out.dc_g_decay_um = a.coupling.decayUm; }
  if (laserDBm !== undefined && Number.isFinite(laserDBm)) {
    const loop = chip.structures.find((s) => s.number === a.loopbacks[0])!;
    const path = ((out.propagation_loss_dB_per_cm ?? a.cutback.assumedDBPerCm) * loop.lengthUm) / 1e4;
    out.gratingLossDB = (laserDBm - a.referenceDBm - path) / 2;
  }
  return out;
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

  const points = chip.structures.filter((s) => s.kind === "cutback" && result(s.number) && Number.isFinite(result(s.number)!.excessDB) && result(s.number)!.excessDB <= 30)
    .map((s) => ({ number: s.number, extraUm: s.lengthUm - loop.lengthUm, excessDB: result(s.number)!.excessDB }));
  // A cut-back far from the line through the others is left out of the fit, one at a time, while three or more would remain (two always lie on a line).
  // The candidate is the one whose removal lets the others lie best on a line; it is left out if it is more than 1 dB
  // from that line. (Comparing each with the line through the others would favour the end points, which a line
  // through the rest only reaches by extrapolation.)
  const cutOutliers = new Map<number, number>();
  for (let kept = points; kept.length >= 4;) {
    const options = kept.map((p) => {
      const rest = kept.filter((q) => q !== p), line = fitLine(rest.map((q) => q.extraUm), rest.map((q) => q.excessDB));
      const at = (q: { extraUm: number }) => (line ? line.intercept + line.slope * q.extraUm : 0);
      return { p, off: p.excessDB - at(p), sse: rest.reduce((a, q) => a + (q.excessDB - at(q)) ** 2, 0) };
    });
    const best = options.reduce((a, b) => (b.sse < a.sse ? b : a));
    if (Math.abs(best.off) <= 1) break;
    cutOutliers.set(best.p.number, best.off);
    kept = kept.filter((q) => q !== best.p);
  }
  const fitted = points.filter((p) => !cutOutliers.has(p.number));
  const fit = fitted.length >= 2 ? fitLine(fitted.map((p) => p.extraUm), fitted.map((p) => p.excessDB)) : null;
  const assumedDBPerCm = calibrationProcess().propagation_loss_dB_per_cm;

  let bendDBPerHalfTurn: number | null = null;
  const bends = chip.structures.find((s) => s.kind === "bends"), br = bends && result(bends.number);
  if (bends && br && bends.halfTurns > loop.halfTurns) {
    const perUm = fit ? fit.slope : assumedDBPerCm / 1e4;
    bendDBPerHalfTurn = (br.excessDB - perUm * (bends.lengthUm - loop.lengthUm)) / (bends.halfTurns - loop.halfTurns);
  }

  // a coupler that passes almost no light has no meaningful split
  const lit = (n: number) => { const r = result(n); return r !== undefined && r.crossFraction !== undefined && Number.isFinite(r.excessDB) && r.excessDB <= 30; };
  const couplers = chip.structures.filter((s) => s.kind === "coupler" && lit(s.number))
    .map((s) => ({ number: s.number, lengthUm: s.params.coupling_length_um, gapUm: s.params.gap_um, measured: result(s.number)!.crossFraction!, expected: s.params.expected_cross_fraction }));
  // the gap most couplers share is the length sweep's
  const count = (g: number) => couplers.filter((c) => c.gapUm === g).length;
  const mainGap = couplers.map((c) => c.gapUm).reduce<number | undefined>((best, g) => (best === undefined || count(g) > count(best) ? g : best), undefined);
  const couplerSweep = couplers.filter((c) => c.gapUm === mainGap).sort((a, b) => a.lengthUm - b.lengthUm);
  const others = couplers.filter((c) => c.gapUm !== mainGap);
  // the main-gap coupler designed for the same split as the other-gap ones, so that the three show the trend with the gap
  const same = others.length ? couplerSweep.find((c) => Math.abs(c.expected - others[0].expected) < 0.05) : undefined;
  const couplerGaps = [...others, ...(same ? [same] : [])].sort((a, b) => a.gapUm - b.gapUm);

  // the coupling law from every coupler (not the interferometer, whose arms add an unknown phase)
  const process = calibrationProcess();
  const couplerPoints: CouplerPoint[] = chip.structures.filter((s) => s.kind === "coupler" && lit(s.number))
    .map((s) => ({ number: s.number, gapUm: s.params.gap_um, lengthUm: s.params.coupling_length_um, bendUm: s.params.bend_equivalent_um, measured: result(s.number)!.crossFraction! }));
  const cf = fitCoupling(couplerPoints, process.dc_kappa0_per_um, process.dc_g_decay_um);
  const coupling: CouplingFit | null = cf && {
    ...cf, assumedKappa0: process.dc_kappa0_per_um, assumedDecayUm: process.dc_g_decay_um,
    predicted: new Map(couplerPoints.map((c) => [c.number, crossShare(cf.kappa0, cf.decayUm, process.dc_g_decay_um, c)])),
  };

  const flags: DefectFlag[] = [];
  // the two loop-backs should agree: if not, a grating or the alignment differs between them
  if (loopDBm.length >= 2 && Math.max(...loopDBm) - Math.min(...loopDBm) > 1) {
    for (const n of loops.map((s) => s.number)) flags.push({ number: n, level: "check", text: `the loop-backs differ by ${(Math.max(...loopDBm) - Math.min(...loopDBm)).toFixed(1)} dB: a grating or the fibre alignment differs between them, and every loss is measured from their mean` });
  }
  const perUm = fit ? fit.slope : assumedDBPerCm / 1e4;
  for (const r of structures) {
    const s = chip.structures.find((x) => x.number === r.number)!;
    if (r.kind === "loopback") continue;
    if (!Number.isFinite(r.excessDB) || r.excessDB > 30) {
      flags.push(r.kind === "ring"
        ? { number: r.number, level: "check", text: "almost no light: the laser may sit on a ring resonance; measure again at another wavelength" }
        : { number: r.number, level: "defect", text: "almost no light: a broken waveguide, a grating that did not print, or the fibres missed it" });
      continue;
    }
    const off = cutOutliers.get(r.number);
    if (off !== undefined) {
      flags.push({ number: r.number, level: "defect", text: `${Math.abs(off).toFixed(1)} dB ${off > 0 ? "more" : "less"} loss than the other cut-backs predict for its length; left out of the propagation-loss fit` });
    } else if (r.kind === "coupler" || r.kind === "mzi") {
      const extra = r.excessDB - perUm * (s.lengthUm - loops[0].lengthUm);
      if (extra > 3) flags.push({ number: r.number, level: "defect", text: `${extra.toFixed(1)} dB more loss than its path length explains` });
      const p = coupling?.predicted.get(r.number);
      if (p !== undefined && r.crossFraction !== undefined && Math.abs(r.crossFraction - p) > 0.15)
        flags.push({ number: r.number, level: "check", text: `its split is ${(Math.abs(r.crossFraction - p) * 100).toFixed(0)} points from the coupling fitted to all the couplers: its gap or length may be off` });
    }
  }

  return {
    coupling, loopbackDBm: loopDBm, flags,
    unit, referenceDBm, loopbacks: loops.map((s) => s.number), structures,
    missing: chip.structures.filter((s) => !byNumber.has(s.number)).map((s) => s.number), unknown,
    cutback: { points, fit, dBPerCm: fit ? fit.slope * 1e4 : null, assumedDBPerCm, leftOut: [...cutOutliers.keys()] },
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
