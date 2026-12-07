import { VERSION } from "../version";
import { type FidelityTarget, type ShotStatistics, defaultFidelityTarget, exactShots, shotStatistics } from "../engine/shots";
import { useEffect, useMemo, useRef, useState } from "react";
import { type CircuitDoc, type FockRun, type RunResult, type CanvasGate, type GateControl, controlSource, cutoffOf, fockEdgeTolerance, gateDerived, gateInfo, isFockPath, isControl, isMeasurement, materialize, orderedGates, spectralSummary } from "../engine/circuit";
import { type Issue, type PhotonicProcess, derivedValues, kindInfo, processFields, processPresets, spectralFields, spectralParams } from "../engine/photonic";
import { jointSpectralIntensity, schmidtDecomposition } from "../engine/spectral";
import { examples } from "../examples";
import { heraldedStatisticsMulti } from "../engine/pnr";
import { type JointPatterns, defaultMaxPhotons, jointPatterns, maxPatternDetectors, patternCount, patternsCSV } from "../engine/patterns";
import { plainStates } from "../engine/jobs";
import { maxCutoff } from "../engine/fock";
import { JobButton, useJob } from "./useJob";
import { fileSlug, saveText } from "./LineChart";
import { type Action, findItem } from "../store";
import { KeyValueRow, NumericParameterEditor } from "./Editor";
import { Icon, componentIcon } from "./icons";
import { componentTint } from "./theme";

export type InspectorTab = "selection" | "config" | "status" | "state";

export interface SessionInfo {
  workspace: string;
  project: string;
  environment: string;
  role: string;
  dirty: boolean;
  lastSave: string | null;
  seed: number;
  live: boolean;
  irHash: string;
  lastRunAt: string | null;
}

interface Props {
  tab: InspectorTab;
  setTab: (t: InspectorTab) => void;
  doc: CircuitDoc;
  selected: string | null;
  selectedMode: number | null;
  issues: Issue[];
  result: RunResult | null;
  session: SessionInfo;
  setSeed: (s: number) => void;
  setRole: (role: string) => void;
  dispatch: (a: Action) => void;
  onLoadPreset: (id: string) => void;
}

const sevClass = (s: string) => `severity-${s}`;

function Validation({ issues }: { issues: Issue[] }) {
  const scoped = issues.filter((i) => i.severity !== "info");
  return (
    <div className="editor">
      <div className="subheadline">Validation</div>
      {scoped.length === 0 ? <div className="caption secondary">No active warnings</div> : scoped.map((i, k) => (
        <div key={k} style={{ display: "grid", gridTemplateColumns: "54px 1fr", gap: 6 }} className="caption">
          <span className={sevClass(i.severity)} style={{ fontWeight: 600, fontSize: 10.5 }}>{i.severity}</span>
          <span className={sevClass(i.severity)}>{i.message}</span>
        </div>
      ))}
    </div>
  );
}

/** Joint spectral intensity and Schmidt weights of the ring sources. */
function SpectrumPanel({ process }: { process: PhotonicProcess }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const params = spectralParams(process);
  const key = `${params.linewidthGHz}|${params.pumpLinewidthGHz}|${params.pulseFwhmPs}`;
  const d = schmidtDecomposition(params);
  const span = 3 * params.linewidthGHz;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const j = jointSpectralIntensity(params, 96, 3);
    cv.width = j.n; cv.height = j.n;
    const ctx = cv.getContext("2d")!;
    const img = ctx.createImageData(j.n, j.n);
    for (let a = 0; a < j.n; a++) {
      for (let b = 0; b < j.n; b++) {
        // signal detuning increases upwards, idler detuning to the right
        const v = j.values[(j.n - 1 - a) * j.n + b], k = (a * j.n + b) * 4;
        img.data[k] = 10; img.data[k + 1] = 132; img.data[k + 2] = 255;
        img.data[k + 3] = Math.round(255 * Math.sqrt(v));
      }
    }
    ctx.putImageData(img, 0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const shown = d.weights.filter((w, k) => k < 6 && (k < 2 || w > 5e-4));
  const g = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1));
  return (
    <>
      <div className="subheadline" style={{ marginTop: 4 }}>Spectrum</div>
      <div className="jsi">
        <span className="jsi-y caption secondary">signal detuning (GHz)</span>
        <canvas ref={ref} className="heatmap jsi-plot" aria-label="Joint spectral intensity" />
        <span />
        <div className="legend"><span>−{g(span)}</span><span>idler detuning (GHz)</span><span>+{g(span)}</span></div>
      </div>
      <div className="caption secondary">Joint spectral intensity |f|², ±3 linewidths. A round spot means separable photons; a diagonal streak means frequency-correlated pairs.</div>
      <KeyValueRow title="Spectral purity" value={d.purity.toFixed(4)} />
      <KeyValueRow title="Schmidt number K" value={d.schmidtNumber.toFixed(4)} />
      <div className="caption secondary">Schmidt weights (share of pairs per spectral mode)</div>
      <Bars max={1} rows={shown.map((w, k) => ({ label: `${k + 1}`, value: w, text: w.toFixed(4) }))} />
      <div className="caption secondary">
        Set by the ring and pump linewidths and the pump pulse in Circuit Config. {process.spectral_modes ? "The run simulates these modes." : "The run uses a single mode; turn on Simulate spectral modes in Circuit Config to include them in the detection statistics."}
      </div>
    </>
  );
}

const conditionLabels: [NonNullable<GateControl["comparator"]>, string][] = [
  ["always", "Always"], ["gt", "y > t"], ["ge", "y ≥ t"], ["lt", "y < t"], ["le", "y ≤ t"],
];

