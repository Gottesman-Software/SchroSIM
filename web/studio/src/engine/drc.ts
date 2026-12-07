// Foundry pre-DRC rules, checked here in the browser on the shapes that the GDS export writes.
//
// The rule set is that of the CORNERSTONE silicon nitride pre-DRC (its KLayout macro, version 2.1,
// and table 2 of the design guidelines for SiN 300 nm MPW #11), one for one: smallest width and
// smallest gap per layer, the 350 nm rule for long thin features, the 1 nm grid and the design area.
// The same rules written with KLayout's own engine are in scripts/check-drc-cornerstone.py; the
// tests compare this file with what that script recorded, rule by rule, on layouts that pass and on
// a layout made to break every rule.
//
// How it works, per layer:
//   1. every shape becomes a polygon in whole nanometres (a path becomes its outline, as KLayout
//      draws a GDSII path);
//   2. the outline of the union of all polygons is found: every edge is cut where another edge
//      meets it, and a piece is kept when the area on its outer side is not covered by any shape;
//   3. pieces that continue each other in a straight line are joined;
//   4. width: two outline edges that face each other across the shape, closer than the limit;
//      gap: the same across empty space. As in the foundry's macro, only edges within 1 degree of
//      parallel are compared and the distance is the shortest one between the two edges.
//
// This is a pre-check. The foundry runs its full DRC on every submitted design.

import { type GdsLayer, type Layout, type ProcessId, layoutProcesses } from "./gds";

type Point = [number, number];
const NM = 1000; // database units per um, as in the GDS writer
const ANGLE_LIMIT_COS = Math.cos(Math.PI / 180);

export interface DrcRule {
  /** The rule's name, as in scripts/check-drc-cornerstone.py. */
  name: string;
  /** Number of violations. */
  count: number;
  /** Where the violations are, um (the first of them). */
  where: Point[];
}
export interface DrcReport {
  process: ProcessId;
  /** Where the rules come from. */
  source: string;
  rules: DrcRule[];
  /** Total number of violations. */
  violations: number;
  /**
   * Path corners sharper than 90 degrees on the checked layers. The rules are still applied there, but the
   * outline of such a corner was not part of the comparison with KLayout, so these places deserve a look.
   */
  sharpCorners: { count: number; where: Point[] };
  elapsedMs: number;
}

/** An edge of an outline: from (ax, ay) to (bx, by), in nm, with the inside of the shape on its left. */
interface Edges {
  ax: Float64Array; ay: Float64Array; bx: Float64Array; by: Float64Array; n: number;
  /** For the edges of polygons: the edge that follows in the same polygon. */
  next?: Int32Array;
  /** For an outline: whether a point (nm) is inside a shape. */
  covered?: (x: number, y: number) => boolean;
}

const signedArea = (p: Point[]) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return a / 2;
};

/**
 * Outline of a path of the given width (nm), as KLayout draws a GDSII path with flush ends: the two
 * sides meet in a point at each corner, except on the outside of a corner sharper than 90 degrees,
 * which is cut off square half a width beyond the corner. Points are in whole nm.
 */
function pathOutline(points: Point[], width: number): Point[] {
  const pts: Point[] = [];
  for (const p of points) if (!pts.length || pts[pts.length - 1][0] !== p[0] || pts[pts.length - 1][1] !== p[1]) pts.push(p);
  if (pts.length < 2) return [];
  const h = width / 2, left: Point[] = [], right: Point[] = [], round = (x: number, y: number): Point => [Math.round(x), Math.round(y)];
  const dir = (i: number): Point => { const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dy); return [dx / l, dy / l]; };
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i], u = dir(Math.max(0, i - 1)), v = dir(Math.min(pts.length - 2, i)), dot = u[0] * v[0] + u[1] * v[1], turn = u[0] * v[1] - u[1] * v[0];
    // where the two offset lines of a side meet: along the mean normal
    const k = h / Math.max(1e-6, 1 + dot), nx = -(u[1] + v[1]) * k, ny = (u[0] + v[0]) * k;
    for (const [side, list] of [[1, left], [-1, right]] as const) {
      if (dot < 0 && turn * side < 0) {
        // the outside of a sharp corner
        list.push(round(x - side * u[1] * h + u[0] * h, y + side * u[0] * h + u[1] * h), round(x - side * v[1] * h - v[0] * h, y + side * v[0] * h - v[1] * h));
      } else list.push(round(x + side * nx, y + side * ny));
    }
  }
  return [...right, ...left.reverse()];
}

