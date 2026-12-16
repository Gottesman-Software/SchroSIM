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

// The sweeps are computed from the process figures the simulator uses (calibrationProcess below):
// coupler lengths so that the split runs from almost nothing through 50:50 to full transfer and
// beyond, ring gaps so that the coupling runs from four times the round-trip loss to a quarter of it.
// The loss and group index are the foundry's and its kit's; the coupler constants (kappa0 and its
// decay with the gap) are the simulator's defaults, which this chip is there to measure.

import { GC, GC_LENGTH, type Layout, type LayoutCheck, type Shape, defaultGdsOptions, layoutProcesses, sbendLength, sbendRadius } from "./gds";
import { type PhotonicProcess, dcTheta, defaultProcess, processPresets } from "./photonic";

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
  /** Where a fibre lands on each grating: the middle of its teeth, in the layout's (GDS) coordinates, um. */
  gratings: GratingSite[];
}
/** One grating coupler of a structure. The waveguide leaves every grating towards +x. */
export interface GratingSite { channel: number; role: string; x: number; y: number }
/** The die is the foundry's design area (the floorplan rectangle), in the layout's coordinates: [x0, y0, x1, y1], um. */
export interface TestChip { layout: Layout; structures: TestStructure[]; die: [number, number, number, number] }

/** The process figures the sweeps are computed from: the simulator's defaults with the CORNERSTONE SiN 300 nm preset. */
export const calibrationProcess = (): PhotonicProcess => ({ ...defaultProcess(), ...processPresets.find((x) => x.id === "cornerstone_sin300")!.values });

/** Wavelength the ring figures are quoted at, um. */
const WAVELENGTH = 1.55;
/** Gap of the main coupler sweep, um. */
const COUPLER_GAP = 0.3;
/** Coupler angles of the length sweep: no straight section (the bends alone), then towards 50:50 (pi/4), full transfer (pi/2) and past it. */
export const COUPLER_ANGLES = [0, Math.PI / 8, Math.PI / 4, (3 * Math.PI) / 8, Math.PI / 2, (3 * Math.PI) / 4];
/** Ring sweep: coupling to the bus per round trip, as a multiple of the loss per round trip (1 is critical coupling). */
export const RING_COUPLING_RATIOS = [4, 2, 1, 0.5, 0.25];
const RING_RADIUS = 113;

/**
 * Straight length that couples as much as two waveguides which part with radius of curvature `r` each way from
 * their closest point (um). With kappa = kappa0 exp(-gap / decay) and a gap that opens as z^2 / (2 r), the
 * coupling integrated along z is kappa at the closest point times sqrt(2 pi r decay).
 */
export const partingLength = (p: PhotonicProcess, r: number) => Math.sqrt(2 * Math.PI * r * p.dc_g_decay_um);

/** A coupler with straight length for a target angle: the length, and what the model expects of it. */
export function couplerFor(p: PhotonicProcess, gap: number, angle: number, bendRadius: number) {
  // each waveguide bends away with `bendRadius`, so the gap opens twice as fast: r = bendRadius / 2; half of it at each end
  const bends = partingLength(p, bendRadius / 2), perUm = dcTheta(p, gap, 1);
  const length = Math.round(Math.max(0, angle / perUm - bends) * 1000) / 1000, theta = perUm * (length + bends);
  return { length, bends, theta, cross: Math.sin(theta) ** 2 };
}