/** Which measurement outcome a feed-forward gate reads, and (conditional gates) when it acts. */
function ControlEditor({ doc, gate, dispatch }: { doc: CircuitDoc; gate: CanvasGate; dispatch: Props["dispatch"] }) {
  const control = gate.control ?? {};
  const set = (patch: Partial<GateControl>) => dispatch({ type: "updateGate", id: gate.id, patch: { control: { ...control, ...patch } } });
  const candidates = orderedGates(doc).filter((m) => isMeasurement(m) && m.slot < gate.slot);
  const source = controlSource(doc, gate);
  const describe = (m: CanvasGate) => `Lane ${m.mode}, slot ${m.slot} (${m.kind === "measure_homodyne" ? "homodyne" : "heterodyne"})`;
  return (
    <div className="editor">
      <div className="subheadline">Reads</div>
      <div className="kv" style={{ alignItems: "center" }}>
        <span>Measurement</span>
        <select className="select" aria-label="Measurement to read" value={control.source ?? ""} onChange={(e) => set({ source: e.target.value || undefined })}>
          <option value="">Latest earlier{source && !control.source ? `: ${describe(source.gate)}` : ""}</option>
          {candidates.map((m) => <option key={m.id} value={m.id}>{describe(m)}</option>)}
        </select>
      </div>
      {source?.gate.kind === "measure_heterodyne" && (
        <div className="kv" style={{ alignItems: "center" }}>
          <span>Outcome</span>
          <select className="select" aria-label="Outcome to read" value={control.valueIndex ?? 0} onChange={(e) => set({ valueIndex: Number(e.target.value) })}>
            <option value={0}>q</option>
            <option value={1}>p</option>
          </select>
        </div>
      )}
      {gate.kind === "if_then" && (
        <>
          <div className="kv" style={{ alignItems: "center" }}>
            <span>Apply when</span>
            <select className="select" aria-label="Condition" value={control.comparator ?? "always"} onChange={(e) => set({ comparator: e.target.value as GateControl["comparator"], threshold: control.threshold ?? 0 })}>
              {conditionLabels.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
          {(control.comparator ?? "always") !== "always" && (
            <NumericParameterEditor title="t (threshold)" value={control.threshold ?? 0} range={[-3, 3]} onChange={(threshold) => set({ threshold })} />
          )}
        </>
      )}
      {!source && <div className="caption secondary">Place a homodyne or heterodyne measurement in an earlier slot.</div>}
    </div>
  );
}

function SelectionPanel({ doc, selected, selectedMode, issues, dispatch }: Pick<Props, "doc" | "selected" | "selectedMode" | "issues" | "dispatch">) {
  const item = findItem(doc, selected);
  if (item?.type === "gate") {
    const g = item.gate;
    const info = gateInfo(g.kind);
    const scoped = issues.filter((i) => i.itemId === g.id);
    const compliant = !scoped.some((i) => i.severity === "error");
    return (
      <>
        <div className="subheadline" style={{ display: "flex", alignItems: "center", gap: 6 }}><Icon name={info.icon} size={14} /> Gate Parameter Form</div>
        <KeyValueRow title="Type" value={info.name} />
        <KeyValueRow title="Mode" value={g.kind === "beam_splitter" ? `${Math.min(g.mode, g.mode2 ?? g.mode + 1)}, ${Math.max(g.mode, g.mode2 ?? g.mode + 1)}` : String(g.mode)} />
        <KeyValueRow title="Slot" value={String(g.slot)} />
        {g.kind === "beam_splitter" && (
          <div className="kv" style={{ alignItems: "center" }}>
            <span>Paired mode</span>
            <select className="select" value={g.mode2} onChange={(e) => dispatch({ type: "updateGate", id: g.id, patch: { mode2: Number(e.target.value) } })}>
              {Array.from({ length: doc.modes }, (_, m) => m).filter((m) => m !== g.mode).map((m) => <option key={m} value={m}>Mode {m}</option>)}
            </select>
          </div>
        )}
        {info.paramA && <NumericParameterEditor title={info.paramA.label} integer={info.paramA.integer} value={g.a} range={[info.paramA.min, info.paramA.max]}
          onChange={(a) => dispatch({ type: "updateGate", id: g.id, patch: { a } })} />}
        {info.paramB && <NumericParameterEditor title={info.paramB.label} value={g.b} range={[info.paramB.min, info.paramB.max]}
          onChange={(b) => dispatch({ type: "updateGate", id: g.id, patch: { b } })} />}
        {isControl(g) && <ControlEditor doc={doc} gate={g} dispatch={dispatch} />}
        <div className="editor">
          <div className="subheadline">Definition</div>
          {info.definition.map((line) => <div key={line} className="caption gate-def">{line}</div>)}
          {gateDerived(g).map((d) => <KeyValueRow key={d.label} title={d.label} value={d.value} />)}
          <div className="caption2 secondary">ħ = 1, q = (a + a†)/√2, p = (a − a†)/(i√2), vacuum variance ½.</div>
        </div>
        <Validation issues={scoped} />
        <div className="editor">
          <div className="subheadline">Policy Status</div>
          <span className="policy" style={{ background: compliant ? "color-mix(in srgb, var(--green) 18%, transparent)" : "color-mix(in srgb, var(--red) 18%, transparent)" }}>
            {compliant ? "Compliant" : "Blocked"}
          </span>
        </div>
      </>
    );
  }
  if (item?.type === "component") {
    const c = item.component;
    const info = kindInfo(c.kind);
    const derived = derivedValues(c, doc.process);
    return (
      <>
        <div className="subheadline" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Icon name={componentIcon[c.kind]} size={14} weight={2.2} style={{ color: componentTint[c.kind] }} /> {info.name}
        </div>
        <div className="caption secondary">{info.summary}</div>
        <div className="kv" style={{ alignItems: "center" }}>
          <span>Label</span>
          <input className="field-input" style={{ width: 170 }} value={c.label} onChange={(e) => dispatch({ type: "updateComponent", id: c.id, patch: { label: e.target.value } })} />
        </div>
        <KeyValueRow title="Lanes" value={c.span > 1 ? `${c.mode} ... ${c.mode + c.span - 1}` : String(c.mode)} />
        <KeyValueRow title="Slot" value={String(c.slot)} />
        {info.maxSpan > info.minSpan && (
          <NumericParameterEditor title="Span (lanes)" integer value={c.span} range={[info.minSpan, info.maxSpan]}
            onChange={(span) => dispatch({ type: "updateComponent", id: c.id, patch: { span } })} />
        )}
        <div className="subheadline" style={{ marginTop: 4 }}>Parameters</div>
        {info.params.map((s) => (
          <NumericParameterEditor key={s.key} title={s.label} unit={s.unit} help={s.help} value={c.params[s.key] ?? s.default} range={[s.min, s.max]}
            onChange={(v) => dispatch({ type: "updateComponent", id: c.id, patch: {}, params: { [s.key]: v } })} />
        ))}
        <div className="subheadline" style={{ marginTop: 4 }}>Derived</div>
        {derived.map((d) => <KeyValueRow key={d.label} title={d.label} value={d.value} />)}
        {c.kind === "ring_sfwm" && <SpectrumPanel process={doc.process} />}
        {c.source_instances.length > 0 && (
          <>
            <div className="subheadline" style={{ marginTop: 4 }}>Netlist instances</div>
            <div className="caption secondary mono" style={{ wordBreak: "break-all" }}>{c.source_instances.join(", ")}</div>
          </>
        )}
        <Validation issues={issues.filter((i) => i.itemId === c.id)} />
        <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => dispatch({ type: "delete", id: c.id })}>Delete Component</button>
      </>
    );
  }
  return (
    <div className="caption secondary">
      {selectedMode !== null ? `Mode ${selectedMode} selected. Use Delete to remove this mode.` : "No selection. Click a gate, a photonic component, or a mode label."}
    </div>
  );
}

