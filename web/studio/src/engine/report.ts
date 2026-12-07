// The decision summary of the analysis report: one line per question that has to be settled before
// a circuit goes further, each with a status. Only facts decide a status:
//   fail  something that blocks: a validation error, a broken foundry rule, a layout that does not
//         fit or breaks one of this tool's own layout checks, a run that did not complete;
//   open  not known yet, because the study was not run;
//   ok    checked and in order;
//   info  a figure to judge, for which this tool has no limit of its own (loss, power, spread).

import { budgetOf } from "./budget";
import { type CircuitDoc, type RunResult } from "./circuit";
import { type Layout, layoutOf, layoutProcesses } from "./gds";
import { extrema } from "./paramsweep";
import { FOUNDRY_PROCESS, type Studies, type StudyName, studyLabels } from "./studies";

export type Status = "ok" | "fail" | "open" | "info";
export interface DecisionItem { id: string; title: string; status: Status; value: string; detail?: string }
export interface DecisionSummary {
  items: DecisionItem[];
  /** Items that block. */
  blocking: number;
  /** Items not known yet. */
  open: number;
  /** One sentence that says where the circuit stands. */
  headline: string;
}
export interface ReportInput {
  doc: CircuitDoc;
  result: RunResult | null;
  studies: Studies;
  /** Validation issues of the circuit. */
  errors: number;
  warnings: number;
  /** The circuit's layout for the foundry process (made here when left out). */
  layout?: Layout | null;
}

