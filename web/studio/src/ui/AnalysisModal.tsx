import { gateModes } from "../engine/gaussian";
import { useMemo, useState } from "react";
import { type CircuitDoc, type MonteCarloResult, type RunResult, type Stat, isFockPath, materialize } from "../engine/circuit";
import { detectorsOf } from "../engine/photonic";
import { budgetOf } from "../engine/budget";
import { KeyValueRow, NumericParameterEditor } from "./Editor";
import { Icon } from "./icons";
import { SweepPanel } from "./SweepPanel";
import { JobButton, useJob } from "./useJob";
import { ParameterSweepPanel } from "./ParameterSweepPanel";
import type { SweepTarget } from "../engine/paramsweep";

interface Props { doc: CircuitDoc; result: RunResult | null; seed: number; blocked: boolean; onClose: () => void; onLog: (line: string) => void; onApply: (target: SweepTarget, value: number) => void }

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

export function AnalysisModal({ doc, result, seed, blocked, onClose, onLog, onApply }: Props) {
  const [samples, setSamples] = useState(200);
  const [phaseSigma, setPhaseSigma] = useState(0.02);
  const [etaSigma, setEtaSigma] = useState(0.01);
  const [mc, setMc] = useState<MonteCarloResult | null>(null);
  const job = useJob();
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
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Circuit Analysis">
        <div className="modal-head">
          <div><div className="headline">Circuit Analysis</div><div className="caption secondary">{doc.name} · {fock ? "Fock" : "Gaussian"} backend in the browser</div></div>
          <button className="btn" onClick={onClose} aria-label="Close"><Icon name="xmark" size={12} /> Close</button>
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
          <ParameterSweepPanel doc={doc} blocked={blocked} onLog={onLog} onApply={onApply} />
          {!fock && <SweepPanel doc={doc} blocked={blocked} onLog={onLog} />}
        </div>
      </div>
    </div>
  );
}
