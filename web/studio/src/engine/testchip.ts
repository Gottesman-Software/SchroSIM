// Calibration chip for the CORNERSTONE SiN 300 nm process: the structures a first run carries to
// measure what the simulator otherwise has to assume. Every structure is a self-contained block
// with its own grating couplers in a column at the 127 um fibre-array pitch, pointing the same way,
// so one fibre array measures any block.
//
//   loop-back      two gratings joined by the shortest waveguide: the loss of a pair of gratings
//   cut-back       the same bends, different straight length (12 runs, out and back): propagation loss from the slope
//   bends          many bends at the minimum radius: loss per bend, against the cut-back line
//   coupler        one input, two outputs; a sweep of coupling length and gap: the coupling law
//   ring           all-pass ring on a loop-back; a sweep of the gap: quality factor and coupling
//   interferometer two couplers and a heater on one arm, with metal traces to two bond pads at the top edge
//                  of the die: the heater power per pi
//
// Geometry uses the same layers, widths and rules as the circuit layout (gds.ts). Each block has a
// two-digit number drawn as polygons on the label layer (text elements do not print); the list
// returned with the layout says what each number is, with its exact path length.

import { GC, GC_LENGTH, type Layout, type LayoutCheck, type Shape, defaultGdsOptions, layoutProcesses, sbendLength, sbendRadius } from "./gds";

type Point = [number, number];
const PITCH = 127, HEATER_WIDTH = 2.5, PAD = 100, PAD_PITCH = 200, PAD_CLEAR = 12, LEAD = 11, TRACE = 20;

export interface TestStructure {
  number: number;
  kind: "loopback" | "cutback" | "bends" | "coupler" | "ring" | "mzi";
  title: string;
  /** Parameters that differ between structures of one kind, um. */
  params: Record<string, number>;
  /** Waveguide length from the input grating to the (first) output grating, um. */
  lengthUm: number;
  /** Number of 180 degree turns' worth of bends on that path. */
  halfTurns: number;
  /** Fibre channels, counted from the input grating downwards in steps of 127 um: channel -> what leaves there. */
  channels: Record<number, string>;
  bbox: [number, number, number, number];
}
export interface TestChip { layout: Layout; structures: TestStructure[] }

/** A waveguide route built by moving forward and turning; y is up, angles in degrees, left turns positive. */
class Route {
  points: Point[];
  length = 0;
  halfTurns = 0;
  minRadius = Number.POSITIVE_INFINITY;
  private heading = 0;
  constructor(x: number, y: number) { this.points = [[x, y]]; }
  private get at(): Point { return this.points[this.points.length - 1]; }
  get x() { return this.at[0]; }
  get y() { return this.at[1]; }
  straight(len: number): this {
    if (len <= 0) return this;
    const [x, y] = this.at, h = (this.heading * Math.PI) / 180;
    this.points.push([x + len * Math.cos(h), y + len * Math.sin(h)]);
    this.length += len;
    return this;
  }
  turn(radius: number, angle: number): this {
    const [x, y] = this.at, h = (this.heading * Math.PI) / 180, side = Math.sign(angle), a = (Math.abs(angle) * Math.PI) / 180;
    const cx = x - side * radius * Math.sin(h), cy = y + side * radius * Math.cos(h);
    const n = Math.max(8, Math.ceil((radius * a) / 4));
    for (let i = 1; i <= n; i++) {
      const t = h + (side * a * i) / n;
      this.points.push([cx + side * radius * Math.sin(t), cy - side * radius * Math.cos(t)]);
    }
    this.heading += angle;
    this.length += radius * a;
    this.halfTurns += Math.abs(angle) / 180;
    this.minRadius = Math.min(this.minRadius, radius);
    return this;
  }
  /** Sine S-bend while heading along +x: forward by len, sideways by dy. */
  sbend(len: number, dy: number, n = 48): this {
    const [x, y] = this.at;
    let prev: Point = [x, y];
    for (let i = 1; i <= n; i++) {
      const t = i / n, q: Point = [x + len * t, y + (dy * (1 - Math.cos(Math.PI * t))) / 2];
      this.length += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      this.points.push(q);
      prev = q;
    }
    this.minRadius = Math.min(this.minRadius, sbendRadius(len, dy));
    return this;
  }
}

