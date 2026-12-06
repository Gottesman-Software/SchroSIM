import { gateModes } from "../engine/gaussian";
import { useState } from "react";
import { type CircuitDoc, type MonteCarloResult, type RunResult, type Stat, isFockPath, materialize } from "../engine/circuit";
import { detectorsOf } from "../engine/photonic";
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
          <ParameterSweepPanel doc={doc} blocked={blocked} onLog={onLog} onApply={onApply} />
          {!fock && <SweepPanel doc={doc} blocked={blocked} onLog={onLog} />}
        </div>
      </div>
    </div>
  );
}