/** A ring whose coupling to the bus is `ratio` times its round-trip loss: the gap, and what the model expects of it. */
export function ringFor(p: PhotonicProcess, radius: number, ratio: number, minGap: number) {
  const round = 2 * Math.PI * radius, loss = 1 - 10 ** (-(p.propagation_loss_dB_per_cm * round) / 1e5);
  const reach = partingLength(p, radius), angle = Math.asin(Math.sqrt(Math.min(1, ratio * loss)));
  // kappa0 exp(-gap / decay) * reach = angle, rounded to 5 nm and kept above the smallest gap allowed
  const gap = Math.max(minGap, Math.round((-p.dc_g_decay_um * Math.log(angle / (p.dc_kappa0_per_um * reach))) / 0.005) * 0.005);
  const coupling = Math.sin(dcTheta(p, gap, reach)) ** 2, a = Math.sqrt(1 - loss), t = Math.sqrt(1 - coupling);
  return {
    gap: Math.round(gap * 1000) / 1000, loss, coupling, ratio: coupling / loss,
    loadedQ: (2 * Math.PI * p.group_index * round) / (WAVELENGTH * (coupling + loss)),
    extinctionDB: -10 * Math.log10(Math.max(1e-12, ((a - t) / (1 - a * t)) ** 2)),
  };
}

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
  const w = options.waveguideWidthUm, RMIN = options.minBendRadiusUm, R = PITCH / 2, process = calibrationProcess();
  const fix = (v: number, digits = 3) => Number(v.toFixed(digits));

  /** Middle of a grating's teeth, relative to the start of its waveguide: where the fibre is aligned to. */
  const GRATING_CENTRE_X = -GC.taper - (GC.periods * GC.period) / 2;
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
  const twoOutput = (gap: number, angle: number, heater = 0): Block => {
    const shapes: Shape[] = [], s = heater > 0 ? 100 : 30; // distance between the two waveguides away from the coupler
    const dy = s / 2 - (gap + w) / 2, lb = Math.max(sbendLength(dy, 2 * RMIN), 20), couplers = heater > 0 ? 2 : 1;
    // the straight length for the wanted angle, less what the S-bends on both sides already couple
    const design = couplerFor(process, gap, angle, sbendRadius(lb, dy)), lc = design.length;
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
    const expected = { bend_equivalent_um: fix(design.bends), expected_angle_rad: fix(design.theta, 4), expected_cross_fraction: fix(design.cross) };
    const title = heater > 0
      ? `Interferometer: two couplers (gap ${gap} um, length ${lc} um) and a ${heater} um heater on one arm`
      : `Coupler: gap ${gap} um, coupling length ${lc} um`;
    return block(heater > 0 ? "mzi" : "coupler", title, heater > 0
      ? { gap_um: gap, coupling_length_um: lc, ...expected, heater_length_um: heater, pad_um: PAD, pad_pitch_um: PAD_PITCH }
      : { gap_um: gap, coupling_length_um: lc, ...expected },
      shapes, upper, { 0: "in", [crossCh]: "cross", [throughCh]: "through" }, [lower], gap);
  };

  const ring = (ratio: number, radius: number): Block => {
    const design = ringFor(process, radius, ratio, options.minGapUm), gap = design.gap;
    const shapes: Shape[] = [], xr = 120 + radius, cy = radius + w + gap, n = 256;
    const r = new Route(0, 0).straight(xr + radius + 60).turn(R, -180).straight(xr + radius + 60);
    wg(shapes, r);
    shapes.push({ kind: "path", layer: "waveguide", width: w, points: Array.from({ length: n + 1 }, (_, i) => [xr + radius * Math.cos((2 * Math.PI * i) / n), cy + radius * Math.sin((2 * Math.PI * i) / n)] as Point) });
    const b = block("ring", `Ring: radius ${radius} um, gap ${gap} um to the bus`, {
      gap_um: gap, radius_um: radius, expected_coupling_over_loss: fix(design.ratio), expected_loaded_Q: Math.round(design.loadedQ / 1000) * 1000, expected_extinction_dB: fix(design.extinctionDB, 1),
    }, shapes, r, { 0: "in", 1: "out" }, [], gap);
    b.minRadius = Math.min(b.minRadius, radius);
    return b;
  };

  const blocks: Block[][] = [
    // column 1: propagation and bend loss. Every cut-back has the same bends; only the straights differ.
    [...[500, 1500, 3000, 5000].map((s) => serpentine("cutback", s, 10, R)), serpentine("bends", 200, 40, RMIN)],
    // column 2: the heated interferometer first, so that its pads are at the top edge of the die; then gratings, couplers, rings
    // The interferometer's couplers are 50:50 for the best fringe contrast. The coupler sweep is in length at one gap;
    // two more couplers at 50:50, at the smallest gap allowed and at a wider one, measure how coupling falls with the gap.
    [twoOutput(COUPLER_GAP, Math.PI / 4, 300), loopback(), loopback(),
      ...COUPLER_ANGLES.map((angle) => twoOutput(COUPLER_GAP, angle)), twoOutput(options.minGapUm, Math.PI / 4), twoOutput(COUPLER_GAP + 0.1, Math.PI / 4),
      ...RING_COUPLING_RATIOS.map((ratio) => ring(ratio, RING_RADIUS))],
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
      const gratings = Object.entries(b.channels).map(([ch, role]) => ({ channel: Number(ch), role, x: fix(GRATING_CENTRE_X + dx), y: fix(-Number(ch) * PITCH + dy) }));
      structures.push({ number, kind: b.kind, title: b.title, params: b.params, lengthUm: b.lengthUm, halfTurns: b.halfTurns, channels: b.channels, bbox, gratings });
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
  const die: [number, number, number, number] = wide <= area[0] && high <= area[1] ? [bbox[0], bbox[3] - area[1], bbox[0] + area[0], bbox[3]] : bbox;
  shapes.push({ kind: "polygon", layer: "floorplan", points: rect(...die) });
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
      `Coupler lengths and ring gaps are computed from the simulator's process figures (${process.propagation_loss_dB_per_cm} dB/cm, group index ${process.group_index}, coupling ${process.dc_kappa0_per_um} per um falling by e every ${process.dc_g_decay_um} um of gap). The coupling figures are the simulator's defaults, not measurements of this process: the sweeps are wide so that the measured values fall inside them.`,
      "Before submission the top cell must be named Cell_<your institution>.",
    ],
  };
  return { layout, structures, die };
}

