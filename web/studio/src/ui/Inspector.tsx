import { type CircuitDoc, gateInfo } from "../engine/circuit";
import { type Issue, derivedValues, kindInfo, processFields } from "../engine/photonic";
import { type Action, findItem } from "../store";
import { Field } from "./Field";

interface Props {
  doc: CircuitDoc;
  selected: string | null;
  issues: Issue[];
  dispatch: (a: Action) => void;
}

function IssueList({ issues, dispatch }: { issues: Issue[]; dispatch: (a: Action) => void }) {
  if (issues.length === 0) return <div className="note">No issues.</div>;
  return (
    <>
      {issues.map((i, k) => (
        <div key={k} className="issue" onClick={() => i.itemId && dispatch({ type: "select", id: i.itemId })}>
          <span className={`dot ${i.severity}`} />
          <span>{i.message}</span>
        </div>
      ))}
    </>
  );
}

export function Inspector({ doc, selected, issues, dispatch }: Props) {
  const item = findItem(doc, selected);
  if (item?.type === "gate") {
    const g = item.gate;
    const info = gateInfo(g.kind);
    return (
      <aside className="panel right">
        <div className="title-row">
          <span className="chip" style={{ background: info.color }}>{info.symbol}</span>
          <h2>{info.name}</h2>
        </div>
        <div className="help">{info.summary}</div>
        <div className="section">
          <Field label={info.paramA.label} value={g.a} min={info.paramA.min} max={info.paramA.max}
            onChange={(a) => dispatch({ type: "updateGate", id: g.id, patch: { a } })} />
          {info.paramB && (
            <Field label={info.paramB.label} value={g.b} min={info.paramB.min} max={info.paramB.max}
              onChange={(b) => dispatch({ type: "updateGate", id: g.id, patch: { b } })} />
          )}
          {g.kind === "beam_splitter" && (
            <div className="field">
              <label>Second lane</label>
              <select value={g.mode2} onChange={(e) => dispatch({ type: "updateGate", id: g.id, patch: { mode2: Number(e.target.value) } })}>
                {Array.from({ length: doc.modes }, (_, m) => m).filter((m) => m !== g.mode).map((m) => <option key={m} value={m}>q{m}</option>)}
              </select>
            </div>
          )}
          <div className="kv"><span>Lane / slot</span><span>q{g.mode} / {g.slot}</span></div>
        </div>
        <h3>Validation</h3>
        <div className="section"><IssueList issues={issues.filter((i) => i.itemId === g.id)} dispatch={dispatch} /></div>
        <div className="section"><button className="danger" onClick={() => dispatch({ type: "delete", id: g.id })}>Delete gate</button></div>
      </aside>
    );
  }
  if (item?.type === "component") {
    const c = item.component;
    const info = kindInfo(c.kind);
    return (
      <aside className="panel right">
        <div className="title-row">
          <span className="chip" style={{ background: info.color }}>{info.symbol}</span>
          <h2>{info.name}</h2>
        </div>
        <div className="help">{info.summary}</div>
        <div className="section">
          <div className="field">
            <label>Label</label>
            <input type="text" value={c.label} onChange={(e) => dispatch({ type: "updateComponent", id: c.id, patch: { label: e.target.value } })} />
          </div>
          {info.maxSpan > info.minSpan && (
            <Field label="Lanes" value={c.span} min={info.minSpan} max={info.maxSpan} slider={false}
              onChange={(span) => dispatch({ type: "updateComponent", id: c.id, patch: { span: Math.round(span) } })} />
          )}
          <div className="kv"><span>Lanes / slot</span><span>q{c.mode}{c.span > 1 ? `-q${c.mode + c.span - 1}` : ""} / {c.slot}</span></div>
        </div>
        <h3>Parameters</h3>
        <div className="section">
          {info.params.map((s) => (
            <Field key={s.key} label={s.label} unit={s.unit} value={c.params[s.key] ?? s.default} min={s.min} max={s.max} help={s.help}
              onChange={(v) => dispatch({ type: "updateComponent", id: c.id, patch: {}, params: { [s.key]: v } })} />
          ))}
        </div>
        <h3>Derived</h3>
        <div className="section">
          {derivedValues(c, doc.process).map((d) => <div key={d.label} className="kv"><span>{d.label}</span><span>{d.value}</span></div>)}
          {c.source_instances.length > 0 && <div className="note">Netlist: {c.source_instances.join(", ")}</div>}
        </div>
        <h3>Validation</h3>
        <div className="section"><IssueList issues={issues.filter((i) => i.itemId === c.id)} dispatch={dispatch} /></div>
        <div className="section"><button className="danger" onClick={() => dispatch({ type: "delete", id: c.id })}>Delete component</button></div>
      </aside>
    );
  }
  return (
    <aside className="panel right">
      <div className="title-row"><h2>Circuit settings</h2></div>
      <div className="help">Process values shared by every photonic component. Select an item on the canvas to edit it.</div>
      <div className="section">
        {processFields.map((f) => (
          <Field key={f.key} label={f.label} unit={f.unit} value={doc.process[f.key]} min={f.min} max={f.max}
            onChange={(v) => dispatch({ type: "updateProcess", patch: { [f.key]: v } })} />
        ))}
        <label className="field" style={{ gridTemplateColumns: "auto 1fr" }}>
          <input type="checkbox" checked={doc.process.lossless} onChange={(e) => dispatch({ type: "updateProcess", patch: { lossless: e.target.checked } })} />
          <span>Lossless reference (detector efficiency still applies)</span>
        </label>
      </div>
      {doc.notes.length > 0 && (
        <>
          <h3>Notes</h3>
          <div className="section">{doc.notes.map((n, i) => <div key={i} className="note">{n}</div>)}</div>
        </>
      )}
      <h3>Validation ({issues.length})</h3>
      <div className="section"><IssueList issues={issues} dispatch={dispatch} /></div>
    </aside>
  );
}
