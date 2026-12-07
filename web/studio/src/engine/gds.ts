// GDSII export: a layout draft of the photonic components, written as a GDSII stream file.
//
// Conventions follow the gdsfactory generic PDK where it defines them (checked against its source):
// the layer map (WGN 34/0, HEATER 47/0, VIA1 44/0, M2 45/0, VIA2 43/0, MTOP 49/0, PADOPEN 46/0,
// TEXT 66/0, FLOORPLAN 64/0, DEVREC 68/0, PORT 1/10), 100 um pads, the heater via stack
// (HEATER, M2, MTOP joined by VIA1 and VIA2, 11 um square), optical pins as 0.1 um rectangles
// inside the port on PORT with a TEXT label, and the 127 um fibre pitch. The PDK has no layer for a
// superconducting nanowire, so NBN (300/0) is an extension of this file.
//
// What is to scale: ring radius, coupler gap and coupling length, heater length, Bragg grating
// length, the AMZI arm imbalance (as path length), the waveguide width, pads and lane pitch.
// What is assumed, because the circuit has no parameter for it: the minimum bend radius, the edge
// coupler taper (the PDK's silicon values), the Bragg period and corrugation, the nanowire
// geometry. What is not drawn: routing waveguides to their length (the value is kept in a text
// label), metal routing from the pads, and cell hierarchy (one flat cell).
//
// A second target, CORNERSTONE SiN 300 nm (University of Southampton MPW), follows that foundry's
// published design guide (Silicon Nitride 300 nm MPW #11, July 2025) and its open gdsfactory kit
// (gdsfactory/cspdk, cspdk.sin300): layers 203/0 nitride, 204/0 nitride etch, 39/0 heater filament,
// 41/0 contact pad, 99/0 cell outline, 100/0 labels; 1.2 um waveguide, 30 um bend radius, 250 nm
// minimum feature and gap, pads straight on the heater layer (no vias), grating couplers for light
// in and out (period 1.32 um, 22 periods, 200 um taper, 11 um wide, as in the kit's cell), and no
// detector layer: a detector lane ends at a grating coupler and the detector is off the chip.
//
// `checks` reports this file's own geometric checks. It is not a foundry design-rule check.
//
// Coordinates are micrometres, x along the slots and y downwards in lane order (lane 0 on top).

import type { CircuitDoc } from "./circuit";
import { type PhotonicComponent, lanes, value } from "./photonic";

/** Layer map (layer, datatype): the gdsfactory generic PDK's, plus NBN. */
export const gdsLayers = {
  waveguide: { layer: 34, datatype: 0, name: "WGN", purpose: "silicon nitride waveguide core" },
  heater: { layer: 47, datatype: 0, name: "HEATER", purpose: "heater filament and its leads" },
  via1: { layer: 44, datatype: 0, name: "VIA1", purpose: "via, heater to M2" },
  m2: { layer: 45, datatype: 0, name: "M2", purpose: "metal 2 landing in the via stack" },
  via2: { layer: 43, datatype: 0, name: "VIA2", purpose: "via, M2 to top metal" },
  metal: { layer: 49, datatype: 0, name: "MTOP", purpose: "top metal: contact pads" },
  padopen: { layer: 46, datatype: 0, name: "PADOPEN", purpose: "passivation opening over a pad" },
  detector: { layer: 300, datatype: 0, name: "NBN", purpose: "superconducting nanowire (not in the PDK)" },
  label: { layer: 66, datatype: 0, name: "TEXT", purpose: "labels (text)" },
  floorplan: { layer: 64, datatype: 0, name: "FLOORPLAN", purpose: "die outline" },
  devrec: { layer: 68, datatype: 0, name: "DEVREC", purpose: "device outline" },
  port: { layer: 1, datatype: 10, name: "PORT", purpose: "optical port pins" },
} as const;
export type GdsLayer = keyof typeof gdsLayers | "etch";
type LayerInfo = { layer: number; datatype: number; name: string; purpose: string };

export type ProcessId = "generic" | "cornerstone_sin300" | "siepic_ebeam";
/** Layer thicknesses for the 3D view, um. */
export interface LayerStack { box: number; core: number; topCladding: number; heater: number; via: number; metal: number }
export interface LayoutProcess {
  id: ProcessId;
  name: string;
  /** Where the layer numbers and rules come from. */
  source: string;
  /** Layers the process has. A shape on a layer that is missing here is not drawn. */
  layers: Partial<Record<GdsLayer, LayerInfo>>;
  /** Light in and out: inverse tapers at the facets, or grating couplers. */
  io: "edge" | "grating";
  /** The kit's grating-coupler cell that must be placed at each lane end. When set, this tool draws no
   *  grating of its own: each lane ends in a short stub with a label that names the cell. */
  gratingCell?: string;
  /** Every waveguide path is lengthened by this much at both ends, um (0 or absent: not at all). */
  pathOverlapUm?: number;
  /** Smallest distance between two lanes, um. Default 127 (room for pads and a fibre array). */
  minLanePitchUm?: number;
  /** Smallest gap between two contact pads, um (0: they only must not overlap). */
  padGapUm: number;
  /** Largest layout the foundry accepts: [long side, short side], um. */
  designAreaUm?: [number, number];
  /** Thicknesses for the 3D view; `stackNote` says which are from the foundry and which are assumed. */
  stack: LayerStack;
  stackNote: string;
}
export const layoutProcesses: Record<ProcessId, LayoutProcess> = {
  generic: {
    id: "generic", name: "Generic (gdsfactory generic PDK)", source: "gdsfactory generic PDK", layers: gdsLayers, io: "edge", padGapUm: 0,
    stack: { box: 4.0, core: 0.8, topCladding: 3.0, heater: 0.4, via: 1.5, metal: 1.0 },
    stackNote: "Si substrate · 4 µm oxide · 0.8 µm SiN core · 3 µm oxide · heater · via stack · top-metal pads (all assumed)",
  },
  cornerstone_sin300: {
    id: "cornerstone_sin300", name: "CORNERSTONE SiN 300 nm", source: "CORNERSTONE SiN 300 nm MPW #11 design guidelines (July 2025) and gdsfactory/cspdk",
    layers: {
      waveguide: { layer: 203, datatype: 0, name: "NITRIDE", purpose: "silicon nitride that stays (light field)" },
      etch: { layer: 204, datatype: 0, name: "NITRIDE_ETCH", purpose: "silicon nitride etched away (dark field): grating trenches" },
      heater: { layer: 39, datatype: 0, name: "HEATER", purpose: "heater filament and its leads" },
      metal: { layer: 41, datatype: 0, name: "PAD", purpose: "heater contact pads" },
      label: { layer: 100, datatype: 0, name: "LBL", purpose: "labels (text)" },
      floorplan: { layer: 99, datatype: 0, name: "FLOORPLAN", purpose: "cell outline" },
    },
    io: "grating", padGapUm: 10, designAreaUm: [15450, 11470],
    stack: { box: 3.0, core: 0.3, topCladding: 2.0, heater: 0.15, via: 0, metal: 0.22 },
    stackNote: "Si substrate · oxide (3 µm assumed) · 0.3 µm LPCVD SiN core · 2 µm oxide · heater · pads on the heater layer",
  },
  // SiEPIC openEBL, passive silicon run: layer table and area from the run's README and submission check
  // (github.com/SiEPIC/openEBL-2026-10), rules from the kit's DRC deck (SiEPIC_EBeam_PDK, SiEPIC_EBeam.drc).
  siepic_ebeam: {
    id: "siepic_ebeam", name: "SiEPIC openEBL, 220 nm silicon (passive)", source: "SiEPIC openEBL-2026-10 README and submission check, and the DRC deck of SiEPIC_EBeam_PDK",
    layers: {
      waveguide: { layer: 1, datatype: 0, name: "Si", purpose: "silicon that stays (single full etch)" },
      label: { layer: 10, datatype: 0, name: "Text", purpose: "labels for the automated measurement (text)" },
      floorplan: { layer: 99, datatype: 0, name: "FloorPlan", purpose: "layout design area" },
    },
    io: "grating", gratingCell: "GC_TE_1550_8degOxide_BB", minLanePitchUm: 30, pathOverlapUm: 0.1, padGapUm: 0, designAreaUm: [605, 410],
    stack: { box: 2.0, core: 0.22, topCladding: 2.0, heater: 0, via: 0, metal: 0 },
    stackNote: "Si substrate · 2 µm buried oxide (assumed) · 0.22 µm silicon core · oxide cladding (2 µm assumed) · no metal in this run",
  },
};

