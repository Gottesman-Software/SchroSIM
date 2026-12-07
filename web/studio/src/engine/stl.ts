// A handheld relief model of the chip layout for an ordinary 3D printer, as a binary STL file (millimetres).
//
// It is a display model, not a device. The plan is scaled so that the long side has the chosen length, and
// every line narrower than the printer can make is widened to the smallest printable width, so widths and
// gaps are NOT to scale. Heights are chosen for printing and have nothing to do with the layer thicknesses.
import type { GdsLayer, Layout } from "./gds";

export interface StlOptions {
  /** Length of the model's long side, mm. */
  longSideMm: number;
  /** Narrowest line the printer makes well, mm. Thinner lines are widened to this. */
  minFeatureMm: number;
  /** Thickness of the base plate, mm. */
  baseMm: number;
  /** Height of the waveguides above the plate, mm. Heaters are 1.5 times and pads 2 times as high. */
  reliefMm: number;
}
export const defaultStlOptions: StlOptions = { longSideMm: 150, minFeatureMm: 0.8, baseMm: 3, reliefMm: 1.2 };

export interface StlModel {
  bytes: Uint8Array;
  triangles: number;
  /** Outer size of the model, mm. */
  sizeMm: [number, number, number];
  /** Millimetres of model per micrometre of chip, in the plane. */
  mmPerUm: number;
  /** Drawn width of a waveguide in the model, mm, and what it would be to scale. */
  waveguideMm: number;
  waveguideToScaleMm: number;
}

type P2 = [number, number];
/** Layers that are printed, and their height above the plate as a multiple of the relief. */
const RELIEF: Partial<Record<GdsLayer, number>> = { waveguide: 1, heater: 1.5, metal: 2 };
const SINK = 0.2; // every raised part starts this far inside the plate, mm

