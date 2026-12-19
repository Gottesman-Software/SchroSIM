// Probe-station results for the calibration chip: the die drawn from its layout with every structure shaded by how
// much light it lost against the loop-backs, and the measured figures beside what the Studio assumed.
import { useMemo, useRef, useState } from "react";
import { type MeasuredRow, type PowerUnit, analyseMeasurements, comparisonCsv, guessUnit, measuredFigures } from "../engine/measured";
import type { CircuitDoc } from "../engine/circuit";
import type { PhotonicProcess } from "../engine/photonic";
import { retuneCouplers, withRetune } from "../engine/retune";
import { calibrationChip } from "../engine/testchip";
import { Icon } from "./icons";
import { LineChart, saveText } from "./LineChart";

interface Props {
  fileName: string; rows: MeasuredRow[]; onClose: () => void; onLog: (line: string) => void;
  /** The circuit now, and how to replace it (one undoable edit). */
  doc: CircuitDoc; onApply: (next: CircuitDoc) => void;
}

type FigureKey = "propagation_loss_dB_per_cm" | "dc_kappa0_per_um" | "dc_g_decay_um" | "input_coupler_loss_dB" | "output_coupler_loss_dB";

const two = (n: number) => String(n).padStart(2, "0");
const dB = (v: number, d = 2) => (Number.isFinite(v) ? `${v.toFixed(d)} dB` : "no light");