export interface GdsOptions {
  /** Waveguide core width, um. */
  waveguideWidthUm: number;
  /** Gap between a ring and its bus waveguide, um. */
  ringGapUm: number;
  /** Smallest bend radius allowed, um. S-bends are lengthened until they meet it. */
  minBendRadiusUm: number;
  /** Smallest gap and smallest feature width accepted by the checks, um. */
  minGapUm: number;
  minWidthUm: number;
  /** Edge coupler: inverse taper from the waveguide width to this tip width at the facet, um. */
  edgeTipWidthUm: number;
  edgeTaperLengthUm: number;
  /** Bragg grating: period and peak-to-peak sidewall corrugation, um. */
  braggPeriodUm: number;
  braggCorrugationUm: number;
}
export const defaultGdsOptions = (process: ProcessId = "generic"): GdsOptions => (process === "siepic_ebeam"
  // 500 nm strip waveguide of the kit; 70 nm smallest feature and gap from its DRC deck. The 10 um bend radius
  // and the 200 nm ring gap are this tool's choices, and the Bragg values are not a designed filter.
  ? { waveguideWidthUm: 0.5, ringGapUm: 0.2, minBendRadiusUm: 10, minGapUm: 0.07, minWidthUm: 0.07,
      edgeTipWidthUm: 0.2, edgeTaperLengthUm: 100, braggPeriodUm: 0.32, braggCorrugationUm: 0.14 }
  : process === "cornerstone_sin300"
  // width and radius: the kit's C-band strip waveguide; minimum feature and gap: the design guide's table 2.
  // The Bragg values are the coarsest the 250 nm rule allows, not a designed filter.
  ? { waveguideWidthUm: 1.2, ringGapUm: 0.3, minBendRadiusUm: 30, minGapUm: 0.25, minWidthUm: 0.25,
      edgeTipWidthUm: 0.25, edgeTaperLengthUm: 200, braggPeriodUm: 0.5, braggCorrugationUm: 0.5 }
  : { waveguideWidthUm: 1.0, ringGapUm: 0.3, minBendRadiusUm: 100, minGapUm: 0.2, minWidthUm: 0.1,
      edgeTipWidthUm: 0.2, edgeTaperLengthUm: 100, braggPeriodUm: 0.5, braggCorrugationUm: 0.1 });

type Point = [number, number];
export type Shape =
  | { kind: "path"; layer: GdsLayer; width: number; points: Point[] }
  | { kind: "polygon"; layer: GdsLayer; points: Point[] }
  | { kind: "text"; layer: GdsLayer; at: Point; text: string; height: number };

export interface LayoutCheck { name: string; value: number; limit: number; unit: string; ok: boolean; detail?: string; /** The limit is an upper limit. */ max?: boolean }

export interface Layout {
  name: string;
  /** The process the layout is drawn for. */
  process: ProcessId;
  shapes: Shape[];
  /** [xmin, ymin, xmax, ymax] of the die outline, um. */
  bbox: [number, number, number, number];
  lanePitchUm: number;
  /** Area of each component: [xmin, ymin, xmax, ymax], um. */
  footprints: { id: string; label: string; kind: string; bbox: [number, number, number, number] }[];
  /** Waveguide core width used, um. */
  waveguideWidthUm: number;
  /** Optical ports at the die facets. */
  ports: { name: string; lane: number; side: "in" | "out"; at: Point }[];
  /** Rows the circuit is folded into (1: not folded), and the half-circle turns between them. */
  rows: number;
  turns: { lane: number; radiusUm: number }[];
  /** This file's own geometric checks (not a foundry design-rule check). */
  checks: LayoutCheck[];
  /** Things the layout leaves out or only approximates. */
  notes: string[];
}

const HEATER_WIDTH = 2.5, PAD = 100, PAD_OPEN_INSET = 5, VIA = 11, PAD_CLEAR = 12, MIN_PITCH = 127, LABEL = 10;
const WIRE = 0.1, WIRE_PITCH = 0.4, WIRE_LENGTH = 40, PIN = 0.1;
// grating coupler, as the cspdk.sin300 cell grating_coupler_rectangular_nc: trenches on the etch layer in a nitride slab
export const GC = { period: 1.32, periods: 22, fill: 0.5, width: 11, taper: 200 };
export const GC_LENGTH = GC.taper + GC.periods * GC.period + 1;
const GC_DRAWN = GC_LENGTH, GC_STUB = 10;