/** The layout's shapes on one layer as polygons in nm, anticlockwise. */
function polygonsOf(layout: Layout, layer: GdsLayer): Point[][] {
  const out: Point[][] = [], nm = (v: number) => Math.round(v * NM);
  for (const s of layout.shapes) {
    if (s.layer !== layer || s.kind === "text") continue;
    const snapped = s.points.map(([x, y]) => [nm(x), nm(y)] as Point);
    let poly = s.kind === "path" ? pathOutline(snapped, nm(s.width)) : snapped;
    poly = poly.filter((p, i) => { const q = poly[(i + poly.length - 1) % poly.length]; return p[0] !== q[0] || p[1] !== q[1]; });
    if (poly.length < 3) continue;
    const a = signedArea(poly);
    if (a === 0) continue;
    out.push(a < 0 ? poly.reverse() : poly);
  }
  return out;
}

function edgesOf(polys: Point[][]): Edges {
  const n = polys.reduce((a, p) => a + p.length, 0), e: Edges = { ax: new Float64Array(n), ay: new Float64Array(n), bx: new Float64Array(n), by: new Float64Array(n), n };
  const next = (e.next = new Int32Array(n));
  let k = 0;
  for (const p of polys) for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    e.ax[k] = p[i][0]; e.ay[k] = p[i][1]; e.bx[k] = q[0]; e.by[k] = q[1];
    next[k] = i + 1 < p.length ? k + 1 : k + 1 - p.length;
    k++;
  }
  return e;
}

/** Cells of a square grid that a segment passes through or next to; used to find edges that are near each other. */
class Grid {
  private cells = new Map<number, number[]>();
  constructor(private cell: number) {}
  private key(i: number, j: number) { return (i + 0x8000) * 0x10000 + (j + 0x8000); }
  /** Calls `f` for every cell within `reach` cells of the segment. */
  private walk(ax: number, ay: number, bx: number, by: number, reach: number, f: (key: number) => void) {
    const c = this.cell, steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / (c / 2)));
    let li = NaN, lj = NaN;
    for (let s = 0; s <= steps; s++) {
      const i = Math.floor((ax + ((bx - ax) * s) / steps) / c), j = Math.floor((ay + ((by - ay) * s) / steps) / c);
      if (i === li && j === lj) continue;
      li = i; lj = j;
      for (let di = -reach; di <= reach; di++) for (let dj = -reach; dj <= reach; dj++) f(this.key(i + di, j + dj));
    }
  }
  add(id: number, ax: number, ay: number, bx: number, by: number) {
    this.walk(ax, ay, bx, by, 0, (k) => { const list = this.cells.get(k); if (list) { if (list[list.length - 1] !== id) list.push(id); } else this.cells.set(k, [id]); });
  }
  /** Ids of segments that may be within `distance` of the given one. */
  near(ax: number, ay: number, bx: number, by: number, distance: number, seen: Set<number>): Set<number> {
    seen.clear();
    // samples along a segment are at most half a cell apart, so every point of it is within 0.36 cells of a sample,
    // and two segments within `distance` of each other have samples within distance + 0.72 cells
    this.walk(ax, ay, bx, by, Math.ceil(distance / this.cell + 0.72), (k) => { const list = this.cells.get(k); if (list) for (const id of list) seen.add(id); });
    return seen;
  }
}

/**
 * Outline of the union of the polygons: edges with the inside on the left, cut where shapes meet,
 * without the parts that lie inside or along another shape, and with straight continuations joined.
 */
