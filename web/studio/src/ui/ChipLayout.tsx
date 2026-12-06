// 2D chip-layout view: the circuit drawn as a photonic die (waveguides, rings, couplers, MZIs with
// heaters, Bragg gratings, AMZI delay arms, SNSPD meanders). Geometry is schematic, not to scale;
// slots run left to right and lanes top to bottom, as on the WorkSpace grid.
import type { ReactNode } from "react";
import { type CanvasGate, type CircuitDoc, gateInfo } from "../engine/circuit";
import { type PhotonicComponent, kindInfo, value } from "../engine/photonic";
import { componentTint } from "./theme";

const W = 150, LH = 64, LEFT = 96, TOP = 64, RIGHT = 80, BOTTOM = 56, G = 4;
const cx = (slot: number) => LEFT + slot * W;
const ly = (mode: number) => TOP + mode * LH + LH / 2;
const ROUTED = new Set(["directional_coupler", "mzi", "amzi_demux"]);

/** Cubic S-bend from (x1,y1) to (x2,y2), continuing a path. */
const sb = (x1: number, y1: number, x2: number, y2: number) => `C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;

/** Two waveguides that bend together, run side by side, and part again between x1 and x2. */
function couplerPaths(x1: number, x2: number, ya: number, yb: number): string[] {
  const ym = (ya + yb) / 2, b = Math.min(28, (x2 - x1) * 0.38);
  return [
    `M${x1},${ya} ${sb(x1, ya, x1 + b, ym - G)} L${x2 - b},${ym - G} ${sb(x2 - b, ym - G, x2, ya)}`,
    `M${x1},${yb} ${sb(x1, yb, x1 + b, ym + G)} L${x2 - b},${ym + G} ${sb(x2 - b, ym + G, x2, yb)}`,
  ];
}

function Heater({ x1, x2, y, label }: { x1: number; x2: number; y: number; label?: string }) {
  const pad = 9;
  return (
    <g>
      <line x1={x1 + 2} y1={y - 4} x2={x1 + 2} y2={y - 15} stroke="var(--chip-metal)" strokeWidth={1.4} />
      <line x1={x2 - 2} y1={y - 4} x2={x2 - 2} y2={y - 15} stroke="var(--chip-metal)" strokeWidth={1.4} />
      <rect x={x1 - pad / 2 + 2} y={y - 15 - pad} width={pad} height={pad} rx={1.5} fill="var(--chip-metal)" />
      <rect x={x2 - pad / 2 - 2} y={y - 15 - pad} width={pad} height={pad} rx={1.5} fill="var(--chip-metal)" />
      <rect x={x1} y={y - 4} width={x2 - x1} height={8} rx={2} fill="var(--chip-metal)" opacity={0.85} />
      {label && <text x={(x1 + x2) / 2} y={y + 16} className="chip-small" textAnchor="middle">{label}</text>}
    </g>
  );
}

function Wg({ d }: { d: string }) {
  return (
    <>
      <path d={d} className="chip-wg-glow" />
      <path d={d} className="chip-wg" />
    </>
  );
}

function componentShape(c: PhotonicComponent): ReactNode {
  const x0 = cx(c.slot), x1 = x0 + W;
  const ya = ly(c.mode), yb = ly(c.mode + c.span - 1), ym = (ya + yb) / 2;
  const f2 = (v: number) => v.toFixed(2);
  switch (c.kind) {
    case "ring_sfwm": {
      const r = (yb - ya) / 2 - 5.5;
      return (
        <>
          <Wg d={`M${x0},${ya} L${x1},${ya}`} />
          <Wg d={`M${x0},${yb} L${x1},${yb}`} />
          <circle cx={x0 + W / 2} cy={ym} r={r} className="chip-wg-glow" />
          <circle cx={x0 + W / 2} cy={ym} r={r} className="chip-wg" />
          <path d={`M${x0 + W / 2 - r - 9},${ym} a${r + 9},${r + 9} 0 0 1 ${2 * (r + 9)},0`} fill="none" stroke="var(--chip-metal)" strokeWidth={2.4} opacity={0.75} />
          <text x={x0 + W / 2} y={ym + 3.5} className="chip-small" textAnchor="middle">λp</text>
        </>
      );
    }
    case "directional_coupler": {
      const [u, l] = couplerPaths(x0, x1, ya, yb);
      return <><Wg d={u} /><Wg d={l} /></>;
    }
    case "mzi": {
      const c1 = x0 + W * 0.34, c2 = x0 + W * 0.66, end = x0 + W * 0.86;
      const [u1, l1] = couplerPaths(x0, c1, ya, yb);
      const [u2, l2] = couplerPaths(c2, end, ya, yb);
      return (
        <>
          <Wg d={u1} /><Wg d={l1} /><Wg d={u2} /><Wg d={l2} />
          <Wg d={`M${c1},${ya} L${c2},${ya} M${c1},${yb} L${c2},${yb} M${end},${ya} L${x1},${ya} M${end},${yb} L${x1},${yb}`} />
          <Heater x1={c1 + 6} x2={c2 - 6} y={ya} label={`θ ${f2(value(c, "theta_rad"))}`} />
          <rect x={end + 3} y={yb - 4} width={x1 - end - 6} height={8} rx={2} fill="var(--chip-metal)" opacity={0.85} />
          <text x={(end + x1) / 2} y={yb + 16} className="chip-small" textAnchor="middle">φ {f2(value(c, "phi_rad"))}</text>
        </>
      );
    }
    case "amzi_demux": {
      const c1 = x0 + W * 0.3, c2 = x0 + W * 0.7, d = Math.min(24, LH * 0.38);
      const [u1, l1] = couplerPaths(x0, c1, ya, yb);
      const [u2, l2] = couplerPaths(c2, x1, ya, yb);
      const delay = `M${c1},${yb} C${c1 + 12},${yb} ${c1 + 6},${yb + d} ${c1 + 20},${yb + d} L${c2 - 20},${yb + d} C${c2 - 6},${yb + d} ${c2 - 12},${yb} ${c2},${yb}`;
      return (
        <>
          <Wg d={u1} /><Wg d={l1} /><Wg d={u2} /><Wg d={l2} />
          <Wg d={`M${c1},${ya} L${c2},${ya}`} /><Wg d={delay} />
          <Heater x1={c1 + 8} x2={c2 - 8} y={ya} />
          <text x={(c1 + c2) / 2} y={yb + d + 13} className="chip-small" textAnchor="middle">ΔL {value(c, "delta_length_um").toFixed(0)} µm</text>
        </>
      );
    }
    case "phase_shifter":
      return (
        <>
          <Wg d={`M${x0},${ya} L${x1},${ya}`} />
          <Heater x1={x0 + W * 0.25} x2={x0 + W * 0.75} y={ya} label={`φ ${f2(value(c, "phase_rad"))}`} />
        </>
      );
    case "waveguide": {
      const len = value(c, "length_um");
      return (
        <>
          {Array.from({ length: c.span }, (_, k) => {
            const y = ly(c.mode + k);
            const loops = len >= 1500 ? Math.min(5, Math.max(1, Math.round(len / 1200))) : 0;
            if (!loops) return <Wg key={k} d={`M${x0},${y} L${x1},${y}`} />;
            const a = x0 + W * 0.2, b = x0 + W * 0.8, step = (b - a) / loops, h = Math.min(16, LH * 0.26);
            let d = `M${x0},${y} L${a},${y}`;
            for (let i = 0; i < loops; i++) {
              const s = a + i * step;
              d += ` C${s + step * 0.1},${y - h} ${s + step * 0.4},${y - h} ${s + step / 2},${y} C${s + step * 0.6},${y + h} ${s + step * 0.9},${y + h} ${s + step},${y}`;
            }
            return <Wg key={k} d={`${d} L${x1},${y}`} />;
          })}
          <text x={x0 + W / 2} y={ya - 14} className="chip-small" textAnchor="middle">{len.toFixed(0)} µm</text>
        </>
      );
    }
    case "bragg_filter":
      return (
        <>
          {Array.from({ length: c.span }, (_, k) => {
            const y = ly(c.mode + k);
            const teeth = [];
            for (let x = x0 + W * 0.2; x < x0 + W * 0.8; x += 4.5) teeth.push(<rect key={x} x={x} y={y - 6} width={2} height={12} fill="var(--chip-wg)" opacity={0.85} />);
            return <g key={k}><Wg d={`M${x0},${y} L${x1},${y}`} />{teeth}</g>;
          })}
        </>
      );
    case "snspd": {
      const m0 = x0 + W * 0.36, m1 = x0 + W * 0.62, h = 11;
      let d = `M${m0},${ya}`;
      const n = 7, step = (m1 - m0) / n;
      for (let i = 0; i < n; i++) d += ` L${m0 + i * step},${ya + (i % 2 ? h : -h)} L${m0 + (i + 1) * step},${ya + (i % 2 ? h : -h)}`;
      return (
        <>
          <Wg d={`M${x0},${ya} L${m0},${ya}`} />
          <rect x={m0 - 4} y={ya - h - 4} width={m1 - m0 + 8} height={2 * h + 8} rx={3} fill="var(--chip-det)" opacity={0.12} />
          <path d={d} fill="none" stroke="var(--chip-det)" strokeWidth={1.6} strokeLinejoin="round" />
          <line x1={m1} y1={ya - h} x2={x0 + W * 0.78} y2={ya - 12} stroke="var(--chip-metal)" strokeWidth={1.4} />
          <line x1={m1} y1={ya + h} x2={x0 + W * 0.78} y2={ya + 12} stroke="var(--chip-metal)" strokeWidth={1.4} />
          <rect x={x0 + W * 0.78} y={ya - 20} width={14} height={14} rx={2} fill="var(--chip-metal)" />
          <rect x={x0 + W * 0.78} y={ya + 6} width={14} height={14} rx={2} fill="var(--chip-metal)" />
        </>
      );
    }
  }
}

function gateShape(g: CanvasGate): ReactNode {
  const x0 = cx(g.slot), x1 = x0 + W, info = gateInfo(g.kind);
  if (g.kind === "beam_splitter") {
    const ya = ly(Math.min(g.mode, g.mode2 ?? g.mode + 1)), yb = ly(Math.max(g.mode, g.mode2 ?? g.mode + 1));
    const [u, l] = couplerPaths(x0, x1, ya, yb);
    return <><Wg d={u} /><Wg d={l} /><text x={x0 + W / 2} y={(ya + yb) / 2 + 18} className="chip-small" textAnchor="middle">BS θ {g.a.toFixed(2)}</text></>;
  }
  const y = ly(g.mode);
  if (g.kind === "phase") return <><Wg d={`M${x0},${y} L${x1},${y}`} /><Heater x1={x0 + W * 0.3} x2={x0 + W * 0.7} y={y} label={`Rz ${g.a.toFixed(2)}`} /></>;
  return (
    <>
      <Wg d={`M${x0},${y} L${x1},${y}`} />
      <rect x={x0 + W / 2 - 20} y={y - 10} width={40} height={20} rx={6} fill="color-mix(in srgb, var(--accent) 22%, var(--chip-die))" stroke="var(--accent)" strokeWidth={1.2} />
      <text x={x0 + W / 2} y={y + 4} className="chip-gate" textAnchor="middle">{info.symbol}</text>
    </>
  );
}

interface Props { doc: CircuitDoc; selected: string | null; zoom: number; onSelect: (id: string | null) => void }

export function ChipLayout({ doc, selected, zoom, onSelect }: Props) {
  const width = LEFT + doc.slots * W + RIGHT, height = TOP + doc.modes * LH + BOTTOM;

  // Lane waveguides between devices. Couplers, MZIs and AMZIs draw their own routing; a lane ends at
  // an SNSPD until the next device on it.
  const occupied = new Map<string, string>();
  for (const c of doc.components) for (let k = 0; k < c.span; k++) occupied.set(`${c.mode + k}:${c.slot}`, c.kind);
  for (const g of doc.gates) for (const m of g.kind === "beam_splitter" ? [g.mode, g.mode2 ?? g.mode + 1] : [g.mode]) occupied.set(`${m}:${g.slot}`, "gate");
  const lanePaths: string[] = [];
  const outputs: number[] = [];
  for (let m = 0; m < doc.modes; m++) {
    let ended = false;
    for (let s = 0; s < doc.slots; s++) {
      const k = occupied.get(`${m}:${s}`);
      if (k) { ended = k === "snspd"; continue; }
      if (!ended) lanePaths.push(`M${cx(s)},${ly(m)} L${cx(s) + W},${ly(m)}`);
    }
    if (!ended) outputs.push(m);
  }

  const footprint = (id: string, x: number, y: number, w: number, h: number, tint: string, label: string, sub?: string) => {
    const sel = selected === id;
    return (
      <g key={`fp-${id}`} className="chip-fp" onClick={(e) => { e.stopPropagation(); onSelect(id); }}>
        <rect x={x + 3} y={y + 3} width={w - 6} height={h - 6} rx={8} fill={`color-mix(in srgb, ${tint} ${sel ? 16 : 8}%, transparent)`}
          stroke={sel ? "var(--accent)" : `color-mix(in srgb, ${tint} 55%, transparent)`} strokeWidth={sel ? 2 : 1} strokeDasharray={sel ? undefined : "4 3"} />
        <text x={x + 9} y={y + 14} className="chip-label" fill={tint}>{label}</text>
        {sub && <text x={x + w - 9} y={y + 14} className="chip-small" textAnchor="end">{sub}</text>}
      </g>
    );
  };

  const fps: ReactNode[] = [];
  for (const c of doc.components) {
    const tint = componentTint[c.kind];
    fps.push(footprint(c.id, cx(c.slot), TOP + c.mode * LH, W, c.span * LH, tint, c.label || kindInfo(c.kind).symbol, ROUTED.has(c.kind) ? kindInfo(c.kind).symbol : undefined));
  }
  for (const g of doc.gates) {
    const lo = g.kind === "beam_splitter" ? Math.min(g.mode, g.mode2 ?? g.mode + 1) : g.mode;
    const hi = g.kind === "beam_splitter" ? Math.max(g.mode, g.mode2 ?? g.mode + 1) : g.mode;
    fps.push(footprint(g.id, cx(g.slot), TOP + lo * LH, W, (hi - lo + 1) * LH, "var(--accent)", gateInfo(g.kind).name));
  }

  return (
    <div style={{ width: width * zoom, height: height * zoom }}>
      <svg className="chip-svg" width={width * zoom} height={height * zoom} viewBox={`0 0 ${width} ${height}`} onClick={() => onSelect(null)}>
        <defs>
          <pattern id="chip-dots" width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.7" fill="var(--chip-edge)" />
          </pattern>
        </defs>
        <rect x={14} y={30} width={width - 28} height={height - 44} rx={10} fill="var(--chip-die)" stroke="var(--chip-edge)" strokeWidth={1.5} />
        <rect x={14} y={30} width={width - 28} height={height - 44} rx={10} fill="url(#chip-dots)" opacity={0.6} />
        <text x={16} y={20} className="chip-title">{doc.name}</text>
        <text x={width - 16} y={20} className="chip-small" textAnchor="end">schematic layout · not to scale · {doc.modes} lanes · {doc.components.length} devices</text>
        {Array.from({ length: doc.modes }, (_, m) => (
          <g key={`gc${m}`}>
            <text x={24} y={ly(m) + 4} className="chip-small">M{m}</text>
            <path d={`M${LEFT - 30},${ly(m) - 9} L${LEFT - 6},${ly(m) - 1.5} L${LEFT - 6},${ly(m) + 1.5} L${LEFT - 30},${ly(m) + 9} Z`} fill="var(--chip-wg)" opacity={0.35} />
            {[0, 4, 8].map((o) => <path key={o} d={`M${LEFT - 34 - o},${ly(m) - 9 - o / 2} q-5,${9 + o / 2} 0,${18 + o}`} fill="none" stroke="var(--chip-wg)" strokeWidth={1.4} opacity={0.7} />)}
            <Wg d={`M${LEFT - 6},${ly(m)} L${LEFT},${ly(m)}`} />
          </g>
        ))}
        {outputs.map((m) => {
          const x = LEFT + doc.slots * W;
          return (
            <g key={`out${m}`}>
              <path d={`M${x},${ly(m) - 1.5} L${x + 24},${ly(m) - 9} L${x + 24},${ly(m) + 9} L${x},${ly(m) + 1.5} Z`} fill="var(--chip-wg)" opacity={0.35} />
              {[0, 4, 8].map((o) => <path key={o} d={`M${x + 28 + o},${ly(m) - 9 - o / 2} q5,${9 + o / 2} 0,${18 + o}`} fill="none" stroke="var(--chip-wg)" strokeWidth={1.4} opacity={0.7} />)}
            </g>
          );
        })}
        {fps}
        <g pointerEvents="none">
          {lanePaths.map((d, i) => <Wg key={i} d={d} />)}
          {doc.components.map((c) => <g key={c.id}>{componentShape(c)}</g>)}
          {doc.gates.map((g) => <g key={g.id}>{gateShape(g)}</g>)}
        </g>
        <g transform={`translate(${width - 140}, ${height - 26})`}>
          <line x1={0} x2={100} y1={0} y2={0} stroke="var(--chip-text)" strokeWidth={1.5} />
          <line x1={0} x2={0} y1={-4} y2={4} stroke="var(--chip-text)" strokeWidth={1.5} />
          <line x1={100} x2={100} y1={-4} y2={4} stroke="var(--chip-text)" strokeWidth={1.5} />
          <text x={50} y={-6} className="chip-small" textAnchor="middle">1 slot</text>
        </g>
      </svg>
    </div>
  );
}