/** Triangles of a simple polygon (ear clipping), as index triples. The polygon may wind either way. */
export function triangulate(points: P2[]): [number, number, number][] {
  const n = points.length, out: [number, number, number][] = [];
  if (n < 3) return out;
  let area = 0;
  for (let i = 0; i < n; i++) { const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % n]; area += x0 * y1 - x1 * y0; }
  const idx = [...points.keys()];
  if (area < 0) idx.reverse();
  const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 10 * n) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
      const a = points[ia], b = points[ib], c = points[ic];
      if (cross(a, b, c) <= 1e-12) continue; // a reflex or flat corner is no ear
      let empty = true;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        const p = points[j];
        if (cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0) { empty = false; break; }
      }
      if (!empty) continue;
      out.push([ia, ib, ic]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) idx.splice(0, 1); // a degenerate corner: drop it and go on
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/** The relief model of a layout. */
export function layoutStl(layout: Layout, given: Partial<StlOptions> = {}): StlModel {
  const o = { ...defaultStlOptions, ...given };
  const [bx0, by0, bx1, by1] = layout.bbox, long = Math.max(bx1 - bx0, by1 - by0);
  const k = o.longSideMm / long; // mm per um
  const tris: number[] = []; // 9 numbers per triangle
  const tri = (a: number[], b: number[], c: number[]) => { tris.push(...a, ...b, ...c); };
  /** A closed prism over a simple polygon (mm), from z0 to z1. */
  const prism = (poly: P2[], z0: number, z1: number) => {
    let area = 0;
    for (let i = 0; i < poly.length; i++) { const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length]; area += x0 * y1 - x1 * y0; }
    if (Math.abs(area) < 1e-9) return;
    const p = area > 0 ? poly : [...poly].reverse(); // counter-clockwise seen from above
    for (const [a, b, c] of triangulate(p)) {
      tri([...p[a], z1], [...p[b], z1], [...p[c], z1]);
      tri([...p[a], z0], [...p[c], z0], [...p[b], z0]);
    }
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      tri([...a, z0], [...b, z0], [...b, z1]);
      tri([...a, z0], [...b, z1], [...a, z1]);
    }
  };
  const mm = ([x, y]: P2): P2 => [(x - bx0) * k, (y - by0) * k];
  const wide = (bx1 - bx0) * k, high = (by1 - by0) * k;
  prism([[0, 0], [wide, 0], [wide, high], [0, high]], 0, o.baseMm);

  let top = o.baseMm;
  for (const s of layout.shapes) {
    const factor = RELIEF[s.layer];
    if (!factor || s.kind === "text") continue;
    const z0 = o.baseMm - SINK, z1 = o.baseMm + factor * o.reliefMm;
    top = Math.max(top, z1);
    if (s.kind === "path") {
      const half = Math.max(s.width * k, o.minFeatureMm) / 2;
      // thin the points: a printer cannot show steps finer than a fraction of its line width
      const pts: P2[] = [];
      s.points.forEach((q, i) => {
        const p = mm(q), last = pts[pts.length - 1];
        if (!last || i === s.points.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) >= o.minFeatureMm / 3) pts.push(p);
      });
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i], [cx, cy] = pts[i + 1], d = Math.hypot(cx - ax, cy - ay);
        if (d < 1e-9) continue;
        // one box per piece, lengthened by half its width at both ends so that the pieces overlap at the corners
        const ux = (cx - ax) / d, uy = (cy - ay) / d, nx = -uy * half, ny = ux * half, ex = ux * half, ey = uy * half;
        prism([[ax - ex - nx, ay - ey - ny], [cx + ex - nx, cy + ey - ny], [cx + ex + nx, cy + ey + ny], [ax - ex + nx, ay - ey + ny]], z0, z1);
      }
    } else {
      let pts = s.points.map(mm);
      // a polygon thinner than the printer's line is stretched about its middle to that width
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const sx = Math.max(1, o.minFeatureMm / Math.max(Math.max(...xs) - Math.min(...xs), 1e-9)), sy = Math.max(1, o.minFeatureMm / Math.max(Math.max(...ys) - Math.min(...ys), 1e-9));
      if (sx > 1 || sy > 1) pts = pts.map(([x, y]) => [cx + (x - cx) * sx, cy + (y - cy) * sy]);
      prism(pts, z0, z1);
    }
  }

  const count = tris.length / 9, bytes = new Uint8Array(84 + 50 * count), view = new DataView(bytes.buffer);
  const header = `SchroSIM relief model, mm. Not to scale across the lines.`;
  for (let i = 0; i < header.length && i < 80; i++) bytes[i] = header.charCodeAt(i);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const v = tris.slice(9 * t, 9 * t + 9), off = 84 + 50 * t;
    const ux = v[3] - v[0], uy = v[4] - v[1], uz = v[5] - v[2], wx = v[6] - v[0], wy = v[7] - v[1], wz = v[8] - v[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    [nx, ny, nz, ...v].forEach((value, i) => view.setFloat32(off + 4 * i, value, true));
  }
  return {
    bytes, triangles: count, sizeMm: [wide, high, top], mmPerUm: k,
    waveguideMm: Math.max(layout.waveguideWidthUm * k, o.minFeatureMm), waveguideToScaleMm: layout.waveguideWidthUm * k,
  };
}

/** What the model is, in one line, for the place where it is saved. */
export const stlSummary = (m: StlModel): string =>
  `${m.sizeMm.map((v) => v.toFixed(1)).join(" × ")} mm, ${m.triangles} triangles; in the plane 1 mm of chip is ${(m.mmPerUm * 1000).toFixed(0)} mm of model. `
  + (m.waveguideMm > m.waveguideToScaleMm * 1.001
    ? `Waveguides are drawn ${m.waveguideMm.toFixed(1)} mm wide (to scale they would be ${m.waveguideToScaleMm < 0.01 ? m.waveguideToScaleMm.toFixed(4) : m.waveguideToScaleMm.toFixed(2)} mm), so widths and gaps are not to scale.`
    : "Widths are to scale.");