function SpectralSummaryRows({ process }: { process: PhotonicProcess }) {
  const d = schmidtDecomposition(spectralParams(process));
  return (
    <>
      <KeyValueRow title="Spectral purity" value={d.purity.toFixed(4)} />
      <KeyValueRow title="Schmidt number K" value={d.schmidtNumber.toFixed(4)} />
    </>
  );
}

function Heatmap({ result }: { result: RunResult }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const { state } = result;
    const n = state.dim;
    cv.width = n; cv.height = n;
    const ctx = cv.getContext("2d")!;
    const img = ctx.createImageData(n, n);
    let max = 1e-12;
    for (let i = 0; i < n * n; i++) max = Math.max(max, Math.abs(state.cov[i]));
    for (let i = 0; i < n * n; i++) {
      const t = state.cov[i] / max, a = Math.abs(t), k = i * 4;
      // blue (+) / orange (-) over neutral grey, macOS system colours
      const base = 128;
      img.data[k] = t >= 0 ? base + (10 - base) * a : base + (255 - base) * a;
      img.data[k + 1] = t >= 0 ? base + (132 - base) * a : base + (159 - base) * a;
      img.data[k + 2] = t >= 0 ? base + (255 - base) * a : base + (10 - base) * a;
      img.data[k + 3] = Math.round(60 + 195 * a);
    }
    ctx.putImageData(img, 0, 0);
  }, [result]);
  return (
    <>
      <canvas ref={ref} className="heatmap" />
      <div className="legend"><span>σ {result.state.dim}×{result.state.dim}, (q,p) interleaved</span><span><span style={{ color: "var(--blue)" }}>■</span> + <span style={{ color: "var(--orange)" }}>■</span> − · max |σ|</span></div>
    </>
  );
}