const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 2 : 1)} %`;
const sig = (v: number, n = 4) => (v === 0 ? "0" : Math.abs(v) >= 1e4 || Math.abs(v) < 1e-3 ? v.toExponential(n - 1) : String(Number(v.toPrecision(n))));

export function decisionSummary(input: ReportInput): DecisionSummary {
  const { doc, result, studies, errors, warnings } = input, items: DecisionItem[] = [];
  const pending = (name: StudyName): DecisionItem | null => {
    const title = studyLabels[name];
    if (studies.errors[name]) return { id: name, title, status: "fail", value: "the study failed", detail: studies.errors[name] };
    if (studies.skipped[name]) return { id: name, title, status: "info", value: "does not apply", detail: studies.skipped[name] };
    if (studies.running.includes(name)) return { id: name, title, status: "open", value: "still running" };
    return studies[name] ? null : { id: name, title, status: "open", value: "not run", detail: "Press Run to start it." };
  };

  items.push({
    id: "validation", title: "Validation", status: errors ? "fail" : "ok",
    value: `${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}`,
    detail: errors ? "The circuit does not compile; fix the errors in the Validation Console." : warnings ? "Warnings do not stop a run; read them in the Validation Console." : undefined,
  });
  items.push(result
    ? { id: "simulation", title: "Simulation", status: "ok", value: `mean photon number ${sig(result.meanPhotonNumber, 5)}${result.clicks ? `; P(no click) ${sig(result.clicks.noClickProbability, 4)}` : ""}`, detail: `${result.fock ? "Fock" : "Gaussian"} engine, ${result.gateCount} gates` }
    : { id: "simulation", title: "Simulation", status: errors ? "fail" : "open", value: errors ? "blocked by validation errors" : "no result" });

  if (doc.components.length > 0) {
    const budget = budgetOf(doc);
    items.push(budget.worst
      ? {
          id: "loss", title: "Loss to the detector", status: "info", value: `${budget.worst.totalDB.toFixed(2)} dB on the worst lane; ${pct(budget.worst.transmission)} of the photons are detected`,
          detail: `Lane ${budget.worst.lane}${budget.worst.source ? `, ${budget.worst.source}` : ""} to ${budget.worst.detector}. Largest measurable squeezing through this loss: ${Number.isFinite(budget.worst.squeezingLimitDB) ? `${budget.worst.squeezingLimitDB.toFixed(2)} dB` : "no limit"}.`,
        }
      : { id: "loss", title: "Loss to the detector", status: "info", value: "no lane ends in a detector" });
    items.push(budget.heaters.count > 0
      ? { id: "heaters", title: "Heater power", status: "info", value: `${budget.heaters.setW.toFixed(2)} W at the set phases (${budget.heaters.count} heater${budget.heaters.count === 1 ? "" : "s"})`, detail: `Largest single heater ${budget.heaters.maxMW.toFixed(0)} mW; ${budget.heaters.allPiW.toFixed(2)} W with every heater at π (${doc.process.heater_P_pi_mW} mW per π).` }
      : { id: "heaters", title: "Heater power", status: "info", value: "no heaters" });
  }

  const mc = studies.monteCarlo;
  items.push(pending("monteCarlo") ?? {
    id: "monteCarlo", title: "Spread under fabrication noise", status: "info",
    value: `mean photon number ${sig(mc!.meanPhotonNumber.mean, 5)} ± ${sig(mc!.meanPhotonNumber.std, 3)} (${mc!.meanPhotonNumber.mean ? pct(mc!.meanPhotonNumber.std / Math.abs(mc!.meanPhotonNumber.mean)) : "n/a"})`,
    detail: `${mc!.samples} samples${mc!.noClickProbability ? `; P(no click) ${sig(mc!.noClickProbability.mean)} ± ${sig(mc!.noClickProbability.std, 3)}` : ""}.`,
  });

  const sweep = studies.wavelengthSweep;
  const wavelength = pending("wavelengthSweep");
  if (wavelength) items.push(wavelength);
  else {
    // the output lane that receives the most light at the design wavelength, and how it varies over the span
    const centre = sweep!.points[Math.floor(sweep!.points.length / 2)], lane = centre.transmission.indexOf(Math.max(...centre.transmission));
    const dB = (t: number) => 10 * Math.log10(Math.max(t, 1e-30)), all = sweep!.points.map((p) => dB(p.transmission[lane]));
    items.push(Math.max(...centre.transmission) > 1e-12
      ? { id: "wavelengthSweep", title: "Wavelength dependence", status: "info", value: `lane ${lane}: ${dB(centre.transmission[lane]).toFixed(2)} dB at ${sweep!.options.centerNm} nm, ${Math.min(...all).toFixed(2)} to ${Math.max(...all).toFixed(2)} dB over ±${sweep!.options.spanNm} nm`, detail: `Classical light into lane ${sweep!.options.inputLane}, sources off; the lane shown receives the most light at the design wavelength.` }
      : { id: "wavelengthSweep", title: "Wavelength dependence", status: "info", value: `no light reaches any lane from lane ${sweep!.options.inputLane}` });
  }

  const param = studies.parameterSweep, parameter = pending("parameterSweep");
  if (parameter) items.push(parameter);
  else {
    const series = param!.groups[0]?.series[param!.groups[0].series.length - 1], ex = series ? extrema(param!.values, series) : null, unit = param!.target.unit ? ` ${param!.target.unit}` : "";
    items.push({
      id: "parameterSweep", title: `Sweep of ${param!.target.label.toLowerCase()}`, status: "info",
      value: ex ? `${series!.name} is largest (${sig(ex.max.y)}) at ${sig(ex.max.x)}${unit}` : "no valid point in the range",
      detail: `${param!.values.length} points from ${sig(param!.from)} to ${sig(param!.to)}${unit}${param!.invalid ? `; ${param!.invalid} did not validate` : ""}.`,
    });
  }

  const drc = studies.foundryRules, rules = pending("foundryRules");
  if (rules) items.push({ ...rules, title: "Foundry pre-DRC rules" });
  else {
    const broken = drc!.rules.filter((r) => r.count);
    items.push(drc!.violations === 0
      ? { id: "foundryRules", title: "Foundry pre-DRC rules", status: "ok", value: `all ${drc!.rules.length} rules pass`, detail: "A pre-check made here; the foundry runs its own full DRC on a submitted design." }
      : { id: "foundryRules", title: "Foundry pre-DRC rules", status: "fail", value: `${drc!.violations} violation${drc!.violations === 1 ? "" : "s"} of ${broken.length} of ${drc!.rules.length} rules`, detail: broken.map((r) => `${r.name}: ${r.count}`).join("; ") });
  }

  if (doc.components.length > 0) {
    const layout = input.layout ?? layoutOf(doc, null, FOUNDRY_PROCESS), failed = layout.checks.filter((c) => !c.ok);
    const [x0, y0, x1, y1] = layout.bbox, area = layoutProcesses[layout.process].designAreaUm;
    items.push({
      id: "layout", title: "Chip layout", status: failed.length ? "fail" : "ok",
      value: `${((x1 - x0) / 1000).toFixed(2)} × ${((y1 - y0) / 1000).toFixed(2)} mm${layout.rows > 1 ? ` in ${layout.rows} rows` : ""}; ${layout.checks.length - failed.length} of ${layout.checks.length} layout checks pass`,
      detail: failed.length ? `Not met: ${failed.map((c) => c.name.toLowerCase()).join(", ")}.` : area ? `Fits the ${(area[0] / 1000).toFixed(2)} × ${(area[1] / 1000).toFixed(2)} mm design area of ${layoutProcesses[layout.process].name}.` : undefined,
    });
  }

  const blocking = items.filter((i) => i.status === "fail").length, open = items.filter((i) => i.status === "open").length;
  const headline = blocking
    ? `${blocking} item${blocking === 1 ? "" : "s"} block${blocking === 1 ? "s" : ""} this circuit: ${items.filter((i) => i.status === "fail").map((i) => i.title.toLowerCase()).join(", ")}.`
    : open
      ? `Nothing blocks so far, but ${open} item${open === 1 ? " is" : "s are"} not known yet: ${items.filter((i) => i.status === "open").map((i) => i.title.toLowerCase()).join(", ")}.`
      : "Nothing that this tool checks blocks the circuit. The figures marked for judgement are yours to weigh.";
  return { items, blocking, open, headline };
}
