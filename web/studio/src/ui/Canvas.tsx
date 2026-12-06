import { type DragEvent, useMemo, useState } from "react";
import { type CircuitDoc, gateInfo, gateLanes } from "../engine/circuit";
import { type Issue, kindInfo, lanes } from "../engine/photonic";
import { type Action, type Item, canPlace, findItem, newItem } from "../store";

export const DRAG_MIME = "application/x-schrosim";

export type DragPayload = { action: "add"; isComponent: boolean; kind: string } | { action: "move"; id: string; offset?: number };

/** The payload of the drag in progress. dataTransfer cannot be read during dragover, so it is kept here. */
let activeDrag: DragPayload | null = null;
export function beginDrag(e: DragEvent, payload: DragPayload) {
  activeDrag = payload;
  e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
  e.dataTransfer.setData("text/plain", payload.action === "add" ? payload.kind : payload.id);
  e.dataTransfer.effectAllowed = payload.action === "add" ? "copy" : "move";
}
export function endDrag() {
  activeDrag = null;
}

const W = 76, H = 46;

interface Props {
  doc: CircuitDoc;
  selected: string | null;
  issues: Issue[];
  armed: { isComponent: boolean; kind: string } | null;
  dispatch: (a: Action) => void;
  onPlaced: () => void;
}

function fmt(v: number): string {
  if (v === 0) return "0";
  const a = Math.abs(v);
  return a >= 1000 ? v.toExponential(1) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}

function subtitle(item: Item): string {
  if (item.type === "gate") {
    const g = item.gate;
    switch (g.kind) {
      case "source_coherent": case "displace": return `${fmt(g.a)}, ${fmt(g.b)}`;
      case "thermal_loss": return `η ${fmt(g.a)} n ${fmt(g.b)}`;
      case "loss": return `η ${fmt(g.a)}`;
      case "source_squeezed": case "squeeze": return `r ${fmt(g.a)}`;
      default: return `θ ${fmt(g.a)}`;
    }
  }
  const c = item.component;
  if (c.label === kindInfo(c.kind).symbol) {
    if (c.kind === "waveguide") return `${fmt(c.params.length_um ?? 0)} µm`;
    if (c.kind === "phase_shifter") return `φ ${fmt(c.params.phase_rad ?? 0)}`;
  }
  return c.label;
}

