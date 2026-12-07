// A layout made to break the foundry's rules, one case per place, far enough apart not to interact.
// Used to compare the in-browser checker (src/engine/drc.ts) with KLayout (scripts/check-drc-cornerstone.py).
import type { Layout, Shape } from "../src/engine/gds";

type Point = [number, number];
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

export function violationsLayout(): Layout {
  const shapes: Shape[] = [];
  let row = 0;
  /** Places the shapes of one case at its own origin, 200 um below the last. */
  const place = (list: Shape[]) => {
    const dy = -200 * row++;
    for (const s of list) shapes.push(s.kind === "text" ? s : { ...s, points: s.points.map(([x, y]) => [x + 100, y + dy - 100] as Point) });
  };
  const poly = (layer: Shape["layer"], points: Point[]): Shape => ({ kind: "polygon", layer, points });
  const path = (layer: Shape["layer"], width: number, points: Point[]): Shape => ({ kind: "path", layer, width, points });

  // nitride (203)
  place([poly("waveguide", rect(0, 0, 5, 0.2))]); // narrower than 250 nm (short)
  place([poly("waveguide", rect(0, 0, 30, 0.3))]); // 300 nm wide and long
  place([poly("waveguide", rect(0, 0, 10, 0.3))]); // 300 nm wide but short: allowed
  place([poly("waveguide", rect(0, 0, 50, 1.2)), poly("waveguide", rect(0, 1.4, 50, 2.6))]); // gap of 200 nm
  place([poly("waveguide", rect(0, 0, 50, 1.2)), poly("waveguide", rect(0, 1.5, 50, 2.7))]); // gap of 300 nm: allowed
  place([poly("waveguide", rect(0, 0, 5, 5)), poly("waveguide", rect(5.1, 5.1, 10, 10))]); // corners 141 nm apart
  place([poly("waveguide", [[0, 0], [20, 0], [20, 10], [10.2, 10], [10.2, 3], [10, 3], [10, 10], [0, 10]])]); // a 200 nm slot in one shape
  place([path("waveguide", 1.2, [[0, 0], [40, 0]]), poly("waveguide", rect(10, -5, 20, 5)), poly("waveguide", rect(20, -5, 30, 5))]); // overlapping and abutting: allowed
  place([path("waveguide", 1.2, [[0, 0], [40, 0]]), path("waveguide", 1.2, [[0, 1.35], [40, 1.35]])]); // two paths 150 nm apart
  place([path("waveguide", 0.2, [[0, 0], [10, 0], [10, 10]])]); // a thin path with a corner
  const arc = (cx: number, cy: number, r: number, from: number, to: number, n: number): Point[] => Array.from({ length: n + 1 }, (_, i) => { const t = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as Point; });
  place([path("waveguide", 1.2, [[0, 0], [80, 0]]), path("waveguide", 1.2, arc(40, 31.4, 30, 0, 360, 180))]); // a ring 200 nm from its bus
  place([path("waveguide", 1.2, [[0, 0], [80, 0]]), path("waveguide", 1.2, arc(40, 31.5, 30, 0, 360, 180))]); // the same at 300 nm: allowed
  place([path("waveguide", 0.2, arc(0, 0, 30, 0, 90, 24))]); // a thin bend
  place([path("waveguide", 1.2, [[0, 0], [40, 40]]), path("waveguide", 1.2, [[2, 0], [42, 40]])]); // slanted, about 214 nm apart
  place([poly("waveguide", [[0, 0], [30, 0.1], [30, 0.4], [0, 0.3]])]); // a slanted bar 300 nm wide and long
  place([poly("waveguide", [[0, 0], [60, 0], [60, 0.3], [30, 0.36], [0, 0.3]])]); // edges at about 0.1 degree to each other
  place([poly("waveguide", [[0, 0], [10, 0], [10, 0.2], [0, 0.5]])]); // a taper: edges at 1.7 degrees are not compared
  // nitride etch (204)
  place([poly("etch", rect(0, 0, 0.2, 11))]); // trench narrower than 250 nm
  place([poly("etch", rect(0, 0, 0.66, 30)), poly("etch", rect(0.96, 0, 1.62, 30))]); // trenches 300 nm apart over 30 um
  place([poly("etch", rect(0, 0, 0.66, 10)), poly("etch", rect(0.96, 0, 1.62, 10))]); // the same over 10 um: allowed
  place([poly("etch", rect(0, 0, 0.66, 11)), poly("etch", rect(0.86, 0, 1.52, 11))]); // trenches 200 nm apart
  // heater (39)
  place([path("heater", 0.5, [[0, 0], [100, 0]])]); // filament narrower than 600 nm
  place([path("heater", 2.5, [[0, 0], [100, 0]]), path("heater", 2.5, [[0, 7.5], [100, 7.5]])]); // heaters 5 um apart
  // pads (41)
  place([poly("metal", rect(0, 0, 1.5, 50))]); // metal narrower than 2 um
  place([poly("metal", rect(0, 0, 100, 100)), poly("metal", rect(105, 0, 205, 100))]); // pads 5 um apart
  place([poly("metal", rect(0, 0, 100, 100)), poly("metal", rect(110, 0, 210, 100))]); // pads 10 um apart: allowed
  // labels (100)
  place([poly("label", rect(0, 0, 0.2, 10)), poly("label", rect(5, 0, 10, 10)), poly("label", rect(10.2, 0, 15, 10))]); // a thin stroke, and strokes 200 nm apart
  // the outline is not the design area
  shapes.push(poly("floorplan", rect(0, -200 * row - 100, 1000, 0)));
  return { name: "Rule violations", process: "cornerstone_sin300", rows: 1, turns: [], shapes, bbox: [0, -200 * row - 100, 1000, 0], lanePitchUm: 127, footprints: [], waveguideWidthUm: 1.2, ports: [], checks: [], notes: [] };
}

