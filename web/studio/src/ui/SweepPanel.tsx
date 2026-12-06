// Wavelength sweep card of the Analysis window: settings, one line chart (transmission or detector
// statistics against wavelength) with a crosshair readout, and CSV export.
import { useMemo, useRef, useState } from "react";
import type { CircuitDoc } from "../engine/circuit";
import { type SweepResult, defaultSweep, sweep, sweepCSV } from "../engine/sweep";
import { NumericParameterEditor } from "./Editor";

type Quantity = "transmission" | "clicks" | "photons";
interface Series { name: string; values: number[] }

const MAX_SERIES = 8;
const FLOOR_DB = -40;
const toDB = (t: number) => Math.max(FLOOR_DB, 10 * Math.log10(Math.max(t, 1e-30)));

function seriesOf(r: SweepResult, q: Quantity): { series: Series[]; dropped: number; unit: string; fixed: number } {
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

function ticks(lo: number, hi: number, target = 5): number[] {
  const span = hi - lo || 1, raw = span / target, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => span / s <= target + 1) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

const W = 1000, H = 300, M = { l: 58, r: 16, t: 12, b: 36 };

function Chart({ result, quantity }: { result: SweepResult; quantity: Quantity }) {
  const { series, dropped, unit, fixed } = useMemo(() => seriesOf(result, quantity), [result, quantity]);
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const xs = result.points.map((p) => p.wavelengthNm);
  const x0 = xs[0], x1 = xs[xs.length - 1];
  const flat = series.flatMap((s) => s.values);
  let lo = quantity === "transmission" ? Math.min(...flat, -3) : 0, hi = quantity === "transmission" ? 0 : Math.max(...flat, 1e-12);
  if (quantity === "transmission") lo = Math.max(FLOOR_DB, Math.floor(lo / 5) * 5);
  else hi *= 1.05;
  const yt = ticks(lo, hi), xt = ticks(x0, x1, 6);
  const px = (v: number) => M.l + ((v - x0) / (x1 - x0)) * (W - M.l - M.r);
  const py = (v: number) => H - M.b - ((v - lo) / (hi - lo)) * (H - M.t - M.b);
  const move = (e: React.PointerEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const v = x0 + (((e.clientX - box.left) / box.width) * W - M.l) / (W - M.l - M.r) * (x1 - x0);
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - v) < Math.abs(xs[best] - v)) best = i;
    setHover(best);
  };
  if (series.length === 0) return <div className="caption secondary">{quantity === "transmission" ? "No light reaches any lane from this input." : "Add SNSPD detectors to sweep detector statistics."}</div>;
  const fmt = (v: number) => (quantity === "transmission" ? (v <= FLOOR_DB ? `< ${FLOOR_DB}` : v.toFixed(fixed)) : v.toPrecision(4));
  const hp = hover === null ? null : result.points[hover];
  const left = hp ? px(hp.wavelengthNm) / W : 0;
  return (
    <div className="sweep">
      <div className="sweep-legend">
        {series.map((s, k) => <span key={s.name}><i style={{ background: `var(--series-${k + 1})` }} />{s.name}</span>)}
        {dropped > 0 && <span className="secondary">+{dropped} more in the CSV</span>}
      </div>
      <div className="sweep-plot">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Wavelength sweep" onPointerMove={move} onPointerLeave={() => setHover(null)}>
          {yt.map((v) => (
            <g key={`y${v}`}>
              <line x1={M.l} x2={W - M.r} y1={py(v)} y2={py(v)} className="sweep-grid" />
              <text x={M.l - 8} y={py(v) + 3.5} textAnchor="end" className="sweep-tick">{quantity === "transmission" ? v : Number(v.toPrecision(3))}</text>
            </g>
          ))}
          {xt.map((v) => <text key={`x${v}`} x={px(v)} y={H - M.b + 16} textAnchor="middle" className="sweep-tick">{Number(v.toFixed(3))}</text>)}
          <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} className="sweep-axis" />
          <text x={(M.l + W - M.r) / 2} y={H - 3} textAnchor="middle" className="sweep-tick">Wavelength (nm)</text>
          <text transform={`translate(12 ${(M.t + H - M.b) / 2}) rotate(-90)`} textAnchor="middle" className="sweep-tick">
            {quantity === "transmission" ? "Transmission (dB)" : quantity === "clicks" ? "Click probability" : "Mean photons"}
          </text>
          {series.map((s, k) => (
            <polyline key={s.name} fill="none" stroke={`var(--series-${k + 1})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
              points={s.values.map((v, i) => `${px(xs[i]).toFixed(2)},${py(Math.min(Math.max(v, lo), hi)).toFixed(2)}`).join(" ")} />
          ))}
          {hp && hover !== null && (
            <>
              <line x1={px(hp.wavelengthNm)} x2={px(hp.wavelengthNm)} y1={M.t} y2={H - M.b} className="sweep-cross" />
              {series.map((s, k) => <circle key={s.name} cx={px(hp.wavelengthNm)} cy={py(Math.min(Math.max(s.values[hover], lo), hi))} r={4} fill={`var(--series-${k + 1})`} stroke="var(--panel)" strokeWidth={2} />)}
            </>
          )}
        </svg>
        {hp && hover !== null && (
          <div className="sweep-tip" style={left > 0.6 ? { right: `${(1 - left) * 100 + 2}%` } : { left: `${left * 100 + 2}%` }}>
            <div className="mono">{hp.wavelengthNm.toFixed(3)} nm · {hp.detuningGHz >= 0 ? "+" : ""}{hp.detuningGHz.toFixed(1)} GHz</div>
            {series.map((s, k) => (
              <div key={s.name} className="sweep-tip-row">
                <i style={{ background: `var(--series-${k + 1})` }} /><b className="mono">{fmt(s.values[hover])}{unit && ` ${unit}`}</b><span className="secondary">{s.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function SweepPanel({ doc, blocked, onLog }: { doc: CircuitDoc; blocked: boolean; onLog: (line: string) => void }) {
  const [opts, setOpts] = useState(defaultSweep);
  const [quantity, setQuantity] = useState<Quantity>("transmission");
  const [result, setResult] = useState<SweepResult | null>(null);
  const [busy, setBusy] = useState(false);
  const runSweep = () => {
    setBusy(true);
    setTimeout(() => {
      const r = sweep(doc, opts);
      setResult(r); setBusy(false);
      onLog(`wavelength_sweep center=${opts.centerNm}nm span=±${opts.spanNm}nm points=${r.options.points} input_lane=${r.options.inputLane} (${r.elapsedMs.toFixed(0)} ms)`);
    }, 20);
  };
  const save = () => {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([sweepCSV(result)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${doc.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "circuit"}.sweep.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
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
        <button className="btn prominent" disabled={blocked || busy} onClick={runSweep}>{busy ? "Running…" : "Run Sweep"}</button>
        <button className="btn" disabled={!result} onClick={save}>Export CSV</button>
        {result && <span className="caption secondary">{result.options.points} points · {result.elapsedMs.toFixed(0)} ms</span>}
      </div>
      {result ? <Chart result={result} quantity={quantity} /> : <div className="caption secondary">{blocked ? "Fix validation errors before running a sweep." : "Run the sweep to plot the spectrum."}</div>}
    </div>
  );
}