/** Sine S-bend from (x0, y0) to (x1, y1), excluding the first point. Its smallest radius is 2 L^2 / (pi^2 |dy|), at the two ends. */
function sbend(x0: number, y0: number, x1: number, y1: number, n = 48): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    out.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * (1 - Math.cos(Math.PI * t)) / 2]);
  }
  return out;
}
/** Smallest radius of a sine S-bend of length L and offset dy. */
export const sbendRadius = (L: number, dy: number): number => (dy === 0 ? Number.POSITIVE_INFINITY : (2 * L * L) / (Math.PI * Math.PI * Math.abs(dy)));
/** Shortest sine S-bend with offset dy whose radius is at least R. */
export const sbendLength = (dy: number, R: number): number => Math.PI * Math.sqrt((Math.abs(dy) * R) / 2);
/** Path length of a sine S-bend of length L and offset dy. */
export function sbendArc(L: number, dy: number, n = 400): number {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, slope = (dy * Math.PI * Math.sin(Math.PI * t)) / (2 * L);
    s += Math.sqrt(1 + slope * slope);
  }
  return (s * L) / n;
}
/**
 * Depth of a detour (S-bend out, S-bend back, each at the minimum radius) that is `extra` longer
 * than the straight line under it.
 */
export function detourDepth(extra: number, R: number): number {
  if (!(extra > 0)) return 0;
  const gain = (h: number) => { const L = sbendLength(h, R); return 2 * (sbendArc(L, h) - L); };
  let lo = 0, hi = 1;
  while (gain(hi) < extra && hi < 1e5) hi *= 2;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (gain(mid) < extra) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

export function layoutOf(doc: CircuitDoc, given: GdsOptions | null = null, processId: ProcessId = "generic"): Layout {
  const proc = layoutProcesses[processId], options = given ?? defaultGdsOptions(processId), grating = proc.io === "grating";
  const w = options.waveguideWidthUm, ringGap = options.ringGapUm, R = options.minBendRadiusUm;
  const drawn: Shape[] = [];
  // shapes on a layer the process does not have are dropped
  const shapes = { push: (s: Shape) => { if (proc.layers[s.layer]) drawn.push(s); } };
  const notes: string[] = [];
  const footprints: Layout["footprints"] = [];
  const ports: Layout["ports"] = [];
  const maxRadius = Math.max(0, ...doc.components.filter((c) => c.kind === "ring_sfwm").map((c) => value(c, "radius_um")));
  const pitch = Math.max(proc.minLanePitchUm ?? MIN_PITCH, 2 * maxRadius + 2 * w + ringGap + 10);
  // a process that names its kit's grating cell gets a short stub there instead of a drawn grating
  const cell = proc.gratingCell, GC_LENGTH = cell ? GC_STUB : GC_DRAWN, gcTaper = cell ? 0 : GC.taper;
  const MARGIN = grating ? GC_LENGTH + 20 : options.edgeTaperLengthUm;
  const y = (mode: number) => -mode * pitch;

  // what the checks look at
  let minRadius = Number.POSITIVE_INFINITY, minGap = Number.POSITIVE_INFINITY, maxDetour = 0;
  const seeRadius = (r: number) => { minRadius = Math.min(minRadius, r); };
  const seeGap = (g: number) => { minGap = Math.min(minGap, g); };

  /** Lengthens a path at both ends, so that two paths that meet overlap instead of leaving a wedge a few nm wide. */
  const lapped = (points: Point[]): Point[] => {
    const lap = proc.pathOverlapUm ?? 0, n = points.length;
    if (!lap || n < 2) return points;
    const out = points.map((p) => [...p] as Point);
    const stretch = (end: Point, next: Point) => { const d = Math.hypot(end[0] - next[0], end[1] - next[1]); if (d > 0) { end[0] += ((end[0] - next[0]) / d) * lap; end[1] += ((end[1] - next[1]) / d) * lap; } };
    const first = points.find((p) => p[0] !== points[0][0] || p[1] !== points[0][1]), last = [...points].reverse().find((p) => p[0] !== points[n - 1][0] || p[1] !== points[n - 1][1]);
    if (first) stretch(out[0], first);
    if (last) stretch(out[n - 1], last);
    return out;
  };
  const wg = (points: Point[]) => shapes.push({ kind: "path", layer: "waveguide", width: w, points: lapped(points) });
  const poly = (layer: GdsLayer, points: Point[]) => shapes.push({ kind: "polygon", layer, points });
  const text = (x: number, yy: number, s: string, height = LABEL) => shapes.push({ kind: "text", layer: "label", at: [x, yy], text: s, height });
  /** A contact pad with its passivation opening, and the via stack at (vx, vy) under it. */
  const pads: [number, number][] = [];
  const pad = (x0: number, y0: number, vx: number, vy: number) => {
    pads.push([x0, y0]);
    poly("metal", rect(x0, y0, x0 + PAD, y0 + PAD));
    poly("padopen", rect(x0 + PAD_OPEN_INSET, y0 + PAD_OPEN_INSET, x0 + PAD - PAD_OPEN_INSET, y0 + PAD - PAD_OPEN_INSET));
    for (const layer of ["via1", "m2", "via2"] as const) {
      const half = (layer === "m2" ? VIA : VIA - 4) / 2;
      poly(layer, rect(vx - half, vy - half, vx + half, vy + half));
    }
  };
  /** Heater filament over a waveguide from x0 to x1, with a lead and a pad at each end (pads on the +y side). */
  let minHeater = Number.POSITIVE_INFINITY;
  const heater = (x0: number, x1: number, yy: number) => {
    if (!proc.layers.heater) return; // a passive process: nothing to draw, and no pads to check
    minHeater = Math.min(minHeater, x1 - x0);
    shapes.push({ kind: "path", layer: "heater", width: HEATER_WIDTH, points: [[x0, yy], [x1, yy]] });
    for (const [x, px] of [[x0, x0 - PAD], [x1, x1]] as const) {
      const vx = x === x0 ? x0 - VIA / 2 : x1 + VIA / 2, vy = yy + PAD_CLEAR + VIA / 2;
      // lead on the heater layer, from the filament end to under the pad
      poly("heater", rect(vx - VIA / 2, yy - HEATER_WIDTH / 2, vx + VIA / 2, vy + VIA / 2));
      pad(px, yy + PAD_CLEAR, vx, vy);
    }
  };
  const HEATER_SIDE = proc.layers.heater ? PAD + 10 : 5; // room for a pad on each side of a filament
  const bendFor = (dy: number) => Math.max(sbendLength(dy, R), 10);
  const couplerLength = (lc: number, gap: number) => lc + 2 * bendFor(pitch / 2 - (gap + w) / 2);
  /** Two waveguides brought to `gap` over `lc`, starting at x0. Returns the end x. */
  const coupler = (x0: number, ya: number, yb: number, gap: number, lc: number): number => {
    const ym = (ya + yb) / 2, off = (gap + w) / 2, dy = Math.abs(ya - ym) - off, bend = bendFor(dy), xs = x0 + bend, xe = xs + lc, x1 = xe + bend;
    wg([[x0, ya], ...sbend(x0, ya, xs, ym + off), [xe, ym + off], ...sbend(xe, ym + off, x1, ya)]);
    wg([[x0, yb], ...sbend(x0, yb, xs, ym - off), [xe, ym - off], ...sbend(xe, ym - off, x1, yb)]);
    seeRadius(sbendRadius(bend, dy));
    seeGap(gap);
    return x1;
  };
  /** Waveguide with corrugated side walls from x0 over `len`, in pieces of 20 periods. Returns the end x. */
  const bragg = (x0: number, yy: number, len: number): number => {
    const period = options.braggPeriodUm, a = options.braggCorrugationUm / 2, periods = Math.max(1, Math.round(len / period)), per = 20;
    for (let start = 0; start < periods; start += per) {
      const count = Math.min(per, periods - start), top: Point[] = [], bottom: Point[] = [];
      for (let k = 0; k < count; k++) {
        const xa = x0 + (start + k) * period, xm = xa + period / 2, xb = xa + period;
        top.push([xa, yy + w / 2 + a], [xm, yy + w / 2 + a], [xm, yy + w / 2 - a], [xb, yy + w / 2 - a]);
        bottom.push([xa, yy - w / 2 - a], [xm, yy - w / 2 - a], [xm, yy - w / 2 + a], [xb, yy - w / 2 + a]);
      }
      poly("waveguide", [...top, ...bottom.reverse()]);
    }
    return x0 + periods * period;
  };

  const detourOf = (c: PhotonicComponent) => { const h = detourDepth(value(c, "delta_length_um"), R); return { h, L: bendFor(h) }; };
  const length = (c: PhotonicComponent): number => {
    const v = (k: string) => value(c, k);
    switch (c.kind) {
      case "ring_sfwm": return 2 * v("radius_um") + 60;
      case "directional_coupler": return couplerLength(v("coupling_length_um"), v("gap_um"));
      case "mzi": return couplerLength(v("dc1_length_um"), v("dc1_gap_um")) + couplerLength(v("dc2_length_um"), v("dc2_gap_um")) + 2 * (v("ps_length_um") + 2 * HEATER_SIDE);
      case "phase_shifter": return v("length_um") + 2 * HEATER_SIDE;
      case "waveguide": return 100;
      case "bragg_filter": return Math.max(v("length_um"), 20);
      case "amzi_demux": return 2 * couplerLength(v("dc_length_um"), v("dc_gap_um")) + Math.max(240 + 2 * HEATER_SIDE, 2 * detourOf(c).L + 40);
      case "snspd": return grating ? GC_LENGTH + 40 : 2 * PAD + WIRE_LENGTH + 50;
    }
  };

  /** Grating coupler on the waveguide ending at (x, yy), opening towards `dir` (+1: right, -1: left). */
  let gratings = 0;
  const gratingCoupler = (x: number, yy: number, dir: 1 | -1) => {
    if (cell) { // the kit's cell goes at the end of this stub
      wg([[x, yy], [x + dir * GC_STUB, yy]]);
      text(x + dir * GC_STUB, yy - 3, cell, LABEL * 0.3);
      gratings++;
      return;
    }
    const xg = x + dir * GC.taper, xe = xg + dir * (GC.periods * GC.period + 1), h = GC.width / 2;
    poly("waveguide", [[x, yy - w / 2], [xg, yy - h], [xg, yy + h], [x, yy + w / 2]]);
    poly("waveguide", rect(Math.min(xg, xe), yy - h, Math.max(xg, xe), yy + h));
    for (let k = 0; k < GC.periods; k++) {
      const a = xg + dir * (k + 1 - GC.fill) * GC.period, b = xg + dir * (k + 1) * GC.period;
      poly("etch", rect(Math.min(a, b), yy - h, Math.max(a, b), yy + h));
    }
    gratings++;
  };

  // Slot widths: the longest component in the slot.
  const slots = Math.max(1, ...doc.components.map((c) => c.slot + 1), ...doc.gates.map((g) => g.slot + 1));
  const widths = new Array<number>(slots).fill(60);
  for (const c of doc.components) widths[c.slot] = Math.max(widths[c.slot], length(c));
  const x0s: number[] = [];
  widths.reduce((acc, wd, i) => { x0s[i] = acc; return acc + wd; }, 0);
  const total = x0s[slots - 1] + widths[slots - 1];

  const covered = new Set<string>();
  const used = new Array<boolean>(doc.modes).fill(false);
  const ended = new Array<number>(doc.modes).fill(Number.POSITIVE_INFINITY);

  for (const c of [...doc.components].sort((a, b) => a.slot - b.slot || a.mode - b.mode)) {
    const v = (k: string) => value(c, k);
    const xa = x0s[c.slot], xb = xa + widths[c.slot], ya = y(c.mode), yb = y(c.mode + 1);
    for (const m of lanes(c)) {
      covered.add(`${m}:${c.slot}`);
      if (m < doc.modes) used[m] = true;
    }
    /** Straight waveguide from x to the end of the slot on the given lanes. */
    const tail = (x: number, ys: number[]) => { if (xb - x > 1e-9) for (const yy of ys) wg([[x, yy], [xb, yy]]); };
    text(xa + 4, ya + w + 6, c.label);
    const box: [number, number, number, number] = [xa, y(c.mode + c.span - 1) - pitch / 2, xb, ya + pitch / 2];
    footprints.push({ id: c.id, label: c.label, kind: c.kind, bbox: box });
    poly("devrec", rect(...box));
    switch (c.kind) {
      case "ring_sfwm": {
        const r = v("radius_um"), cxr = (xa + xb) / 2, cyr = ya - (r + w + ringGap), n = 256;
        wg([[xa, ya], [xb, ya]]);
        wg([[xa, yb], [xb, yb]]);
        // closed ring: last point repeats the first
        wg(Array.from({ length: n + 1 }, (_, i) => [cxr + r * Math.cos((2 * Math.PI * i) / n), cyr + r * Math.sin((2 * Math.PI * i) / n)] as Point));
        seeRadius(r);
        seeGap(ringGap);
        break;
      }
      case "directional_coupler":
        tail(coupler(xa, ya, yb, v("gap_um"), v("coupling_length_um")), [ya, yb]);
        break;
      case "mzi": {
        const h = v("ps_length_um"), seg = h + 2 * HEATER_SIDE;
        const x1 = coupler(xa, ya, yb, v("dc1_gap_um"), v("dc1_length_um"));
        wg([[x1, ya], [x1 + seg, ya]]);
        wg([[x1, yb], [x1 + seg, yb]]);
        heater(x1 + HEATER_SIDE, x1 + HEATER_SIDE + h, yb);
        const x2 = coupler(x1 + seg, ya, yb, v("dc2_gap_um"), v("dc2_length_um"));
        wg([[x2, ya], [x2 + seg, ya]]);
        wg([[x2, yb], [x2 + seg, yb]]);
        heater(x2 + HEATER_SIDE, x2 + HEATER_SIDE + h, yb);
        tail(x2 + seg, [ya, yb]);
        break;
      }
      case "phase_shifter":
        wg([[xa, ya], [xb, ya]]);
        heater(xa + HEATER_SIDE, xa + HEATER_SIDE + v("length_um"), ya);
        break;
      case "waveguide":
        for (const m of lanes(c)) wg([[xa, y(m)], [xb, y(m)]]);
        text(xa + 4, ya - w - 6 - LABEL, `routing ${v("length_um")} um (not drawn to length)`, LABEL * 0.7);
        break;
      case "bragg_filter": {
        const len = Math.max(v("length_um"), 20);
        for (const m of lanes(c)) tail(bragg(xa, y(m), len), [y(m)]);
        break;
      }
      case "amzi_demux": {
        const { h, L } = detourOf(c), mid = Math.max(240 + 2 * HEATER_SIDE, 2 * L + 40);
        const x1 = coupler(xa, ya, yb, v("dc_gap_um"), v("dc_length_um"));
        wg([[x1, ya], [x1 + mid, ya]]);
        heater(x1 + HEATER_SIDE, x1 + mid - HEATER_SIDE, ya);
        // lower arm: an S-bend towards the other arm and back, longer than the straight arm by the arm imbalance
        // (the heater pads are on the far side of the upper arm, so the space between the arms is free)
        const xd = x1 + mid / 2 - L;
        if (h > 0) {
          wg([[x1, yb], [xd, yb], ...sbend(xd, yb, xd + L, yb + h), ...sbend(xd + L, yb + h, xd + 2 * L, yb), [x1 + mid, yb]]);
          seeRadius(sbendRadius(L, h));
          maxDetour = Math.max(maxDetour, h);
        } else wg([[x1, yb], [x1 + mid, yb]]);
        tail(coupler(x1 + mid, ya, yb, v("dc_gap_um"), v("dc_length_um")), [ya, yb]);
        break;
      }
      case "snspd": {
        for (const m of lanes(c)) {
          if (m < doc.modes) ended[m] = Math.min(ended[m], c.slot);
          if (grating) {
            // no detector layer in this process: the lane leaves the chip through a grating coupler
            wg([[xa, y(m)], [xa + 20, y(m)]]);
            gratingCoupler(xa + 20, y(m), 1);
            ports.push({ name: `det${m}`, lane: m, side: "out", at: [xa + 20 + GC_LENGTH, y(m)] });
            continue;
          }
          const yy = y(m), xw = xa + PAD + 10, half = WIRE_PITCH / 2;
          // the waveguide ends under the far end of the nanowire
          wg([[xa, yy], [xw + WIRE_LENGTH + 5, yy]]);
          // hairpin nanowire along the waveguide: out on one wire, back on the other
          shapes.push({ kind: "path", layer: "detector", width: WIRE, points: [[xw, yy + half], [xw + WIRE_LENGTH, yy + half], [xw + WIRE_LENGTH, yy - half], [xw, yy - half]] });
          // leads fan out from the two wire ends to pads on opposite sides, offset along x so that neighbouring lanes do not collide
          poly("detector", [[xw, yy + half], [xw + WIRE, yy + half], [xw, yy + PAD_CLEAR + VIA], [xw - VIA, yy + PAD_CLEAR + VIA], [xw - VIA, yy + PAD_CLEAR]]);
          pad(xw - PAD, yy + PAD_CLEAR, xw - VIA / 2, yy + PAD_CLEAR + VIA / 2);
          const xr = xw + WIRE_LENGTH + 20;
          poly("detector", [[xw, yy - half], [xw + WIRE, yy - half], [xr + VIA, yy - PAD_CLEAR], [xr + VIA, yy - PAD_CLEAR - VIA], [xr, yy - PAD_CLEAR - VIA]]);
          pad(xr, yy - PAD_CLEAR - PAD, xr + VIA / 2, yy - PAD_CLEAR - VIA / 2);
        }
        break;
      }
    }
  }

  // Each used lane runs from an edge coupler at the left facet through every free cell, to its detector or to an edge coupler at the right facet.
  const tip = options.edgeTipWidthUm;
  const taper = (xTip: number, xWide: number, yy: number) => poly("waveguide", [[xTip, yy - tip / 2], [xWide, yy - w / 2], [xWide, yy + w / 2], [xTip, yy + tip / 2]]);
  const pin = (name: string, lane: number, side: "in" | "out", xFacet: number) => {
    const yy = y(lane), x0 = side === "in" ? xFacet : xFacet - PIN;
    poly("port", rect(x0, yy - tip / 2, x0 + PIN, yy + tip / 2));
    text(side === "in" ? xFacet + 2 : xFacet - 30, yy + 4, name, LABEL * 0.6);
    ports.push({ name, lane, side, at: [xFacet, yy] });
  };
  for (let m = 0; m < doc.modes; m++) {
    if (!used[m]) continue;
    if (grating) {
      gratingCoupler(0, y(m), -1);
      ports.push({ name: `in${m}`, lane: m, side: "in", at: [-GC_LENGTH, y(m)] });
      text(-GC_LENGTH, y(m) + GC.width, `in${m}`, LABEL * 0.6);
    } else {
      taper(-MARGIN, 0, y(m));
      pin(`in${m}`, m, "in", -MARGIN);
    }
    for (let s = 0; s < slots; s++) {
      if (!covered.has(`${m}:${s}`) && s < ended[m]) wg([[x0s[s], y(m)], [x0s[s] + widths[s], y(m)]]);
    }
    if (ended[m] === Number.POSITIVE_INFINITY && grating) {
      gratingCoupler(total, y(m), 1);
      ports.push({ name: `out${m}`, lane: m, side: "out", at: [total + GC_LENGTH, y(m)] });
      text(total + gcTaper, y(m) + GC.width, `out${m}`, LABEL * 0.6);
    } else if (ended[m] === Number.POSITIVE_INFINITY) {
      taper(total + MARGIN, total, y(m));
      pin(`out${m}`, m, "out", total + MARGIN);
    }
  }
  for (const g of doc.gates) text(x0s[g.slot] + 4, y(g.mode) - w - 6 - LABEL, `gate ${g.kind} (no layout)`, LABEL * 0.7);
  if (doc.gates.length > 0) notes.push(`${doc.gates.length} canvas gate${doc.gates.length > 1 ? "s have" : " has"} no physical layout and appear${doc.gates.length > 1 ? "" : "s"} only as text.`);
  if (doc.components.some((c) => c.kind === "waveguide")) notes.push("Routing waveguides are drawn as straight links, not to their length.");
  if (doc.components.length === 0) notes.push("The circuit has no photonic components; the layout is empty.");

  const top = pitch / 2 + MARGIN, bottom = -(doc.modes - 1) * pitch - pitch / 2 - MARGIN;
  let bbox: [number, number, number, number] = [-MARGIN, bottom, total + MARGIN, top];

  // Folding. A circuit longer than the foundry's design area is cut between slots into rows, and
  // each row is the previous one turned by 180 degrees about a point beside its end, so nothing
  // inside a row changes. The lanes go round the turn on concentric half circles. Turns alternate
  // sides, so over two turns every lane travels the same length; an odd number of rows keeps it so.
  const ROW_GAP = 20, TURN_SEGMENTS = 120, TURN_STUB = 2;
  type Rigid = { s: 1 | -1; ax: number; ay: number };
  const move = (t: Rigid, [px, py]: Point): Point => [t.ax + t.s * px, t.ay + t.s * py];
  const turns: Layout["turns"] = [];
  let rows = 1;
  const fold = (n: number) => {
    if (slots < n) return null;
    // rows of nearly equal length: the smallest cap for which a greedy fill needs at most n rows
    const fill = (cap: number) => { const first = [0]; let acc = 0; widths.forEach((wd, i) => { if (acc + wd > cap + 1e-9 && acc > 0) { first.push(i); acc = 0; } acc += wd; }); return first; };
    let lo = Math.max(...widths), hi = total;
    for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (fill(mid).length <= n) hi = mid; else lo = mid; }
    const first = fill(hi);
    while (first.length < n) {
      // split the longest row that has more than one slot
      const ends = [...first.slice(1), slots];
      const k = first.map((f, i) => ({ i, slots: ends[i] - f, len: x0s[ends[i] - 1] + widths[ends[i] - 1] - x0s[f] })).filter((r) => r.slots > 1).sort((a, b) => b.len - a.len)[0];
      if (!k) return null;
      first.splice(k.i + 1, 0, first[k.i] + Math.ceil(k.slots / 2));
    }
    const cutX = first.slice(1).map((f) => x0s[f]);
    const frames: Rigid[] = [{ s: 1, ax: 0, ay: 0 }];
    const centres = cutX.map((_, k) => (k % 2 === 0 ? bottom - ROW_GAP / 2 : top + ROW_GAP / 2));
    cutX.forEach((X, k) => { const t = frames[k]; frames.push({ s: (t.s === 1 ? -1 : 1), ax: t.ax + t.s * 2 * X, ay: t.ay + t.s * 2 * centres[k] }); });
    const rowOf = (x: number) => { let k = 0; while (k < cutX.length && x >= cutX[k]) k++; return k; };
    const centreX = (pts: Point[]) => (Math.min(...pts.map((q) => q[0])) + Math.max(...pts.map((q) => q[0]))) / 2;
    const out: Shape[] = drawn.map((sh) => {
      if (sh.kind === "text") return { ...sh, at: move(frames[rowOf(sh.at[0])], sh.at) };
      const t = frames[rowOf(centreX(sh.points))];
      return { ...sh, points: sh.points.map((q) => move(t, q)) };
    });
    const made: Layout["turns"] = [];
    cutX.forEach((X, k) => {
      for (let m = 0; m < doc.modes; m++) {
        if (!used[m] || ended[m] < first[k + 1]) continue;
        const c = centres[k], dy = y(m) - c;
        // a short straight stub at each end overlaps the row's waveguide, so the tilted end of the first
        // chord leaves no sliver between the two (the foundry's gap rule flags a 0 nm gap there)
        const arc = Array.from({ length: TURN_SEGMENTS + 1 }, (_, i): Point => {
          const phi = (Math.PI * i) / TURN_SEGMENTS;
          return [X + Math.abs(dy) * Math.sin(phi), c + dy * Math.cos(phi)];
        });
        out.push({ kind: "path", layer: "waveguide", width: w, points: [[X - TURN_STUB, c + dy] as Point, ...arc, [X - TURN_STUB, c - dy] as Point].map((q) => move(frames[k], q)) });
        made.push({ lane: m, radiusUm: Math.abs(dy) });
      }
    });
    const ext: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const sh of out) for (const q of sh.kind === "text" ? [] : sh.points) { ext[0] = Math.min(ext[0], q[0]); ext[1] = Math.min(ext[1], q[1]); ext[2] = Math.max(ext[2], q[0]); ext[3] = Math.max(ext[3], q[1]); }
    // device outlines count too: they reach half a lane pitch beyond the outer lanes
    const boxes = footprints.map((fp) => {
      const t = frames[rowOf((fp.bbox[0] + fp.bbox[2]) / 2)], a = move(t, [fp.bbox[0], fp.bbox[1]]), b = move(t, [fp.bbox[2], fp.bbox[3]]);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] as [number, number, number, number];
    });
    for (const b of boxes) { ext[0] = Math.min(ext[0], b[0]); ext[1] = Math.min(ext[1], b[1]); ext[2] = Math.max(ext[2], b[2]); ext[3] = Math.max(ext[3], b[3]); }
    const pad = 20;
    return { out, made, frames, rowOf, boxes, ext: [ext[0] - pad, ext[1] - pad, ext[2] + pad, ext[3] + pad] as [number, number, number, number] };
  };
  if (proc.designAreaUm && total + 2 * MARGIN > proc.designAreaUm[0]) {
    for (const n of [3, 5, 7, 9]) {
      const f = fold(n);
      if (!f || f.ext[2] - f.ext[0] > proc.designAreaUm[0] || f.ext[3] - f.ext[1] > proc.designAreaUm[1]) continue;
      drawn.length = 0;
      drawn.push(...f.out);
      footprints.forEach((fp, i) => { fp.bbox = f.boxes[i]; });
      for (const port of ports) port.at = move(f.frames[f.rowOf(port.at[0])], port.at);
      turns.push(...f.made);
      for (const t of f.made) seeRadius(t.radiusUm);
      rows = n;
      bbox = f.ext;
      notes.push(`Folded into ${n} rows to fit the design area. The lanes turn on concentric half circles; the turns alternate sides, so every lane that goes through all of them has the same length.`);
      break;
    }
  }
  // The outline is the foundry's design area when the process has one and the layout fits it (layout in the top-left corner).
  const wide = bbox[2] - bbox[0], high = bbox[3] - bbox[1], area = proc.designAreaUm;
  const fits = area !== undefined && wide <= area[0] && high <= area[1];
  if (area && fits) poly("floorplan", rect(bbox[0], bbox[3] - area[1], bbox[0] + area[0], bbox[3]));
  else poly("floorplan", rect(bbox[0], bbox[1], bbox[2], bbox[3]));
  text(bbox[0] + 10, bbox[3] - 10 - 2 * LABEL, cell
    ? `${doc.name} | SchroSIM layout draft | SiEPIC EBeam layers | Si ${w} um | not the kit's verification`
    : grating
    ? `${doc.name} | SchroSIM layout draft | CORNERSTONE SiN 300 nm layers | NITRIDE ${w} um | no foundry DRC`
    : `${doc.name} | SchroSIM layout draft | gdsfactory generic layers | WGN ${w} um | no foundry DRC`, 2 * LABEL);
  if (cell) {
    notes.push(`No grating is drawn: each lane ends in a ${GC_STUB} µm stub labelled ${cell}. That cell of the SiEPIC EBeam kit must be placed there (the organisers replace it with their own grating), the couplers of one measurement must sit in a column at 127 µm pitch, and one of them needs an opt_in label. This tool does not do that yet.`);
    if (doc.components.some((c) => ["mzi", "phase_shifter", "amzi_demux"].includes(c.kind))) notes.push("This run is passive: it has no heater or metal layer, so no heater is drawn and every phase is fixed by the drawn lengths.");
    if (doc.components.some((c) => c.kind === "snspd")) notes.push("No detector layer: each detector lane ends at a grating position, and the detector is off the chip.");
    if (doc.components.some((c) => c.kind === "bragg_filter")) notes.push("The Bragg corrugation is a placeholder, not a designed filter.");
    notes.push("The file must be named openEBL_<your user name>.gds (or EBeam_<user name> for the edX course), with one top cell. The kit's own functional verification (pins, device recognition) is not reproduced here.");
  } else if (grating) {
    if (doc.components.some((c) => c.kind === "snspd")) notes.push("This process has no detector layer: each detector lane ends at a grating coupler, and the detector is off the chip.");
    if (doc.components.some((c) => c.kind === "bragg_filter")) notes.push("The Bragg corrugation is the coarsest the 250 nm rule allows, not a designed filter.");
    notes.push("Labels are GDS text elements and will not print. Before submission the top cell must be named Cell_<your institution>.");
  }

  const checks: LayoutCheck[] = [];
  const atLeast = (name: string, v: number, limit: number, unit: string, detail?: string) => {
    if (Number.isFinite(v)) checks.push({ name, value: v, limit, unit, ok: v >= limit - 1e-9, detail });
  };
  atLeast("Smallest bend radius", minRadius, R, "um", "rings, coupler S-bends and the AMZI detour");
  atLeast("Smallest gap", minGap, options.minGapUm, "um", "couplers and ring to bus");
  if (grating) {
    const hasBragg = doc.components.some((c) => c.kind === "bragg_filter");
    const features = [w, ...(proc.layers.heater ? [HEATER_WIDTH] : []), ...(gratings > 0 && !cell ? [GC.period * GC.fill, GC.period * (1 - GC.fill)] : []),
      ...(hasBragg ? [w - options.braggCorrugationUm, options.braggCorrugationUm / 2, options.braggPeriodUm / 2] : [])];
    atLeast("Smallest feature width", Math.min(...features), options.minWidthUm, "um", "waveguide, heater, grating trenches and ridges, Bragg teeth");
  } else atLeast("Smallest feature width", Math.min(w - options.braggCorrugationUm, tip, WIRE), options.minWidthUm, "um", "waveguide, taper tip and nanowire");
  if (proc.layers.metal) atLeast("Pad to the neighbouring waveguide", pitch - PAD_CLEAR - PAD, 10, "um", "top-metal pads sit beside their own lane");
  if (maxDetour > 0) atLeast("AMZI detour to the other arm", pitch - maxDetour, 10, "um", "the detour bends into the space between the two arms");
  let overlaps = 0;
  for (let i = 0; i < pads.length; i++) for (let j = i + 1; j < pads.length; j++) {
    if (Math.abs(pads[i][0] - pads[j][0]) < PAD - 1e-9 && Math.abs(pads[i][1] - pads[j][1]) < PAD - 1e-9) overlaps++;
  }
  if (pads.length > 0) checks.push({ name: "Pads that overlap", value: overlaps, limit: 0, unit: "", ok: overlaps === 0, detail: `${pads.length} pads` });
  if (proc.padGapUm > 0 && pads.length > 1) {
    let gap = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pads.length; i++) for (let j = i + 1; j < pads.length; j++) {
      const dx = Math.max(0, Math.abs(pads[i][0] - pads[j][0]) - PAD), dy = Math.max(0, Math.abs(pads[i][1] - pads[j][1]) - PAD);
      gap = Math.min(gap, Math.hypot(dx, dy));
    }
    atLeast("Smallest gap between pads", gap, proc.padGapUm, "um", "contact pads of different heaters and of the two ends of one heater");
  }
  // the two leads of one heater face each other across its length (the foundry's heater gap rule)
  if (proc.padGapUm > 0) atLeast("Smallest gap between heater leads", minHeater, proc.padGapUm, "um", "the shortest heater filament");
  if (area) {
    const long = Math.max(wide, high) / 1000, short = Math.min(wide, high) / 1000;
    checks.push({ name: "Layout long side", value: long, limit: area[0] / 1000, unit: "mm", ok: long <= area[0] / 1000, max: true, detail: "the foundry's design area" });
    checks.push({ name: "Layout short side", value: short, limit: area[1] / 1000, unit: "mm", ok: short <= area[1] / 1000, max: true, detail: "the foundry's design area" });
  }
  for (const c of checks) if (!c.ok && c.unit === "")  notes.push(`Check failed: ${overlaps} pair${overlaps > 1 ? "s" : ""} of contact pads overlap.`);
  for (const c of checks) if (!c.ok && c.unit !== "") notes.push(`Check failed: ${c.name.toLowerCase()} is ${c.value.toFixed(3)} ${c.unit}, ${c.max ? "above" : "below"} ${c.limit} ${c.unit}.`);
  return { name: doc.name, process: processId, rows, turns, shapes: drawn, bbox, lanePitchUm: pitch, footprints, waveguideWidthUm: w, ports, checks, notes };
}

