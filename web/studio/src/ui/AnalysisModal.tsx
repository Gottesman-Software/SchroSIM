import { gateModes } from "../engine/gaussian";
import { useEffect, useMemo, useState } from "react";
import { type CircuitDoc, type MonteCarloResult, type RunResult, type Stat, isFockPath, materialize } from "../engine/circuit";
import { detectorsOf } from "../engine/photonic";
import { budgetOf } from "../engine/budget";
import { KeyValueRow, NumericParameterEditor } from "./Editor";
import { Icon } from "./icons";
import { SweepPanel } from "./SweepPanel";
import { JobButton, useJob } from "./useJob";
import { ParameterSweepPanel } from "./ParameterSweepPanel";
import { ReportOverlay } from "./Report";
import type { SweepTarget } from "../engine/paramsweep";
import type { DrcReport } from "../engine/drc";
import { layoutOf, layoutProcesses } from "../engine/gds";
import { FOUNDRY_PROCESS, type Studies, type StudyName, defaultMonteCarlo, studyLabels } from "../engine/studies";

interface Props {
  doc: CircuitDoc; result: RunResult | null; seed: number; blocked: boolean;
  /** What the last Run started at default settings, and how far it has got. */
  studies: Studies;
  /** Runs the circuit and all the studies again. */
  onRun: () => void;
  /** Validation issues and the circuit's hash, for the report. */
  errors: number; warnings: number; irHash: string;
  onClose: () => void; onLog: (line: string) => void; onApply: (target: SweepTarget, value: number) => void;
}

/** Critical-path depth: the longest chain of IR gates that share a lane. */
function depth(doc: CircuitDoc): number {
  const level = new Array(doc.modes).fill(0);
  for (const g of materialize(doc)) {
    const ms = gateModes(g);
    const d = Math.max(...ms.map((m) => level[m] ?? 0)) + 1;
    for (const m of ms) level[m] = d;
  }
  return Math.max(0, ...level);
}

const fmtStat = (s: Stat, d = 5) => `${s.mean.toFixed(d)} ± ${s.std.toFixed(d)}`;

/** A foundry rule in words: the rule names carry the foundry's layer numbers. */
const layerWords: Record<string, string> = { "203": "Nitride (waveguides)", "204": "Nitride etch (grating trenches)", "39": "Heater", "41": "Contact pads", "100": "Labels", "22": "Cladding opening", "1": "Silicon" };
export function ruleText(name: string): string {
  const m = /^(\d+) (width|gap) < ([\d.]+ [nu]m)(, long)?$/.exec(name);
  if (!m) {
    const area = /is ([\d.]+) x ([\d.]+) um/.exec(name);
    if (name.startsWith("design area") && area) {
      const mm = Number(area[1]) >= 1000, size = (v: string) => (mm ? (Number(v) / 1000).toFixed(2) : v);
      return `Cell outline is the design area, ${size(area[1])} × ${size(area[2])} ${mm ? "mm" : "µm"}`;
    }
    return name === "grid (1 nm)" ? "Every coordinate on the 1 nm grid" : name;
  }
  return `${layerWords[m[1]] ?? `Layer ${m[1]}`}: ${m[2] === "width" ? "no feature narrower than" : "no gap smaller than"} ${m[3].replace("um", "µm")}${m[4] ? " over a long stretch" : ""}`;
}

