// GDSII export: a layout draft of the photonic components, written as a GDSII stream file.
//
// What is to scale: ring radius, coupler gap and coupling length, heater length, Bragg grating
// length, the AMZI arm imbalance, and the waveguide width. What is not: routing. Waveguide and arm
// lengths that are only loss in the simulation are drawn as straight connections (the value is kept
// in a text label), bends are generic S-bends, and nothing is checked against a foundry's design
// rules. It is a starting point for layout, not a tape-out file.
//
// Coordinates are micrometres, x along the slots and y downwards in lane order (lane 0 on top).

import type { CircuitDoc } from "./circuit";
import { type PhotonicComponent, lanes, value } from "./photonic";

/** Layer map (layer, datatype). */
export const gdsLayers = {
  waveguide: { layer: 1, datatype: 0, name: "WG", purpose: "waveguide core" },
  grating: { layer: 2, datatype: 0, name: "GRATING", purpose: "Bragg grating region" },
  heater: { layer: 11, datatype: 0, name: "HEATER", purpose: "heater filament" },
  metal: { layer: 12, datatype: 0, name: "METAL", purpose: "heater contact pads" },
  detector: { layer: 20, datatype: 0, name: "SNSPD", purpose: "nanowire detector" },
  label: { layer: 66, datatype: 0, name: "LABEL", purpose: "component labels (text)" },
  floorplan: { layer: 99, datatype: 0, name: "FLOORPLAN", purpose: "die outline" },
} as const;
export type GdsLayer = keyof typeof gdsLayers;

export interface GdsOptions {
  /** Waveguide core width, um. */
  waveguideWidthUm: number;
  /** Gap between a ring and its bus waveguide, um. */
  ringGapUm: number;
}
export const defaultGdsOptions = (): GdsOptions => ({ waveguideWidthUm: 1.0, ringGapUm: 0.3 });

type Point = [number, number];
export type Shape =
  | { kind: "path"; layer: GdsLayer; width: number; points: Point[] }
  | { kind: "polygon"; layer: GdsLayer; points: Point[] }
  | { kind: "text"; layer: GdsLayer; at: Point; text: string; height: number };

export interface Layout {
  name: string;
  shapes: Shape[];
  /** [xmin, ymin, xmax, ymax] of the die outline, um. */
  bbox: [number, number, number, number];
  lanePitchUm: number;
  /** Area of each component: [xmin, ymin, xmax, ymax], um. */
  footprints: { id: string; label: string; kind: string; bbox: [number, number, number, number] }[];
  /** Waveguide core width used, um. */
  waveguideWidthUm: number;
  /** Things the layout leaves out or only approximates. */
  notes: string[];
}

const HEATER_WIDTH = 3, PAD = 80, MIN_PITCH = 127, MARGIN = 100, LABEL = 10;

/** Cosine S-bend from (x0, y0) to (x1, y1), excluding the first point. */
function sbend(x0: number, y0: number, x1: number, y1: number, n = 24): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    out.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * (1 - Math.cos(Math.PI * t)) / 2]);
  }
  return out;
}

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