function unionOutline(polys: Point[][]): Edges {
  const e = edgesOf(polys);
  if (e.n === 0) return e;
  const cuts: number[][] = Array.from({ length: e.n }, () => []);
  // touched[i]: something other than the neighbouring edge of the same polygon meets the start of edge i.
  // What covers the outer side of a polygon's outline can only change at such a point or at a cut.
  const touched = new Uint8Array(e.n), next = e.next!;
  const touch = (i: number, atEnd: boolean) => { touched[atEnd ? next[i] : i] = 1; };
  const grid = new Grid(4 * NM), seen = new Set<number>();
  for (let i = 0; i < e.n; i++) grid.add(i, e.ax[i], e.ay[i], e.bx[i], e.by[i]);
  for (let i = 0; i < e.n; i++) {
    const rx = e.bx[i] - e.ax[i], ry = e.by[i] - e.ay[i];
    for (const j of grid.near(e.ax[i], e.ay[i], e.bx[i], e.by[i], 0, seen)) {
      if (j <= i) continue;
      const sx = e.bx[j] - e.ax[j], sy = e.by[j] - e.ay[j], qx = e.ax[j] - e.ax[i], qy = e.ay[j] - e.ay[i];
      const denom = rx * sy - ry * sx, off = qx * ry - qy * rx;
      if (denom !== 0) {
        const t = (qx * sy - qy * sx) / denom, u = off / denom;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        if ((t === 1 && u === 0 && next[i] === j) || (t === 0 && u === 1 && next[j] === i)) continue; // neighbours in one polygon
        if (t > 0 && t < 1) cuts[i].push(t); else touch(i, t === 1);
        if (u > 0 && u < 1) cuts[j].push(u); else touch(j, u === 1);
      } else if (off === 0) {
        // on one line: cut each at the other's ends
        const rr = rx * rx + ry * ry, ss = sx * sx + sy * sy;
        const ti = [(qx * rx + qy * ry) / rr, ((qx + sx) * rx + (qy + sy) * ry) / rr];
        if (Math.max(ti[0], ti[1]) < 0 || Math.min(ti[0], ti[1]) > 1) continue; // apart
        for (const t of ti) if (t > 0 && t < 1) cuts[i].push(t);
        for (const u of [-(qx * sx + qy * sy) / ss, ((rx - qx) * sx + (ry - qy) * sy) / ss]) if (u > 0 && u < 1) cuts[j].push(u);
        touch(i, false); touch(i, true); touch(j, false); touch(j, true);
      }
    }
  }

  // rows of edges, for counting how many shapes cover a point (a ray to the right)
  let ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < e.n; i++) { ymin = Math.min(ymin, e.ay[i], e.by[i]); ymax = Math.max(ymax, e.ay[i], e.by[i]); }
  const ROW = 5 * NM, rows: number[][] = Array.from({ length: Math.floor((ymax - ymin) / ROW) + 1 }, () => []);
  for (let i = 0; i < e.n; i++) {
    if (e.ay[i] === e.by[i]) continue;
    const r0 = Math.floor((Math.min(e.ay[i], e.by[i]) - ymin) / ROW), r1 = Math.floor((Math.max(e.ay[i], e.by[i]) - ymin) / ROW);
    for (let r = r0; r <= r1; r++) rows[r].push(i);
  }
  const covered = (x: number, y: number) => {
    const row = rows[Math.floor((y - ymin) / ROW)];
    if (!row) return false;
    let winding = 0;
    for (const i of row) {
      const up = e.ay[i] <= y;
      if (up === e.by[i] <= y) continue;
      if (e.ax[i] + ((y - e.ay[i]) * (e.bx[i] - e.ax[i])) / (e.by[i] - e.ay[i]) > x) winding += up ? 1 : -1;
    }
    return winding > 0; // as KLayout merges: an outline that crosses itself can enclose an area backwards, which is not part of the shape
  };

  const EPS = 0.01, keep: number[] = [], taken = new Set<string>();
  let onLeft = true, onRight = false; // whether a shape covers the left and the right side of the piece before this one
  for (let i = 0; i < e.n; i++) {
    const ts = cuts[i].length ? [0, ...cuts[i].sort((a, b) => a - b), 1] : [0, 1];
    const rx = e.bx[i] - e.ax[i], ry = e.by[i] - e.ay[i], len = Math.hypot(rx, ry);
    const first = i === 0 || next[i - 1] !== i; // the first edge of a polygon
    for (let k = 0; k + 1 < ts.length; k++) {
      const t0 = ts[k], t1 = ts[k + 1];
      if ((t1 - t0) * len < 1e-6) continue;
      const tm = (t0 + t1) / 2;
      // points just to the left and to the right of this piece: it is on the outline of the union when exactly one is covered
      if (k > 0 || first || touched[i]) {
        const mx = e.ax[i] + rx * tm, my = e.ay[i] + ry * tm, ox = (ry / len) * EPS, oy = (rx / len) * EPS;
        onLeft = covered(mx - ox, my + oy);
        onRight = covered(mx + ox, my - oy);
      }
      if (onLeft === onRight) continue;
      // keep the inside on the left (a self-crossing outline has stretches that run the other way)
      const ta = onLeft ? t0 : t1, tb = onLeft ? t1 : t0;
      const x0 = e.ax[i] + rx * ta, y0 = e.ay[i] + ry * ta, x1 = e.ax[i] + rx * tb, y1 = e.ay[i] + ry * tb;
      const key = `${x0.toFixed(3)},${y0.toFixed(3)},${x1.toFixed(3)},${y1.toFixed(3)}`;
      if (taken.has(key)) continue; // two shapes with the same edge
      taken.add(key);
      keep.push(x0, y0, x1, y1);
    }
  }

  // join pieces that continue each other in a straight line
  const m = keep.length / 4, start = new Map<string, number[]>(), at = (x: number, y: number) => `${x.toFixed(3)},${y.toFixed(3)}`;
  for (let i = 0; i < m; i++) { const k = at(keep[4 * i], keep[4 * i + 1]), l = start.get(k); if (l) l.push(i); else start.set(k, [i]); }
  const straightOn = (i: number, j: number) => {
    const rx = keep[4 * i + 2] - keep[4 * i], ry = keep[4 * i + 3] - keep[4 * i + 1], sx = keep[4 * j + 2] - keep[4 * j], sy = keep[4 * j + 3] - keep[4 * j + 1];
    return rx * sx + ry * sy > 0 && Math.abs(rx * sy - ry * sx) <= 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy);
  };
  const follow = new Int32Array(m).fill(-1), hasPrev = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const followers = (start.get(at(keep[4 * i + 2], keep[4 * i + 3])) ?? []).filter((j) => j !== i && straightOn(i, j));
    if (followers.length === 1 && !hasPrev[followers[0]]) { follow[i] = followers[0]; hasPrev[followers[0]] = 1; }
  }
  const out: number[] = [], used = new Uint8Array(m);
  const emit = (first: number) => {
    let last = first;
    used[first] = 1;
    while (follow[last] >= 0 && !used[follow[last]]) { last = follow[last]; used[last] = 1; }
    out.push(keep[4 * first], keep[4 * first + 1], keep[4 * last + 2], keep[4 * last + 3]);
  };
  for (let i = 0; i < m; i++) if (!hasPrev[i]) emit(i);
  for (let i = 0; i < m; i++) if (!used[i]) emit(i); // a closed run of straight pieces cannot happen, but nothing is dropped if it does
  const n = out.length / 4, r: Edges = { ax: new Float64Array(n), ay: new Float64Array(n), bx: new Float64Array(n), by: new Float64Array(n), n, covered };
  for (let i = 0; i < n; i++) { r.ax[i] = out[4 * i]; r.ay[i] = out[4 * i + 1]; r.bx[i] = out[4 * i + 2]; r.by[i] = out[4 * i + 3]; }
  return r;
}