/**
 * The list of structures as CSV: what each printed number is, its parameters, path length, and where the fibres go.
 * Grating positions are measured from the lower-left corner of the die (the foundry's design area), so that a probe
 * station can take them as offsets within a die; the GDS coordinates are given too, to check against the layout.
 */
export function structuresCsv(chip: TestChip): string {
  const [dx, dy] = [chip.die[0], chip.die[1]], um = (v: number) => v.toFixed(3);
  const rows = [["number", "kind", "description", "parameters", "path_length_um", "half_turns", "fibre_channels (0 = input, steps of 127 um)",
    "input_grating_x_um", "input_grating_y_um", "gratings (channel:role@x;y, um from the die's lower-left corner)", "input_grating_gds_x_um", "input_grating_gds_y_um"]];
  for (const s of chip.structures) {
    const input = s.gratings.find((g) => g.channel === 0)!;
    rows.push([String(s.number).padStart(2, "0"), s.kind, s.title, Object.entries(s.params).map(([k, v]) => `${k}=${v}`).join(" "), s.lengthUm.toFixed(3), String(s.halfTurns),
      Object.entries(s.channels).map(([c, what]) => `${c}:${what}`).join(" "),
      um(input.x - dx), um(input.y - dy), s.gratings.map((g) => `${g.channel}:${g.role}@${um(g.x - dx)};${um(g.y - dy)}`).join(" "), um(input.x), um(input.y)]);
  }
  const notes = [
    `# die: ${um(chip.die[2] - chip.die[0])} x ${um(chip.die[3] - chip.die[1])} um, lower-left corner at GDS (${um(dx)}, ${um(dy)})`,
    "# grating position = middle of the grating teeth; every waveguide leaves its grating towards +x; channels step down (-y) by 127 um",
  ];
  return notes.join("\n") + "\n" + rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
}