export function layoutOf(doc: CircuitDoc, options: GdsOptions = defaultGdsOptions()): Layout {
  const w = options.waveguideWidthUm, ringGap = options.ringGapUm;
  const shapes: Shape[] = [];
  const notes: string[] = [];
  const footprints: Layout["footprints"] = [];
  const maxRadius = Math.max(0, ...doc.components.filter((c) => c.kind === "ring_sfwm").map((c) => value(c, "radius_um")));
  const pitch = Math.max(MIN_PITCH, 2 * maxRadius + 2 * w + ringGap + 10);
  const bend = pitch; // S-bend length: a gentle slope for half a lane pitch of offset
  const y = (mode: number) => -mode * pitch;

  const wg = (points: Point[]) => shapes.push({ kind: "path", layer: "waveguide", width: w, points });
  const text = (x: number, yy: number, s: string, height = LABEL) => shapes.push({ kind: "text", layer: "label", at: [x, yy], text: s, height });
  const heater = (x0: number, x1: number, yy: number) => {
    shapes.push({ kind: "path", layer: "heater", width: HEATER_WIDTH, points: [[x0, yy], [x1, yy]] });
    // pads above the waveguide, joined to the filament ends
    for (const x of [x0, x1]) {
      const px = x === x0 ? x0 - PAD / 2 : x1 + PAD / 2;
      shapes.push({ kind: "polygon", layer: "metal", points: rect(px - PAD / 2, yy + 20, px + PAD / 2, yy + 20 + PAD) });
      shapes.push({ kind: "path", layer: "metal", width: 6, points: [[x, yy], [x, yy + 20]] });
    }
  };
  const couplerLength = (lc: number) => lc + 2 * bend;
  /** Two waveguides brought to `gap` over `lc`, between x0 and x0 + couplerLength(lc). Returns the end x. */
  const coupler = (x0: number, ya: number, yb: number, gap: number, lc: number): number => {
    const ym = (ya + yb) / 2, off = (gap + w) / 2, xs = x0 + bend, xe = xs + lc, x1 = xe + bend;
    wg([[x0, ya], ...sbend(x0, ya, xs, ym + off), [xe, ym + off], ...sbend(xe, ym + off, x1, ya)]);
    wg([[x0, yb], ...sbend(x0, yb, xs, ym - off), [xe, ym - off], ...sbend(xe, ym - off, x1, yb)]);
    return x1;
  };

  const length = (c: PhotonicComponent): number => {
    const v = (k: string) => value(c, k);
    switch (c.kind) {
      case "ring_sfwm": return 2 * v("radius_um") + 60;
      case "directional_coupler": return couplerLength(v("coupling_length_um"));
      case "mzi": return couplerLength(v("dc1_length_um")) + couplerLength(v("dc2_length_um")) + 2 * (v("ps_length_um") + 2 * PAD + 20);
      case "phase_shifter": return v("length_um") + 2 * PAD + 20;
      case "waveguide": return 100;
      case "bragg_filter": return Math.max(v("length_um"), 20);
      case "amzi_demux": return 2 * couplerLength(v("dc_length_um")) + 240 + 2 * PAD;
      case "snspd": return 60;
    }
  };

  // Slot widths: the longest component in the slot.
  const slots = Math.max(1, ...doc.components.map((c) => c.slot + 1), ...doc.gates.map((g) => g.slot + 1));
  const widths = new Array<number>(slots).fill(60);
  for (const c of doc.components) widths[c.slot] = Math.max(widths[c.slot], length(c));
  const x0s: number[] = [];
  widths.reduce((acc, wd, i) => { x0s[i] = acc; return acc + wd; }, 0);
  const total = x0s[slots - 1] + widths[slots - 1];

  const covered = new Set<string>();
  const lastSlot = new Array<number>(doc.modes).fill(-1);
  const ended = new Array<number>(doc.modes).fill(Number.POSITIVE_INFINITY);

  for (const c of [...doc.components].sort((a, b) => a.slot - b.slot || a.mode - b.mode)) {
    const v = (k: string) => value(c, k);
    const xa = x0s[c.slot], xb = xa + widths[c.slot], ya = y(c.mode), yb = y(c.mode + 1);
    for (const m of lanes(c)) {
      covered.add(`${m}:${c.slot}`);
      lastSlot[m] = Math.max(lastSlot[m], c.slot);
    }
    /** Straight waveguide from x to the end of the slot on the given lanes. */
    const tail = (x: number, ys: number[]) => { if (xb - x > 1e-9) for (const yy of ys) wg([[x, yy], [xb, yy]]); };
    text(xa + 4, ya + w + 6, c.label);
    footprints.push({ id: c.id, label: c.label, kind: c.kind, bbox: [xa, y(c.mode + c.span - 1) - pitch / 2, xb, ya + pitch / 2] });
    switch (c.kind) {
      case "ring_sfwm": {
        const r = v("radius_um"), cxr = (xa + xb) / 2, cyr = ya - (r + w + ringGap), n = 128;
        wg([[xa, ya], [xb, ya]]);
        wg([[xa, yb], [xb, yb]]);
        // closed ring: last point repeats the first
        wg(Array.from({ length: n + 1 }, (_, i) => [cxr + r * Math.cos((2 * Math.PI * i) / n), cyr + r * Math.sin((2 * Math.PI * i) / n)] as Point));
        break;
      }
      case "directional_coupler":
        tail(coupler(xa, ya, yb, v("gap_um"), v("coupling_length_um")), [ya, yb]);
        break;
      case "mzi": {
        const h = v("ps_length_um"), seg = h + 2 * PAD + 20;
        const x1 = coupler(xa, ya, yb, v("dc1_gap_um"), v("dc1_length_um"));
        wg([[x1, ya], [x1 + seg, ya]]);
        wg([[x1, yb], [x1 + seg, yb]]);
        heater(x1 + PAD + 10, x1 + PAD + 10 + h, yb);
        const x2 = coupler(x1 + seg, ya, yb, v("dc2_gap_um"), v("dc2_length_um"));
        wg([[x2, ya], [x2 + seg, ya]]);
        wg([[x2, yb], [x2 + seg, yb]]);
        heater(x2 + PAD + 10, x2 + PAD + 10 + h, yb);
        tail(x2 + seg, [ya, yb]);
        break;
      }
      case "phase_shifter":
        wg([[xa, ya], [xb, ya]]);
        heater(xa + PAD + 10, xa + PAD + 10 + v("length_um"), ya);
        break;
      case "waveguide":
        for (const m of lanes(c)) wg([[xa, y(m)], [xb, y(m)]]);
        text(xa + 4, ya - w - 6 - LABEL, `routing ${v("length_um")} um (not drawn to length)`, LABEL * 0.7);
        break;
      case "bragg_filter": {
        const ms = lanes(c), len = Math.max(v("length_um"), 20);
        for (const m of ms) {
          wg([[xa, y(m)], [xb, y(m)]]);
          shapes.push({ kind: "polygon", layer: "grating", points: rect(xa, y(m) - 2 * w, xa + len, y(m) + 2 * w) });
        }
        break;
      }
      case "amzi_demux": {
        const dl = v("delta_length_um"), mid = 240 + 2 * PAD;
        const x1 = coupler(xa, ya, yb, v("dc_gap_um"), v("dc_length_um"));
        wg([[x1, ya], [x1 + mid, ya]]);
        heater(x1 + PAD + 10, x1 + mid - PAD - 10, ya);
        // lower arm: a detour of depth dl / 2 makes it longer by dl
        const xd = x1 + mid / 2 - 30;
        wg([[x1, yb], [xd, yb], [xd, yb - dl / 2], [xd + 60, yb - dl / 2], [xd + 60, yb], [x1 + mid, yb]]);
        tail(coupler(x1 + mid, ya, yb, v("dc_gap_um"), v("dc_length_um")), [ya, yb]);
        break;
      }
      case "snspd": {
        for (const m of lanes(c)) {
          const yy = y(m);
          wg([[xa, yy], [xa + 20, yy]]);
          // hairpin meander over the end of the waveguide
          const pts: Point[] = [];
          for (let i = 0; i < 6; i++) pts.push([xa + 20 + i * 4, yy + (i % 2 === 0 ? -8 : 8)], [xa + 24 + i * 4, yy + (i % 2 === 0 ? -8 : 8)]);
          shapes.push({ kind: "path", layer: "detector", width: 0.2, points: pts });
          shapes.push({ kind: "polygon", layer: "detector", points: rect(xa + 18, yy - 12, xa + 46, yy - 10) });
          shapes.push({ kind: "polygon", layer: "detector", points: rect(xa + 18, yy + 10, xa + 46, yy + 12) });
          ended[m] = Math.min(ended[m], c.slot);
        }
        break;
      }
    }
  }

  // Straight waveguides through the empty cells of each lane, up to its last component.
  for (let m = 0; m < doc.modes; m++) {
    for (let s = 0; s <= lastSlot[m]; s++) {
      if (!covered.has(`${m}:${s}`) && s < ended[m]) wg([[x0s[s], y(m)], [x0s[s] + widths[s], y(m)]]);
    }
  }
  for (const g of doc.gates) text(x0s[g.slot] + 4, y(g.mode) - w - 6 - LABEL, `gate ${g.kind} (no layout)`, LABEL * 0.7);
  if (doc.gates.length > 0) notes.push(`${doc.gates.length} canvas gate${doc.gates.length > 1 ? "s have" : " has"} no physical layout and appear${doc.gates.length > 1 ? "" : "s"} only as text.`);
  if (doc.components.some((c) => c.kind === "waveguide")) notes.push("Routing waveguides are drawn as straight links, not to their length.");
  if (doc.components.length === 0) notes.push("The circuit has no photonic components; the layout is empty.");

  const top = pitch / 2 + MARGIN, bottom = -(doc.modes - 1) * pitch - pitch / 2 - MARGIN;
  const bbox: [number, number, number, number] = [-MARGIN, bottom, total + MARGIN, top];
  shapes.push({ kind: "polygon", layer: "floorplan", points: rect(bbox[0], bbox[1], bbox[2], bbox[3]) });
  text(bbox[0] + 10, bbox[3] - 10 - 2 * LABEL, `${doc.name} | SchroSIM layout draft | WG ${w} um | not DRC checked`, 2 * LABEL);
  return { name: doc.name, shapes, bbox, lanePitchUm: pitch, footprints, waveguideWidthUm: w, notes };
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
    const l = gdsLayers[shape.layer];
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
      s.int16(R.PRESENTATION, [0]);
      s.int16(R.STRANS, [0]);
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
    const l = gdsLayers[shape.layer];
    const row = (out[l.name] ??= { layer: l.layer, datatype: l.datatype, paths: 0, polygons: 0, texts: 0, pathLengthUm: 0 });
    if (shape.kind === "path") {
      row.paths++;
      for (let i = 1; i < shape.points.length; i++) row.pathLengthUm += Math.hypot(shape.points[i][0] - shape.points[i - 1][0], shape.points[i][1] - shape.points[i - 1][1]);
    } else if (shape.kind === "polygon") row.polygons++;
    else row.texts++;
  }
  return out;
}
