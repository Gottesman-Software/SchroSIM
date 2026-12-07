// The analysis report: one document with what is needed to decide whether a circuit goes further.
// It is shown on a white page over the app and printed by the browser, whose print dialog saves it
// as a PDF. While it is open, printing shows only the report (see the print rules in styles.css).
import { VERSION } from "../version";
import emblem from "../assets/gottesman-software-emblem.png";
import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { budgetOf } from "../engine/budget";
import { type CircuitDoc, type RunResult, type Stat, isFockPath, materialize } from "../engine/circuit";
import { type Layout, layoutOf, layoutProcesses } from "../engine/gds";
import { extrema } from "../engine/paramsweep";
import { type DecisionItem, type Status, decisionSummary } from "../engine/report";
import { FOUNDRY_PROCESS, type Studies, defaultMonteCarlo } from "../engine/studies";
import { ruleText } from "./AnalysisModal";
import { LineChart } from "./LineChart";
import { FLOOR_DB, seriesOf } from "./SweepPanel";

interface Props {
  doc: CircuitDoc; result: RunResult | null; studies: Studies; seed: number;
  errors: number; warnings: number; irHash: string;
  onClose: () => void;
}

const statusWords: Record<Status, string> = { ok: "In order", fail: "Blocks", open: "Not known yet", info: "To judge" };
const stat = (s: Stat, d = 5) => `${s.mean.toFixed(d)} ± ${s.std.toFixed(d)}`;
const num = (v: number) => (Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(3) : Number(v.toPrecision(5)).toString());

/** Plan view of the layout, to scale: waveguides, heaters and pads inside the die outline. */
/** A layout check as "value unit (limit)", with µ for the engine's "um". */
const checkText = (c: Layout["checks"][number]) => {
  const unit = c.unit === "um" ? "µm" : c.unit, num = (v: number) => (unit ? `${Number.isInteger(v) || v >= 100 ? v.toFixed(0) : v.toFixed(2)} ${unit}` : String(v));
  if (!unit && c.limit === 0) return `${c.value} (must be 0)`;
  return `${num(c.value)} (${c.max ? "at most" : "at least"} ${num(c.limit)})`;
};

export function LayoutPlan({ layout }: { layout: Layout }) {
  const [x0, y0, x1, y1] = layout.bbox, w = x1 - x0, h = y1 - y0, hair = Math.max(w, h) / 900;
  const colors: Record<string, string> = { waveguide: "#1d6fb8", heater: "#c2410c", metal: "#b58900", detector: "#7c3aed" };
  const drawn = layout.shapes.filter((s) => s.kind !== "text" && colors[s.layer] && layoutProcesses[layout.process].layers[s.layer]);
  const pts = (p: [number, number][]) => p.map(([x, y]) => `${(x - x0).toFixed(1)},${(y1 - y).toFixed(1)}`).join(" ");
  return (
    <svg className="report-plan" viewBox={`0 0 ${w} ${h}`} style={{ aspectRatio: `${w} / ${h}`, maxHeight: 330 }} role="img" aria-label="Plan view of the chip layout">
      <rect width={w} height={h} fill="#f6f8fb" stroke="#8a94a6" strokeWidth={hair} />
      {drawn.map((s, i) => (s.kind === "path"
        ? <polyline key={i} points={pts(s.points)} fill="none" stroke={colors[s.layer]} strokeWidth={Math.max(s.width, hair * 1.4)} strokeLinejoin="round" />
        : s.kind === "polygon" ? <polygon key={i} points={pts(s.points)} fill={colors[s.layer]} stroke={colors[s.layer]} strokeWidth={hair * 0.6} /> : null))}
    </svg>
  );
}

function Item({ item }: { item: DecisionItem }) {
  return (
    <tr className={`report-${item.status}`}>
      <td><span className="report-chip">{statusWords[item.status]}</span></td>
      <td><b>{item.title}</b></td>
      <td>{item.value}{item.detail && <div className="report-detail">{item.detail}</div>}</td>
    </tr>
  );
}

