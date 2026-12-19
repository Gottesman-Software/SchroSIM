// Retuning a circuit's couplers when its process figures change: each coupler keeps the coupling angle it was
// designed for, and its straight length is recomputed for the new coupling. With measured figures from the
// calibration chip this is the fix by design: the split each coupler was meant to have, on the process as it is.
//
// A coupler's angle is kappa0 exp(-gap / decay) times its length (dcTheta), so for the same angle the new length is
// the old one times the ratio of the old to the new coupling per micrometre at its gap.

import type { CircuitDoc } from "./circuit";
import { type PhotonicComponent, type PhotonicProcess, dcTheta, kindInfo, value } from "./photonic";

/** The couplers inside each kind of component: the gap and length parameters of each, and what to call it. */
const COUPLERS: Partial<Record<PhotonicComponent["kind"], { name: string; gap: string; length: string }[]>> = {
  directional_coupler: [{ name: "coupler", gap: "gap_um", length: "coupling_length_um" }],
  mzi: [{ name: "coupler 1", gap: "dc1_gap_um", length: "dc1_length_um" }, { name: "coupler 2", gap: "dc2_gap_um", length: "dc2_length_um" }],
  amzi_demux: [{ name: "both couplers", gap: "dc_gap_um", length: "dc_length_um" }],
};

export interface CouplerRetune {
  componentId: string; label: string; kind: PhotonicComponent["kind"]; coupler: string;
  gapUm: number; lengthKey: string;
  oldLengthUm: number; newLengthUm: number;
  /** Cross share the coupler was designed for (old length, old figures). */
  designSplit: number;
  /** Cross share it would have with the new figures and the old length. */
  splitUntuned: number;
  /** Cross share with the new figures and the new length. */
  splitRetuned: number;
  /** The length needed is beyond the parameter's range, so it was set to the limit. */
  clamped: boolean;
}

const split = (theta: number) => Math.sin(theta) ** 2;

/** What every coupler's length becomes, going from the figures `from` to `to`. */
export function retuneCouplers(doc: CircuitDoc, from: PhotonicProcess, to: PhotonicProcess): CouplerRetune[] {
  const out: CouplerRetune[] = [];
  for (const c of doc.components) {
    for (const k of COUPLERS[c.kind] ?? []) {
      const gap = value(c, k.gap), length = value(c, k.length), spec = kindInfo(c.kind).params.find((s) => s.key === k.length)!;
      const target = dcTheta(from, gap, length), perUm = dcTheta(to, gap, 1);
      const ideal = perUm > 0 ? target / perUm : length;
      const newLength = Number(Math.min(Math.max(ideal, spec.min), spec.max).toFixed(3));
      out.push({
        componentId: c.id, label: c.label, kind: c.kind, coupler: k.name, gapUm: gap, lengthKey: k.length,
        oldLengthUm: length, newLengthUm: newLength,
        designSplit: split(target), splitUntuned: split(dcTheta(to, gap, length)), splitRetuned: split(dcTheta(to, gap, newLength)),
        clamped: ideal > spec.max || ideal < spec.min,
      });
    }
  }
  return out;
}

/** The circuit with the new figures and the retuned lengths: one document, for one undoable edit. */
export function withRetune(doc: CircuitDoc, to: PhotonicProcess, retunes: CouplerRetune[]): CircuitDoc {
  return {
    ...doc,
    process: to,
    components: doc.components.map((c) => {
      const mine = retunes.filter((r) => r.componentId === c.id);
      return mine.length ? { ...c, params: { ...c.params, ...Object.fromEntries(mine.map((r) => [r.lengthKey, r.newLengthUm])) } } : c;
    }),
  };
}