export function MeasuredModal({ fileName, rows, onClose, onLog, doc, onApply }: Props) {
  const process = doc.process;
  const [retune, setRetune] = useState(true);
  const [laser, setLaser] = useState("");
  const [skip, setSkip] = useState<Set<FigureKey>>(new Set());
  const [applied, setApplied] = useState<string | null>(null);
  const chip = useMemo(() => calibrationChip(), []);
  const [unit, setUnit] = useState<PowerUnit>(() => guessUnit(rows));
  const [hover, setHover] = useState<{ n: number; x: number; y: number } | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const result = useMemo(() => { try { return { a: analyseMeasurements(chip, rows, unit) }; } catch (e) { return { error: (e as Error).message }; } }, [chip, rows, unit]);

  const head = (
    <div className="modal-head">
      <div><div className="headline">Probe-Station Results</div><div className="caption secondary">{fileName} · {rows.length} readings · calibration chip, CORNERSTONE SiN 300 nm</div></div>
      <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <span className="caption secondary">Readings in</span>
        <span className="seg" role="group" aria-label="Unit of the readings">
          {(["dBm", "W"] as PowerUnit[]).map((u) => <button key={u} className={unit === u ? "on" : ""} onClick={() => setUnit(u)}>{u}</button>)}
        </span>
        {"a" in result && result.a && <button className="btn" onClick={() => { saveText("calibration-chip-comparison.csv", comparisonCsv(result.a!)); onLog(`measured.export calibration-chip-comparison.csv`); }}>Save Comparison<kbd>.csv</kbd></button>}
        <button className="btn" onClick={onClose} aria-label="Close"><Icon name="xmark" size={12} /> Close</button>
      </span>
    </div>
  );
  if (!("a" in result) || !result.a) {
    return (
      <div className="backdrop" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Probe-Station Results">
          {head}
          <div className="modal-body"><div className="card panel-box" style={{ gridColumn: "1 / -1" }}><div className="caption severity-error">{result.error}</div></div></div>
        </div>
      </div>
    );
  }
  const a = result.a;

  // the die, y up: shapes in the layout's coordinates, flipped into the SVG's
  const [x0, y0, x1, y1] = chip.die, Wd = x1 - x0, Hd = y1 - y0;
  const sx = (x: number) => x - x0, sy = (y: number) => y1 - y;
  const byNumber = new Map(a.structures.map((s) => [s.number, s]));
  const losses = a.structures.map((s) => s.excessDB).filter(Number.isFinite);
  const lo = Math.min(0, ...losses), hi = Math.max(lo + 1, ...losses);
  const shade = (v: number) => `color-mix(in srgb, var(--series-1) ${Math.round(18 + (72 * (Math.min(Math.max(v, lo), hi) - lo)) / (hi - lo))}%, var(--panel))`;
  const traces = chip.layout.shapes.filter((s) => s.kind !== "text" && (s.layer === "waveguide" || s.layer === "metal"));
  const hovered = hover ? chip.structures.find((s) => s.number === hover.n) : undefined, hr = hovered && byNumber.get(hovered.number);

  const cut = a.cutback, fit = cut.fit;
  const flagsOf = (n: number) => a.flags.filter((f) => f.number === n);
  const flagColor = (n: number) => { const f = flagsOf(n); return f.some((x) => x.level === "defect") ? "var(--red, #ff453a)" : f.length ? "var(--orange, #f59e0b)" : undefined; };
  const laserDBm = laser.trim() === "" ? undefined : Number(laser);
  const figures = measuredFigures(chip, a, laserDBm !== undefined && Number.isFinite(laserDBm) ? laserDBm : undefined);
  const rowsToApply: { key: FigureKey; label: string; unit: string; now: number; measured: number | undefined; digits: number; why: string }[] = [
    { key: "propagation_loss_dB_per_cm", label: "Propagation loss", unit: "dB/cm", now: process.propagation_loss_dB_per_cm, measured: figures.propagation_loss_dB_per_cm, digits: 3, why: cut.dBPerCm === null ? "needs two cut-backs" : cut.dBPerCm <= 0 ? "the cut-backs give no loss" : `from the cut-backs${cut.leftOut.length ? `, without ${cut.leftOut.map(two).join(", ")}` : ""}` },
    { key: "dc_kappa0_per_um", label: "Coupler kappa0", unit: "1/µm", now: process.dc_kappa0_per_um, measured: figures.dc_kappa0_per_um, digits: 4, why: a.coupling ? `fitted to ${a.coupling.couplers} couplers` : "needs three couplers" },
    { key: "dc_g_decay_um", label: "Coupler gap decay", unit: "µm", now: process.dc_g_decay_um, measured: figures.dc_g_decay_um, digits: 4, why: a.coupling?.decayFitted ? "from the couplers at three gaps" : "needs couplers at two gaps" },
    { key: "input_coupler_loss_dB", label: "Coupler loss, fibre to chip", unit: "dB", now: process.input_coupler_loss_dB, measured: figures.gratingLossDB, digits: 2, why: figures.gratingLossDB === undefined ? "enter the laser power at the fibre" : "one grating, from the loop-backs" },
    { key: "output_coupler_loss_dB", label: "Coupler loss, chip to detector", unit: "dB", now: process.output_coupler_loss_dB, measured: figures.gratingLossDB, digits: 2, why: figures.gratingLossDB === undefined ? "enter the laser power at the fibre" : "one grating, from the loop-backs" },
  ];
  const chosen = rowsToApply.filter((r) => r.measured !== undefined && !skip.has(r.key));
  const patch: Partial<PhotonicProcess> = {};
  for (const r of chosen) patch[r.key] = Number(r.measured!.toFixed(r.digits + 2));
  const target: PhotonicProcess = { ...process, ...patch };
  // every coupler keeps the split it was designed for with the circuit's figures now
  const retunes = retuneCouplers(doc, process, target), changing = retunes.filter((r) => r.newLengthUm !== r.oldLengthUm);
  const apply = () => {
    onApply(withRetune(doc, target, retune ? retunes : []));
    const text = chosen.map((r) => `${r.label} ${Number(r.now.toFixed(r.digits))} → ${Number(r.measured!.toFixed(r.digits))} ${r.unit}`).join("; ")
      + (retune && changing.length ? `; ${changing.length} coupler length${changing.length === 1 ? "" : "s"} retuned to keep their splits` : "");
    setApplied(text);
    onLog(`measured.apply ${text}`);
  };
  const metrics: [string, string, string][] = [
    ["Propagation loss", cut.dBPerCm === null ? "needs 2 cut-backs" : `${cut.dBPerCm.toFixed(2)} dB/cm`, `Studio assumed ${cut.assumedDBPerCm} dB/cm`],
    ["Loss per half turn", a.bendDBPerHalfTurn === null ? "needs structure 05" : dB(a.bendDBPerHalfTurn, 3), "at the smallest bend radius, after propagation"],
    ["Loop-back reference", `${a.referenceDBm.toFixed(2)} dBm`, `mean of ${a.loopbacks.map(two).join(" and ")}: two gratings and the shortest path`],
    ["Structures read", `${a.structures.length} of ${chip.structures.length}`, a.missing.length ? `missing ${a.missing.map(two).join(", ")}` : "every structure has a reading"],
  ];

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Probe-Station Results">
        {head}
        <div className="modal-body">
          <div className="metrics">
            {metrics.map(([t, v, sub]) => (
              <div key={t} className="card metric"><span className="caption secondary">{t}</span><span className="value">{v}</span><span className="caption secondary">{sub}</span></div>
            ))}
          </div>

          {a.flags.length > 0 && (
            <div className="card panel-box" style={{ gridColumn: "1 / -1" }} aria-label="Possible defects">
              <div className="headline">Possible defects</div>
              <div className="caption secondary">Structures whose readings do not fit the others. ✗ is far from what the other structures predict; ! is worth a second look. Measuring a structure again, after realigning the fibres, tells a defect from a bad alignment.</div>
              {a.flags.map((f, i) => (
                <div key={i} className="caption" style={{ display: "flex", gap: 8 }}>
                  <b style={{ color: f.level === "defect" ? "var(--red, #ff453a)" : "var(--orange, #f59e0b)", width: 12 }}>{f.level === "defect" ? "✗" : "!"}</b>
                  <span className="mono" style={{ width: 22 }}>{two(f.number)}</span>
                  <span>{chip.structures.find((s) => s.number === f.number)!.kind}: {f.text}</span>
                </div>
              ))}
            </div>
          )}

          <div className="card panel-box" style={{ gridColumn: "1 / -1" }} aria-label="Use the measured figures in the circuit">
            <div className="headline">Use the measured figures in the circuit</div>
            <div className="caption secondary">These replace the circuit's process figures, so that Run simulates what this process really does. They were measured on CORNERSTONE SiN 300 nm: use them for circuits on that process. With the coupling figures, the couplers can be retuned in the same step: each gets the length that gives it, with the measured coupling, the split it was designed for. ⌘Z undoes the change.</div>
            <label className="caption" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              Laser power at the input fibre
              <input className="field-input" style={{ width: 90 }} inputMode="decimal" placeholder="dBm" value={laser} onChange={(e) => setLaser(e.target.value)} aria-label="Laser power at the input fibre, dBm" />
              <span className="secondary">dBm, optional: with it, the loop-backs give the loss of one grating coupler</span>
            </label>
            <table className="measured-table">
              <thead><tr><th></th><th>Figure</th><th>Circuit now</th><th>Measured</th><th>From</th></tr></thead>
              <tbody>
                {rowsToApply.map((r) => (
                  <tr key={r.key}>
                    <td><input type="checkbox" aria-label={`Use the measured ${r.label}`} disabled={r.measured === undefined} checked={r.measured !== undefined && !skip.has(r.key)}
                      onChange={(e) => setSkip((old) => { const next = new Set(old); if (e.target.checked) next.delete(r.key); else next.add(r.key); return next; })} /></td>
                    <td>{r.label}</td>
                    <td className="mono">{Number(r.now.toFixed(r.digits))} {r.unit}</td>
                    <td className="mono">{r.measured === undefined ? "—" : `${Number(r.measured.toFixed(r.digits))} ${r.unit}`}</td>
                    <td className="secondary">{r.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label className="caption" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input type="checkbox" checked={retune} onChange={(e) => setRetune(e.target.checked)} aria-label="Retune the couplers to keep their designed splits" />
                Retune the couplers to keep their designed splits
              </label>
              <button className="btn prominent" disabled={chosen.length === 0} onClick={apply}>{retune && changing.length ? "Use in the Circuit and Retune" : "Use in the Circuit"}</button>
              {a.coupling && <span className="caption secondary">Coupling fit: {a.coupling.couplers} couplers, the fitted law is {(a.coupling.rms * 100).toFixed(1)} points from them on average.</span>}
            </div>
            {retune && retunes.length > 0 && chosen.length > 0 && (
              changing.length === 0 ? <div className="caption secondary">The couplers keep their lengths: the coupling figures do not change.</div> : (
                <table className="measured-table" aria-label="Coupler retune">
                  <thead><tr><th>Component</th><th>Coupler</th><th>Gap</th><th>Length now</th><th>Retuned</th><th>Designed split</th><th>Split if not retuned</th><th>Split retuned</th></tr></thead>
                  <tbody>
                    {retunes.map((r) => (
                      <tr key={`${r.componentId}-${r.lengthKey}`}>
                        <td>{r.label}</td><td className="secondary">{r.coupler}</td><td className="mono">{r.gapUm} µm</td>
                        <td className="mono">{r.oldLengthUm} µm</td>
                        <td className="mono" style={r.clamped ? { color: "var(--orange, #f59e0b)" } : undefined} title={r.clamped ? "The length needed is beyond the parameter's range; it was set to the limit." : undefined}>{r.newLengthUm} µm{r.clamped ? " !" : ""}</td>
                        <td className="mono">{(r.designSplit * 100).toFixed(1)} %</td>
                        <td className="mono" style={Math.abs(r.splitUntuned - r.designSplit) > 0.02 ? { color: "var(--orange, #f59e0b)" } : undefined}>{(r.splitUntuned * 100).toFixed(1)} %</td>
                        <td className="mono">{(r.splitRetuned * 100).toFixed(1)} %</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
            {applied && <div className="caption" style={{ color: "var(--green, #30d158)" }}>✓ Applied to the circuit: {applied}. Run to simulate with them; ⌘Z undoes.</div>}
          </div>

          <div className="card panel-box" style={{ gridColumn: "1 / -1" }}>
            <div className="headline">The chip, shaded by loss against a loop-back</div>
            <div className="caption secondary">Each block is one test structure, drawn from the layout that was exported. Darker blocks pass less light than a loop-back. Hover a block for its readings. Detector 1 is taken as the first output grating below the input and detector 2 as the second; check that this matches how the station was wired.</div>
            <div className="measured-map" ref={plot} onPointerLeave={() => setHover(null)}>
              <svg viewBox={`${-Wd * 0.01} ${-Hd * 0.01} ${Wd * 1.02} ${Hd * 1.02}`} role="img" aria-label="Calibration chip shaded by measured excess loss">
                <rect x={0} y={0} width={Wd} height={Hd} fill="var(--panel)" stroke="var(--border)" vectorEffect="non-scaling-stroke" />
                {chip.structures.map((s) => {
                  const r = byNumber.get(s.number), [bx0, by0, bx1, by1] = s.bbox;
                  return (
                    <g key={s.number} onPointerMove={(e) => { const box = plot.current!.getBoundingClientRect(); setHover({ n: s.number, x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height }); }}>
                      <rect x={sx(bx0)} y={sy(by1)} width={bx1 - bx0} height={by1 - by0} rx={30}
                        fill={r ? shade(r.excessDB) : "transparent"} stroke={hover?.n === s.number ? "var(--text)" : flagColor(s.number) ?? "var(--border)"} strokeDasharray={r ? undefined : "4 3"} strokeWidth={hover?.n === s.number || flagColor(s.number) ? 2 : 1} vectorEffect="non-scaling-stroke" />
                      <text x={sx(bx0) + 40} y={sy(by1) + 230} className="measured-label">{two(s.number)}</text>
                    </g>
                  );
                })}
                <g pointerEvents="none">
                  {traces.map((s, i) => s.kind === "path"
                    ? <polyline key={i} points={s.points.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ")} fill="none" stroke={s.layer === "metal" ? "var(--chip-metal, #c8a24a)" : "var(--text)"} strokeOpacity={0.55} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
                    : s.kind === "polygon" ? <polygon key={i} points={s.points.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ")} fill={s.layer === "metal" ? "var(--chip-metal, #c8a24a)" : "var(--text)"} fillOpacity={0.55} /> : null)}
                </g>
              </svg>
              {hovered && (
                <div className="sweep-tip" style={{ ...(hover!.x > 0.6 ? { right: `${(1 - hover!.x) * 100 + 2}%` } : { left: `${hover!.x * 100 + 2}%` }), top: `${Math.min(hover!.y * 100, 70)}%` }}>
                  <b>{two(hovered.number)} {hovered.kind}</b>
                  <span className="secondary" style={{ whiteSpace: "normal", maxWidth: 320 }}>{hovered.title}</span>
                  {hr ? (
                    <>
                      <span>Loss against a loop-back: <b className="mono">{dB(hr.excessDB)}</b></span>
                      {hr.outputs.map((o) => <span key={o.channel} className="mono">{o.role} (channel {o.channel}): {Number.isFinite(o.dBm) ? `${o.dBm.toFixed(2)} dBm` : "no light"}</span>)}
                      {hr.crossFraction !== undefined && <span>Cross share: <b className="mono">{(hr.crossFraction * 100).toFixed(1)} %</b>{hr.expectedCross !== undefined && <> · design {(hr.expectedCross * 100).toFixed(1)} %</>}</span>}
                      {hovered.kind === "ring" && <span className="secondary">One wavelength only: a quality factor needs a wavelength sweep.</span>}
                    </>
                  ) : <span className="secondary">No reading in the file.</span>}
                  {flagsOf(hovered.number).map((f, i) => <span key={i} style={{ color: f.level === "defect" ? "var(--red, #ff453a)" : "var(--orange, #f59e0b)", whiteSpace: "normal", maxWidth: 320 }}>{f.level === "defect" ? "✗" : "!"} {f.text}</span>)}
                </div>
              )}
            </div>
            <div className="measured-scale" aria-label="Shading scale">
              <span className="mono">{lo.toFixed(1)} dB</span>
              <i style={{ background: `linear-gradient(to right, ${shade(lo)}, ${shade(hi)})` }} />
              <span className="mono">{hi.toFixed(1)} dB</span>
              <span className="secondary">loss against a loop-back · dashed outline: no reading · red outline: possible defect · amber: worth a check</span>
            </div>
          </div>

          <div className="card panel-box">
            <div className="headline">Cut-backs: propagation loss</div>
            <div className="caption secondary">The cut-backs share their bends and differ only in straight length, so the slope of their loss is the waveguide's loss per length. The Studio's figure is drawn through the same intercept, so only the slopes differ.</div>
            {cut.points.length >= 2 && fit ? (
              <LineChart label="Cut-back loss against extra length" xs={cut.points.map((p) => p.extraUm / 1e4)} xLabel="extra length (cm)" yLabel="loss against loop-back (dB)"
                series={[
                  { name: `Measured, fit ${cut.dBPerCm!.toFixed(2)} dB/cm`, values: cut.points.map((p) => p.excessDB) },
                  { name: `Studio's ${cut.assumedDBPerCm} dB/cm`, values: cut.points.map((p) => fit.intercept + (cut.assumedDBPerCm * p.extraUm) / 1e4) },
                ]}
                yRange={[Math.min(0, ...cut.points.map((p) => p.excessDB), fit.intercept), Math.max(...cut.points.map((p) => p.excessDB), fit.intercept + (cut.assumedDBPerCm * Math.max(...cut.points.map((p) => p.extraUm))) / 1e4) * 1.1 + 0.1]}
                formatY={(v) => `${v.toFixed(3)} dB`} formatX={(x, i) => `${two(cut.points[i].number)}: ${(x * 10).toFixed(2)} mm extra`} />
            ) : <div className="caption secondary">At least two cut-backs (01 to 04) need a reading.</div>}
            {cut.leftOut.length > 0 && <div className="kv"><span>Left out of the fit</span><span>{cut.leftOut.map(two).join(", ")}: far from the line through the others</span></div>}
            {fit && <div className="kv"><span>Fit</span><span>{cut.dBPerCm!.toFixed(3)} dB/cm, intercept {fit.intercept.toFixed(3)} dB, r² {fit.r2.toFixed(3)}</span></div>}
          </div>

          <div className="card panel-box">
            <div className="headline">Couplers: share of light that crosses</div>
            <div className="caption secondary">The coupler lengths were chosen from the Studio's coupling figures. Where the measured curve runs ahead of or behind the design, the real coupling per length is stronger or weaker than assumed.</div>
            {a.couplerSweep.length >= 2 ? (
              <LineChart label="Coupler cross share against coupling length" xs={a.couplerSweep.map((c) => c.lengthUm)} xLabel={`coupling length (µm), gap ${a.couplerSweep[0].gapUm} µm`} yLabel="cross share (%)"
                series={[{ name: "Measured", values: a.couplerSweep.map((c) => c.measured * 100) }, { name: "Design", values: a.couplerSweep.map((c) => c.expected * 100) },
                  ...(a.coupling ? [{ name: "Fitted law", values: a.couplerSweep.map((c) => (a.coupling!.predicted.get(c.number) ?? Number.NaN) * 100) }] : [])]}
                yRange={[0, 100]} formatY={(v) => `${v.toFixed(1)} %`} formatX={(x, i) => `${two(a.couplerSweep[i].number)}: ${x} µm`} />
            ) : <div className="caption secondary">At least two couplers of the length sweep need readings.</div>}
            {a.couplerGaps.map((c) => <div key={c.number} className="kv"><span>{two(c.number)} · gap {c.gapUm} µm, {c.lengthUm} µm long</span><span>{(c.measured * 100).toFixed(1)} % measured · {(c.expected * 100).toFixed(1)} % design</span></div>)}
          </div>

          <div className="card panel-box" style={{ gridColumn: "1 / -1" }}>
            <div className="headline">Every structure</div>
            <table className="measured-table">
              <thead><tr><th>#</th><th>Kind</th><th>Loss vs loop-back</th><th>Output 1</th><th>Output 2</th><th>Cross share</th><th>Design</th><th>Check</th><th>Structure</th></tr></thead>
              <tbody>
                {a.structures.map((s) => (
                  <tr key={s.number} onPointerEnter={() => setHover({ n: s.number, x: 0.02, y: 0.02 })} onPointerLeave={() => setHover(null)}>
                    <td className="mono">{two(s.number)}</td><td>{s.kind}</td><td className="mono">{dB(s.excessDB)}</td>
                    {[0, 1].map((k) => <td key={k} className="mono">{s.outputs[k] ? (Number.isFinite(s.outputs[k].dBm) ? `${s.outputs[k].dBm.toFixed(2)} dBm` : "no light") : ""}</td>)}
                    <td className="mono">{s.crossFraction === undefined ? "" : `${(s.crossFraction * 100).toFixed(1)} %`}</td>
                    <td className="mono">{s.expectedCross === undefined ? "" : `${(s.expectedCross * 100).toFixed(1)} %`}</td>
                    <td title={flagsOf(s.number).map((f) => f.text).join("\n")} style={{ color: flagColor(s.number) }}>{flagsOf(s.number).some((f) => f.level === "defect") ? "✗ defect?" : flagsOf(s.number).length ? "! check" : ""}</td>
                    <td className="secondary">{s.title}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {a.unknown.length > 0 && <div className="caption secondary">Readings for structures that are not on this chip were left out: {a.unknown.join(", ")}.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