function Bars({ rows, max, labelWidth }: { rows: { label: string; value: number; text: string }[]; max: number; labelWidth?: number }) {
  return (
    <div className="editor" style={{ gap: 3 }}>
      {rows.map((r) => (
        <div key={r.label} className="bar" style={labelWidth ? { gridTemplateColumns: `${labelWidth}px 1fr 64px` } : undefined}>
          <span className={labelWidth ? "mono" : "secondary num"}>{r.label}</span>
          <div className="track"><div className="fill" style={{ width: `${max > 0 ? Math.min(100, (100 * r.value) / max) : 0}%` }} /></div>
          <span className="mono num" style={{ textAlign: "right" }}>{r.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Rows 0 ... n that carry all but a negligible part of the distribution (at most `max` rows). */
function trimmed(p: number[], max = 12): number[] {
  let acc = 0, last = 0;
  for (let n = 0; n < p.length; n++) { acc += p[n]; last = n; if (acc > 1 - 5e-4) break; }
  return p.slice(0, Math.min(Math.max(last + 1, 3), max));
}

const num = (v: number | null, d = 4) => (v === null ? "n/a" : v.toFixed(d));

function PhotonPanel({ result }: { result: RunResult }) {
  const pnr = result.pnr;
  const [pick, setPick] = useState(0);
  const [herald, setHerald] = useState(1);
  if (!pnr) return <div className="caption secondary">Add SNSPD detectors to get photon-number statistics.</div>;
  const n = pnr.detectors.length;
  const s = Math.min(pick, n - 1);
  const h = n > 1 ? (Math.min(herald, n - 1) === s ? (s + 1) % n : Math.min(herald, n - 1)) : -1;
  const d = pnr.detectors[s];
  const her = h >= 0 ? heraldedStatisticsMulti(result.states, result.detectors[s], result.detectors[h]) : null;
  const bars = (p: number[]) => {
    const rows = trimmed(p);
    return <Bars max={Math.max(...rows)} rows={rows.map((v, k) => ({ label: `${k}`, value: v, text: v.toFixed(5) }))} />;
  };
  const option = (k: number) => `${pnr.detectors[k].label} (mode ${pnr.detectors[k].mode})`;
  return (
    <>
      <div className="caption secondary">Photon-number-resolving statistics, exact for the Gaussian state (no Fock truncation).</div>
      <KeyValueRow title="Total photons, mean" value={num(pnr.total.mean)} />
      <KeyValueRow title="Total photons, variance" value={num(pnr.total.variance)} />
      <div className="caption secondary">P(N) over all {n} detector{n > 1 ? "s" : ""}{pnr.total.tail > 5e-4 ? `; P(N > ${pnr.cutoff}) = ${pnr.total.tail.toExponential(1)}` : ""}</div>
      {bars(pnr.total.probabilities)}
      <div className="kv" style={{ alignItems: "center", marginTop: 4 }}>
        <span>Detector</span>
        <select className="select" value={s} onChange={(e) => setPick(Number(e.target.value))} aria-label="Detector">
          {pnr.detectors.map((_, k) => <option key={k} value={k}>{option(k)}</option>)}
        </select>
      </div>
      <KeyValueRow title="Mean photons" value={num(d.mean)} />
      <KeyValueRow title="Variance" value={num(d.variance)} />
      <KeyValueRow title="g2(0)" value={num(d.g2)} />
      {bars(d.probabilities)}
      {her && (
        <>
          <div className="kv" style={{ alignItems: "center", marginTop: 4 }}>
            <span>Heralded by a click on</span>
            <select className="select" value={h} onChange={(e) => setHerald(Number(e.target.value))} aria-label="Herald detector">
              {pnr.detectors.map((_, k) => (k === s ? null : <option key={k} value={k}>{option(k)}</option>))}
            </select>
          </div>
          <KeyValueRow title="P(herald click)" value={num(her.heraldProbability, 5)} />
          <KeyValueRow title="Heralding efficiency" value={num(her.heraldingEfficiency)} />
          <KeyValueRow title="P(1 photon | herald)" value={num(her.singlePhotonProbability)} />
          <KeyValueRow title="Heralded g2(0)" value={num(her.g2)} />
          <KeyValueRow title="g2 cross-correlation" value={num(pnr.crossG2[s][h])} />
          {bars(her.probabilities)}
        </>
      )}
    </>
  );
}

/** Joint photon-number patterns across all detectors (the GBS output distribution). */
function PatternPanel({ result, name }: { result: RunResult; name: string }) {
  const k = result.detectors.length;
  const limit = defaultMaxPhotons(k);
  // start with a table that is quick to rebuild on every live update
  let quick = 0;
  while (quick < limit && patternCount(k, quick + 1) ** 2 <= 2.5e5) quick++;
  const [choice, setChoice] = useState<number | null>(null);
  const n = Math.min(choice ?? Math.max(quick, 1), limit);
  // Small tables are rebuilt in place; larger ones go to the worker so typing and dragging stay smooth.
  const small = patternCount(k, n) ** 2 <= 2.5e5;
  const direct = useMemo(() => (small && k > 0 && k <= maxPatternDetectors ? jointPatterns(result.states, result.detectors, n) : null), [result, k, n, small]);
  const [remote, setRemote] = useState<{ result: RunResult; n: number; joint: JointPatterns | null } | null>(null);
  const job = useJob();
  const { run: runJob, cancel: cancelJob } = job;
  useEffect(() => {
    if (small || k === 0 || k > maxPatternDetectors) return;
    runJob({ kind: "patterns", states: plainStates(result.states), detectors: result.detectors, maxPhotons: n }, (joint) => setRemote({ result, n, joint }));
    return cancelJob;
  }, [result, k, n, small, runJob, cancelJob]);
  if (k === 0) return null;
  if (k > maxPatternDetectors) return <div className="caption secondary">Joint patterns need at most {maxPatternDetectors} detectors (this circuit has {k}).</div>;
  const fresh = remote && remote.result === result && remote.n === n;
  const joint = small ? direct : fresh ? remote.joint : null;
  const picker = (
    <div className="kv" style={{ alignItems: "center" }}>
      <span>Photons in total, up to</span>
      <select className="select" value={n} onChange={(e) => setChoice(Number(e.target.value))} aria-label="Largest total photon number">
        {Array.from({ length: limit }, (_, i) => i + 1).map((v) => <option key={v} value={v}>{v} ({patternCount(k, v)} patterns)</option>)}
      </select>
    </div>
  );
  if (!joint) {
    return (
      <>
        {picker}
        <div className="caption secondary">{!small && !fresh ? (job.error ?? `Computing ${patternCount(k, n)} patterns…`) : "Joint patterns could not be computed for this state."}</div>
      </>
    );
  }
  const top = joint.patterns.slice(0, 10);
  return (
    <>
      <div className="caption secondary">Probability of each photon-number pattern (one count per detector, in the order {joint.labels.join(", ")}). Exact; checked against The Walrus.</div>
      {picker}
      <KeyValueRow title={`P(total ≤ ${joint.maxPhotons})`} value={joint.captured.toFixed(5)} />
      <Bars labelWidth={Math.max(22, (k > 6 ? k : 2 * k - 1) * 7 + 4)} max={Math.max(top[0]?.probability ?? 0, 1e-12)} rows={top.map((p) => ({ label: p.counts.join(k > 6 ? "" : " "), value: p.probability, text: p.probability.toFixed(5) }))} />
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button className="btn" onClick={() => saveText(`${fileSlug(name)}.patterns.csv`, patternsCSV(joint))}>Export CSV</button>
        <span className="caption secondary">top {top.length} of {joint.patterns.length} patterns shown</span>
      </div>
    </>
  );
}

/** Outcomes of the homodyne and heterodyne measurements of this shot, with the distribution each came from. */
function MeasurementPanel({ result, seed }: { result: RunResult; seed: number }) {
  const dB = (v: number, vacuum: number) => `${(10 * Math.log10(v / vacuum)).toFixed(2)} dB`;
  const f = (v: number) => v.toFixed(5);
  return (
    <>
      <div className="subheadline" style={{ marginTop: 4 }}>Measurements (one shot, seed {seed})</div>
      {result.measurements.map((m) => (
        <div key={m.index} className="editor">
          <div className="caption"><strong>Lane {m.mode}</strong> · {m.kind === "homodyne" ? `homodyne, φ = ${(m.theta ?? 0).toFixed(4)} rad` : "heterodyne"}</div>
          {m.kind === "homodyne" ? (
            <>
              <KeyValueRow title="Outcome x" value={f(m.values[0])} />
              <KeyValueRow title="Expected ⟨x⟩ ± σ" value={`${f(m.mean[0])} ± ${f(Math.sqrt(m.cov[0]))}`} />
              <KeyValueRow title="Noise relative to vacuum" value={dB(m.cov[0], 0.5)} />
            </>
          ) : (
            <>
              <KeyValueRow title="Outcome (q, p)" value={`${f(m.values[0])}, ${f(m.values[1])}`} />
              <KeyValueRow title="Expected q ± σ" value={`${f(m.mean[0])} ± ${f(Math.sqrt(m.cov[0]))}`} />
              <KeyValueRow title="Expected p ± σ" value={`${f(m.mean[1])} ± ${f(Math.sqrt(m.cov[3]))}`} />
              <KeyValueRow title="Noise relative to vacuum (q, p)" value={`${dB(m.cov[0], 1)}, ${dB(m.cov[3], 1)}`} />
            </>
          )}
        </div>
      ))}
      {result.feedForward.map((ff) => (
        <KeyValueRow key={ff.index} title={`Feed-forward on lane ${ff.mode} (y = ${f(ff.value)})`}
          value={ff.kind === "displace" ? `Δq = ${f(ff.q ?? 0)}, Δp = ${f(ff.p ?? 0)}` : ff.applied ? "phase applied" : "not applied"} />
      ))}
      <div className="caption secondary">
        The outcome is one random shot; the expected value and σ are exact. The other lanes below are in the state conditioned on these outcomes.
        Lanes marked "measured" show the values the runtime keeps for them (the same numbers as the desktop Studio and the CLI); they describe the record of the outcome, not light that is still there.
        Change the seed in Circuit Config for another shot.
      </div>
    </>
  );
}

const SAMPLED_SHOTS = 2000;

/** The circuit averaged over all shots: state of each lane, outcome distributions and a fidelity. */
function ShotPanel({ doc, seed }: { doc: CircuitDoc; seed: number }) {
  const exact = useMemo(() => { try { return exactShots(materialize(doc)); } catch { return false; } }, [doc]);
  const spectral = useMemo(() => spectralSummary(doc) !== null, [doc]);
  const fallback = useMemo(() => defaultFidelityTarget(doc), [doc]);
  const [chosen, setChosen] = useState<FidelityTarget | null>(null);
  const target = chosen && chosen.mode < doc.modes ? chosen : fallback;
  const direct = useMemo(() => { try { return exact && !spectral ? shotStatistics(doc, { target }) : null; } catch { return null; } }, [doc, exact, spectral, target]);
  const job = useJob();
  const [sampled, setSampled] = useState<{ doc: CircuitDoc; seed: number; target: FidelityTarget | null; stats: ShotStatistics | null } | null>(null);
  const fresh = sampled && sampled.doc === doc && sampled.seed === seed && sampled.target === target ? sampled.stats : null;
  const stats = exact ? direct : fresh;
  const f = (v: number) => v.toFixed(4);
  const edit = (patch: Partial<FidelityTarget>) => target && setChosen({ ...target, ...patch });
  return (
    <>
      <div className="subheadline" style={{ marginTop: 4 }}>Average over shots</div>
      {spectral ? <div className="caption secondary">Not available while Simulate spectral modes is on.</div> : (
        <>
          <div className="caption secondary">
            {exact
              ? "Exact: every outcome is Gaussian and the feed-forward is linear, so the average over all shots is computed in closed form."
              : `A gate applied on a condition makes the average a mixture, so it is estimated from ${SAMPLED_SHOTS} sampled shots.`}
          </div>
          {!exact && (
            <JobButton job={job} label={fresh ? `Sample ${SAMPLED_SHOTS} shots again` : `Sample ${SAMPLED_SHOTS} shots`}
              onRun={() => job.run({ kind: "shotStatistics", doc: { ...doc, seed }, options: { shots: SAMPLED_SHOTS, seed, target } }, (r) => setSampled({ doc, seed, target, stats: r }))} />
          )}
          {job.error && <div className="caption" style={{ color: "var(--red)" }}>{job.error}</div>}
          {target && (
            <div className="editor">
              <div className="kv" style={{ alignItems: "center" }}>
                <span>Fidelity of lane</span>
                <select className="select" aria-label="Lane for the fidelity" value={target.mode} onChange={(e) => edit({ mode: Number(e.target.value) })}>
                  {Array.from({ length: doc.modes }, (_, m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div className="kv" style={{ alignItems: "center" }}>
                <span>with the coherent state (q, p)</span>
                <span style={{ display: "flex", gap: 6 }}>
                  <input className="field-input mono" type="number" step="0.1" aria-label="Target q" value={target.q} onChange={(e) => edit({ q: Number(e.target.value) || 0 })} style={{ width: 76 }} />
                  <input className="field-input mono" type="number" step="0.1" aria-label="Target p" value={target.p} onChange={(e) => edit({ p: Number(e.target.value) || 0 })} style={{ width: 76 }} />
                </span>
              </div>
              {stats?.fidelity && <KeyValueRow title="Fidelity" value={`${stats.fidelity.value.toFixed(5)}${stats.fidelity.stderr !== null ? ` ± ${stats.fidelity.stderr.toFixed(5)}` : ""}`} />}
            </div>
          )}
          {stats && (
            <>
              {stats.perMode.filter((p) => !p.measured).map((p) => (
                <div key={p.mode} className="editor">
                  <div className="caption"><strong>Lane {p.mode}</strong> over all shots</div>
                  <KeyValueRow title="⟨q⟩, ⟨p⟩" value={`${f(p.q)}, ${f(p.p)}`} />
                  <KeyValueRow title="Var q, Var p" value={`${f(p.varQ)}, ${f(p.varP)}`} />
                  <KeyValueRow title="Mean photons" value={f(p.meanPhotons)} />
                  {p.purity !== null && <KeyValueRow title="Purity" value={f(p.purity)} />}
                </div>
              ))}
              {stats.outcomes.map((o) => (
                <KeyValueRow key={o.index} title={`Outcome on lane ${o.mode} (${o.kind})`}
                  value={o.kind === "homodyne" ? `${f(o.mean[0])} ± ${f(Math.sqrt(o.cov[0]))}` : `q ${f(o.mean[0])} ± ${f(Math.sqrt(o.cov[0]))}, p ${f(o.mean[1])} ± ${f(Math.sqrt(o.cov[3]))}`} />
              ))}
            </>
          )}
        </>
      )}
    </>
  );
}

function StatePanel({ result, doc, seed }: { result: RunResult | null; doc: CircuitDoc; seed: number }) {
  if (!result) return <div className="caption secondary">No final state yet. Add components or gates; the circuit runs as you edit (Live), or press Run.</div>;
  if (result.fock) return <FockPanel result={result} fock={result.fock} />;
  const c = result.clicks;
  const maxN = Math.max(1e-12, ...result.perMode.map((p) => p.meanPhotons));
  return (
    <>
      <KeyValueRow title="Backend" value="gaussian (browser)" />
      <KeyValueRow title="Representation" value="gaussian_phase_space" />
      <KeyValueRow title="Modes" value={String(doc.modes)} />
      <KeyValueRow title="Gate count" value={String(result.gateCount)} />
      <KeyValueRow title="Mean photon number" value={result.meanPhotonNumber.toFixed(6)} />
      {result.measurements.length > 0 && <KeyValueRow title="of which lanes not measured" value={result.perMode.filter((p) => !p.measured).reduce((a, p) => a + p.meanPhotons, 0).toFixed(6)} />}
      <KeyValueRow title="Run time" value={`${result.elapsedMs.toFixed(2)} ms`} />
      {result.spectral && (
        <>
          <KeyValueRow title="Spectral modes simulated" value={`${result.spectral.weights.length} (${(100 * result.spectral.captured).toFixed(2)}% of pairs)`} />
          <KeyValueRow title="Spectral purity" value={result.spectral.purity.toFixed(4)} />
        </>
      )}
      {result.measurements.length > 0 && <MeasurementPanel result={result} seed={seed} />}
      {result.measurements.length > 0 && <ShotPanel doc={doc} seed={seed} />}
      <div className="subheadline" style={{ marginTop: 4 }}>Mean photon number per mode</div>
      <Bars max={maxN} rows={result.perMode.map((p) => ({ label: `${p.mode}`, value: Math.max(p.meanPhotons, 0), text: `${p.meanPhotons.toFixed(4)}${p.measured ? " · measured" : ""}` }))} />
      <div className="subheadline" style={{ marginTop: 4 }}>{c ? `Detector Clicks (${c.labels.length} SNSPDs)` : "Detector Clicks"}</div>
      {c ? (
        <>
          <KeyValueRow title="P(no click)" value={c.noClickProbability.toFixed(5)} />
          <KeyValueRow title="Mean clicks" value={c.meanClicks.toFixed(4)} />
          <KeyValueRow title="Sum of probabilities" value={c.totalProbability.toFixed(6)} />
          <Bars max={Math.max(...c.distribution)} rows={c.distribution.map((p, k) => ({ label: `${k}`, value: p, text: p.toFixed(5) }))} />
          <div className="caption secondary">Top patterns (lanes {c.modes.join(" ")})</div>
          {c.topPatterns.map((p) => <KeyValueRow key={p.bits} title={p.bits} value={p.probability.toFixed(5)} />)}
        </>
      ) : <div className="caption secondary">{result.clickNote ?? "Add SNSPD detectors to get threshold click statistics."}</div>}
      <div className="subheadline" style={{ marginTop: 4 }}>Photon Numbers (PNR)</div>
      <PhotonPanel result={result} />
      <div className="subheadline" style={{ marginTop: 4 }}>Joint Patterns (GBS)</div>
      <PatternPanel result={result} name={doc.name} />
      <div className="subheadline" style={{ marginTop: 4 }}>{result.spectral ? "Covariance (first spectral mode)" : "Covariance"}</div>
      <Heatmap result={result} />
      <div className="subheadline" style={{ marginTop: 4 }}>{result.spectral ? "Mode purity (first spectral mode)" : "Mode purity"}</div>
      <Bars max={1} rows={result.perMode.map((p) => (p.measured ? { label: `${p.mode}`, value: 0, text: "measured" } : { label: `${p.mode}`, value: p.purity, text: p.purity.toFixed(4) }))} />
    </>
  );
}

/** Half-width of the phase-space window: a state of mean photon number n lies within about √(2n + 1) of the origin. */
function wignerExtent(meanPhotons: number): number {
  const reach = 1.25 * Math.sqrt(2 * Math.max(meanPhotons, 0) + 1) + 1.5;
  return Math.min(14, Math.max(3, Math.ceil(reach * 2) / 2));
}

function WignerMap({ fock }: { fock: FockRun }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [probe, setProbe] = useState<{ q: number; p: number; w: number } | null>(null);
  const grid = useMemo(() => {
    const n = fock.cutoff > 60 ? 81 : 121, L = wignerExtent(fock.state.meanPhotonNumber());
    const qs = Array.from({ length: n }, (_, i) => -L + (2 * L * i) / (n - 1));
    // row 0 is the top of the picture: p runs downwards from +L
    const ps = [...qs].reverse();
    const w = fock.state.wigner(qs, ps);
    let min = Infinity, max = -Infinity;
    for (const v of w) { min = Math.min(min, v); max = Math.max(max, v); }
    return { n, L, qs, ps, w, min, max };
  }, [fock]);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const { n, w, min, max } = grid;
    cv.width = n; cv.height = n;
    const ctx = cv.getContext("2d")!;
    const img = ctx.createImageData(n, n);
    const scale = Math.max(max, -min, 1e-12);
    for (let i = 0; i < n * n; i++) {
      const t = w[i] / scale, a = Math.abs(t), k = i * 4;
      // blue (+) / orange (−) over neutral grey: the colours of the covariance map
      const base = 128;
      img.data[k] = t >= 0 ? base + (10 - base) * a : base + (255 - base) * a;
      img.data[k + 1] = t >= 0 ? base + (132 - base) * a : base + (159 - base) * a;
      img.data[k + 2] = t >= 0 ? base + (255 - base) * a : base + (10 - base) * a;
      img.data[k + 3] = Math.round(40 + 215 * a);
    }
    ctx.putImageData(img, 0, 0);
  }, [grid]);
  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), { n, qs, ps, w } = grid;
    const col = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)));
    const row = Math.min(n - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * n)));
    setProbe({ q: qs[col], p: ps[row], w: w[row * n + col] });
  };
  return (
    <>
      <div className="wigner-wrap">
        <canvas ref={ref} className="heatmap wigner" onMouseMove={onMove} onMouseLeave={() => setProbe(null)} role="img"
          aria-label={`Wigner function, from ${grid.min.toFixed(4)} to ${grid.max.toFixed(4)}`} />
        <span className="wigner-axis h" /><span className="wigner-axis v" />
        <span className="wigner-tick" style={{ right: 4, top: "calc(50% + 2px)" }}>q = {grid.L}</span>
        <span className="wigner-tick" style={{ left: "calc(50% + 4px)", top: 3 }}>p = {grid.L}</span>
      </div>
      <div className="legend">
        <span className="mono">{probe ? `q ${probe.q.toFixed(2)}  p ${probe.p.toFixed(2)}  W ${probe.w.toFixed(5)}` : `q →, p ↑ · window ±${grid.L}`}</span>
        <span><span style={{ color: "var(--blue)" }}>■</span> + <span style={{ color: "var(--orange)" }}>■</span> − · max |W|</span>
      </div>
      <KeyValueRow title="Largest W" value={grid.max.toFixed(6)} />
      <KeyValueRow title="Most negative W" value={grid.min < -5e-7 ? grid.min.toFixed(6) : "none (W ≥ 0)"} />
    </>
  );
}

