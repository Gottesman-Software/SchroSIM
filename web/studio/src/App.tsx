import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { type CircuitDoc, type RunResult, irDocument, openDocument, run, toSnapshot, validate } from "./engine/circuit";
import { detectorsOf } from "./engine/photonic";
import { examples, pairSource } from "./examples";
import { useEditor } from "./store";
import { Canvas } from "./ui/Canvas";
import { Inspector } from "./ui/Inspector";
import { Palette } from "./ui/Palette";
import { Results } from "./ui/Results";

const STORAGE_KEY = "schrosim-web-studio:doc";
/** Above this many detectors the click statistics get slow, so runs wait for the Run button. */
const AUTO_RUN_DETECTOR_LIMIT = 12;

function loadSaved(): CircuitDoc {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return openDocument(JSON.parse(raw));
  } catch { /* fall through to the example */ }
  return pairSource();
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "circuit";

export function App() {
  const { state, dispatch } = useEditor(loadSaved);
  const { doc, selected } = state;
  const [armed, setArmed] = useState<{ isComponent: boolean; kind: string } | null>(null);
  const [autoRun, setAutoRun] = useState(true);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [manual, setManual] = useState<{ doc: CircuitDoc; result: RunResult | null; error: string | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const notify = useCallback((text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), err ? 6000 : 2800);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(toSnapshot(doc))); } catch { /* storage full or disabled */ }
  }, [doc]);

  const issues = useMemo(() => validate(doc), [doc]);
  const blocking = issues.filter((i) => i.severity === "error");
  const live = autoRun && detectorsOf(doc.components).length <= AUTO_RUN_DETECTOR_LIMIT;
  const deferred = useDeferredValue(doc);

  const compute = useCallback((d: CircuitDoc): { result: RunResult | null; error: string | null } => {
    const errs = validate(d).filter((i) => i.severity === "error");
    if (d.gates.length === 0 && d.components.length === 0) return { result: null, error: null };
    if (errs.length > 0) return { result: null, error: `Fix ${errs.length} error${errs.length > 1 ? "s" : ""} to run: ${errs[0].message}` };
    try {
      return { result: run(d), error: null };
    } catch (e) {
      return { result: null, error: (e as Error).message };
    }
  }, []);

  const liveOutput = useMemo(() => (live ? compute(deferred) : null), [live, deferred, compute]);
  const output = live ? liveOutput : manual;
  const stale = !live && (!manual || manual.doc !== doc);
  const runNow = () => setManual({ doc, ...compute(doc) });

  const openFile = async (file: File) => {
    try {
      const loaded = openDocument(JSON.parse(await file.text()));
      if (loaded.name === "Imported circuit" || loaded.name === "IR circuit") loaded.name = file.name.replace(/\.json$/i, "");
      dispatch({ type: "load", doc: loaded });
      notify(`Opened ${file.name}: ${loaded.components.length} components, ${loaded.gates.length} gates.`);
    } catch (e) {
      notify(`Could not open ${file.name}: ${(e as Error).message}`, true);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        if (typing) return;
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && e.key.toLowerCase() === "y" && !typing) {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if ((e.key === "Delete" || e.key === "Backspace") && !typing && selected) {
        e.preventDefault();
        dispatch({ type: "delete", id: selected });
      } else if (e.key === "Escape") {
        setArmed(null);
        dispatch({ type: "select", id: null });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch, selected]);

  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
      const file = e.dataTransfer.files?.[0];
      if (file) { e.preventDefault(); void openFile(file); }
    }}>
      <header className="topbar">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />
          SchroSIM Studio <small>web</small>
        </div>
        <input className="docname" value={doc.name} onChange={(e) => dispatch({ type: "rename", name: e.target.value })} aria-label="Circuit name" />
        <div className="group">
          <select value="" onChange={async (e) => {
            const ex = examples.find((x) => x.id === e.target.value);
            if (!ex) return;
            try { dispatch({ type: "load", doc: await ex.load() }); notify(`Loaded ${ex.name}.`); } catch (err) { notify((err as Error).message, true); }
          }} aria-label="Examples">
            <option value="">Examples…</option>
            {examples.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.summary}</option>)}
          </select>
          <button onClick={() => fileRef.current?.click()} title="Open a Studio snapshot, an IR circuit or a qpp-netlist (.json). You can also drop a file on the page.">Open…</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void openFile(file);
            e.target.value = "";
          }} />
          <button onClick={() => download(`${slug(doc.name)}.studio.json`, toSnapshot(doc))} title="Studio snapshot; opens in the desktop Studio too">Save</button>
          <button disabled={blocking.length > 0} onClick={() => download(`${slug(doc.name)}.ir.json`, irDocument(doc))}
            title="SchroSIM IR for schrosim-cli run">Export IR</button>
        </div>
        <div className="group">
          <button disabled={state.past.length === 0} onClick={() => dispatch({ type: "undo" })} title="Undo (Cmd/Ctrl+Z)">Undo</button>
          <button disabled={state.future.length === 0} onClick={() => dispatch({ type: "redo" })} title="Redo (Shift+Cmd/Ctrl+Z)">Redo</button>
        </div>
        <div className="spacer" />
        <label className="toggle" title={`Re-simulate on every edit (up to ${AUTO_RUN_DETECTOR_LIMIT} detectors)`}>
          <input type="checkbox" checked={autoRun} onChange={(e) => setAutoRun(e.target.checked)} /> Live
        </label>
        <button className="primary" onClick={runNow} disabled={live}>Run</button>
        <a href="https://github.com/Gottesman-Software/SchroSIM" target="_blank" rel="noreferrer" style={{ color: "var(--muted)" }}>GitHub</a>
      </header>
      <div className="workspace">
        <Palette armed={armed} onArm={setArmed} />
        <main className="center">
          <div className="canvas-wrap" onClick={() => dispatch({ type: "select", id: null })}>
            <Canvas doc={doc} selected={selected} issues={issues} armed={armed} dispatch={dispatch} onPlaced={() => setArmed(null)} />
          </div>
          <div className="grid-controls">
            <span className="stepper">Lanes
              <button onClick={() => dispatch({ type: "resize", modes: doc.modes - 1 })}>−</button>
              <b>{doc.modes}</b>
              <button onClick={() => dispatch({ type: "resize", modes: doc.modes + 1 })}>+</button>
            </span>
            <span className="stepper">Slots
              <button onClick={() => dispatch({ type: "resize", slots: doc.slots - 1 })}>−</button>
              <b>{doc.slots}</b>
              <button onClick={() => dispatch({ type: "resize", slots: doc.slots + 1 })}>+</button>
            </span>
            <span>{doc.components.length} components · {doc.gates.length} gates</span>
            <span style={{ color: blocking.length ? "var(--error)" : issues.length ? "var(--warning)" : "var(--ok)" }}>
              {blocking.length ? `${blocking.length} errors` : issues.length ? `${issues.length} warnings` : "valid"}
            </span>
            {armed && <span style={{ color: "var(--accent)" }}>Click a cell to place · Esc to cancel</span>}
          </div>
          <Results doc={doc} result={output?.result ?? null} error={output?.error ?? null} stale={stale} onRun={runNow} />
        </main>
        <Inspector doc={doc} selected={selected} issues={issues} dispatch={dispatch} />
      </div>
      {toast && <div className={`toast${toast.err ? " err" : ""}`}>{toast.text}</div>}
    </div>
  );
}
