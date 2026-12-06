import type { DragEvent } from "react";

export const DRAG_MIME = "application/x-schrosim";
export type DragPayload =
  | { action: "add"; isComponent: boolean; kind: string }
  | { action: "move"; id: string; offset?: number };

/** dataTransfer cannot be read during dragover, so the payload in flight is kept here too. */
let active: DragPayload | null = null;
export const activeDrag = () => active;

export function beginDrag(e: DragEvent, payload: DragPayload) {
  active = payload;
  e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
  e.dataTransfer.setData("text/plain", payload.action === "add" ? payload.kind : payload.id);
  e.dataTransfer.effectAllowed = payload.action === "add" ? "copy" : "move";
}
export function endDrag() {
  active = null;
}
export function readDrop(e: DragEvent): DragPayload | null {
  try {
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (raw) return JSON.parse(raw) as DragPayload;
  } catch { /* fall back to the in-flight payload */ }
  return active;
}
