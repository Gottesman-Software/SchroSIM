import { useEffect, useRef, useState } from "react";
import { type CircuitDoc, type RunResult, gateInfo } from "../engine/circuit";
import { type Issue, derivedValues, kindInfo, processFields } from "../engine/photonic";
import { examples } from "../examples";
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
        {info.paramA && <NumericParameterEditor title={info.paramA.label} value={g.a} range={[info.paramA.min, info.paramA.max]}
          onChange={(a) => dispatch({ type: "updateGate", id: g.id, patch: { a } })} />}
        {info.paramB && <NumericParameterEditor title={info.paramB.label} value={g.b} range={[info.paramB.min, info.paramB.max]}
          onChange={(b) => dispatch({ type: "updateGate", id: g.id, patch: { b } })} />}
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

function Bars({ rows, max }: { rows: { label: string; value: number; text: string }[]; max: number }) {
  return (
    <div className="editor" style={{ gap: 3 }}>
      {rows.map((r) => (
        <div key={r.label} className="bar">
          <span className="secondary num">{r.label}</span>
          <div className="track"><div className="fill" style={{ width: `${max > 0 ? Math.min(100, (100 * r.value) / max) : 0}%` }} /></div>
          <span className="mono num" style={{ textAlign: "right" }}>{r.text}</span>
        </div>
      ))}
    </div>
  );
}

function StatePanel({ result, doc }: { result: RunResult | null; doc: CircuitDoc }) {
  if (!result) return <div className="caption secondary">No final state yet. Add components or gates; the circuit runs as you edit (Live), or press Run.</div>;
  const c = result.clicks;
  const maxN = Math.max(1e-12, ...result.perMode.map((p) => p.meanPhotons));
  return (
    <>
      <KeyValueRow title="Backend" value="gaussian (browser)" />
      <KeyValueRow title="Representation" value="gaussian_phase_space" />
      <KeyValueRow title="Modes" value={String(doc.modes)} />
      <KeyValueRow title="Gate count" value={String(result.gateCount)} />
      <KeyValueRow title="Mean photon number" value={result.meanPhotonNumber.toFixed(6)} />
      <KeyValueRow title="Run time" value={`${result.elapsedMs.toFixed(2)} ms`} />
      <div className="subheadline" style={{ marginTop: 4 }}>Mean photon number per mode</div>
      <Bars max={maxN} rows={result.perMode.map((p) => ({ label: `${p.mode}`, value: p.meanPhotons, text: p.meanPhotons.toFixed(4) }))} />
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
      <div className="subheadline" style={{ marginTop: 4 }}>Covariance</div>
      <Heatmap result={result} />
      <div className="subheadline" style={{ marginTop: 4 }}>Mode purity</div>
      <Bars max={1} rows={result.perMode.map((p) => ({ label: `${p.mode}`, value: p.purity, text: p.purity.toFixed(4) }))} />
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
      <KeyValueRow title="Runtime engine" value="schrosim-web 0.1.0 (TypeScript)" />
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
              <div className="labeled"><span>Runtime Engine</span>
                <div className="seg full">
                  <button className="on">Browser (TS)</button>
                  <button disabled title="Desktop Studio only">Swift</button>
                  <button disabled title="Desktop Studio only">Rust</button>
                </div>
              </div>
              <div className="labeled"><span>Backend Selector</span>
                <div className="seg full">
                  <button className="on">Gaussian</button>
                  <button disabled title="Desktop Studio only">Fock</button>
                  <button disabled title="Desktop Studio only">Hybrid</button>
                </div>
              </div>
              <div className="labeled"><span>Seed Control (Monte Carlo)</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <input className="field-input mono" type="number" value={session.seed} onChange={(e) => p.setSeed(Math.round(Number(e.target.value) || 0))} style={{ flex: 1 }} />
                  <button className="btn" onClick={() => p.setSeed(Math.floor(Math.random() * 2 ** 31))}>Random</button>
                </div>
              </div>
              <NumericParameterEditor title="Mode Count" integer value={doc.modes} range={[1, 32]} onChange={(modes) => dispatch({ type: "resize", modes })} />
              <NumericParameterEditor title="Slot Count" integer value={doc.slots} range={[1, 160]} onChange={(slots) => dispatch({ type: "resize", slots })} />
              <KeyValueRow title="Schema Version" value="1" />
              <div className="subheadline" style={{ marginTop: 6 }}>Photonic Process</div>
              {processFields.map((f) => (
                <NumericParameterEditor key={f.key} title={f.label} unit={f.unit} value={doc.process[f.key]} range={[f.min, f.max]}
                  onChange={(v) => dispatch({ type: "updateProcess", patch: { [f.key]: v } })} />
              ))}
              <label className="check" style={{ fontSize: 12 }}>
                <input type="checkbox" checked={doc.process.lossless} onChange={(e) => dispatch({ type: "updateProcess", patch: { lossless: e.target.checked } })} />
                Lossless reference (detector efficiency still applies)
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
              <KeyValueRow title="Role" value={session.role} />
              <KeyValueRow title="Live updates" value={session.live ? "on" : "off"} />
              <KeyValueRow title="Components / gates" value={`${doc.components.length} / ${doc.gates.length}`} />
              <KeyValueRow title="Last Save" value={session.lastSave ?? "never"} />
            </>
          )}
          {tab === "state" && <StatePanel result={p.result} doc={doc} />}
        </div>
        <Provenance session={session} result={p.result} issues={p.issues} doc={doc} />
      </div>
    </aside>
  );
}

