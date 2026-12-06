// To-scale 3D view of the chip. The geometry is the GDS layout (engine/gds.ts); the renderer
// (chip3d/scene.ts, with three.js) is fetched when this view is first opened.
import { useEffect, useMemo, useRef, useState } from "react";
import type { CircuitDoc } from "../engine/circuit";
import { type ProcessId, layoutOf, layoutProcesses } from "../engine/gds";
import type { ChipScene, SceneOptions } from "./chip3d/scene";

interface Props { doc: CircuitDoc; process: ProcessId; selected: string | null; onSelect: (id: string | null) => void }

export function Chip3D({ doc, process, selected, onSelect }: Props) {
  const proc = layoutProcesses[process];
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ChipScene | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [options, setOptions] = useState<SceneOptions>({ heightScale: 8, light: true, labels: true, cladding: true });
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [hover, setHover] = useState<string | null>(null);
  // the layout depends on the components, the lane count and the name only
  const layout = useMemo(() => layoutOf(doc, null, process), [doc.components, doc.gates, doc.modes, doc.name, doc.process, process]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef({ layout, options, selected });
  latest.current = { layout, options, selected };

  useEffect(() => {
    let alive = true;
    void import("./chip3d/scene").then(({ createChipScene }) => {
      if (!alive || !host.current) return;
      try {
        const s = createChipScene(host.current, (id) => select.current(id), setHover);
        s.setOptions(latest.current.options);
        s.setSelected(latest.current.selected);
        s.setLayout(latest.current.layout);
        scene.current = s;
        setState("ready");
      } catch { setState("failed"); }
    }).catch(() => alive && setState("failed"));
    return () => { alive = false; scene.current?.dispose(); scene.current = null; };
  }, []);
  useEffect(() => { scene.current?.setLayout(layout); }, [layout]);
  useEffect(() => { scene.current?.setOptions(options); }, [options]);
  useEffect(() => { scene.current?.setSelected(selected); }, [selected]);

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
        <label className="check" title="Layer heights are multiplied by this factor. 1 is true height.">
          Height ×{options.heightScale}
          <input type="range" min={1} max={30} step={1} value={options.heightScale} onChange={(e) => setOptions({ ...options, heightScale: Number(e.target.value) })} />
        </label>
        {toggle("light", "Light")}{toggle("cladding", "Cladding")}{toggle("labels", "Labels")}
      </div>
      <div className="chip3d-info">
        <div><b>{doc.name}</b> · die {mm(x1 - x0)} × {mm(y1 - y0)} mm · lane pitch {layout.lanePitchUm.toFixed(0)} µm · waveguide {layout.waveguideWidthUm} µm</div>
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
        <div>{hover ?? "Drag to orbit · right-drag to pan · scroll to zoom · click a device to inspect it"}</div>
      </div>
      {state !== "ready" && <div className="chip3d-status">{state === "loading" ? "Loading the 3D view…" : "The 3D view needs WebGL, which this browser did not provide. Use the Schematic view."}</div>}
    </div>
  );
}