/** Closest points of two segments: [distance, x on the first, y on the first, x on the second, y on the second]. */
function closest(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): [number, number, number, number, number] {
  let best: [number, number, number, number, number] = [Infinity, 0, 0, 0, 0];
  const toSegment = (px: number, py: number, qx: number, qy: number, rx: number, ry: number, swap: boolean) => {
    const vx = rx - qx, vy = ry - qy, t = Math.max(0, Math.min(1, ((px - qx) * vx + (py - qy) * vy) / (vx * vx + vy * vy)));
    const fx = qx + vx * t, fy = qy + vy * t, d = Math.hypot(px - fx, py - fy);
    if (d < best[0]) best = swap ? [d, fx, fy, px, py] : [d, px, py, fx, fy];
  };
  toSegment(ax, ay, cx, cy, dx, dy, false);
  toSegment(bx, by, cx, cy, dx, dy, false);
  toSegment(cx, cy, ax, ay, bx, by, true);
  toSegment(dx, dy, ax, ay, bx, by, true);
  return best;
}

interface Pair { kind: "width" | "gap"; at: Point; /** Shortest distance between the two edges, nm. */ distance: number; /** Offset between the two edges, and where the second lies along the first, nm. */ h: number; s0: number; s1: number; length: number }
/** Area between the parts of the two edges that are within `limit` of each other, nm2. */
const pairArea = (p: Pair, limit: number) => {
  const reach = Math.sqrt(Math.max(0, limit * limit - p.h * p.h));
  const onFirst = Math.max(0, Math.min(p.length, p.s1 + reach) - Math.max(0, p.s0 - reach)), onSecond = Math.max(0, Math.min(p.s1, p.length + reach) - Math.max(p.s0, -reach));
  return (p.h * (onFirst + onSecond)) / 2;
};
/**
 * Pairs of outline edges closer than `limit` (nm) that face each other across the inside ("width")
 * or the outside ("gap") and are within 1 degree of parallel.
 */