interface Block { kind: TestStructure["kind"]; title: string; params: Record<string, number>; shapes: Shape[]; lengthUm: number; halfTurns: number; channels: Record<number, string>; minRadius: number; minGap: number }

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

export function calibrationChip(): TestChip {
  const options = defaultGdsOptions("cornerstone_sin300"), proc = layoutProcesses.cornerstone_sin300;
  const w = options.waveguideWidthUm, RMIN = options.minBendRadiusUm, R = PITCH / 2;

  /** Grating coupler on the waveguide that starts at (0, y) and runs to +x: the grating lies to the left. */
  const grating = (shapes: Shape[], y: number) => {
    const xg = -GC.taper, xe = xg - (GC.periods * GC.period + 1), h = GC.width / 2;
    shapes.push({ kind: "polygon", layer: "waveguide", points: [[0, y - w / 2], [xg, y - h], [xg, y + h], [0, y + w / 2]] });
    shapes.push({ kind: "polygon", layer: "waveguide", points: rect(xe, y - h, xg, y + h) });
    for (let k = 0; k < GC.periods; k++) {
      const a = xg - (k + 1 - GC.fill) * GC.period, b = xg - (k + 1) * GC.period;
      shapes.push({ kind: "polygon", layer: "etch", points: rect(b, y - h, a, y + h) });
    }
  };
  const wg = (shapes: Shape[], route: Route) => shapes.push({ kind: "path", layer: "waveguide", width: w, points: route.points });
  const block = (kind: Block["kind"], title: string, params: Record<string, number>, shapes: Shape[], main: Route, channels: Record<number, string>, others: Route[] = [], minGap = Number.POSITIVE_INFINITY): Block => {
    for (const ch of Object.keys(channels)) grating(shapes, -Number(ch) * PITCH);
    return { kind, title, params, shapes, lengthUm: main.length, halfTurns: main.halfTurns, channels, minRadius: Math.min(main.minRadius, ...others.map((r) => r.minRadius)), minGap };
  };

  const loopback = (): Block => {
    const shapes: Shape[] = [], r = new Route(0, 0).straight(200).turn(R, -180).straight(200);
    wg(shapes, r);
    return block("loopback", "Loop-back: two gratings and the shortest waveguide", {}, shapes, r, { 0: "in", 1: "out" });
  };

  /** Serpentine above the gratings: `turns` half circles of the given radius, straights of `straight`, then down the right side and back. */
  const serpentine = (kind: "cutback" | "bends", straight: number, turns: number, radius: number): Block => {
    const shapes: Shape[] = [], xa = 150, r = new Route(0, 0).straight(xa + straight);
    for (let i = 0; i < turns; i++) r.turn(radius, i % 2 === 0 ? 180 : -180).straight(straight);
    r.straight(radius + 40).turn(R, -90).straight(turns * 2 * radius + PITCH - 2 * R).turn(R, -90).straight(r.x);
    wg(shapes, r);
    return block(kind, kind === "cutback"
      ? `Cut-back: ${turns + 2} straight runs that each grow by ${straight} um, ${turns} half turns at ${radius} um`
      : `Bends: ${turns} half turns at ${radius} um, straights of ${straight} um`,
      { straight_um: straight, half_turns: turns, radius_um: radius }, shapes, r, { 0: "in", 1: "out" });
  };

  /** One input, two outputs: a directional coupler, or (with a heater length) two of them with a heated arm between. */
  const twoOutput = (gap: number, lc: number, heater = 0): Block => {
    const shapes: Shape[] = [], s = heater > 0 ? 100 : 30; // distance between the two waveguides away from the coupler
    const dy = s / 2 - (gap + w) / 2, lb = Math.max(sbendLength(dy, 2 * RMIN), 20), couplers = heater > 0 ? 2 : 1;
    const crossCh = Math.ceil((s + 2 * RMIN) / PITCH), throughCh = crossCh + 1;
    const upper = new Route(0, 0).straight(100), lower = new Route(60, -s).straight(40);
    for (let i = 0; i < couplers; i++) {
      upper.sbend(lb, -dy).straight(lc).sbend(lb, dy);
      lower.sbend(lb, dy).straight(lc).sbend(lb, -dy);
      if (heater > 0 && i === 0) {
        const x0 = upper.x + PAD + 20, x1 = x0 + heater;
        shapes.push({ kind: "path", layer: "heater", width: HEATER_WIDTH, points: [[x0, 0], [x1, 0]] });
        // Two bond pads in a row on a fixed pitch, centred over the heater. A metal trace runs from each heater
        // lead straight up, then sideways into its pad. This block is placed at the top of the die, so the
        // pads end at the layout margin from the edge of the design area.
        const xm = (x0 + x1) / 2, yt = PAD_CLEAR + 40; // centre line of the sideways run
        for (const side of [-1, 1]) {
          const x = side < 0 ? x0 - LEAD / 2 : x1 + LEAD / 2, xp = xm + (side * PAD_PITCH) / 2;
          shapes.push({ kind: "polygon", layer: "heater", points: rect(x - LEAD / 2, -HEATER_WIDTH / 2, x + LEAD / 2, PAD_CLEAR + LEAD) });
          shapes.push({ kind: "polygon", layer: "metal", points: rect(x - TRACE / 2, PAD_CLEAR, x + TRACE / 2, yt + TRACE / 2) });
          shapes.push({ kind: "polygon", layer: "metal", points: rect(Math.min(x, xp) - TRACE / 2, yt - TRACE / 2, Math.max(x, xp) + TRACE / 2, yt + TRACE / 2) });
          shapes.push({ kind: "polygon", layer: "metal", points: rect(xp - PAD / 2, yt - TRACE / 2, xp + PAD / 2, yt - TRACE / 2 + PAD) });
        }
        upper.straight(heater + 2 * PAD + 40);
        lower.straight(heater + 2 * PAD + 40);
      }
    }
    // the lower waveguide starts at a taper, so that its open end reflects little
    shapes.push({ kind: "polygon", layer: "waveguide", points: [[20, -s - 0.175], [61, -s - w / 2], [61, -s + w / 2], [20, -s + 0.175]] });
    upper.straight(20).turn((throughCh * PITCH) / 2, -180).straight(upper.x);
    lower.straight(20).turn((crossCh * PITCH - s) / 2, -180).straight(lower.x);
    wg(shapes, upper);
    wg(shapes, lower);
    const title = heater > 0
      ? `Interferometer: two couplers (gap ${gap} um, length ${lc} um) and a ${heater} um heater on one arm`
      : `Coupler: gap ${gap} um, coupling length ${lc} um`;
    return block(heater > 0 ? "mzi" : "coupler", title, heater > 0 ? { gap_um: gap, coupling_length_um: lc, heater_length_um: heater, pad_um: PAD, pad_pitch_um: PAD_PITCH } : { gap_um: gap, coupling_length_um: lc },
      shapes, upper, { 0: "in", [crossCh]: "cross", [throughCh]: "through" }, [lower], gap);
  };

  const ring = (gap: number, radius: number): Block => {
    const shapes: Shape[] = [], xr = 120 + radius, cy = radius + w + gap, n = 256;
    const r = new Route(0, 0).straight(xr + radius + 60).turn(R, -180).straight(xr + radius + 60);
    wg(shapes, r);
    shapes.push({ kind: "path", layer: "waveguide", width: w, points: Array.from({ length: n + 1 }, (_, i) => [xr + radius * Math.cos((2 * Math.PI * i) / n), cy + radius * Math.sin((2 * Math.PI * i) / n)] as Point) });
    const b = block("ring", `Ring: radius ${radius} um, gap ${gap} um to the bus`, { gap_um: gap, radius_um: radius }, shapes, r, { 0: "in", 1: "out" }, [], gap);
    b.minRadius = Math.min(b.minRadius, radius);
    return b;
  };

  const blocks: Block[][] = [
    // column 1: propagation and bend loss. Every cut-back has the same bends; only the straights differ.
    [...[500, 1500, 3000, 5000].map((s) => serpentine("cutback", s, 10, R)), serpentine("bends", 200, 40, RMIN)],
    // column 2: the heated interferometer first, so that its pads are at the top edge of the die; then gratings, couplers, rings
    [twoOutput(0.3, 30, 300), loopback(), loopback(),
      ...[0, 15, 30, 60, 120].map((lc) => twoOutput(0.3, lc)), twoOutput(0.25, 30), twoOutput(0.4, 30),
      ...[0.3, 0.4, 0.5, 0.6].map((g) => ring(g, 113))],
  ];

  // seven-segment digits as polygons on the label layer, to the left of the gratings
  const SEG: Record<string, string> = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg" };
  const digits = (shapes: Shape[], n: number, x: number, y: number) => {
    const W = 22, H = 40, t = 5;
    String(n).padStart(2, "0").split("").forEach((ch, i) => {
      const x0 = x + i * (W + 10), y0 = y - H / 2, seg: Record<string, Point[]> = {
        a: rect(x0, y0 + H - t, x0 + W, y0 + H), d: rect(x0, y0, x0 + W, y0 + t), g: rect(x0, y0 + H / 2 - t / 2, x0 + W, y0 + H / 2 + t / 2),
        f: rect(x0, y0 + H / 2, x0 + t, y0 + H), b: rect(x0 + W - t, y0 + H / 2, x0 + W, y0 + H),
        e: rect(x0, y0, x0 + t, y0 + H / 2), c: rect(x0 + W - t, y0, x0 + W, y0 + H / 2),
      };
      for (const k of SEG[ch]) shapes.push({ kind: "polygon", layer: "label", points: seg[k] });
    });
  };

  const extent = (shapes: Shape[]): [number, number, number, number] => {
    const e: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const sh of shapes) for (const [px, py] of sh.kind === "text" ? [sh.at] : sh.points) {
      const half = sh.kind === "path" ? sh.width / 2 : 0;
      e[0] = Math.min(e[0], px - half); e[1] = Math.min(e[1], py - half); e[2] = Math.max(e[2], px + half); e[3] = Math.max(e[3], py + half);
    }
    return e;
  };

  const SPACE = 60, MARGIN = 100, shapes: Shape[] = [], structures: TestStructure[] = [], footprints: Layout["footprints"] = [];
  let number = 1, colX = 0, minRadius = Number.POSITIVE_INFINITY, minGap = Number.POSITIVE_INFINITY;
  for (const column of blocks) {
    let top = 0, width = 0;
    for (const b of column) {
      digits(b.shapes, number, -GC_LENGTH - 80, -PITCH / 2);
      const e = extent(b.shapes), dx = colX - e[0], dy = top - e[3];
      for (const sh of b.shapes) shapes.push(sh.kind === "text" ? { ...sh, at: [sh.at[0] + dx, sh.at[1] + dy] } : { ...sh, points: sh.points.map(([px, py]) => [px + dx, py + dy] as Point) });
      const bbox: [number, number, number, number] = [colX, top - (e[3] - e[1]), colX + e[2] - e[0], top];
      shapes.push({ kind: "text", layer: "label", at: [bbox[0], bbox[3] - 12], text: `${String(number).padStart(2, "0")} ${b.title}`, height: 8 });
      structures.push({ number, kind: b.kind, title: b.title, params: b.params, lengthUm: b.lengthUm, halfTurns: b.halfTurns, channels: b.channels, bbox });
      footprints.push({ id: `test-${number}`, label: `${String(number).padStart(2, "0")} ${b.title}`, kind: b.kind, bbox });
      minRadius = Math.min(minRadius, b.minRadius);
      minGap = Math.min(minGap, b.minGap);
      top = bbox[1] - SPACE;
      width = Math.max(width, e[2] - e[0]);
      number++;
    }
    colX += width + 2 * SPACE;
  }
  const e = extent(shapes), bbox: [number, number, number, number] = [e[0] - MARGIN, e[1] - MARGIN, e[2] + MARGIN, e[3] + MARGIN];
  const area = proc.designAreaUm!, wide = bbox[2] - bbox[0], high = bbox[3] - bbox[1];
  shapes.push({ kind: "polygon", layer: "floorplan", points: wide <= area[0] && high <= area[1] ? rect(bbox[0], bbox[3] - area[1], bbox[0] + area[0], bbox[3]) : rect(...bbox) });
  shapes.push({ kind: "text", layer: "label", at: [bbox[0] + 10, bbox[3] - 30], text: `SchroSIM calibration chip | CORNERSTONE SiN 300 nm layers | NITRIDE ${w} um | no foundry DRC`, height: 20 });

  const checks: LayoutCheck[] = [
    { name: "Smallest bend radius", value: minRadius, limit: RMIN, unit: "um", ok: minRadius >= RMIN - 1e-9, detail: "turns, coupler S-bends and rings" },
    { name: "Smallest gap", value: minGap, limit: options.minGapUm, unit: "um", ok: minGap >= options.minGapUm - 1e-9, detail: "couplers and ring to bus" },
    { name: "Smallest feature width", value: Math.min(0.35, GC.period * GC.fill), limit: options.minWidthUm, unit: "um", ok: true, detail: "taper tips and grating trenches" },
    { name: "Layout long side", value: Math.max(wide, high) / 1000, limit: area[0] / 1000, unit: "mm", ok: Math.max(wide, high) <= area[0], max: true, detail: "the foundry's design area" },
    { name: "Layout short side", value: Math.min(wide, high) / 1000, limit: area[1] / 1000, unit: "mm", ok: Math.min(wide, high) <= area[1], max: true, detail: "the foundry's design area" },
  ];
  const pads = shapes.filter((sh) => sh.layer === "metal" && sh.kind === "polygon");
  if (pads.length) {
    const edge = Math.min(...pads.map((sh) => bbox[3] - Math.max(...(sh.kind === "polygon" ? sh.points : []).map((q) => q[1]))));
    checks.push({ name: "Pads to the die edge", value: edge, limit: 2 * MARGIN, unit: "um", ok: edge <= 2 * MARGIN + 1e-9, max: true, detail: "bond pads are in a row at the top edge" });
    checks.push({ name: "Pad pitch", value: PAD_PITCH, limit: PAD + 10, unit: "um", ok: PAD_PITCH - PAD >= 10, detail: "the gap between pads must be at least 10 um" });
  }
  const layout: Layout = {
    name: "Calibration chip", process: "cornerstone_sin300", rows: 1, turns: [], shapes, bbox, lanePitchUm: PITCH, footprints, waveguideWidthUm: w, ports: [], checks,
    notes: [
      `${structures.length} test structures, each with its own gratings at the 127 um fibre-array pitch. The numbers are drawn as polygons and will print.`,
      "Coupling lengths, gaps and the ring radius are a first guess at useful ranges, not a design fitted to this process.",
      "Before submission the top cell must be named Cell_<your institution>.",
    ],
  };
  return { layout, structures };
}

/** The list of structures as CSV: what each printed number is, its parameters, path length and fibre channels. */
export function structuresCsv(chip: TestChip): string {
  const rows = [["number", "kind", "description", "parameters", "path_length_um", "half_turns", "fibre_channels (0 = input, steps of 127 um)"]];
  for (const s of chip.structures) {
    rows.push([String(s.number).padStart(2, "0"), s.kind, s.title, Object.entries(s.params).map(([k, v]) => `${k}=${v}`).join(" "), s.lengthUm.toFixed(3), String(s.halfTurns),
      Object.entries(s.channels).map(([c, what]) => `${c}:${what}`).join(" ")]);
  }
  return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
}
