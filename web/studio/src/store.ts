// Editor state: the circuit document, the selection, and undo/redo history.
import { useCallback, useReducer } from "react";
import {
  type CanvasGate,
  type CircuitDoc,
  type GateKind,
  emptyDoc,
  gateLanes,
  makeGate,
  maxModes,
  maxSlots,
} from "./engine/circuit";
import { type ComponentKind, type PhotonicComponent, type PhotonicProcess, kindInfo, lanes, makeComponent } from "./engine/photonic";

export type Item = { type: "gate"; gate: CanvasGate } | { type: "component"; component: PhotonicComponent };

export interface EditorState {
  doc: CircuitDoc;
  selected: string | null;
  past: CircuitDoc[];
  future: CircuitDoc[];
}

export type Action =
  | { type: "load"; doc: CircuitDoc }
  | { type: "select"; id: string | null }
  | { type: "addGate"; kind: GateKind; mode: number; slot: number }
  | { type: "addComponent"; kind: ComponentKind; mode: number; slot: number }
  | { type: "move"; id: string; mode: number; slot: number }
  | { type: "updateGate"; id: string; patch: Partial<CanvasGate> }
  | { type: "updateComponent"; id: string; patch: Partial<Omit<PhotonicComponent, "params">>; params?: Record<string, number> }
  | { type: "updateProcess"; patch: Partial<PhotonicProcess> }
  | { type: "rename"; name: string }
  | { type: "resize"; modes?: number; slots?: number }
  | { type: "setCutoff"; cutoff: number }
  | { type: "delete"; id: string }
  | { type: "deleteMode"; mode: number }
  | { type: "undo" }
  | { type: "redo" };

export function findItem(doc: CircuitDoc, id: string | null): Item | null {
  if (!id) return null;
  const gate = doc.gates.find((g) => g.id === id);
  if (gate) return { type: "gate", gate };
  const component = doc.components.find((c) => c.id === id);
  return component ? { type: "component", component } : null;
}

/** Lanes an item would cover at (mode, slot), or null if it does not fit the grid. */
function footprint(doc: CircuitDoc, item: Item, mode: number): number[] | null {
  let ls: number[];
  if (item.type === "component") ls = lanes({ ...item.component, mode });
  else if (item.gate.kind === "beam_splitter" && item.gate.mode2 !== undefined) {
    const shift = mode - item.gate.mode;
    ls = gateLanes({ ...item.gate, mode, mode2: item.gate.mode2 + shift });
  } else ls = [mode];
  return ls.every((m) => m >= 0 && m < doc.modes) ? ls : null;
}

/** True if (mode, slot) can take `item` without overlapping anything but itself. */
export function canPlace(doc: CircuitDoc, item: Item, mode: number, slot: number): boolean {
  if (slot < 0 || slot >= doc.slots) return false;
  const ls = footprint(doc, item, mode);
  if (!ls) return false;
  const selfId = item.type === "gate" ? item.gate.id : item.component.id;
  const taken = new Set<number>();
  for (const g of doc.gates) if (g.id !== selfId && g.slot === slot) gateLanes(g).forEach((m) => taken.add(m));
  for (const c of doc.components) if (c.id !== selfId && c.slot === slot) lanes(c).forEach((m) => taken.add(m));
  return ls.every((m) => !taken.has(m));
}

export function newItem(kind: string, isComponent: boolean, mode: number, slot: number): Item {
  return isComponent
    ? { type: "component", component: makeComponent(kind as ComponentKind, mode, slot) }
    : { type: "gate", gate: makeGate(kind as GateKind, mode, slot) };
}

function edit(state: EditorState, doc: CircuitDoc, selected = state.selected): EditorState {
  return { doc, selected, past: [...state.past.slice(-99), state.doc], future: [] };
}