function facingPairs(e: Edges, limit: number): Pair[] {
  const out: Pair[] = [];
  if (e.n < 2) return out;
  const grid = new Grid(Math.max(4 * NM, limit)), seen = new Set<number>();
  for (let i = 0; i < e.n; i++) grid.add(i, e.ax[i], e.ay[i], e.bx[i], e.by[i]);
  for (let i = 0; i < e.n; i++) {
    const rx = e.bx[i] - e.ax[i], ry = e.by[i] - e.ay[i], rl = Math.hypot(rx, ry), ux = rx / rl, uy = ry / rl;
    for (const j of grid.near(e.ax[i], e.ay[i], e.bx[i], e.by[i], limit, seen)) {
      if (j <= i) continue;
      const sx = e.bx[j] - e.ax[j], sy = e.by[j] - e.ay[j], sl = Math.hypot(sx, sy);
      if ((ux * sx + uy * sy) / sl > -ANGLE_LIMIT_COS) continue; // not facing within 1 degree
      const [d, px, py, qx, qy] = closest(e.ax[i], e.ay[i], e.bx[i], e.by[i], e.ax[j], e.ay[j], e.bx[j], e.by[j]);
      if (d >= limit) continue;
      // each edge lies on the same side of the other: left (the inside) for a width, right for a gap
      const hi = ux * (qy - e.ay[i]) - uy * (qx - e.ax[i]), hj = (sx / sl) * (py - e.ay[j]) - (sy / sl) * (px - e.ax[j]);
      if (Math.abs(hi) <= 1e-9 || Math.abs(hj) <= 1e-9 || hi > 0 !== hj > 0) continue;
      // where the second edge lies along the first (it runs backwards)
      const s0 = (e.bx[j] - e.ax[i]) * ux + (e.by[j] - e.ay[i]) * uy, s1 = (e.ax[j] - e.ax[i]) * ux + (e.ay[j] - e.ay[i]) * uy;
      // a point between the two: in the middle of the stretch where they are side by side, else between their nearest ends
      let mx = (px + qx) / 2, my = (py + qy) / 2;
      const from = Math.max(0, s0), to = Math.min(rl, s1);
      if (to > from) { const sm = (from + to) / 2; mx = e.ax[i] + ux * sm - (uy * hi) / 2; my = e.ay[i] + uy * sm + (ux * hi) / 2; }
      // what lies there must be the shape itself (a width) or nothing (a gap)
      if (e.covered!(mx, my) !== hi > 0) continue;
      out.push({ kind: hi > 0 ? "width" : "gap", at: [mx / NM, my / NM], distance: d, h: Math.abs(hi), length: rl, s0, s1 });
    }
  }
  return out;
}

interface RuleDef { name: string; layer: GdsLayer | null; kind: "width" | "gap"; limitUm: number; long?: boolean }
// Layer numbers in the names are the foundry's: 203 nitride, 204 nitride etch, 39 heater, 41 pad, 100 label, 22 cladding opening.
const cornerstoneRules: RuleDef[] = [
  { name: "203 width < 350 nm, long", layer: "waveguide", kind: "width", limitUm: 0.35, long: true },
  { name: "203 width < 250 nm", layer: "waveguide", kind: "width", limitUm: 0.25 },
  { name: "204 width < 250 nm", layer: "etch", kind: "width", limitUm: 0.25 },
  { name: "204 gap < 350 nm, long", layer: "etch", kind: "gap", limitUm: 0.35, long: true },
  { name: "204 gap < 250 nm", layer: "etch", kind: "gap", limitUm: 0.25 },
  { name: "203 gap < 250 nm", layer: "waveguide", kind: "gap", limitUm: 0.25 },
  { name: "39 width < 600 nm", layer: "heater", kind: "width", limitUm: 0.6 },
  { name: "39 gap < 10 um", layer: "heater", kind: "gap", limitUm: 10 },
  { name: "41 width < 2 um", layer: "metal", kind: "width", limitUm: 2 },
  { name: "41 gap < 10 um", layer: "metal", kind: "gap", limitUm: 10 },
  { name: "100 width < 250 nm", layer: "label", kind: "width", limitUm: 0.25 },
  { name: "100 gap < 250 nm", layer: "label", kind: "gap", limitUm: 0.25 },
  // this tool draws nothing on the cladding-opening layer
  { name: "22 width < 20 um", layer: null, kind: "width", limitUm: 20 },
  { name: "22 gap < 20 um", layer: null, kind: "gap", limitUm: 20 },
];
// SiEPIC EBeam kit, DRC deck SiEPIC_EBeam.drc: silicon width and space under 70 nm, tested 1 nm below the limit
// as the deck does ("users typically shoot for exactly the min features"). Layer 1/0 is silicon.
const siepicRules: RuleDef[] = [
  { name: "1 width < 69 nm", layer: "waveguide", kind: "width", limitUm: 0.069 },
  { name: "1 gap < 69 nm", layer: "waveguide", kind: "gap", limitUm: 0.069 },
];
const ruleSets: Partial<Record<ProcessId, { rules: RuleDef[]; source: string }>> = {
  cornerstone_sin300: { rules: cornerstoneRules, source: "CORNERSTONE SiN pre-DRC rules (KLayout macro v2.1, design guidelines table 2)" },
  siepic_ebeam: { rules: siepicRules, source: "SiEPIC EBeam kit: silicon rules of its DRC deck and the 605 x 410 um area of the openEBL submission check" },
};
/** A thin feature counts as long when the area between its two edges reaches 20.01 um x 250 nm. */
const LONG_AREA_NM2 = 20.01 * 0.25 * NM * NM;
const SHOWN = 200;