// ---------------------------------------------------------------- GDSII stream writer

const DBU_PER_UM = 1000; // 1 nm database unit

/** GDSII 8-byte real: sign bit, 7-bit excess-64 base-16 exponent, 56-bit mantissa. */
export function gdsReal(value: number): Uint8Array {
  const out = new Uint8Array(8);
  if (value === 0) return out;
  let v = Math.abs(value), exp = 64;
  while (v >= 1) { v /= 16; exp++; }
  while (v < 1 / 16) { v *= 16; exp--; }
  out[0] = (value < 0 ? 0x80 : 0) | exp;
  for (let i = 1; i < 8; i++) {
    v *= 256;
    const byte = Math.floor(v);
    out[i] = byte;
    v -= byte;
  }
  return out;
}

class Stream {
  private chunks: Uint8Array[] = [];
  record(type: number, dataType: number, data: Uint8Array = new Uint8Array(0)) {
    const rec = new Uint8Array(4 + data.length);
    new DataView(rec.buffer).setUint16(0, rec.length);
    rec[2] = type; rec[3] = dataType;
    rec.set(data, 4);
    this.chunks.push(rec);
  }
  int16(type: number, values: number[]) {
    const data = new Uint8Array(2 * values.length), view = new DataView(data.buffer);
    values.forEach((v, i) => view.setInt16(2 * i, v));
    this.record(type, 2, data);
  }
  /** A 16-bit flag word (GDSII data type 1, "bit array"): PRESENTATION and STRANS. KLayout rejects them as integers. */
  bits(type: number, value: number) {
    const data = new Uint8Array(2);
    new DataView(data.buffer).setUint16(0, value);
    this.record(type, 1, data);
  }
  int32(type: number, values: number[]) {
    const data = new Uint8Array(4 * values.length), view = new DataView(data.buffer);
    values.forEach((v, i) => view.setInt32(4 * i, v));
    this.record(type, 3, data);
  }
  real(type: number, values: number[]) {
    const data = new Uint8Array(8 * values.length);
    values.forEach((v, i) => data.set(gdsReal(v), 8 * i));
    this.record(type, 5, data);
  }
  ascii(type: number, s: string) {
    const clean = s.replace(/[^\x20-\x7e]/g, "?");
    const data = new Uint8Array(clean.length + (clean.length % 2));
    for (let i = 0; i < clean.length; i++) data[i] = clean.charCodeAt(i);
    this.record(type, 6, data);
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.chunks.reduce((a, c) => a + c.length, 0));
    let at = 0;
    for (const c of this.chunks) { out.set(c, at); at += c.length; }
    return out;
  }
}

