// Parameter sweep: the circuit run over a range of one parameter (a component parameter, a gate
// parameter or a process value), with the detector figures of merit recorded at each value.
// Every point is a normal run of the circuit with that one value changed, so the sweep carries no
// approximation of its own.

import { exactShots, shotStatistics } from "./shots";
import { type CanvasGate, type CircuitDoc, type Progress, gateInfo, materialize, run, validate } from "./circuit";
import { type PhotonicProcess, kindInfo, processFields, spectralFields } from "./photonic";
import { heraldedStatisticsMulti } from "./pnr";

export interface SweepTarget {
  id: string;
  /** Group shown in the picker: the component, the gate or "Process". */
  group: string;
  label: string;
  unit: string;
  /** Current value in the circuit. */
  value: number;
  /** Suggested range (the parameter's editor range). */
  min: number;
  max: number;
  /** The circuit with this parameter set to `v`. */
  apply: (doc: CircuitDoc, v: number) => CircuitDoc;
}

/** Every numeric parameter of the circuit that can be swept. */
export function sweepTargets(doc: CircuitDoc): SweepTarget[] {
  const out: SweepTarget[] = [];
  for (const c of doc.components) {
    for (const s of kindInfo(c.kind).params) {
      out.push({
        id: `component:${c.id}:${s.key}`, group: `${c.label} (${kindInfo(c.kind).name}, lane ${c.mode})`, label: s.label, unit: s.unit,
        value: c.params[s.key] ?? s.default, min: s.min, max: s.max,
        apply: (d, v) => ({ ...d, components: d.components.map((x) => (x.id === c.id ? { ...x, params: { ...x.params, [s.key]: v } } : x)) }),
      });
    }
  }
  for (const g of doc.gates) {
    const info = gateInfo(g.kind);
    for (const [key, p] of [["a", info.paramA], ["b", info.paramB]] as ["a" | "b", typeof info.paramA][]) {
      if (!p) continue;
      out.push({
        id: `gate:${g.id}:${key}`, group: `${info.name} (lane ${g.mode}, slot ${g.slot})`, label: p.label, unit: "",
        value: g[key], min: p.min, max: p.max,
        apply: (d, v) => ({ ...d, gates: d.gates.map((x): CanvasGate => (x.id === g.id ? { ...x, [key]: v } : x)) }),
      });
    }
  }
  for (const f of [...processFields, ...spectralFields]) {
    out.push({
      id: `process:${f.key}`, group: "Process", label: f.label, unit: f.unit, value: doc.process[f.key], min: f.min, max: f.max,
      apply: (d, v) => ({ ...d, process: { ...d.process, [f.key]: v } as PhotonicProcess }),
    });
  }
  return out;
}

export interface MetricSeries { name: string; values: (number | null)[] }
export interface MetricGroup { id: string; label: string; axis: string; series: MetricSeries[] }

export interface ParameterSweepResult {
  target: { id: string; group: string; label: string; unit: string };
  from: number;
  to: number;
  values: number[];
  groups: MetricGroup[];
  /** Points at which the circuit did not validate (the metrics are null there). */
  invalid: number;
  elapsedMs: number;
}

export interface ParameterSweepOptions { from: number; to: number; points: number; signal?: number; herald?: number }

const MAX_SERIES = 8;