/** True when the process has a foundry rule set that `foundryRules` checks. */
export const hasFoundryRules = (process: ProcessId) => process in ruleSets;

/** Checks the layout against the foundry's pre-DRC rules. Null when the layout's process has no rule set here. */
export function foundryRules(layout: Layout, onProgress?: (done: number, total: number) => void): DrcReport | null {
  if (!hasFoundryRules(layout.process)) return null;
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const proc = layoutProcesses[layout.process], rules: DrcRule[] = [], { rules: cornerstoneRules, source } = ruleSets[layout.process]!;
  // the writer snaps every coordinate to whole nanometres, so nothing can be off the 1 nm grid
  rules.push({ name: "grid (1 nm)", count: 0, where: [] });
  const [long, short] = proc.designAreaUm!, outlines = polygonsOf(layout, "floorplan");
  const wrong = outlines.filter((p) => Math.abs(signedArea(p)) !== long * short * NM * NM);
  rules.push({ name: `design area (99/0 is ${long} x ${short} um)`, count: wrong.length, where: wrong.slice(0, SHOWN).map((p) => [p[0][0] / NM, p[0][1] / NM]) });

  // per layer: the outline once, and one search at the largest limit that any rule of the layer has
  const pairsOf = new Map<GdsLayer, Pair[]>();
  for (const [index, rule] of cornerstoneRules.entries()) {
    onProgress?.(index, cornerstoneRules.length);
    if (!rule.layer || !proc.layers[rule.layer]) { rules.push({ name: rule.name, count: 0, where: [] }); continue; }
    let pairs = pairsOf.get(rule.layer);
    if (!pairs) {
      const widest = Math.max(...cornerstoneRules.filter((r) => r.layer === rule.layer).map((r) => r.limitUm));
      pairsOf.set(rule.layer, (pairs = facingPairs(unionOutline(polygonsOf(layout, rule.layer)), widest * NM)));
    }
    const limit = rule.limitUm * NM;
    const found = pairs.filter((p) => p.kind === rule.kind && p.distance < limit && (!rule.long || pairArea(p, limit) >= LONG_AREA_NM2));
    rules.push({ name: rule.name, count: found.length, where: found.slice(0, SHOWN).map((p) => p.at) });
  }
  onProgress?.(cornerstoneRules.length, cornerstoneRules.length);
  // corners sharper than 90 degrees in paths on the checked layers
  const checked = new Set(cornerstoneRules.map((r) => r.layer)), sharp: Point[] = [];
  for (const s of layout.shapes) {
    if (s.kind !== "path" || !checked.has(s.layer) || !proc.layers[s.layer]) continue;
    const pts = s.points.map(([x, y]) => [Math.round(x * NM), Math.round(y * NM)] as Point).filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
    for (let i = 1; i + 1 < pts.length; i++) {
      if ((pts[i][0] - pts[i - 1][0]) * (pts[i + 1][0] - pts[i][0]) + (pts[i][1] - pts[i - 1][1]) * (pts[i + 1][1] - pts[i][1]) < 0) sharp.push([pts[i][0] / NM, pts[i][1] / NM]);
    }
  }
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    process: layout.process, source, rules, violations: rules.reduce((a, r) => a + r.count, 0),
    sharpCorners: { count: sharp.length, where: sharp.slice(0, SHOWN) }, elapsedMs: t1 - t0,
  };
}