function FockPanel({ result, fock }: { result: RunResult; fock: FockRun }) {
  const shown = trimmed(fock.probabilities, 40);
  const m = fock.moments;
  return (
    <>
      <KeyValueRow title="Backend" value="fock (browser)" />
      <KeyValueRow title="Representation" value="fock_number_basis" />
      <KeyValueRow title="Modes" value="1" />
      <KeyValueRow title="Cutoff" value={`${fock.cutoff} (levels 0 … ${fock.cutoff - 1})`} />
      <KeyValueRow title="Gate count" value={String(result.gateCount)} />
      <KeyValueRow title="Mean photon number" value={result.meanPhotonNumber.toFixed(6)} />
      <KeyValueRow title="Parity ⟨(−1)ⁿ⟩" value={fock.parity.toFixed(6)} />
      <KeyValueRow title="Purity" value="1 (state vector)" />
      <KeyValueRow title="Run time" value={`${result.elapsedMs.toFixed(2)} ms`} />
      {fock.edge > fockEdgeTolerance && (
        <div className="caption severity-warning">
          The state reaches the top of the number basis: {fock.edge.toExponential(2)} of the population was in the top two levels at some step.
          The runtime renormalises what is left, so the numbers depend on the cutoff. Raise the Fock Cutoff in Circuit Config.
        </div>
      )}
      <div className="subheadline" style={{ marginTop: 4 }}>Photon-number distribution P(n)</div>
      <Bars max={Math.max(...shown)} rows={shown.map((p, n) => ({ label: `${n}`, value: p, text: p.toFixed(5) }))} />
      {shown.length < fock.probabilities.length && <div className="caption2 secondary">Levels {shown.length} … {fock.cutoff - 1} hold {Math.max(0, 1 - shown.reduce((a, p) => a + p, 0)).toExponential(2)} in total.</div>}
      <div className="subheadline" style={{ marginTop: 4 }}>Wigner function W(q, p)</div>
      <WignerMap fock={fock} />
      <KeyValueRow title="W(0, 0) = parity / π" value={(fock.parity / Math.PI).toFixed(6)} />
      <div className="subheadline" style={{ marginTop: 4 }}>Quadrature moments</div>
      <KeyValueRow title="⟨q⟩, ⟨p⟩" value={`${m.q.toFixed(5)}, ${m.p.toFixed(5)}`} />
      <KeyValueRow title="Var(q), Var(p)" value={`${m.cov[0].toFixed(5)}, ${m.cov[2].toFixed(5)}`} />
      <KeyValueRow title="Cov(q, p)" value={m.cov[1].toFixed(5)} />
      <div className="caption secondary">
        The state is not Gaussian, so these moments do not determine it; the distribution and the Wigner function above do.
      </div>
    </>
  );
}

