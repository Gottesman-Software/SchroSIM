// Parameter sweep card of the Analysis window: pick one parameter of the circuit, run it over a
// range, plot a figure of merit, read off the best value and (optionally) apply it to the circuit.
import { useMemo, useState } from "react";
import type { CircuitDoc } from "../engine/circuit";
import { type ParameterSweepResult, type SweepTarget, extrema, parameterSweepCSV, sweepParameter, sweepTargets } from "../engine/paramsweep";
import { NumericParameterEditor } from "./Editor";
import { LineChart, fileSlug, saveText } from "./LineChart";

interface Props { doc: CircuitDoc; blocked: boolean; onLog: (line: string) => void; onApply: (target: SweepTarget, value: number) => void }

const num = (v: number) => (Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(3) : Number(v.toPrecision(5)).toString());

export function ParameterSweepPanel({ doc, blocked, onLog, onApply }: Props) {
  const targets = useMemo(() => sweepTargets(doc), [doc]);
  const [id, setId] = useState<string>("");
  const target = targets.find((t) => t.id === id) ?? targets.find((t) => t.id === "process:pump_energy_nJ_at_fibre") ?? targets[0];
  const [range, setRange] = useState<{ id: string; from: number; to: number } | null>(null);
  // Default range: the editor range, or a window around the current value when that range is much wider.
  const wide = !!target && target.value > 0 && target.max - target.min > 8 * target.value;
  const from = range && range.id === target?.id ? range.from : wide ? Math.max(target.min, target.value / 5) : target?.min ?? 0;
  const to = range && range.id === target?.id ? range.to : wide ? Math.min(target.max, target.value * 1.5) : target?.max ?? 1;
  const [points, setPoints] = useState(101);
  const [groupId, setGroupId] = useState("clicks");
  const [seriesName, setSeriesName] = useState("");
  const [result, setResult] = useState<ParameterSweepResult | null>(null);
  const [busy, setBusy] = useState(false);
  if (!target) return null;

  const groups = [...new Set(targets.map((t) => t.group))];
  const runSweep = () => {
    setBusy(true);
    setTimeout(() => {
      const r = sweepParameter(doc, target, { from, to, points });
      setResult(r); setBusy(false);
      onLog(`parameter_sweep "${target.group}: ${target.label}" from=${num(from)} to=${num(to)} points=${r.values.length} (${r.elapsedMs.toFixed(0)} ms)`);
    }, 20);
  };
  const group = result?.groups.find((g) => g.id === groupId) ?? result?.groups[0];
  const pick = group?.series.find((s) => s.name === seriesName) ?? group?.series[0];
  const ex = result && pick ? extrema(result.values, pick) : null;
  const flat = group ? group.series.flatMap((s) => s.values.filter((v): v is number => v !== null && Number.isFinite(v))) : [];
  const lo = flat.length ? Math.min(...flat) : 0, hi = flat.length ? Math.max(...flat) : 1;
  const pad = (hi - lo) * 0.05 || Math.abs(hi) * 0.05 || 0.05;
  const yRange: [number, number] = [lo >= 0 && lo - pad < 0 ? 0 : lo - pad, hi + pad];
  const current = result && targets.find((t) => t.id === result.target.id);
  const unit = target.unit ? ` ${target.unit}` : "";
  return (
    <div className="card panel-box" style={{ gridColumn: "1 / -1" }}>
      <div className="headline">Parameter sweep</div>
      <div className="caption secondary">Runs the circuit over a range of one parameter and records the detector figures of merit at each value. Every point is a full run; values that fail validation are left blank.</div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <label className="kv" style={{ alignItems: "center", gap: 8 }}>
          <span>Parameter</span>
          <select className="select" style={{ maxWidth: 420 }} value={target.id} onChange={(e) => { setId(e.target.value); setRange(null); }} aria-label="Parameter to sweep">
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {targets.filter((t) => t.group === g).map((t) => <option key={t.id} value={t.id}>{t.label}{t.unit ? ` [${t.unit}]` : ""}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <span className="caption secondary">now {num(target.value)}{unit}</span>
      </div>
      <div className="sweep-controls">
        <NumericParameterEditor title="From" unit={target.unit} value={from} range={[target.min, target.max]} onChange={(v) => setRange({ id: target.id, from: v, to })} />
        <NumericParameterEditor title="To" unit={target.unit} value={to} range={[target.min, target.max]} onChange={(v) => setRange({ id: target.id, from, to: v })} />
        <NumericParameterEditor title="Points" integer value={points} range={[11, 501]} onChange={(v) => setPoints(Math.min(Math.max(Math.round(v), 2), 2001))} />
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn prominent" disabled={blocked || busy || from === to} onClick={runSweep}>{busy ? "Running…" : "Run Sweep"}</button>
        <button className="btn" disabled={!result} onClick={() => result && saveText(`${fileSlug(doc.name)}.parameter-sweep.csv`, parameterSweepCSV(result))}>Export CSV</button>
        {result && result.groups.length > 0 && (
          <div className="seg">
            {result.groups.map((g) => <button key={g.id} className={group?.id === g.id ? "on" : ""} onClick={() => { setGroupId(g.id); setSeriesName(""); }}>{g.label}</button>)}
          </div>
        )}
        {result && <span className="caption secondary">{result.values.length} points · {result.elapsedMs.toFixed(0)} ms{result.invalid > 0 ? ` · ${result.invalid} outside the valid range` : ""}</span>}
      </div>
      {result && group ? (
        <>
          <LineChart label="Parameter sweep" xs={result.values} series={group.series} yRange={yRange}
            xLabel={`${result.target.label}${result.target.unit ? ` (${result.target.unit})` : ""}`} yLabel={group.axis}
            formatY={(v) => v.toPrecision(5)} formatX={(x) => `${result.target.label} = ${num(x)}${result.target.unit ? ` ${result.target.unit}` : ""}`} />
          {ex && pick && (
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }} className="caption">
              {group.series.length > 1 && (
                <select className="select" value={pick.name} onChange={(e) => setSeriesName(e.target.value)} aria-label="Series for the optimum">
                  {group.series.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                </select>
              )}
              <span>Highest <b className="mono">{ex.max.y.toPrecision(5)}</b> at <b className="mono">{num(ex.max.x)}{result.target.unit ? ` ${result.target.unit}` : ""}</b></span>
              <button className="btn" disabled={!current} onClick={() => current && onApply(current, ex.max.x)}>Set to this value</button>
              <span>Lowest <b className="mono">{ex.min.y.toPrecision(5)}</b> at <b className="mono">{num(ex.min.x)}{result.target.unit ? ` ${result.target.unit}` : ""}</b></span>
              <button className="btn" disabled={!current} onClick={() => current && onApply(current, ex.min.x)}>Set to this value</button>
            </div>
          )}
        </>
      ) : <div className="caption secondary">{blocked ? "Fix validation errors before running a sweep." : result ? "No detector figures to plot: add SNSPD detectors." : "Pick a parameter and run the sweep."}</div>}
    </div>
  );
}
