// The studies that Run starts besides the simulation itself, each at the default settings of its
// card in the Analysis window: Monte Carlo, the wavelength sweep, a parameter sweep and the
// foundry rule check of the layout. (The loss and power budget needs no job: it is read off the
// circuit when the Analysis window is drawn.)

import { type CircuitDoc, type MonteCarloOptions, type MonteCarloResult, isFockPath } from "./circuit";
import type { DrcReport } from "./drc";
import { type ProcessId, layoutOf } from "./gds";
import type { JobRequest } from "./jobs";
import { DEFAULT_SWEEP_POINTS, type ParameterSweepResult, defaultSweepRange, defaultSweepTarget, sweepTargets } from "./paramsweep";
import { type SweepResult, defaultSweep } from "./sweep";

export type StudyName = "monteCarlo" | "wavelengthSweep" | "parameterSweep" | "foundryRules";
export const studyLabels: Record<StudyName, string> = { monteCarlo: "Monte Carlo", wavelengthSweep: "Wavelength sweep", parameterSweep: "Parameter sweep", foundryRules: "Foundry rules" };

/** The Monte Carlo card's default settings (the seed is the circuit's). */
export const defaultMonteCarlo = { samples: 200, phaseSigma: 0.02, etaSigma: 0.01 };
/** The process whose foundry rules are checked: the only one with a rule set. */
export const FOUNDRY_PROCESS: ProcessId = "cornerstone_sin300";

export interface Studies {
  /** Studies still running. */
  running: StudyName[];
  /** Studies that failed, with the reason. */
  errors: Partial<Record<StudyName, string>>;
  /** Studies that do not apply to this circuit, with the reason. */
  skipped: Partial<Record<StudyName, string>>;
  monteCarlo?: MonteCarloResult;
  wavelengthSweep?: SweepResult;
  parameterSweep?: ParameterSweepResult;
  foundryRules?: DrcReport;
}
export const noStudies = (): Studies => ({ running: [], errors: {}, skipped: {} });

/** The jobs to start for a circuit, and the studies that do not apply to it. */
export function defaultStudies(doc: CircuitDoc, seed: number): { jobs: { name: StudyName; request: JobRequest }[]; skipped: Studies["skipped"] } {
  const jobs: { name: StudyName; request: JobRequest }[] = [], skipped: Studies["skipped"] = {};
  if (isFockPath(doc)) {
    skipped.monteCarlo = skipped.wavelengthSweep = "runs on the Gaussian engine; this circuit has a Fock or cat state";
  } else {
    const options: MonteCarloOptions = { ...defaultMonteCarlo, seed };
    jobs.push({ name: "monteCarlo", request: { kind: "monteCarlo", doc, options } });
    jobs.push({ name: "wavelengthSweep", request: { kind: "wavelengthSweep", doc, options: defaultSweep() } });
  }
  const target = defaultSweepTarget(sweepTargets(doc));
  if (target) jobs.push({ name: "parameterSweep", request: { kind: "parameterSweep", doc, targetId: target.id, options: { ...defaultSweepRange(target), points: DEFAULT_SWEEP_POINTS } } });
  else skipped.parameterSweep = "the circuit has no parameter to sweep";
  if (doc.components.length > 0) jobs.push({ name: "foundryRules", request: { kind: "foundryRules", layout: layoutOf(doc, null, FOUNDRY_PROCESS) } });
  else skipped.foundryRules = "the circuit has no photonic components, so there is no layout";
  return { jobs, skipped };
}