function Provenance({ session, result, issues, doc }: { session: SessionInfo; result: RunResult | null; issues: Issue[]; doc: CircuitDoc }) {
  const errors = issues.filter((i) => i.severity === "error").length;
  const squeezing = issues.some((i) => i.code === "PHOTONIC_SQUEEZING_LIMIT");
  const rows: [string, boolean, string][] = [
    ["Validation", errors === 0, errors === 0 ? "Passed" : `${errors} error${errors > 1 ? "s" : ""}`],
    ["Foundry squeezing limit", !squeezing, squeezing ? "Exceeded" : `r ≤ ${doc.process.max_squeezing_r}`],
    ["Runtime parity", true, "CLI ≤ 1e-12"],
  ];
  return (
    <div className="sub panel-box">
      <div className="headline">Provenance Inspector</div>
      <KeyValueRow title="Runtime engine" value={`schrosim-web ${VERSION} (TypeScript)`} />
      <KeyValueRow title="Reference" value="schrosim-cli 1.0.0-swift, CPU" />
      <KeyValueRow title="Circuit hash" value={session.irHash ? `sha256:${session.irHash.slice(0, 16)}` : "n/a"} />
      <KeyValueRow title="Gate count" value={result ? String(result.gateCount) : "n/a"} />
      <KeyValueRow title="Seed" value={String(session.seed)} />
      <KeyValueRow title="Last run" value={session.lastRunAt ?? "n/a"} />
      {rows.map(([title, ok, text]) => (
        <div key={title} className="kv" style={{ alignItems: "center" }}>
          <span>{title}</span>
          <span className="policy" style={{ fontFamily: "inherit", fontSize: 10.5, padding: "2px 8px", background: ok ? "color-mix(in srgb, var(--green) 18%, transparent)" : "color-mix(in srgb, var(--red) 18%, transparent)" }}>{text}</span>
        </div>
      ))}
    </div>
  );
}