function reducer(state: EditorState, a: Action): EditorState {
  const doc = state.doc;
  switch (a.type) {
    case "load":
      return edit(state, a.doc, null);
    case "select":
      return { ...state, selected: a.id };
    case "addGate": {
      const gate = makeGate(a.kind, a.mode, a.slot);
      if (!canPlace(doc, { type: "gate", gate }, a.mode, a.slot)) return state;
      return edit(state, { ...doc, gates: [...doc.gates, gate], slots: grow(doc, a.slot) }, gate.id);
    }
    case "addComponent": {
      const component = makeComponent(a.kind, a.mode, a.slot);
      if (!canPlace(doc, { type: "component", component }, a.mode, a.slot)) return state;
      return edit(state, { ...doc, components: [...doc.components, component], slots: grow(doc, a.slot) }, component.id);
    }
    case "move": {
      const item = findItem(doc, a.id);
      if (!item || !canPlace(doc, item, a.mode, a.slot)) return state;
      if (item.type === "gate") {
        const g = item.gate;
        const moved: CanvasGate = { ...g, mode: a.mode, slot: a.slot };
        if (g.mode2 !== undefined) moved.mode2 = g.mode2 + (a.mode - g.mode);
        return edit(state, { ...doc, gates: doc.gates.map((x) => (x.id === a.id ? moved : x)), slots: grow(doc, a.slot) }, a.id);
      }
      return edit(state, {
        ...doc,
        components: doc.components.map((x) => (x.id === a.id ? { ...x, mode: a.mode, slot: a.slot } : x)),
        slots: grow(doc, a.slot),
      }, a.id);
    }
    case "updateGate":
      return edit(state, { ...doc, gates: doc.gates.map((g) => (g.id === a.id ? { ...g, ...a.patch } : g)) });
    case "updateComponent":
      return edit(state, {
        ...doc,
        components: doc.components.map((c) =>
          c.id === a.id ? { ...c, ...a.patch, params: a.params ? { ...c.params, ...a.params } : c.params } : c),
      });
    case "updateProcess":
      return edit(state, { ...doc, process: { ...doc.process, ...a.patch } });
    case "rename":
      return edit(state, { ...doc, name: a.name });
    case "resize": {
      const modes = Math.min(Math.max(a.modes ?? doc.modes, 1), maxModes);
      const slots = Math.min(Math.max(a.slots ?? doc.slots, 1), maxSlots);
      return edit(state, { ...doc, modes, slots });
    }
    case "setCutoff":
      return edit(state, { ...doc, cutoff: Math.max(1, Math.round(a.cutoff)) });
    case "delete":
      return edit(state, {
        ...doc,
        gates: doc.gates.filter((g) => g.id !== a.id),
        components: doc.components.filter((c) => c.id !== a.id),
      }, state.selected === a.id ? null : state.selected);
    case "deleteMode": {
      // Remove one lane: items touching it go, items below shift up by one.
      if (doc.modes <= 1 || a.mode < 0 || a.mode >= doc.modes) return state;
      const m = a.mode;
      const gates = doc.gates
        .filter((g) => !gateLanes(g).includes(m))
        .map((g) => ({ ...g, mode: g.mode > m ? g.mode - 1 : g.mode, ...(g.mode2 !== undefined ? { mode2: g.mode2 > m ? g.mode2 - 1 : g.mode2 } : {}) }));
      const components = doc.components
        .filter((c) => !(m >= c.mode && m < c.mode + c.span))
        .map((c) => (c.mode > m ? { ...c, mode: c.mode - 1 } : c));
      return edit(state, { ...doc, modes: doc.modes - 1, gates, components }, null);
    }
    case "undo": {
      const prev = state.past[state.past.length - 1];
      if (!prev) return state;
      return { doc: prev, selected: findItem(prev, state.selected) ? state.selected : null, past: state.past.slice(0, -1), future: [doc, ...state.future] };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return { doc: next, selected: findItem(next, state.selected) ? state.selected : null, past: [...state.past, doc], future: state.future.slice(1) };
    }
  }
}

/** Keep one empty column after the last used slot so there is always room to drop. */
function grow(doc: CircuitDoc, slot: number): number {
  return Math.min(Math.max(doc.slots, slot + 2), maxSlots);
}

export function useEditor(initial: () => CircuitDoc) {
  const [state, dispatch] = useReducer(reducer, undefined, () => ({ doc: initial(), selected: null, past: [], future: [] }));
  const select = useCallback((id: string | null) => dispatch({ type: "select", id }), []);
  return { state, dispatch, select };
}

export { emptyDoc, kindInfo };