export function sweepParameter(doc: CircuitDoc, target: SweepTarget, options: ParameterSweepOptions, onProgress?: Progress): ParameterSweepResult {
  const t0 = performance.now();
  const n = Math.max(2, Math.round(options.points));
  const values = Array.from({ length: n }, (_, i) => options.from + ((options.to - options.from) * i) / (n - 1));
  const groups: MetricGroup[] = [];
  const series = (groupId: string, label: string, axis: string, name: string): (number | null)[] => {
    let g = groups.find((x) => x.id === groupId);
    if (!g) groups.push((g = { id: groupId, label, axis, series: [] }));
    let s = g.series.find((x) => x.name === name);
    if (!s) g.series.push((s = { name, values: new Array<number | null>(n).fill(null) }));
    return s.values;
  };
  let invalid = 0;
  values.forEach((v, i) => {
    onProgress?.(i, n);
    const d = target.apply(doc, v);
    if (validate(d).some((issue) => issue.severity === "error")) { invalid++; return; }
    const r = run(d);
    const put = (groupId: string, label: string, axis: string, name: string, value: number | null) => { series(groupId, label, axis, name)[i] = value; };
    const dets = r.pnr?.detectors.slice(0, MAX_SERIES - 1) ?? [];
    dets.forEach((det) => put("clicks", "Detector clicks", "Click probability", det.label, 1 - det.probabilities[0]));
    if (r.clicks && r.detectors.length > 1) {
      // distribution[k] = P(exactly k detectors click)
      put("clicks", "Detector clicks", "Click probability", r.detectors.length === 2 ? "Coincidence" : "All detectors click", r.clicks.distribution[r.detectors.length]);
    }
    dets.forEach((det) => put("photons", "Mean photons", "Mean photons", det.label, det.mean));
    if (r.detectors.length === 0) {
      put("photons", "Mean photons", "Mean photons", "All lanes", r.meanPhotonNumber);
      if (r.measurements.length) put("photons", "Mean photons", "Mean photons", "Lanes not measured", r.perMode.reduce((acc, p) => acc + (p.measured ? 0 : p.meanPhotons), 0));
    }
    // noise of each measured quadrature relative to vacuum (exact, not the sampled outcome)
    const dB = (v: number, vacuum: number) => 10 * Math.log10(v / vacuum);
    for (const m of r.measurements.slice(0, MAX_SERIES)) {
      const group = ["noise", "Measured noise", "Noise relative to vacuum (dB)"] as const;
      if (m.kind === "homodyne") put(...group, `Lane ${m.mode} homodyne`, dB(m.cov[0], 0.5));
      else {
        put(...group, `Lane ${m.mode} heterodyne q`, dB(m.cov[0], 1));
        put(...group, `Lane ${m.mode} heterodyne p`, dB(m.cov[3], 1));
      }
    }
    dets.forEach((det) => put("g2", "g2(0)", "g2(0)", det.label, det.g2));
    if (r.detectors.length > 1) {
      const s = Math.min(options.signal ?? 0, r.detectors.length - 1);
      let h = Math.min(options.herald ?? 1, r.detectors.length - 1);
      if (h === s) h = (s + 1) % r.detectors.length;
      const her = heraldedStatisticsMulti(r.states, r.detectors[s], r.detectors[h]);
      const label = `Heralded source (${r.detectors[s].label} | ${r.detectors[h].label})`;
      put("heralded", label, "Probability", "Heralding efficiency", her?.heraldingEfficiency ?? null);
      put("heralded", label, "Probability", "P(1 photon | herald)", her?.singlePhotonProbability ?? null);
      put("heralded", label, "Probability", "P(herald click)", her?.heraldProbability ?? null);
      put("heralded-g2", "Heralded g2(0)", "Heralded g2(0)", `${r.detectors[s].label} | ${r.detectors[h].label}`, her?.g2 ?? null);
    }
    // fidelity over all shots with the default target (exact; skipped when it would need sampling)
    if (r.measurements.length && exactShots(materialize(d))) {
      const shots = shotStatistics(d);
      if (shots?.fidelity) put("fidelity", "Fidelity over shots", "Fidelity", `Lane ${shots.fidelity.mode} with the coherent state (${shots.fidelity.q.toFixed(3)}, ${shots.fidelity.p.toFixed(3)})`, shots.fidelity.value);
    }
    if (r.spectral) put("purity", "Spectral purity", "Purity", "Spectral purity", r.spectral.purity);
  });
  return {
    target: { id: target.id, group: target.group, label: target.label, unit: target.unit },
    from: options.from, to: options.to, values, groups, invalid, elapsedMs: performance.now() - t0,
  };
}

/** Largest and smallest value of a series and where they occur (ignoring missing points). */
export function extrema(values: number[], series: MetricSeries): { max: { x: number; y: number }; min: { x: number; y: number } } | null {
  let hi = -1, lo = -1;
  series.values.forEach((y, i) => {
    if (y === null || !Number.isFinite(y)) return;
    if (hi < 0 || y > (series.values[hi] as number)) hi = i;
    if (lo < 0 || y < (series.values[lo] as number)) lo = i;
  });
  if (hi < 0) return null;
  return { max: { x: values[hi], y: series.values[hi] as number }, min: { x: values[lo], y: series.values[lo] as number } };
}

/** The sweep as CSV: one row per parameter value, one column per metric. */
export function parameterSweepCSV(r: ParameterSweepResult): string {
  const cols = r.groups.flatMap((g) => g.series.map((s) => ({ name: `${g.label}: ${s.name}`, values: s.values })));
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const head = [quote(`${r.target.group}: ${r.target.label}${r.target.unit ? ` [${r.target.unit}]` : ""}`), ...cols.map((c) => quote(c.name))];
  const rows = r.values.map((v, i) => [v, ...cols.map((c) => c.values[i] ?? "")].join(","));
  return [head.join(","), ...rows].join("\n") + "\n";
}

/**
 * The sweep the Analysis window offers first: the pump energy when the circuit has a source (else the
 * first parameter), over its editor range, or over a window around the present value when that range
 * is much wider.
 */
export function defaultSweepRange(target: SweepTarget): { from: number; to: number } {
  const wide = target.value > 0 && target.max - target.min > 8 * target.value;
  return { from: wide ? Math.max(target.min, target.value / 5) : target.min, to: wide ? Math.min(target.max, target.value * 1.5) : target.max };
}
export const DEFAULT_SWEEP_POINTS = 101;
export function defaultSweepTarget(targets: SweepTarget[]): SweepTarget | undefined {
  return targets.find((t) => t.id === "process:pump_energy_nJ_at_fibre") ?? targets[0];
}
