import { type DragEvent, type MouseEvent as RMouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { type CanvasGate, type CircuitDoc, fockNumber, gateInfo, gkpDelta } from "../engine/circuit";
import { type Issue, type PhotonicComponent, amziRouting, dcTheta, kindInfo, lanes, ringSqueezing, value } from "../engine/photonic";
import { type Action, type Item, canPlace, findItem, newItem } from "../store";
import { activeDrag, beginDrag, endDrag, readDrop } from "./drag";
import { Icon, componentIcon } from "./icons";
import { ChipLayout } from "./ChipLayout";
import { Chip3D } from "./Chip3D";
import { type ProcessId, layoutProcesses } from "../engine/gds";
import { calibrationChip } from "../engine/testchip";
import { componentTint } from "./theme";

// Desktop CenterWorkspaceView geometry (cards); the icon view uses narrower slots.
const LANE = 110, RS = 10, CS = 8, PAD = 10, HEADER = 24;
function geometry(SW: number, SH: number) {
  const X0 = PAD + LANE + CS, Y0 = PAD + HEADER;
  return {
    SW, SH, X0, Y0,
    sx: (slot: number) => X0 + slot * (SW + CS),
    sy: (mode: number) => Y0 + mode * (SH + RS),
    spanH: (n: number) => n * SH + (n - 1) * RS,
  };
}
const CARD_GEO = geometry(140, 68), ICON_GEO = geometry(84, 64);
export type WorkspaceView = "icons" | "cards" | "chip";
const VIEW_KEY = "schrosim-web-studio:view";
const sectionTint: Record<string, string> = { source: "var(--green)", gaussian: "var(--blue)", channels: "var(--orange)" };

export interface ViewFlags { grid: boolean; connector: boolean; photon: boolean; selection: boolean; validation: boolean }

interface Props {
  /** Fabrication process the chip layout (3D view and GDS export) is drawn for. */
  layoutProcess: ProcessId;
  setLayoutProcess: (p: ProcessId) => void;
  doc: CircuitDoc;
  selected: string | null;
  selectedMode: number | null;
  issues: Issue[];
  armed: { isComponent: boolean; kind: string } | null;
  flags: ViewFlags;
  setFlags: (f: ViewFlags) => void;
  dispatch: (a: Action) => void;
  onSelectMode: (m: number | null) => void;
  onPlaced: () => void;
}

function gateSubtitle(g: CanvasGate): string {
  const f = (v: number) => v.toFixed(3);
  switch (g.kind) {
    case "source_vacuum": return "vacuum";
    case "source_coherent": return `q=${f(g.a)} p=${f(g.b)}`;
    case "displace": return `Δq=${f(g.a)} Δp=${f(g.b)}`;
    case "loss": return `η=${f(g.a)}`;
    case "thermal_loss": return `η=${f(g.a)} n̄=${f(g.b)}`;
    case "source_squeezed": case "squeeze": return `r=${f(g.a)}`;
    case "measure_homodyne": return `φ=${f(g.a)}`;
    case "feedback_displace": return `g_q=${f(g.a)} g_p=${f(g.b)}`;
    case "if_then": return `θ=${f(g.a)} ${g.control?.comparator && g.control.comparator !== "always" ? `if y ${({ gt: ">", ge: "≥", lt: "<", le: "≤", eq: "=", ne: "≠" })[g.control.comparator]} ${f(g.control.threshold ?? 0)}` : "always"}`;
    case "measure_heterodyne": return "q and p";
    case "inject_fock": return `n=${fockNumber(g)}`;
    case "inject_cat": return `α=${f(g.a)}`;
    case "inject_gkp": return `δ=${f(gkpDelta(g))}`;
    default: return `θ=${f(g.a)}`;
  }
}

/** Desktop `canvasSummary` for a component block. */
export function canvasSummary(c: PhotonicComponent, doc: CircuitDoc): string {
  const f = (v: number, d = 2) => v.toFixed(d);
  const p = doc.process;
  switch (c.kind) {
    case "ring_sfwm": return `r ${f(ringSqueezing(c, p))} | esc ${f(value(c, "escape_efficiency"))}`;
    case "directional_coupler": {
      const th = dcTheta(p, value(c, "gap_um"), value(c, "coupling_length_um"));
      return `gap ${f(value(c, "gap_um"))} um | ${f(100 * Math.sin(th) ** 2, 1)}% x`;
    }
    case "mzi": return `theta ${f(value(c, "theta_rad"))} | phi ${f(value(c, "phi_rad"))}`;
    case "phase_shifter": return `phase ${f(value(c, "phase_rad"))} rad`;
    case "waveguide": return `${f(value(c, "length_um"), 0)} um`;
    case "bragg_filter": return `IL ${f(value(c, "il_dB"))} dB`;
    case "amzi_demux": return `xt ${f(amziRouting(c, p).crosstalkDB, 1)} dB`;
    case "snspd": return `eta ${f(value(c, "efficiency"), 3)}`;
  }
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

function Minimap({ doc }: { doc: CircuitDoc }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "black");
  useEffect(() => {
    // Redraw with the new palette when the White/Black theme changes.
    const mo = new MutationObserver(() => setTheme(document.documentElement.dataset.theme ?? "black"));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    cv.width = Math.max(1, w * dpr);
    cv.height = Math.max(1, h * dpr);
    const ctx = cv.getContext("2d")!;
    ctx.scale(dpr, dpr);
    const modes = Math.max(doc.modes, 1), slots = Math.max(doc.slots, 1);
    const cw = w / slots, ch = h / modes;
    ctx.fillStyle = cssVar("--subpanel");
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = cssVar("--grid-major");
    ctx.lineWidth = 0.8;
    for (let m = 0; m <= modes; m++) { ctx.beginPath(); ctx.moveTo(0, m * ch); ctx.lineTo(w, m * ch); ctx.stroke(); }
    for (let s = 0; s <= slots; s++) { ctx.beginPath(); ctx.moveTo(s * cw, 0); ctx.lineTo(s * cw, h); ctx.stroke(); }
    const rect = (slot: number, mode: number, span: number, color: string) => {
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(slot * cw + 1, mode * ch + 1, Math.max(2, cw - 2), Math.max(2, span * ch - 2), 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    const accent = cssVar("--accent");
    for (const g of doc.gates) for (const m of g.kind === "beam_splitter" ? [g.mode, g.mode2 ?? g.mode + 1] : [g.mode]) rect(g.slot, m, 1, accent);
    for (const c of doc.components) rect(c.slot, c.mode, Math.min(c.span, modes - c.mode), cssVar(componentTint[c.kind].slice(4, -1)));
  }, [doc, theme]);
  return (
    <div className="minimap">
      <span className="caption secondary" style={{ fontWeight: 600 }}>Minimap</span>
      <canvas ref={ref} />
    </div>
  );
}

/** The schematic views can be zoomed out to 20%. */
const MIN_ZOOM = 0.2;

export function Workspace({ doc, selected, selectedMode, issues, armed, flags, setFlags, dispatch, onSelectMode, onPlaced, layoutProcess, setLayoutProcess }: Props) {
  const [zoom, setZoom] = useState(1);
  const [chip3d, setChip3d] = useState(true);
  const [calibration, setCalibration] = useState(false);
  const calibrationLayout = useMemo(() => (calibration ? calibrationChip().layout : undefined), [calibration]);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; sub: string } | null>(null);
  const [view, setViewState] = useState<WorkspaceView>(() => (localStorage.getItem(VIEW_KEY) as WorkspaceView) || "icons");
  const setView = (v: WorkspaceView) => { setViewState(v); localStorage.setItem(VIEW_KEY, v); };
  const { SW, SH, X0, Y0, sx, sy, spanH } = view === "cards" ? CARD_GEO : ICON_GEO;
  const [over, setOver] = useState<{ mode: number; slot: number; ok: boolean } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const chipViewport = useRef<HTMLDivElement>(null);
  const chipPan = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const severity = useMemo(() => {
    const m = new Map<string, "error" | "warning">();
    for (const i of issues) {
      if (!i.itemId || i.severity === "info") continue;
      if (i.severity === "error" || !m.has(i.itemId)) m.set(i.itemId, i.severity);
    }
    return m;
  }, [issues]);

  const width = sx(doc.slots) - CS + PAD;
  const height = sy(doc.modes) + 84 + PAD;

  // Ctrl/Cmd + wheel zooms around the cursor, like the desktop canvas.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cx = e.clientX - r.left + el.scrollLeft, cy = e.clientY - r.top + el.scrollTop;
      setZoom((z) => {
        const next = Math.min(2.4, Math.max(MIN_ZOOM, z * Math.exp(-e.deltaY * 0.01)));
        requestAnimationFrame(() => {
          el.scrollLeft = cx * (next / z) - (e.clientX - r.left);
          el.scrollTop = cy * (next / z) - (e.clientY - r.top);
        });
        return next;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const cellAt = (e: DragEvent | RMouseEvent): { mode: number; slot: number } | null => {
    const el = viewport.current!;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left + el.scrollLeft) / zoom, py = (e.clientY - r.top + el.scrollTop) / zoom;
    const slot = Math.floor((px - X0 + CS / 2) / (SW + CS)), mode = Math.floor((py - Y0 + RS / 2) / (SH + RS));
    const drag = activeDrag();
    const offset = drag?.action === "move" ? (drag.offset ?? 0) : 0;
    if (slot < 0 || slot >= doc.slots || mode < 0 || mode >= doc.modes) return null;
    return { mode: mode - offset, slot };
  };

  const candidate = (mode: number, slot: number): Item | null => {
    const d = activeDrag();
    if (!d) return null;
    return d.action === "move" ? findItem(doc, d.id) : newItem(d.kind, d.isComponent, mode, slot);
  };

  const footprint = (item: Item, mode: number): number[] => {
    if (item.type === "component") return lanes({ ...item.component, mode });
    if (item.gate.kind === "beam_splitter" && item.gate.mode2 !== undefined) {
      const shift = mode - item.gate.mode;
      return [mode, item.gate.mode2 + shift];
    }
    return [mode];
  };

  const onDragOver = (e: DragEvent) => {
    const c = cellAt(e);
    const item = c && candidate(c.mode, c.slot);
    if (!c || !item) { setOver(null); return; }
    e.preventDefault();
    const ok = canPlace(doc, item, c.mode, c.slot);
    e.dataTransfer.dropEffect = ok ? (activeDrag()?.action === "add" ? "copy" : "move") : "none";
    if (!over || over.mode !== c.mode || over.slot !== c.slot || over.ok !== ok) setOver({ ...c, ok });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const c = cellAt(e);
    const payload = readDrop(e);
    setOver(null);
    endDrag();
    if (!c || !payload) return;
    if (payload.action === "move") dispatch({ type: "move", id: payload.id, mode: c.mode, slot: c.slot });
    else if (payload.isComponent) dispatch({ type: "addComponent", kind: payload.kind as never, mode: c.mode, slot: c.slot });
    else dispatch({ type: "addGate", kind: payload.kind as never, mode: c.mode, slot: c.slot });
  };

  const hot = useMemo(() => {
    if (!over) return new Set<string>();
    const item = candidate(over.mode, over.slot);
    if (!item) return new Set<string>();
    return new Set(footprint(item, over.mode).map((m) => `${m}:${over.slot}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over, doc]);

  const occupied = useMemo(() => {
    const s = new Set<string>();
    for (const g of doc.gates) for (const m of g.kind === "beam_splitter" ? [g.mode, g.mode2 ?? g.mode + 1] : [g.mode]) s.add(`${m}:${g.slot}`);
    for (const c of doc.components) for (const m of lanes(c)) s.add(`${m}:${c.slot}`);
    return s;
  }, [doc]);

  const startDragItem = (e: DragEvent, id: string, anchorMode: number, laneOfElement: number) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const within = Math.floor(((e.clientY - r.top) / zoom) / (SH + RS));
    beginDrag(e, { action: "move", id, offset: laneOfElement + within - anchorMode });
  };

  // Connector segments: lane label -> first item, and between consecutive items on each lane.
  const segments = useMemo(() => {
    const out: { x1: number; x2: number; y: number }[] = [];
    for (let m = 0; m < doc.modes; m++) {
      const used = [...Array(doc.slots).keys()].filter((s) => occupied.has(`${m}:${s}`));
      let prevRight = PAD + LANE;
      for (const s of used) {
        if (sx(s) - prevRight > 1) out.push({ x1: prevRight, x2: sx(s), y: sy(m) + SH / 2 });
        prevRight = sx(s) + SW;
      }
    }
    return out;
  }, [doc, occupied]);

  const select = (id: string) => (e: RMouseEvent) => { e.stopPropagation(); onSelectMode(null); dispatch({ type: "select", id }); };
  const sevBorder = (id: string) => (flags.validation ? severity.get(id) : undefined);

  const nodes: JSX.Element[] = [];
  for (const g of doc.gates) {
    const info = gateInfo(g.kind);
    const ends = g.kind === "beam_splitter" ? [g.mode, g.mode2 ?? g.mode + 1] : [g.mode];
    const isSel = flags.selection && selected === g.id;
    const sev = sevBorder(g.id);
    if (ends.length === 2 && flags.connector) {
      const lo = Math.min(...ends), hi = Math.max(...ends);
      nodes.push(<div key={`${g.id}-link`} className="bs-link" style={{ left: sx(g.slot) + SW / 2 - 1, top: sy(lo) + SH, height: sy(hi) - sy(lo) - SH, background: "var(--blue)", opacity: 0.6 }} />);
    }
    if (view !== "cards") {
      const tint = sectionTint[info.section] ?? "var(--blue)";
      for (const m of ends) {
        nodes.push(
          <div key={`${g.id}-${m}`} className={`tile-node${isSel ? " selected" : ""}`} draggable data-id={g.id} data-tip={info.hoverName} data-tip-sub={gateSubtitle(g)}
            style={{ left: sx(g.slot), top: sy(m), width: SW, height: SH, ["--tint" as string]: tint, borderColor: !isSel && sev ? `var(--${sev === "error" ? "red" : "orange"})` : undefined }}
            onDragStart={(e) => startDragItem(e, g.id, g.mode, m)} onDragEnd={() => { endDrag(); setOver(null); }} onClick={select(g.id)}>
            <span className="glyph"><Icon name={info.icon} size={24} weight={1.7} /></span>
            <span className="name">{info.symbol}</span>
            {sev && <span className="warn" style={{ color: `var(--${sev === "error" ? "red" : "orange"})` }}><Icon name="exclamationmark.circle.fill" size={12} /></span>}
          </div>,
        );
      }
      continue;
    }
    for (const m of ends) {
      nodes.push(
        <div key={`${g.id}-${m}`} className={`node${isSel ? " selected" : ""}`} draggable data-id={g.id} data-tip={info.hoverName} data-tip-sub={gateSubtitle(g)}
          style={{ left: sx(g.slot), top: sy(m), width: SW, height: SH, borderColor: isSel ? undefined : sev ? `var(--${sev === "error" ? "red" : "orange"})` : undefined, borderWidth: sev && !isSel ? 2 : undefined, padding: sev && !isSel ? 7 : undefined }}
          onDragStart={(e) => startDragItem(e, g.id, g.mode, m)} onDragEnd={() => { endDrag(); setOver(null); }} onClick={select(g.id)}>
          <div className="head"><Icon name={info.icon} size={14} style={{ flex: "none" }} /><span>{info.name}</span></div>
          <div className="subtitle">{gateSubtitle(g)}</div>
          {sev && <span className="warn" style={{ color: `var(--${sev === "error" ? "red" : "orange"})` }}><Icon name="exclamationmark.circle.fill" size={13} /></span>}
        </div>,
      );
    }
  }
  for (const c of doc.components) {
    const info = kindInfo(c.kind);
    const tint = componentTint[c.kind];
    const isSel = flags.selection && selected === c.id;
    const sev = sevBorder(c.id);
    const border = isSel ? "var(--accent)" : sev ? `var(--${sev === "error" ? "red" : "orange"})` : `color-mix(in srgb, ${tint} 70%, transparent)`;
    if (view !== "cards") {
      nodes.push(
        <div key={c.id} className={`tile-node${isSel ? " selected" : ""}`} draggable data-id={c.id} data-tip={info.name} data-tip-sub={`${c.label} · ${canvasSummary(c, doc)}`}
          style={{ left: sx(c.slot), top: sy(c.mode), width: SW, height: spanH(c.span), ["--tint" as string]: tint, borderColor: !isSel && sev ? border : undefined }}
          onDragStart={(e) => startDragItem(e, c.id, c.mode, c.mode)} onDragEnd={() => { endDrag(); setOver(null); }} onClick={select(c.id)}>
          <span className={`glyph${c.span > 1 ? " big" : ""}`}><Icon name={componentIcon[c.kind]} size={c.span > 1 ? 24 : 19} weight={2.2} /></span>
          <span className="name">{c.label || info.symbol}</span>
          {sev && <span className="warn" style={{ color: `var(--${sev === "error" ? "red" : "orange"})` }}><Icon name="exclamationmark.circle.fill" size={12} /></span>}
        </div>,
      );
      continue;
    }
    nodes.push(
      <div key={c.id} className="block" draggable data-id={c.id} data-tip={info.name} data-tip-sub={`${c.label} · ${canvasSummary(c, doc)}`}
        style={{ left: sx(c.slot), top: sy(c.mode), width: SW, height: spanH(c.span), border: `${isSel || sev ? 2 : 1}px solid ${border}`,
          backgroundImage: `linear-gradient(color-mix(in srgb, ${tint} 12%, transparent), color-mix(in srgb, ${tint} 12%, transparent))` }}
        onDragStart={(e) => startDragItem(e, c.id, c.mode, c.mode)} onDragEnd={() => { endDrag(); setOver(null); }} onClick={select(c.id)}>
        <div className="head">
          <Icon name={componentIcon[c.kind]} size={13} weight={2.2} style={{ color: tint, flex: "none" }} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{info.name}</span>
          <span className="spacer" />
          {sev && <span style={{ color: `var(--${sev === "error" ? "red" : "orange"})`, display: "flex" }}><Icon name="exclamationmark.circle.fill" size={12} /></span>}
        </div>
        <div className="line">{c.label}</div>
        <div className="line">{canvasSummary(c, doc)}</div>
      </div>,
    );
  }

  return (
    <section className="card" style={{ gap: 10 }}
      onMouseOver={(e) => {
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tip]");
        if (!el) { if (tip) setTip(null); return; }
        const r = el.getBoundingClientRect();
        const title = el.dataset.tip ?? "", sub = el.dataset.tipSub ?? "";
        if (!tip || tip.title !== title || tip.sub !== sub || tip.x !== r.left + r.width / 2) setTip({ x: r.left + r.width / 2, y: r.top, title, sub });
      }}
      onMouseLeave={() => setTip(null)}
      onMouseDown={() => setTip(null)}
      onContextMenu={() => setTip(null)}>
      {tip && (
        <div className="ws-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
          <b>{tip.title}</b>{tip.sub && <span>{tip.sub}</span>}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div className="title3">WorkSpace</div>
        <span className="spacer" />
        <div className="seg" role="group" aria-label="WorkSpace view">
          {([["icons", "Icons"], ["cards", "Cards"], ["chip", "Chip Layout"]] as const).map(([v, label]) => (
            <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="ws-toolbar">
        {view !== "chip" && ([["grid", "Grid"], ["connector", "Connector"], ["photon", "Photon Live"], ["selection", "Selection"], ["validation", "Validation"]] as const).map(([k, label]) => (
          <label key={k} className="check"><input type="checkbox" checked={flags[k]} onChange={(e) => setFlags({ ...flags, [k]: e.target.checked })} />{label}</label>
        ))}
        {view === "chip" && (
          <>
            <div className="seg" role="group" aria-label="Chip view">
              <button className={chip3d ? "on" : ""} onClick={() => setChip3d(true)}>3D, to scale</button>
              <button className={chip3d ? "" : "on"} onClick={() => setChip3d(false)}>Schematic</button>
            </div>
            <label className="check" title="The process the 3D view and the GDS export are drawn for: layer numbers, widths, couplers and rule checks.">
              Process
              <select className="select" value={calibration && chip3d ? "cornerstone_sin300" : layoutProcess} disabled={calibration && chip3d} onChange={(e) => setLayoutProcess(e.target.value as ProcessId)}>
                {Object.values(layoutProcesses).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            {chip3d && (
              <button className={`btn small${calibration ? " on" : ""}`} aria-pressed={calibration} title="Show the calibration chip instead of this circuit: loop-backs, cut-backs, bends, couplers, rings and a heated interferometer for CORNERSTONE SiN 300 nm. Export it from the menu." onClick={() => setCalibration(!calibration)}>Calibration chip</button>
            )}
            <span className="caption secondary">{calibration && chip3d ? "Test structures for a first run. Point at one to see what it is; export from the menu." : "Click a device to inspect it. Edit in Icons or Cards view."}</span>
          </>
        )}
        <span className="spacer" />
        {!(view === "chip" && chip3d) && (
          <>
        <span className="caption secondary num">Zoom {Math.round(zoom * 100)}%</span>
        <button className="btn small" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, +(z - 0.1).toFixed(2)))} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out" title="Zoom out (down to 20%)">−</button>
        <button className="btn small" onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.1).toFixed(2)))} disabled={zoom >= 2.4} aria-label="Zoom in" title="Zoom in">+</button>
        <button className="btn small" onClick={() => { setZoom(1); viewport.current?.scrollTo(0, 0); chipViewport.current?.scrollTo(0, 0); }}>Reset View</button>
          </>
        )}
      </div>
      <div
        ref={viewport}
        className={`viewport${flags.grid ? " grid" : ""}`}
        style={{ display: view === "chip" ? "none" : undefined, ["--zoom" as string]: zoom, cursor: pan.current ? "grabbing" : armed ? "copy" : "default" }}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); }}
        onMouseDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest(".node,.block,.lane-label,button")) return;
          const el = viewport.current!;
          pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
        }}
        onMouseMove={(e) => {
          const p = pan.current;
          if (!p || (e.buttons & 1) === 0) { pan.current = null; return; }
          const el = viewport.current!;
          el.scrollLeft = p.left - (e.clientX - p.x);
          el.scrollTop = p.top - (e.clientY - p.y);
        }}
        onMouseUp={(e) => {
          const p = pan.current;
          pan.current = null;
          // A click (no drag) on an empty slot places the armed palette item or clears the selection.
          if (p && Math.abs(e.clientX - p.x) < 4 && Math.abs(e.clientY - p.y) < 4) {
            const c = cellAt(e);
            if (armed && c) {
              if (armed.isComponent) dispatch({ type: "addComponent", kind: armed.kind as never, mode: c.mode, slot: c.slot });
              else dispatch({ type: "addGate", kind: armed.kind as never, mode: c.mode, slot: c.slot });
              onPlaced();
            } else {
              dispatch({ type: "select", id: null });
              onSelectMode(null);
            }
          }
        }}
      >
        <div style={{ width: width * zoom, height: height * zoom, position: "relative" }}>
          <div className="stage" style={{ width, height, transform: `scale(${zoom})` }}>
            <div className="axis" style={{ left: X0, top: PAD + 18, width: sx(doc.slots - 1) - X0 }} />
            {Array.from({ length: doc.slots }, (_, s) => (
              <div key={`t${s}`}>
                <div className="tick" style={{ left: sx(s), top: PAD + 13 }} />
                <div className="tick-label" style={{ left: sx(s) + 4, top: PAD - 1 }}>t{s}</div>
              </div>
            ))}
            {Array.from({ length: doc.modes }, (_, m) => (
              <div key={`lane${m}`} className={`lane-label${selectedMode === m && !selected ? " selected" : ""}`}
                style={{ left: PAD, top: sy(m) + (SH - 46) / 2, width: LANE, height: 46 }}
                onClick={(e) => { e.stopPropagation(); dispatch({ type: "select", id: null }); onSelectMode(m); }}
                title="Select this mode; Delete removes it">
                <span className="headline">Mode {m}</span>
                <span className="caption secondary">|0⟩</span>
              </div>
            ))}
            {Array.from({ length: doc.modes }, (_, m) =>
              Array.from({ length: doc.slots }, (_, s) => {
                const key = `${m}:${s}`;
                if (occupied.has(key) && !hot.has(key)) return null;
                const isHot = hot.has(key);
                return (
                  <div key={key} className={`slot${isHot ? " target" : ""}${isHot && over && !over.ok ? " bad" : ""}${armed ? " armed" : ""}`}
                    style={{ left: sx(s), top: sy(m), width: SW, height: SH, zIndex: isHot ? 2 : undefined }}>
                    {!occupied.has(key) && <><b>Drop</b><strong>+</strong></>}
                  </div>
                );
              }),
            )}
            {(flags.connector || flags.photon) && (
              <svg className="lanes-svg" width={width} height={height}>
                {segments.map((sg, i) => (
                  <g key={i}>
                    {flags.connector && <line x1={sg.x1} x2={sg.x2} y1={sg.y} y2={sg.y} stroke="var(--secondary)" strokeOpacity={0.55} strokeWidth={1.5} />}
                    {flags.photon && <line className="photon" x1={sg.x1} x2={sg.x2} y1={sg.y} y2={sg.y} stroke="var(--accent)" strokeWidth={2.4} strokeDasharray="3 11" strokeLinecap="round" />}
                  </g>
                ))}
              </svg>
            )}
            {nodes}
            <div className="ws-buttons" style={{ left: PAD, top: sy(doc.modes) }}>
              <button className="btn" onClick={() => dispatch({ type: "resize", modes: doc.modes + 1 })}>+ Add Mode</button>
              <div className="row">
                <button className="btn" onClick={() => dispatch({ type: "resize", slots: doc.slots + 1 })}>+ Add Column</button>
                <button className="btn" disabled={doc.slots <= 1} onClick={() => dispatch({ type: "resize", slots: doc.slots - 1 })}>- Remove Column</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      {view === "chip" && (
        chip3d
          ? <div className="viewport chip-viewport chip3d-viewport"><Chip3D doc={doc} process={layoutProcess} selected={calibration ? null : selected} override={calibrationLayout} onSelect={(id) => { if (calibration) return; onSelectMode(null); dispatch({ type: "select", id }); }} /></div>
          : <div
              ref={chipViewport}
              className="viewport chip-viewport pannable"
              title="Drag to move"
              onMouseDown={(e) => { if (e.button === 0) { const el = chipViewport.current!; chipPan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }; } }}
              onMouseMove={(e) => {
                const p = chipPan.current;
                if (!p || (e.buttons & 1) === 0) { chipPan.current = null; return; }
                if (Math.abs(e.clientX - p.x) > 3 || Math.abs(e.clientY - p.y) > 3) p.moved = true;
                const el = chipViewport.current!;
                el.scrollLeft = p.left - (e.clientX - p.x);
                el.scrollTop = p.top - (e.clientY - p.y);
              }}
              // a drag must not select the device under the pointer
              onClickCapture={(e) => { if (chipPan.current?.moved) { e.stopPropagation(); e.preventDefault(); } chipPan.current = null; }}
              onMouseLeave={() => { chipPan.current = null; }}
            ><ChipLayout doc={doc} selected={selected} zoom={zoom} onSelect={(id) => { onSelectMode(null); dispatch({ type: "select", id }); }} /></div>
      )}
      <Minimap doc={doc} />
    </section>
  );
}