export function ReportOverlay({ doc, result, studies, seed, errors, warnings, irHash, onClose }: Props) {
  const layout = useMemo(() => (doc.components.length ? layoutOf(doc, null, FOUNDRY_PROCESS) : null), [doc]);
  const summary = useMemo(() => decisionSummary({ doc, result, studies, errors, warnings, layout }), [doc, result, studies, errors, warnings, layout]);
  const budget = useMemo(() => budgetOf(doc), [doc]);
  const made = useMemo(() => new Date(), []);
  useEffect(() => {
    document.body.classList.add("report-open"); // the print rules show only the report while it is open
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => { document.body.classList.remove("report-open"); window.removeEventListener("keydown", key); };
  }, [onClose]);

  const fock = isFockPath(doc), gates = errors ? 0 : materialize(doc).length;
  const kinds = new Map<string, number>();
  for (const c of doc.components) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + 1);
  const sweep = studies.wavelengthSweep, wl = sweep ? seriesOf(sweep, "transmission") : null;
  const param = studies.parameterSweep, group = param?.groups[0];
  const flat = group ? group.series.flatMap((s) => s.values.filter((v): v is number => v !== null && Number.isFinite(v))) : [];
  const lo = flat.length ? Math.min(...flat) : 0, hi = flat.length ? Math.max(...flat) : 1, pad = (hi - lo) * 0.05 || 0.05;
  const mc = studies.monteCarlo, drc = studies.foundryRules, proc = layoutProcesses[FOUNDRY_PROCESS];
  const notRun = (what: string) => <p className="report-missing">{what} was not run. Press Run in the app and open the report again.</p>;

  return createPortal(
    <div className="report-overlay" role="dialog" aria-label="Analysis report">
      <div className="report-bar no-print">
        <b>Analysis report</b>
        <span className="caption">Save as PDF opens the browser's print dialog: choose "Save as PDF" as the destination.</span>
        <span style={{ flex: 1 }} />
        <button className="btn prominent" onClick={() => window.print()}>Save as PDF</button>
        <button className="btn" onClick={onClose}>Close</button>
      </div>
      <article className="report" data-theme="white">
        <header>
          <div className="report-kicker">SchroSIM · analysis report<span className="report-brand"><img src={emblem} alt="" />Gottesman Software</span></div>
          <h1>{doc.name}</h1>
          <div className="report-meta">
            {made.toISOString().slice(0, 16).replace("T", " ")} UTC · seed {seed} · schrosim-web {VERSION}, {fock ? "Fock" : "Gaussian"} engine in the browser
            {irHash && <> · circuit sha256 {irHash.slice(0, 16)}…</>}
          </div>
        </header>

        <section>
          <h2>Decision summary</h2>
          <p className={`report-headline report-${summary.blocking ? "fail" : summary.open ? "open" : "ok"}`}>{summary.headline}</p>
          <table className="report-decision"><tbody>{summary.items.map((i) => <Item key={i.id} item={i} />)}</tbody></table>
          <p className="report-note">
            "Blocks" is set only by facts: a validation error, a broken foundry rule, a layout check that fails, a study that failed. "To judge" marks figures for which this tool has no limit of its own.
          </p>
        </section>

        <section>
          <h2>Circuit</h2>
          <table className="report-table"><tbody>
            <tr><td>Modes (lanes)</td><td>{doc.modes}</td><td>Gates after compiling</td><td>{errors ? "n/a" : gates}</td></tr>
            <tr><td>Photonic components</td><td>{doc.components.length}</td><td>Canvas gates</td><td>{doc.gates.length}</td></tr>
            <tr><td>Components by kind</td><td colSpan={3}>{kinds.size ? [...kinds].map(([k, n]) => `${n} × ${k.replace(/_/g, " ")}`).join(", ") : "none"}</td></tr>
            <tr><td>Process values</td><td colSpan={3}>loss {doc.process.propagation_loss_dB_per_cm} dB/cm · group index {doc.process.group_index} · heater {doc.process.heater_P_pi_mW} mW per π · couplers in/out {doc.process.input_coupler_loss_dB}/{doc.process.output_coupler_loss_dB} dB</td></tr>
          </tbody></table>
        </section>

        <section>
          <h2>Result of the run</h2>
          {result ? (
            <table className="report-table"><tbody>
              <tr><td>Mean photon number</td><td>{result.meanPhotonNumber.toFixed(6)}</td><td>Detectors</td><td>{result.clicks ? "yes" : "none"}</td></tr>
              {result.clicks && <tr><td>P(no click)</td><td>{result.clicks.noClickProbability.toFixed(6)}</td><td>Mean clicks</td><td>{result.clicks.meanClicks.toFixed(6)}</td></tr>}
              <tr><td>Per lane ⟨n⟩</td><td colSpan={3}>{result.perMode.map((m) => `${m.mode}: ${m.measured ? "measured" : m.meanPhotons.toFixed(4)}`).join("   ")}</td></tr>
            </tbody></table>
          ) : <p className="report-missing">There is no result: {errors ? "the circuit has validation errors." : "the circuit has not been run."}</p>}
        </section>

        <section>
          <h2>Fabrication noise (Monte Carlo)</h2>
          {mc ? (
            <table className="report-table"><tbody>
              <tr><td>Samples</td><td>{mc.samples}</td><td>Noise per lane</td><td>phase σ {defaultMonteCarlo.phaseSigma} rad, transmission σ {defaultMonteCarlo.etaSigma}</td></tr>
              <tr><td>Mean photon number</td><td>{stat(mc.meanPhotonNumber)}</td><td>Range</td><td>{mc.meanPhotonNumber.min.toFixed(5)} … {mc.meanPhotonNumber.max.toFixed(5)}</td></tr>
              {mc.noClickProbability && <tr><td>P(no click)</td><td>{stat(mc.noClickProbability)}</td><td>Mean clicks</td><td>{mc.meanClicks ? stat(mc.meanClicks) : "n/a"}</td></tr>}
            </tbody></table>
          ) : studies.skipped.monteCarlo ? <p className="report-missing">Does not apply: {studies.skipped.monteCarlo}.</p> : notRun("Monte Carlo")}
        </section>

        {doc.components.length > 0 && (
          <section>
            <h2>Loss and power budget</h2>
            {budget.worst ? (
              <table className="report-table"><tbody>
                <tr><th colSpan={2}>Worst detector lane: lane {budget.worst.lane}{budget.worst.source ? `, ${budget.worst.source}` : ""} to {budget.worst.detector}</th></tr>
                {budget.worst.items.map((i) => <tr key={i.label}><td>{i.label}</td><td>{i.dB.toFixed(2)} dB</td></tr>)}
                <tr className="report-total"><td>Total</td><td>{budget.worst.totalDB.toFixed(2)} dB · {(budget.worst.transmission * 100).toFixed(1)} % detected</td></tr>
                <tr><td>Largest measurable squeezing</td><td>{Number.isFinite(budget.worst.squeezingLimitDB) ? `${budget.worst.squeezingLimitDB.toFixed(2)} dB` : "no limit"}</td></tr>
                {budget.pumpFactor > 1 + 1e-9 && <tr><td>Pump energy needed at the fibre</td><td>× {budget.pumpFactor.toFixed(2)} (input coupler)</td></tr>}
              </tbody></table>
            ) : <p className="report-missing">No lane ends in a detector, so there is no source-to-detector loss to add up.</p>}
            <table className="report-table"><tbody>
              <tr><td>Heaters</td><td>{budget.heaters.count}</td><td>Total at the set phases</td><td>{budget.heaters.count ? `${budget.heaters.setW.toFixed(2)} W` : "n/a"}</td></tr>
              {budget.heaters.count > 0 && <tr><td>Largest single heater</td><td>{budget.heaters.maxMW.toFixed(0)} mW</td><td>Total with every heater at π</td><td>{budget.heaters.allPiW.toFixed(2)} W</td></tr>}
            </tbody></table>
          </section>
        )}

        <section className="report-keep">
          <h2>Wavelength sweep</h2>
          {sweep && wl ? (wl.series.length ? (
            <>
              <p className="report-note">Transmission from lane {sweep.options.inputLane} to each lane that receives light, {sweep.options.centerNm} nm ± {sweep.options.spanNm} nm, {sweep.points.length} points; sources off.</p>
              <LineChart plain label="Wavelength sweep" xs={sweep.points.map((p) => p.wavelengthNm)} series={wl.series} dropped={wl.dropped}
                yRange={[Math.max(FLOOR_DB, Math.floor(Math.min(...wl.series.flatMap((s) => s.values), -3) / 5) * 5), 0]}
                xLabel="Wavelength (nm)" yLabel="Transmission (dB)" formatY={(v) => `${v.toFixed(2)} dB`} formatX={(x) => `${x.toFixed(3)} nm`} />
            </>
          ) : <p className="report-missing">No light reaches any lane from lane {sweep.options.inputLane}.</p>)
            : studies.skipped.wavelengthSweep ? <p className="report-missing">Does not apply: {studies.skipped.wavelengthSweep}.</p> : notRun("The wavelength sweep")}
        </section>

        <section className="report-keep">
          <h2>Parameter sweep</h2>
          {param && group ? (
            <>
              <p className="report-note">
                {param.target.group}: {param.target.label}, {num(param.from)} to {num(param.to)}{param.target.unit ? ` ${param.target.unit}` : ""}, {param.values.length} points. Shown: {group.label.toLowerCase()}.
                {group.series.map((s) => { const ex = extrema(param.values, s); return ex ? ` ${s.name} is largest (${num(ex.max.y)}) at ${num(ex.max.x)}.` : ""; }).join("")}
              </p>
              <LineChart plain label="Parameter sweep" xs={param.values} series={group.series} yRange={[lo >= 0 && lo - pad < 0 ? 0 : lo - pad, hi + pad]}
                xLabel={`${param.target.label}${param.target.unit ? ` (${param.target.unit})` : ""}`} yLabel={group.label} formatY={num} formatX={num} />
            </>
          ) : studies.skipped.parameterSweep ? <p className="report-missing">Does not apply: {studies.skipped.parameterSweep}.</p> : notRun("The parameter sweep")}
        </section>

        {layout && (
          <section className="report-keep">
            <h2>Chip layout and foundry rules</h2>
            <p className="report-note">
              Drawn for {proc.name}: {((layout.bbox[2] - layout.bbox[0]) / 1000).toFixed(2)} × {((layout.bbox[3] - layout.bbox[1]) / 1000).toFixed(2)} mm
              {layout.rows > 1 ? `, folded into ${layout.rows} rows` : ""}, waveguide {layout.waveguideWidthUm} µm. Plan view to scale; blue waveguides, orange heaters, yellow pads.
            </p>
            <LayoutPlan layout={layout} />
            <table className="report-table report-rules"><tbody>
              <tr><th colSpan={2}>This tool's layout checks</th></tr>
              {layout.checks.map((c) => <tr key={c.name} className={c.ok ? "" : "report-fail"}><td>{c.ok ? "✓" : "✗"} {c.name}</td><td>{checkText(c)}</td></tr>)}
            </tbody></table>
            {drc ? (
              <table className="report-table report-rules"><tbody>
                <tr><th colSpan={2}>Foundry pre-DRC rules: {drc.violations === 0 ? `all ${drc.rules.length} pass` : `${drc.violations} violations`}</th></tr>
                {drc.rules.map((r) => <tr key={r.name} className={r.count ? "report-fail" : ""}><td>{r.count ? "✗" : "✓"} {ruleText(r.name)}</td><td>{r.count ? `${r.count}, first at (${r.where[0][0].toFixed(1)}, ${r.where[0][1].toFixed(1)}) µm` : "pass"}</td></tr>)}
              </tbody></table>
            ) : notRun("The foundry rule check")}
          </section>
        )}

        <section>
          <h2>What this report rests on</h2>
          <ul className="report-limits">
            <li>The simulation, the loss budget and the sweeps use the process values listed under Circuit. They are model inputs, not measurements of a fabricated chip.</li>
            <li>The foundry rule check is a pre-check made in this tool, compared with KLayout's engine in its tests. The foundry runs its own full design-rule check on a submitted design.</li>
            <li>The layout is this tool's own geometry on the foundry's layers, not the foundry kit's cells.</li>
            <li>Monte Carlo perturbs phase and transmission per lane with the stated spreads; it is not a model of a specific process corner.</li>
            {layout?.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        </section>
        <div className="report-foot">Made with SchroSIM · Gottesman Software · gottesman-software.github.io/SchroSIM</div>
      </article>
    </div>,
    document.body,
  );
}