export function AnalysisModal({ doc, result, seed, blocked, studies, onRun, errors, warnings, irHash, onClose, onLog, onApply }: Props) {
  const [report, setReport] = useState(false);
  const [samples, setSamples] = useState(defaultMonteCarlo.samples);
  const [phaseSigma, setPhaseSigma] = useState(defaultMonteCarlo.phaseSigma);
  const [etaSigma, setEtaSigma] = useState(defaultMonteCarlo.etaSigma);
  const [mc, setMc] = useState<MonteCarloResult | null>(studies.monteCarlo ?? null);
  useEffect(() => { if (studies.monteCarlo) setMc(studies.monteCarlo); }, [studies.monteCarlo]);
  const job = useJob();
  // foundry rules: the result that Run produced, or one asked for here
  const [drc, setDrc] = useState<DrcReport | null>(studies.foundryRules ?? null);
  useEffect(() => { if (studies.foundryRules) setDrc(studies.foundryRules); }, [studies.foundryRules]);
  const drcJob = useJob();
  const checkRules = () => drcJob.run({ kind: "foundryRules", layout: layoutOf(doc, null, FOUNDRY_PROCESS) }, (r) => {
    setDrc(r);
    if (r) onLog(`foundry_rules ${r.rules.length - r.rules.filter((x) => x.count).length}/${r.rules.length} pass violations=${r.violations} (${r.elapsedMs.toFixed(0)} ms)`);
  });
  const studyState = (name: StudyName): { mark: string; text: string; color?: string } => {
    if (studies.running.includes(name)) return { mark: "…", text: "running" };
    if (studies.errors[name]) return { mark: "✗", text: `failed: ${studies.errors[name]}`, color: "var(--red, #ff453a)" };
    if (studies.skipped[name]) return { mark: "–", text: `not run: ${studies.skipped[name]}` };
    if (name === "foundryRules" && studies.foundryRules) {
      const r = studies.foundryRules;
      return r.violations === 0 ? { mark: "✓", text: `all ${r.rules.length} rules pass`, color: "var(--green, #30d158)" } : { mark: "✗", text: `${r.violations} violation${r.violations === 1 ? "" : "s"} of ${r.rules.filter((x) => x.count).length} rule${r.rules.filter((x) => x.count).length === 1 ? "" : "s"}`, color: "var(--red, #ff453a)" };
    }
    if (studies[name]) return { mark: "✓", text: "done, shown below", color: "var(--green, #30d158)" };
    return { mark: "○", text: "not run yet" };
  };
  const ranAny = studies.running.length > 0 || (["monteCarlo", "wavelengthSweep", "parameterSweep", "foundryRules"] as StudyName[]).some((n) => studies[n] || studies.errors[n] || studies.skipped[n]);
  const fock = isFockPath(doc);
  const gates = blocked ? 0 : materialize(doc).length;
  const d = blocked ? 0 : depth(doc);
  const detectors = detectorsOf(doc.components).length;
  const budget = useMemo(() => budgetOf(doc), [doc.components, doc.process, doc.modes]); // eslint-disable-line react-hooks/exhaustive-deps
  const dB = (v: number) => `${v.toFixed(2)} dB`;
  const runMc = () => {
    job.run({ kind: "monteCarlo", doc, options: { samples, phaseSigma, etaSigma, seed } }, (r) => {
      setMc(r);
      onLog(`monte_carlo samples=${r.samples} seed=${seed} sigma_phase=${phaseSigma} sigma_eta=${etaSigma} <n>=${fmtStat(r.meanPhotonNumber)} (${r.elapsedMs.toFixed(0)} ms)`);
    });
  };
  const metrics: [string, string, string][] = [
    ["Gate Count", String(gates), "function"],
    ["Depth", String(d), "square.stack.3d.up"],
    ["Modes", String(doc.modes), "line.3.horizontal.decrease"],
    ["Est. Runtime", result ? `${result.elapsedMs.toFixed(2)} ms` : "n/a", "waveform.path.ecg"],
  ];
  return (
    <div className="backdrop" onClick={onClose}>
      {report && <span onClick={(e) => e.stopPropagation()}><ReportOverlay doc={doc} result={result} studies={studies} seed={seed} errors={errors} warnings={warnings} irHash={irHash} onClose={() => setReport(false)} /></span>}
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Circuit Analysis">
        <div className="modal-head">
          <div><div className="headline">Circuit Analysis</div><div className="caption secondary">{doc.name} · {fock ? "Fock" : "Gaussian"} backend in the browser</div></div>
          <span style={{ display: "flex", gap: 8 }}>
            <button className="btn prominent" title="One document with the summaries needed to decide: status of every check, loss and power, spread, sweeps, layout and foundry rules. Save it as a PDF from there." onClick={() => { setReport(true); onLog("report.open"); }}>Report (PDF)</button>
            <button className="btn" onClick={onClose} aria-label="Close"><Icon name="xmark" size={12} /> Close</button>
          </span>
        </div>
        <div className="modal-body">
          <div className="metrics">
            {metrics.map(([t, v, icon]) => (
              <div key={t} className="card metric">
                <span className="caption secondary" style={{ display: "flex", alignItems: "center", gap: 6 }}><Icon name={icon} size={12} /> {t}</span>
                <span className="value">{v}</span>
              </div>
            ))}
          </div>
          <div className="card panel-box" style={{ gridColumn: "1 / -1" }} aria-label="Run studies">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div className="headline">Studies from Run</div>
              <button className="btn" disabled={blocked || studies.running.length > 0} onClick={onRun}>{studies.running.length > 0 ? "Running…" : ranAny ? "Run all again" : "Run all"}</button>
            </div>
            <div className="caption secondary">Run simulates the circuit and then starts these at the default settings of their cards, in the background. Editing the circuit clears them. Each card below can also be run on its own with other settings.</div>
            {(["monteCarlo", "wavelengthSweep", "parameterSweep", "foundryRules"] as StudyName[]).map((name) => {
              const st = studyState(name);
              return <div key={name} className="kv"><span>{studyLabels[name]}</span><span style={{ color: st.color }}>{st.mark} {st.text}</span></div>;
            })}
            <KeyValueRow title="Loss and power budget" value={budget.worst ? `${budget.worst.totalDB.toFixed(2)} dB on the worst detector lane, ${(budget.worst.transmission * 100).toFixed(1)} % detected` : doc.components.length ? "no lane ends in a detector" : "no photonic components"} />
          </div>
          <div className="card panel-box">
            <div className="headline">Monte Carlo (fabrication noise)</div>
            <div className="caption secondary">Per-lane phase and transmission errors perturb every component and the phase/loss gates on the lane. Seed {seed} (set in Circuit Config).</div>
            <NumericParameterEditor title="Samples" integer value={samples} range={[10, 2000]} onChange={(v) => setSamples(Math.max(1, Math.round(v)))} />
            <NumericParameterEditor title="Phase σ" unit="rad" value={phaseSigma} range={[0, 0.5]} onChange={setPhaseSigma} />
            <NumericParameterEditor title="Transmission σ" value={etaSigma} range={[0, 0.2]} onChange={setEtaSigma} />
            <div style={{ alignSelf: "flex-start" }}><JobButton job={job} label="Run Monte Carlo" disabled={blocked || fock} onRun={runMc} /></div>
            {fock && <div className="caption secondary">Monte Carlo and the wavelength sweep run on the Gaussian engine; they are not available for a circuit with a Fock or cat state. The parameter sweep below works.</div>}
            {job.error && <div className="caption severity-error">{job.error}</div>}
          </div>
          <div className="card panel-box">
            <div className="headline">Results</div>
            {result && (
              <>
                <div className="subheadline">Nominal</div>
                <KeyValueRow title="Mean photon number" value={result.meanPhotonNumber.toFixed(6)} />
                {result.clicks && <KeyValueRow title="P(no click)" value={result.clicks.noClickProbability.toFixed(6)} />}
                {result.clicks && <KeyValueRow title="Mean clicks" value={result.clicks.meanClicks.toFixed(6)} />}
                <KeyValueRow title="Detectors" value={String(detectors)} />
              </>
            )}
            {mc ? (
              <>
                <div className="subheadline" style={{ marginTop: 6 }}>Monte Carlo ({mc.samples} samples, {mc.elapsedMs.toFixed(0)} ms)</div>
                <KeyValueRow title="Mean photon number" value={fmtStat(mc.meanPhotonNumber)} />
                <KeyValueRow title="  range" value={`${mc.meanPhotonNumber.min.toFixed(5)} ... ${mc.meanPhotonNumber.max.toFixed(5)}`} />
                {mc.noClickProbability && <KeyValueRow title="P(no click)" value={fmtStat(mc.noClickProbability)} />}
                {mc.meanClicks && <KeyValueRow title="Mean clicks" value={fmtStat(mc.meanClicks)} />}
              </>
            ) : <div className="caption secondary">{blocked ? "Fix validation errors before running analysis." : "Run Monte Carlo to see the spread under fabrication noise."}</div>}
          </div>
          {doc.components.length > 0 && (
            <div className="card panel-box" aria-label="Loss and power budget">
              <div className="headline">Loss and Power Budget</div>
              <div className="caption secondary">Read from the same loss the simulation applies, with the process values in Circuit Config. Each lane is followed from its source (or the chip input) to its detector.</div>
              {budget.worst ? (
                <>
                  <div className="subheadline">Worst detector lane: lane {budget.worst.lane}{budget.worst.source ? `, ${budget.worst.source}` : ""} to {budget.worst.detector}</div>
                  {budget.worst.items.map((i) => <KeyValueRow key={i.label} title={i.label} value={dB(i.dB)} />)}
                  <KeyValueRow title="Total" value={dB(budget.worst.totalDB)} />
                  <KeyValueRow title="Photons that are detected" value={`${(budget.worst.transmission * 100).toFixed(1)} %`} />
                  <KeyValueRow title="Largest measurable squeezing" value={Number.isFinite(budget.worst.squeezingLimitDB) ? dB(budget.worst.squeezingLimitDB) : "no limit"} />
                  {budget.lanes.filter((l) => l.detector).length > 1 && (
                    <KeyValueRow title="All detector lanes" value={budget.lanes.filter((l) => l.detector).map((l) => `${l.lane}: ${l.totalDB.toFixed(1)}`).join("  ")} />
                  )}
                </>
              ) : <div className="caption secondary">No lane ends in a detector, so there is no source-to-detector loss to add up.</div>}
              {budget.pumpFactor > 1 + 1e-9 && <KeyValueRow title="Pump energy needed at the fibre" value={`× ${budget.pumpFactor.toFixed(2)} (input coupler)`} />}
              <div className="subheadline" style={{ marginTop: 6 }}>Heaters ({budget.heaters.count}, at {doc.process.heater_P_pi_mW} mW per π)</div>
              {budget.heaters.count > 0 ? (
                <>
                  <KeyValueRow title="Total at the set phases" value={`${budget.heaters.setW.toFixed(2)} W`} />
                  <KeyValueRow title="Largest single heater" value={`${budget.heaters.maxMW.toFixed(0)} mW`} />
                  <KeyValueRow title="Total with every heater at π" value={`${budget.heaters.allPiW.toFixed(2)} W`} />
                </>
              ) : <div className="caption secondary">The circuit has no heaters.</div>}
              <div className="caption secondary">The squeezing limit is −10 log₁₀(1 − detected fraction): no source, however strong, shows more through this loss. Loss gates on the canvas are not included.</div>
            </div>
          )}
          {doc.components.length > 0 && (
            <div className="card panel-box" style={{ gridColumn: "1 / -1" }} aria-label="Foundry rules">
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div className="headline">Foundry Rules (pass / fail)</div>
                <button className="btn" disabled={drcJob.busy} onClick={checkRules}>{drcJob.busy ? `Checking… ${Math.round(drcJob.progress * 100)}%` : drc ? "Check again" : "Check now"}</button>
                {drc && <span className="caption secondary">checked in {drc.elapsedMs < 1000 ? `${drc.elapsedMs.toFixed(0)} ms` : `${(drc.elapsedMs / 1000).toFixed(1)} s`}</span>}
              </div>
              <div className="caption secondary">
                The circuit's chip layout, drawn for {layoutProcesses[FOUNDRY_PROCESS].name}, against the foundry's pre-DRC rules: smallest width and gap on each layer, long thin features, the 1 nm grid and the design area.
                Checked here in the browser on the shapes the GDS export writes. It is a pre-check: the foundry runs its own full DRC on a submitted design. Chip Layout &gt; 3D &gt; Foundry rules marks the places on the chip.
              </div>
              {drcJob.error && <div className="caption severity-error">The check failed: {drcJob.error}</div>}
              {drc ? (
                <>
                  <div className="subheadline" style={{ color: drc.violations === 0 ? "var(--green, #30d158)" : "var(--red, #ff453a)" }}>
                    {drc.violations === 0 ? `✓ Pass: all ${drc.rules.length} rules` : `✗ Fail: ${drc.violations} violation${drc.violations === 1 ? "" : "s"} of ${drc.rules.filter((r) => r.count).length} of ${drc.rules.length} rules`}
                  </div>
                  <div className="drc-rules">
                    {drc.rules.map((r) => (
                      <div key={r.name} className="kv" title={r.count ? r.where.map(([x, y]) => `(${x.toFixed(2)}, ${y.toFixed(2)})`).join(" ") : undefined}>
                        <span style={{ color: r.count ? "var(--red, #ff453a)" : "var(--green, #30d158)" }}>{r.count ? "✗" : "✓"} <span style={{ color: "var(--text, inherit)" }}>{ruleText(r.name)}</span></span>
                        <span className="num">{r.count ? `${r.count} · first at (${r.where[0][0].toFixed(1)}, ${r.where[0][1].toFixed(1)}) µm` : "pass"}</span>
                      </div>
                    ))}
                  </div>
                  {drc.sharpCorners.count > 0 && <div className="caption" style={{ color: "#fcd34d" }}>! {drc.sharpCorners.count} path corner{drc.sharpCorners.count === 1 ? "" : "s"} sharper than 90°: the rules are applied there, but such corners were not part of the comparison with KLayout.</div>}
                </>
              ) : <div className="caption secondary">{drcJob.busy ? "Checking the layout…" : studies.running.includes("foundryRules") ? "Run is checking the layout…" : "Press Run, or Check now, to see which rules pass."}</div>}
            </div>
          )}
          <ParameterSweepPanel doc={doc} blocked={blocked} onLog={onLog} onApply={onApply} initial={studies.parameterSweep} />
          {!fock && <SweepPanel doc={doc} blocked={blocked} onLog={onLog} initial={studies.wavelengthSweep} />}
        </div>
      </div>
    </div>
  );
}