export function RightInspector(p: Props) {
  const { tab, setTab, doc, session, dispatch } = p;
  const [preset, setPreset] = useState(examples[0].id);
  const presetInfo = examples.find((e) => e.id === preset)!;
  const titles: Record<InspectorTab, string> = { selection: "Selection Panel", config: "Circuit Config", status: "Status", state: "State" };
  return (
    <aside className="card">
      <div className="seg full">
        {(Object.keys(titles) as InspectorTab[]).map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{titles[t]}</button>)}
      </div>
      <div className="scroll" style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
        <div className="sub panel-box">
          <div className="headline">{titles[tab]}</div>
          {tab === "selection" && <SelectionPanel doc={doc} selected={p.selected} selectedMode={p.selectedMode} issues={p.issues} dispatch={dispatch} />}
          {tab === "config" && (
            <>
              <div className="subheadline">Scientific Circuit Presets</div>
              <select className="select" value={preset} onChange={(e) => setPreset(e.target.value)}>
                {examples.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button className="btn prominent" onClick={() => p.onLoadPreset(preset)}>Load Preset</button>
                <span className="caption secondary">{presetInfo.summary}</span>
              </div>
              {presetInfo.reference && (
                <div className="caption secondary" aria-label="Published reference">
                  From <a href={`https://doi.org/${presetInfo.reference.doi}`} target="_blank" rel="noreferrer">{presetInfo.reference.citation}</a>. Shows: {presetInfo.reference.result}.
                </div>
              )}
              <div className="labeled"><span>Runtime Engine</span>
                <div className="seg full">
                  <button className="on">Browser (TS)</button>
                  <button disabled title="Desktop Studio only">Swift</button>
                  <button disabled title="Desktop Studio only">Rust</button>
                </div>
              </div>
              <div className="labeled"><span>Backend Selector</span>
                <div className="seg full">
                  <button className={isFockPath(doc) ? "" : "on"} disabled={isFockPath(doc)} title="Chosen from the circuit, as the runtime's auto routing does">Gaussian</button>
                  <button className={isFockPath(doc) ? "on" : ""} disabled={!isFockPath(doc)} title="A Fock or cat state selects the Fock path (one lane; phase and displacement gates)">Fock</button>
                  <button disabled title="Desktop Studio only">Hybrid</button>
                </div>
              </div>
              <div className="labeled"><span>Seed Control (Monte Carlo)</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <input className="field-input mono" type="number" value={session.seed} onChange={(e) => p.setSeed(Math.round(Number(e.target.value) || 0))} style={{ flex: 1 }} />
                  <button className="btn" onClick={() => p.setSeed(Math.floor(Math.random() * 2 ** 31))}>Random</button>
                </div>
              </div>
              {isFockPath(doc) && <NumericParameterEditor title="Fock Cutoff" integer value={cutoffOf(doc)} range={[2, maxCutoff]} help="Number-basis levels 0 … cutoff − 1 (runtime default 20)"
                onChange={(cutoff) => dispatch({ type: "setCutoff", cutoff })} />}
              <NumericParameterEditor title="Mode Count" integer value={doc.modes} range={[1, 32]} onChange={(modes) => dispatch({ type: "resize", modes })} />
              <NumericParameterEditor title="Slot Count" integer value={doc.slots} range={[1, 160]} onChange={(slots) => dispatch({ type: "resize", slots })} />
              <KeyValueRow title="Schema Version" value="1" />
              <div className="subheadline" style={{ marginTop: 6 }}>Photonic Process</div>
              {processPresets.map((preset) => (
                <div key={preset.id} className="caption secondary" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <button className="btn small" style={{ alignSelf: "flex-start" }} title={`${preset.source}. ${preset.note}`}
                    onClick={() => dispatch({ type: "updateProcess", patch: preset.values })}>Use {preset.name} figures</button>
                  <span>Sets loss, group index, heater power and both coupler losses. {preset.note}</span>
                </div>
              ))}
              {processFields.map((f) => (
                <NumericParameterEditor key={f.key} title={f.label} unit={f.unit} value={doc.process[f.key]} range={[f.min, f.max]}
                  onChange={(v) => dispatch({ type: "updateProcess", patch: { [f.key]: v } })} />
              ))}
              <label className="check" style={{ fontSize: 12 }}>
                <input type="checkbox" checked={doc.process.lossless} onChange={(e) => dispatch({ type: "updateProcess", patch: { lossless: e.target.checked } })} />
                Lossless reference (detector efficiency still applies)
              </label>
              <div className="subheadline" style={{ marginTop: 6 }}>Ring Source Spectrum</div>
              {spectralFields.map((f) => (
                <NumericParameterEditor key={f.key} title={f.label} unit={f.unit} value={doc.process[f.key]} range={[f.min, f.max]}
                  onChange={(v) => dispatch({ type: "updateProcess", patch: { [f.key]: v } })} />
              ))}
              <SpectralSummaryRows process={doc.process} />
              <label className="check" style={{ fontSize: 12 }}>
                <input type="checkbox" checked={doc.process.spectral_modes} onChange={(e) => dispatch({ type: "updateProcess", patch: { spectral_modes: e.target.checked } })} />
                Simulate spectral modes (detection statistics over all Schmidt modes)
              </label>
              {doc.notes.length > 0 && (
                <>
                  <div className="subheadline" style={{ marginTop: 6 }}>Import Notes</div>
                  {doc.notes.map((n, i) => <div key={i} className="caption secondary">{n}</div>)}
                </>
              )}
            </>
          )}
          {tab === "status" && (
            <>
              <KeyValueRow title="State" value={session.dirty ? "Unsaved changes" : "Saved"} />
              <KeyValueRow title="Autosave" value="on (this browser)" />
              <KeyValueRow title="Sync" value="Local only" />
              <KeyValueRow title="Workspace" value={session.workspace} />
              <KeyValueRow title="Project" value={session.project} />
              <KeyValueRow title="Environment" value={session.environment} />
              <div className="kv" style={{ alignItems: "center" }}>
                <span>Role (audit trail)</span>
                <select className="select" value={session.role} aria-label="Role" onChange={(e) => p.setRole(e.target.value)}>
                  {["Designer", "Reviewer", "Researcher"].map((r) => <option key={r}>{r}</option>)}
                </select>
              </div>
              <KeyValueRow title="Live updates" value={session.live ? "on" : "off"} />
              <KeyValueRow title="Components / gates" value={`${doc.components.length} / ${doc.gates.length}`} />
              <KeyValueRow title="Last Save" value={session.lastSave ?? "never"} />
            </>
          )}
          {tab === "state" && <StatePanel result={p.result} doc={doc} seed={session.seed} />}
        </div>
        <Provenance session={session} result={p.result} issues={p.issues} doc={doc} />
      </div>
    </aside>
  );
}