export const FUZZ_TILES = 40, FUZZ_TILE_UM = 100;
/** The shapes of one random tile, um, within its own 100 um square (tile k starts at x = 100 k). */
export function fuzzTile(k: number): Shape[] {
  let a = (k + 1) * 7919;
  const rnd = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 2 ** 32; };
  const box = k % 2 ? 12 : 30, x0 = k * FUZZ_TILE_UM + 35, y0 = 35;
  const g = (max: number) => Math.round(rnd() * max * 20) / 20; // a 50 nm grid, so that edges often touch and line up
  const shapes: Shape[] = [], n = 20 + Math.floor(rnd() * 60);
  for (let i = 0; i < n; i++) {
    const layer = (["waveguide", "waveguide", "etch", "label"] as const)[Math.floor(rnd() * 4)];
    const x = x0 + g(box), y = y0 + g(box);
    if (rnd() < 0.3) {
      // a path whose corners turn by at most 90 degrees, with legs of 2 to 8 um
      const pts: Point[] = [[x, y]];
      let heading = rnd() * 2 * Math.PI;
      for (let j = 0; j < 1 + Math.floor(rnd() * 3); j++) {
        const len = 2 + rnd() * 6, q = pts[pts.length - 1];
        pts.push([Math.round((q[0] + len * Math.cos(heading)) * 20) / 20, Math.round((q[1] + len * Math.sin(heading)) * 20) / 20]);
        heading += (rnd() - 0.5) * Math.PI;
      }
      shapes.push({ kind: "path", layer, width: [0.2, 0.3, 0.5, 1.2][Math.floor(rnd() * 4)], points: pts });
    } else {
      const w = 0.1 + g(4), h = 0.1 + g(4);
      shapes.push({ kind: "polygon", layer, points: rect(x, y, x + w, y + h) });
    }
  }
  return shapes;
}
const bare = (name: string, shapes: Shape[], bbox: [number, number, number, number]): Layout =>
  ({ name, process: "cornerstone_sin300", rows: 1, turns: [], shapes, bbox, lanePitchUm: 127, footprints: [], waveguideWidthUm: 1.2, ports: [], checks: [], notes: [] });
/** One random tile as a layout of its own. */
export const fuzzLayout = (k: number): Layout => bare(`Fuzz ${k}`, fuzzTile(k), [k * FUZZ_TILE_UM, 0, (k + 1) * FUZZ_TILE_UM, FUZZ_TILE_UM]);
/** All random tiles side by side in one file, for KLayout to check tile by tile. */
export const fuzzSheet = (): Layout => bare("Rule fuzz", Array.from({ length: FUZZ_TILES }, (_, k) => fuzzTile(k)).flat(), [0, 0, FUZZ_TILES * FUZZ_TILE_UM, FUZZ_TILE_UM]);
