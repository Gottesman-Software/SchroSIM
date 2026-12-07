// To-scale 3D view of the chip. The geometry is the GDS layout (engine/gds.ts); the renderer
// (chip3d/scene.ts, with three.js) is fetched when this view is first opened.
import { useEffect, useMemo, useRef, useState } from "react";
import type { CircuitDoc } from "../engine/circuit";
import { type Layout, type ProcessId, layoutOf, layoutProcesses } from "../engine/gds";
import { type DrcReport, hasFoundryRules } from "../engine/drc";
import { useJob } from "./useJob";
import { ImageMenu, canvasBlob, saveBlob } from "./imageExport";
import { layoutStl, stlSummary } from "../engine/stl";
import { fileSlug } from "./LineChart";
import type { ChipScene, SceneOptions, ViewState } from "./chip3d/scene";

interface Props { doc: CircuitDoc; process: ProcessId; selected: string | null; onSelect: (id: string | null) => void; /** Show this layout instead of the circuit's (the calibration chip). */ override?: Layout }

export function Chip3D({ doc, process, selected, onSelect, override }: Props) {
  const proc = layoutProcesses[override?.process ?? process];
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ChipScene | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [options, setOptions] = useState<SceneOptions>({ heightScale: 8, light: true, labels: true, cladding: true });
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [hover, setHover] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [details, setDetails] = useState(false);
  const [viewState, setViewState] = useState<ViewState | null>(null);
  // the layout depends on the components, the lane count and the name only
  const layout = useMemo(() => override ?? layoutOf(doc, null, process), [doc.components, doc.gates, doc.modes, doc.name, doc.process, process, override]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef({ layout, options, selected });
  latest.current = { layout, options, selected };

  useEffect(() => {
    let alive = true;
    void import("./chip3d/scene").then(({ createChipScene }) => {
      if (!alive || !host.current) return;
      try {
        const s = createChipScene(host.current, (id) => select.current(id), setHover, setViewState);
        s.setOptions(latest.current.options);
        s.setSelected(latest.current.selected);
        s.setLayout(latest.current.layout);
        scene.current = s;
        setState("ready");
      } catch { setState("failed"); }
    }).catch(() => alive && setState("failed"));
    return () => { alive = false; scene.current?.dispose(); scene.current = null; };
  }, []);
  // foundry rules: run on request on the layout shown, and forgotten when the layout changes
  const [drc, setDrc] = useState<DrcReport | null>(null);
  const drcJob = useJob(); // in a Web Worker, so the view stays live while a large layout is checked
  const checking = drcJob.busy, canCheck = hasFoundryRules(layout.process);
  const runDrc = () => drcJob.run({ kind: "foundryRules", layout }, setDrc);
  // relief model for a 3D printer: saved on request; the line under the view says what was saved
  const [stl, setStl] = useState<string | null>(null);
  const saveStl = () => {
    const model = layoutStl(layout), name = `${fileSlug(override ? override.name : doc.name)}-model.stl`;
    saveBlob(name, new Blob([model.bytes.buffer as ArrayBuffer], { type: "model/stl" }));
    setStl(`Saved ${name}: ${stlSummary(model)} A display model for an ordinary 3D printer, not a working device.`);
  };
  useEffect(() => { drcJob.cancel(); setDrc(null); setStl(null); }, [layout]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scene.current?.setMarkers(drc ? drc.rules.flatMap((r) => r.where) : []); }, [drc, state]);
  useEffect(() => { scene.current?.setLayout(layout); }, [layout]);
  useEffect(() => { scene.current?.setOptions(options); }, [options]);
  useEffect(() => { scene.current?.setSelected(selected); }, [selected]);
  useEffect(() => { scene.current?.setPan(panning); }, [panning, state]);

  const [x0, y0, x1, y1] = layout.bbox;
  const mm = (um: number) => (um / 1000).toFixed(2);
  const toggle = (key: "light" | "labels" | "cladding", label: string) => (
    <label className="check"><input type="checkbox" checked={options[key]} onChange={(e) => setOptions({ ...options, [key]: e.target.checked })} /> {label}</label>
  );
  return (
    <div className="chip3d">
      <div ref={host} className="chip3d-canvas" />
      <div className="chip3d-bar">
        <button className="btn small" onClick={() => scene.current?.view("perspective")}>3D</button>
        <button className="btn small" onClick={() => scene.current?.view("top")}>Top</button>
        <button className="btn small" aria-label="Zoom out" title="Zoom out (down to 20% of the fitted view)" disabled={!viewState || viewState.zoom <= 0.2005} onClick={() => scene.current?.zoom(1 / 1.25)}>−</button>
        <span className="num chip3d-zoom" title="Zoom, relative to the view that fits the whole die">{viewState ? `${Math.round(viewState.zoom * 100)}%` : ""}</span>
        <button className="btn small" aria-label="Zoom in" title="Zoom in" onClick={() => scene.current?.zoom(1.25)}>+</button>
        <button className={`btn small${panning ? " on" : ""}`} aria-pressed={panning} title="Move: drag moves the view. Off: drag turns it (right-drag always moves)." onClick={() => setPanning(!panning)}>Move</button>
        <label className="check" title="Layer heights are multiplied by this factor. 1 is true height.">
          Height ×{options.heightScale}
          <input type="range" min={1} max={30} step={1} value={options.heightScale} onChange={(e) => setOptions({ ...options, heightScale: Number(e.target.value) })} />
        </label>
        {canCheck && <button className="btn small" disabled={checking} title="Check this layout against the foundry's pre-DRC rules (smallest width and gap per layer, long thin features, grid, design area). Runs here in the browser." onClick={runDrc}>{checking ? `Checking… ${Math.round(drcJob.progress * 100)}%` : "Foundry rules"}</button>}
        <button className="btn small" title="Save a relief model of this layout for an ordinary 3D printer (STL, millimetres): the long side is 150 mm and lines are widened to 0.8 mm so that they print. A display model, not to scale across the lines." onClick={saveStl}>STL model</button>
        <button className={`btn small${details ? " on" : ""}`} aria-pressed={details} title="Show the layer stack, every layout check and the notes" onClick={() => setDetails(!details)}>Details</button>
        {toggle("light", "Light")}{toggle("cladding", "Cladding")}{toggle("labels", "Labels")}
        {state === "ready" && <ImageMenu name={`${fileSlug(override ? override.name : doc.name)}-chip`} formats={["png", "jpeg"]}
          make={(format) => (scene.current ? canvasBlob(scene.current.snapshot(), format === "jpeg" ? "image/jpeg" : "image/png", "#05070d") : Promise.reject(new Error("the 3D view is not ready")))} />}
      </div>
      <div className="chip3d-info">
        <div><b>{override ? override.name : doc.name}</b> · {override ? "layout" : "die"} {mm(x1 - x0)} × {mm(y1 - y0)} mm · {override ? "grating" : "lane"} pitch {layout.lanePitchUm.toFixed(0)} µm · waveguide {layout.waveguideWidthUm} µm</div>
        {stl && <div aria-label="STL model">{stl}</div>}
        {drcJob.error && <div style={{ color: "#fca5a5" }}>The foundry rule check failed: {drcJob.error}</div>}
        {drc && (
          <div className="chip3d-drc" aria-label="Foundry rules result">
            {drc.violations === 0
              ? <span style={{ color: "#86efac" }}>✓ Foundry pre-DRC rules: all {drc.rules.length} pass</span>
              : <span style={{ color: "#fca5a5" }}>✗ Foundry pre-DRC rules: {drc.violations} violation{drc.violations === 1 ? "" : "s"} of {drc.rules.filter((r) => r.count).length} rule{drc.rules.filter((r) => r.count).length === 1 ? "" : "s"}, marked in red</span>}
            <span> · checked in {drc.elapsedMs < 1000 ? `${drc.elapsedMs.toFixed(0)} ms` : `${(drc.elapsedMs / 1000).toFixed(1)} s`} · a pre-check: the foundry runs its own DRC on submission</span>
            {drc.sharpCorners.count > 0 && (
              <div style={{ color: "#fcd34d" }}>
                ! {drc.sharpCorners.count} path corner{drc.sharpCorners.count === 1 ? "" : "s"} sharper than 90°, at {drc.sharpCorners.where.slice(0, 3).map(([x, y]) => `(${x.toFixed(1)}, ${y.toFixed(1)})`).join(" ")}{drc.sharpCorners.count > 3 ? " …" : ""} µm: the rules are applied there, but such corners were not part of the comparison with KLayout. Look at these places.
              </div>
            )}
            {drc.rules.filter((r) => r.count).map((r) => (
              <div key={r.name} style={{ color: "#fca5a5" }}>
                ✗ {r.name}: {r.count} · at {r.where.slice(0, 3).map(([x, y]) => `(${x.toFixed(1)}, ${y.toFixed(1)})`).join(" ")}{r.count > 3 ? " …" : ""} µm
              </div>
            ))}
          </div>
        )}
        {!details && (
          <div>
            Layout checks: {layout.checks.filter((c) => c.ok).length} of {layout.checks.length} pass
            {layout.checks.filter((c) => !c.ok).map((c) => <span key={c.name} style={{ marginLeft: 10, color: "#fca5a5" }}>✗ {c.name.toLowerCase()}</span>)}
            {layout.rows > 1 ? ` · folded into ${layout.rows} rows` : ""} · Details shows the rest
          </div>
        )}
        {details && (
          <>
          <div>In the plane: to scale, as in the GDS export ({proc.name} layers). Heights: {options.heightScale === 1 ? "true" : `× ${options.heightScale}`}. Stack: {proc.stackNote}.</div>
          {options.light && <div>The moving light is decoration, not a field simulation.</div>}
          <div>
            Layout checks: {layout.checks.map((c) => (
              <span key={c.name} title={c.detail} style={{ marginRight: 10, color: c.ok ? undefined : "#fca5a5" }}>
                {c.ok ? "✓" : "✗"} {c.name.toLowerCase()} {c.unit ? `${c.value.toFixed(c.value < 10 ? 2 : 0)} ${c.unit}` : c.value}{c.max && !c.ok ? ` (limit ${c.limit} ${c.unit})` : ""}
              </span>
            ))}
            <span>(this tool's own checks against {proc.source}; not a foundry DRC)</span>
          </div>
          {layout.notes.map((n) => <div key={n}>{n}</div>)}
          </>
        )}
        <div>{hover ?? (panning ? `Drag to move · scroll or − + to zoom · ${override ? "point at a structure to see what it is" : "click a device to inspect it"}` : `Drag to turn · right-drag or Move to move · scroll or − + to zoom · ${override ? "point at a structure to see what it is" : "click a device to inspect it"}`)}</div>
      </div>
      {viewState && state === "ready" && (
        <svg className="chip3d-axes" viewBox="-50 -50 100 100" role="img" aria-label="Chip axes: x along the circuit, y across the lanes, z height">
          {[...viewState.axes].sort((a, b) => a.depth - b.depth).map((a) => (
            <g key={a.name} className={`axis-${a.name}`} opacity={a.depth < -0.2 ? 0.55 : 1}>
              <line x1={0} y1={0} x2={a.x * 30} y2={a.y * 30} />
              <text x={a.x * 40} y={a.y * 40}>{a.name}</text>
            </g>
          ))}
          <circle r={2.2} />
        </svg>
      )}
      {state !== "ready" && <div className="chip3d-status">{state === "loading" ? "Loading the 3D view…" : "The 3D view needs WebGL, which this browser did not provide. Use the Schematic view."}</div>}
    </div>
  );
}