export function Canvas({ doc, selected, issues, armed, dispatch, onPlaced }: Props) {
  const [over, setOver] = useState<{ mode: number; slot: number; ok: boolean } | null>(null);
  const severity = useMemo(() => {
    const m = new Map<string, "error" | "warning">();
    for (const i of issues) {
      if (!i.itemId || i.severity === "info") continue;
      if (i.severity === "error" || !m.has(i.itemId)) m.set(i.itemId, i.severity);
    }
    return m;
  }, [issues]);

  const candidate = (payload: DragPayload | null, mode: number, slot: number): Item | null => {
    if (!payload) return null;
    if (payload.action === "move") return findItem(doc, payload.id);
    return newItem(payload.kind, payload.isComponent, mode, slot);
  };

  const onDragOver = (e: DragEvent, mode: number, slot: number) => {
    const item = candidate(activeDrag, mode, slot);
    if (!item) return;
    e.preventDefault();
    const ok = canPlace(doc, item, mode, slot);
    e.dataTransfer.dropEffect = ok ? (activeDrag?.action === "add" ? "copy" : "move") : "none";
    if (!over || over.mode !== mode || over.slot !== slot || over.ok !== ok) setOver({ mode, slot, ok });
  };

  const onDrop = (e: DragEvent, mode: number, slot: number) => {
    e.preventDefault();
    setOver(null);
    let payload = activeDrag;
    try {
      payload = JSON.parse(e.dataTransfer.getData(DRAG_MIME)) as DragPayload;
    } catch { /* keep activeDrag */ }
    endDrag();
    if (!payload) return;
    if (payload.action === "move") dispatch({ type: "move", id: payload.id, mode, slot });
    else if (payload.isComponent) dispatch({ type: "addComponent", kind: payload.kind as never, mode, slot });
    else dispatch({ type: "addGate", kind: payload.kind as never, mode, slot });
  };

  const onCellClick = (mode: number, slot: number) => {
    if (!armed) {
      dispatch({ type: "select", id: null });
      return;
    }
    if (armed.isComponent) dispatch({ type: "addComponent", kind: armed.kind as never, mode, slot });
    else dispatch({ type: "addGate", kind: armed.kind as never, mode, slot });
    onPlaced();
  };

  // Highlight the lanes the dragged item would cover.
  const overLanes = useMemo(() => {
    if (!over) return new Set<string>();
    const item = candidate(activeDrag, over.mode, over.slot);
    if (!item) return new Set<string>();
    let ls: number[];
    if (item.type === "component") ls = lanes({ ...item.component, mode: over.mode });
    else if (item.gate.kind === "beam_splitter" && item.gate.mode2 !== undefined) {
      ls = gateLanes({ ...item.gate, mode: over.mode, mode2: item.gate.mode2 + (over.mode - item.gate.mode) });
    } else ls = [over.mode];
    return new Set(ls.map((m) => `${m}:${over.slot}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over, doc]);

  const width = doc.slots * W, height = doc.modes * H;
  const cellAt = (e: DragEvent): { mode: number; slot: number } | null => {
    const r = e.currentTarget.getBoundingClientRect();
    const slot = Math.floor((e.clientX - r.left) / W), mode = Math.floor((e.clientY - r.top) / H);
    const offset = activeDrag?.action === "move" ? (activeDrag.offset ?? 0) : 0;
    return mode >= 0 && mode < doc.modes && slot >= 0 && slot < doc.slots ? { mode: mode - offset, slot } : null;
  };
  const cells = [];
  for (let m = 0; m < doc.modes; m++) {
    for (let s = 0; s < doc.slots; s++) {
      const key = `${m}:${s}`;
      const hot = overLanes.has(key);
      cells.push(
        <div
          key={key}
          className={`cell${hot ? " over" : ""}${hot && over && !over.ok ? " bad" : ""}${armed ? " armed" : ""}`}
          style={{ left: s * W + 2, top: m * H + 2, width: W - 4, height: H - 4 }}
          onClick={() => onCellClick(m, s)}
        />,
      );
    }
  }

  const items: JSX.Element[] = [];
  const renderItem = (item: Item) => {
    const id = item.type === "gate" ? item.gate.id : item.component.id;
    const isBS = item.type === "gate" && item.gate.kind === "beam_splitter";
    const ls = item.type === "gate" ? gateLanes(item.gate) : lanes(item.component);
    const slot = item.type === "gate" ? item.gate.slot : item.component.slot;
    const color = item.type === "gate" ? gateInfo(item.gate.kind).color : kindInfo(item.component.kind).color;
    const symbol = item.type === "gate" ? gateInfo(item.gate.kind).symbol : kindInfo(item.component.kind).symbol;
    const sev = severity.get(id);
    const common = {
      draggable: true,
      onDragStart: (e: DragEvent) => {
        const r = e.currentTarget.getBoundingClientRect();
        const lane = Number((e.currentTarget as HTMLElement).dataset.lane ?? Math.min(...ls));
        const offset = lane + Math.floor((e.clientY - r.top + 5) / H) - (item.type === "gate" ? item.gate.mode : item.component.mode);
        beginDrag(e, { action: "move", id, offset });
      },
      onDragEnd: () => { endDrag(); setOver(null); },
      onClick: (e: React.MouseEvent) => { e.stopPropagation(); dispatch({ type: "select", id }); },
      title: item.type === "gate" ? gateInfo(item.gate.kind).name : `${item.component.label} (${kindInfo(item.component.kind).name})`,
    };
    if (isBS && item.type === "gate") {
      const g = item.gate;
      const ends = [g.mode, g.mode2 ?? g.mode + 1];
      const lo = Math.min(...ends), hi = Math.max(...ends);
      items.push(<div key={`${id}-l`} className="bs-link" style={{ left: slot * W + W / 2 - 1, top: lo * H + H / 2, height: (hi - lo) * H }} />);
      for (const m of ends) {
        items.push(
          <div key={`${id}-${m}`} {...common} data-lane={m} className={`item${selected === id ? " selected" : ""}`}
            style={{ left: slot * W + 10, top: m * H + 7, width: W - 20, height: H - 14, background: `${color}26`, borderColor: color, color }}>
            {symbol}
            {m === lo && <span className="sub">{subtitle(item)}</span>}
            {sev && m === lo && <span className={`badge ${sev}`} />}
          </div>,
        );
      }
      return;
    }
    const top = Math.min(...ls);
    items.push(
      <div key={id} {...common} className={`item${selected === id ? " selected" : ""}`}
        style={{ left: slot * W + 5, top: top * H + 5, width: W - 10, height: ls.length * H - 10, background: `${color}24`, borderColor: color, color }}>
        {symbol}
        <span className="sub">{subtitle(item)}</span>
        {sev && <span className={`badge ${sev}`} />}
      </div>,
    );
  };
  doc.components.forEach((component) => renderItem({ type: "component", component }));
  doc.gates.forEach((gate) => renderItem({ type: "gate", gate }));

  return (
    <div
      className="canvas"
      style={{ width, height }}
      onDragOver={(e) => { const c = cellAt(e); if (c) onDragOver(e, c.mode, c.slot); else setOver(null); }}
      onDrop={(e) => { const c = cellAt(e); if (c) onDrop(e, c.mode, c.slot); else endDrag(); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); }}
      onDragEnd={() => setOver(null)}
    >
      {Array.from({ length: doc.modes }, (_, m) => (
        <div key={`lane-${m}`}>
          <div className="lane-label" style={{ top: m * H + H / 2 - 9 }}>q{m}</div>
          <div className="lane-line" style={{ top: m * H + H / 2 - 1, width }} />
        </div>
      ))}
      {Array.from({ length: doc.slots }, (_, s) => (
        <div key={`slot-${s}`} className="slot-label" style={{ left: s * W, width: W }}>{s}</div>
      ))}
      {cells}
      {items}
    </div>
  );
}
