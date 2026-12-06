// Wavelength sweep: the circuit evaluated at a set of offsets from its design wavelength.
//
// Dispersion model (first order, relative to the design point, where every result equals the normal run):
//   - a waveguide length L adds the phase 2 pi n_g L df / c, which is the textbook
//     phi(lambda) = 2 pi n_eff(lambda) L / lambda with n_eff linear in lambda and group index n_g;
//   - the AMZI demultiplexer is evaluated at its signal and idler frequencies shifted by df;
//   - coupler angles scale by 1 + s dlambda (process parameter, 0 by default);
//   - losses, heater phases, detector efficiencies and the ring sources do not change: the sweep is the
//     experiment in which the source wavelength is tuned and the rest of the chip is left alone.
//
// Two kinds of result per wavelength:
//   - the classical power transmission from one input lane to every lane (sources switched off);
//   - the detector statistics of the full circuit.

import { simulate } from "./gaussian";
import { type CircuitDoc, type Progress, materialize, simulateModes, spectralSummary } from "./circuit";
import { C_UM_GHZ, type Detuning, detectorsOf } from "./photonic";
import { clickStatisticsMulti } from "./clicks";
import { pnrStatisticsMulti } from "./pnr";

export interface SweepOptions {
  /** Design wavelength, where the detuning is zero. */
  centerNm: number;
  /** Half width of the sweep: wavelengths run from center - span to center + span. */
  spanNm: number;
  points: number;
  /** Lane the classical light is injected into for the transmission spectrum. */
  inputLane: number;
}

export const defaultSweep = (): SweepOptions => ({ centerNm: 1550, spanNm: 10, points: 201, inputLane: 0 });

export interface SweepPoint {
  wavelengthNm: number;
  detuningGHz: number;
  /** Power transmission from the input lane to each lane (linear). */
  transmission: number[];
  /** Mean photon number at each detector. */
  detectorPhotons: number[];
  /** Click probability of each detector. */
  detectorClicks: number[];
  /** Probability that every detector clicks (the coincidence probability for two detectors); null without click statistics. */
  allClick: number | null;
}

export interface SweepResult {
  options: SweepOptions;
  lanes: number;
  detectorLabels: string[];
  points: SweepPoint[];
  elapsedMs: number;
}

/** Frequency and wavelength offset of `wavelengthNm` from the design wavelength. */
export function detuningAt(centerNm: number, wavelengthNm: number): Detuning {
  // nm -> um: 1e-3; f = c / lambda
  return { detuningGHz: C_UM_GHZ / (wavelengthNm * 1e-3) - C_UM_GHZ / (centerNm * 1e-3), shiftNm: wavelengthNm - centerNm };
}

/**
 * Complex amplitude transmission from `inputLane` to every lane with all sources off: the mean of a
 * coherent state sent through the passive circuit. Returns [re, im] per lane.
 */
export function transferColumn(doc: CircuitDoc, inputLane: number, detuning: Detuning): [number, number][] {
  const gates = materialize(doc, doc.components, { ringScale: 0, primary: false, detuning });
  const state = simulate(doc.modes, [{ type: "displace", q: 1, p: 0, mode: inputLane }, ...gates]);
  return Array.from({ length: doc.modes }, (_, m) => [state.mean[2 * m], state.mean[2 * m + 1]] as [number, number]);
}

export function sweep(doc: CircuitDoc, options: SweepOptions, onProgress?: Progress): SweepResult {
  const t0 = performance.now();
  const n = Math.max(2, Math.round(options.points));
  const input = Math.min(Math.max(Math.round(options.inputLane), 0), doc.modes - 1);
  const detectors = detectorsOf(doc.components);
  const spectral = spectralSummary(doc);
  const points: SweepPoint[] = [];
  for (let i = 0; i < n; i++) {
    onProgress?.(i, n);
    const wavelengthNm = options.centerNm - options.spanNm + (2 * options.spanNm * i) / (n - 1);
    const detuning = detuningAt(options.centerNm, wavelengthNm);
    const transmission = transferColumn(doc, input, detuning).map(([re, im]) => re * re + im * im);
    const states = simulateModes(doc, spectral, doc.components, detuning);
    const pnr = pnrStatisticsMulti(states, detectors, 0);
    const clicks = detectors.length <= 16 ? clickStatisticsMulti(states, detectors, 1 << Math.min(detectors.length, 16)) : null;
    const all = clicks?.topPatterns.find((p) => !p.bits.includes("0"))?.probability ?? null;
    points.push({
      wavelengthNm,
      detuningGHz: detuning.detuningGHz,
      transmission,
      detectorPhotons: pnr ? pnr.detectors.map((d) => d.mean) : [],
      detectorClicks: pnr ? pnr.detectors.map((d) => 1 - d.probabilities[0]) : [],
      allClick: detectors.length > 0 ? all : null,
    });
  }
  return { options: { ...options, points: n, inputLane: input }, lanes: doc.modes, detectorLabels: detectors.map((d) => d.label), points, elapsedMs: performance.now() - t0 };
}

/** The sweep as CSV (one row per wavelength). */
export function sweepCSV(r: SweepResult): string {
  const head = [
    "wavelength_nm", "detuning_GHz",
    ...Array.from({ length: r.lanes }, (_, m) => `T_lane${m}_from_lane${r.options.inputLane}`),
    ...r.detectorLabels.map((l) => `mean_photons_${l}`),
    ...r.detectorLabels.map((l) => `p_click_${l}`),
    "p_all_click",
  ];
  const rows = r.points.map((p) => [p.wavelengthNm, p.detuningGHz, ...p.transmission, ...p.detectorPhotons, ...p.detectorClicks, p.allClick ?? ""].join(","));
  return [head.join(","), ...rows].join("\n") + "\n";
}