const R = {
  HEADER: 0x00, BGNLIB: 0x01, LIBNAME: 0x02, UNITS: 0x03, ENDLIB: 0x04, BGNSTR: 0x05, STRNAME: 0x06, ENDSTR: 0x07,
  BOUNDARY: 0x08, PATH: 0x09, TEXT: 0x0c, LAYER: 0x0d, DATATYPE: 0x0e, WIDTH: 0x0f, XY: 0x10, ENDEL: 0x11,
  TEXTTYPE: 0x16, PRESENTATION: 0x17, STRING: 0x19, STRANS: 0x1a, MAG: 0x1b, PATHTYPE: 0x21,
};

const dbu = (um: number) => Math.round(um * DBU_PER_UM);
const xy = (points: Point[]) => points.flatMap(([x, yy]) => [dbu(x), dbu(yy)]);

/** Structure name: GDSII allows letters, digits, underscore, ? and $ (up to 32 characters). */
export const gdsName = (s: string) => (s.replace(/[^A-Za-z0-9_?$]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "TOP").toUpperCase();

/** The layout as a GDSII stream (one structure, user unit 1 um, database unit 1 nm). */
export function writeGDS(layout: Layout, date = new Date()): Uint8Array {
  const s = new Stream();
  const stamp = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()];
  s.int16(R.HEADER, [600]);
  s.int16(R.BGNLIB, [...stamp, ...stamp]);
  s.ascii(R.LIBNAME, "SCHROSIM");
  s.real(R.UNITS, [1 / DBU_PER_UM, 1e-6 / DBU_PER_UM]);
  s.int16(R.BGNSTR, [...stamp, ...stamp]);
  s.ascii(R.STRNAME, gdsName(layout.name));
  for (const shape of layout.shapes) {
    const l = layoutProcesses[layout.process].layers[shape.layer];
    if (!l) continue;
    if (shape.kind === "path") {
      s.record(R.PATH, 0);
      s.int16(R.LAYER, [l.layer]);
      s.int16(R.DATATYPE, [l.datatype]);
      s.int16(R.PATHTYPE, [0]);
      s.int32(R.WIDTH, [dbu(shape.width)]);
      s.int32(R.XY, xy(shape.points));
    } else if (shape.kind === "polygon") {
      s.record(R.BOUNDARY, 0);
      s.int16(R.LAYER, [l.layer]);
      s.int16(R.DATATYPE, [l.datatype]);
      s.int32(R.XY, xy([...shape.points, shape.points[0]]));
    } else {
      s.record(R.TEXT, 0);
      s.int16(R.LAYER, [l.layer]);
      s.int16(R.TEXTTYPE, [l.datatype]);
      s.bits(R.PRESENTATION, 0);
      s.bits(R.STRANS, 0);
      s.real(R.MAG, [shape.height]);
      s.int32(R.XY, xy([shape.at]));
      s.ascii(R.STRING, shape.text);
    }
    s.record(R.ENDEL, 0);
  }
  s.record(R.ENDSTR, 0);
  s.record(R.ENDLIB, 0);
  return s.bytes();
}

/** Counts and extents per layer, for the export report and for checks against an independent reader. */
export function layoutSummary(layout: Layout): Record<string, { layer: number; datatype: number; paths: number; polygons: number; texts: number; pathLengthUm: number }> {
  const out: ReturnType<typeof layoutSummary> = {};
  for (const shape of layout.shapes) {
    const l = layoutProcesses[layout.process].layers[shape.layer];
    if (!l) continue;
    const row = (out[l.name] ??= { layer: l.layer, datatype: l.datatype, paths: 0, polygons: 0, texts: 0, pathLengthUm: 0 });
    if (shape.kind === "path") {
      row.paths++;
      for (let i = 1; i < shape.points.length; i++) row.pathLengthUm += Math.hypot(shape.points[i][0] - shape.points[i - 1][0], shape.points[i][1] - shape.points[i - 1][1]);
    } else if (shape.kind === "polygon") row.polygons++;
    else row.texts++;
  }
  return out;
}
