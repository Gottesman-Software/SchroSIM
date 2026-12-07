// Wavelength sweep card of the Analysis window: settings, one line chart (transmission or detector
// statistics against wavelength) with a crosshair readout, and CSV export.
import { useEffect, useMemo, useState } from "react";
import type { CircuitDoc } from "../engine/circuit";
import { type SweepResult, defaultSweep, sweepCSV } from "../engine/sweep";
import { JobButton, useJob } from "./useJob";
import { NumericParameterEditor } from "./Editor";
import { LineChart, fileSlug, saveText } from "./LineChart";

type Quantity = "transmission" | "clicks" | "photons";
interface Series { name: string; values: number[] }

const MAX_SERIES = 8;
export const FLOOR_DB = -40;
const toDB = (t: number) => Math.max(FLOOR_DB, 10 * Math.log10(Math.max(t, 1e-30)));

export function seriesOf(r: SweepResult, q: Quantity): { series: Series[]; dropped: number; unit: string; fixed: number } {
  if (q === "transmission") {
    const all = Array.from({ length: r.lanes }, (_, m) => ({ name: `Lane ${m}`, values: r.points.map((p) => toDB(p.transmission[m])) }));
    // keep the lanes that receive light, strongest first by peak, but listed in lane order
    const ranked = all.map((s, m) => ({ m, peak: Math.max(...s.values) })).filter((x) => x.peak > FLOOR_DB).sort((a, b) => b.peak - a.peak);
    const keep = ranked.slice(0, MAX_SERIES).map((x) => x.m).sort((a, b) => a - b);
    return { series: keep.map((m) => all[m]), dropped: ranked.length - keep.length, unit: "dB", fixed: 2 };
  }
  const per = r.detectorLabels.map((label, k) => ({ name: label, values: r.points.map((p) => (q === "clicks" ? p.detectorClicks[k] : p.detectorPhotons[k])) }));
  const series = per.slice(0, q === "clicks" ? MAX_SERIES - 1 : MAX_SERIES);
  if (q === "clicks" && r.points[0]?.allClick !== null && r.detectorLabels.length > 1) {
    series.push({ name: r.detectorLabels.length === 2 ? "Coincidence" : "All detectors click", values: r.points.map((p) => p.allClick ?? 0) });
  }
  return { series, dropped: per.length - Math.min(per.length, q === "clicks" ? MAX_SERIES - 1 : MAX_SERIES), unit: "", fixed: 5 };
}

function Chart({ result, quantity }: { result: SweepResult; quantity: Quantity }) {
  const { series, dropped, unit, fixed } = useMemo(() => seriesOf(result, quantity), [result, quantity]);
  if (series.length === 0) return <div className="caption secondary">{quantity === "transmission" ? "No light reaches any lane from this input." : "Add SNSPD detectors to sweep detector statistics."}</div>;
  const flat = series.flatMap((s) => s.values);
  const range: [number, number] = quantity === "transmission"
    ? [Math.max(FLOOR_DB, Math.floor(Math.min(...flat, -3) / 5) * 5), 0]
    : [0, Math.max(...flat, 1e-12) * 1.05];
  return (
    <LineChart label="Wavelength sweep" xs={result.points.map((p) => p.wavelengthNm)} series={series} dropped={dropped} yRange={range}
      xLabel="Wavelength (nm)" yLabel={quantity === "transmission" ? "Transmission (dB)" : quantity === "clicks" ? "Click probability" : "Mean photons"}
      formatY={(v) => (quantity === "transmission" ? (v <= FLOOR_DB ? `< ${FLOOR_DB} dB` : `${v.toFixed(fixed)} ${unit}`) : v.toPrecision(4))}
      formatX={(x, i) => `${x.toFixed(3)} nm · ${result.points[i].detuningGHz >= 0 ? "+" : ""}${result.points[i].detuningGHz.toFixed(1)} GHz`} />
  );
}

export function SweepPanel({ doc, blocked, onLog, initial }: { doc: CircuitDoc; blocked: boolean; onLog: (line: string) => void; /** A sweep that Run already made at the default settings. */ initial?: SweepResult }) {
  const [opts, setOpts] = useState(defaultSweep);
  const [quantity, setQuantity] = useState<Quantity>("transmission");
  const [result, setResult] = useState<SweepResult | null>(initial ?? null);
  useEffect(() => { if (initial) setResult(initial); }, [initial]);
  const job = useJob();
  const runSweep = () => {
    job.run({ kind: "wavelengthSweep", doc, options: opts }, (r) => {
      setResult(r);
      onLog(`wavelength_sweep center=${opts.centerNm}nm span=±${opts.spanNm}nm points=${r.options.points} input_lane=${r.options.inputLane} (${r.elapsedMs.toFixed(0)} ms)`);
    });
  };
  const save = () => { if (result) saveText(`${fileSlug(doc.name)}.sweep.csv`, sweepCSV(result)); };
  const input = Math.min(opts.inputLane, doc.modes - 1);
  return (
    <div className="card panel-box" style={{ gridColumn: "1 / -1" }}>
      <div className="headline">Wavelength sweep</div>
      <div className="caption secondary">
        Evaluates the circuit around its design wavelength: path-length differences, the AMZI fringe and coupler dispersion change with wavelength; losses and heater settings stay fixed.
        Transmission sends classical light into one lane with the sources off.
      </div>
      <div className="sweep-controls">
        <NumericParameterEditor title="Design wavelength" unit="nm" value={opts.centerNm} range={[1200, 1700]} onChange={(centerNm) => setOpts({ ...opts, centerNm })} />
        <NumericParameterEditor title="Span (±)" unit="nm" value={opts.spanNm} range={[0.1, 50]} onChange={(spanNm) => setOpts({ ...opts, spanNm: Math.max(spanNm, 1e-3) })} />
        <NumericParameterEditor title="Points" integer value={opts.points} range={[11, 1001]} onChange={(points) => setOpts({ ...opts, points: Math.min(Math.max(Math.round(points), 2), 5001) })} />
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <label className="kv" style={{ alignItems: "center", gap: 8 }}>
          <span>Input lane</span>
          <select className="select" value={input} onChange={(e) => setOpts({ ...opts, inputLane: Number(e.target.value) })}>
            {Array.from({ length: doc.modes }, (_, m) => <option key={m} value={m}>Mode {m}</option>)}
          </select>
        </label>
        <div className="seg">
          {([["transmission", "Transmission"], ["clicks", "Detector clicks"], ["photons", "Mean photons"]] as [Quantity, string][]).map(([q, label]) => (
            <button key={q} className={quantity === q ? "on" : ""} onClick={() => setQuantity(q)}>{label}</button>
          ))}
        </div>
        <JobButton job={job} label="Run Sweep" disabled={blocked} onRun={runSweep} />
        <button className="btn" disabled={!result} onClick={save}>Export CSV</button>
        {result && <span className="caption secondary">{result.options.points} points · {result.elapsedMs.toFixed(0)} ms</span>}
      </div>
      {result ? <Chart result={result} quantity={quantity} /> : <div className="caption secondary">{blocked ? "Fix validation errors before running a sweep." : "Run the sweep to plot the spectrum."}</div>}
    </div>
  );
}
