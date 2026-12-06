// SVG icons. Gate tiles use phase-space pictures and optics symbols; the rest stand in for the
// SF Symbols the desktop Studio uses, keyed by the same symbol names.
import type { CSSProperties } from "react";

const paths: Record<string, JSX.Element> = {
  circle: <circle cx="12" cy="12" r="7.5" />,
  "dot.scope": (<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2.4" fill="currentColor" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>),
  "line.3.horizontal.decrease.circle": (<><circle cx="12" cy="12" r="9" /><path d="M7 9h10M8.5 12.5h7M10.5 16h3" /></>),
  angle: (<><path d="M4 19h16M4 19 15 6" /><path d="M10 19a6 6 0 0 0-1.8-4.3" /></>),
  squeeze: (<><path d="M3 12h6M21 12h-6" /><path d="M6 9l3 3-3 3M18 9l-3 3 3 3" /><path d="M12 5v14" strokeDasharray="2 2" /></>),
  "arrow.triangle.branch": (<><path d="M5 20V9a4 4 0 0 1 4-4h0" /><path d="M5 12a6 6 0 0 0 6 6h8" /><path d="M16 15l3 3-3 3" /><path d="M7 3 9 5 7 7" /></>),
  "move.3d": (<><path d="M12 3v18M3 12h18" /><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></>),
  drop: <path d="M12 3.5c3 4 6 7.2 6 10.5a6 6 0 0 1-12 0c0-3.3 3-6.5 6-10.5z" />,
  flame: <path d="M12 21a6 6 0 0 0 6-6c0-3.5-2.5-5.5-3.5-8.5-.7 1.6-1.6 2.6-2.8 3.2C11.5 7.2 10 5 9 3c-.6 3.4-3 6-3 12a6 6 0 0 0 6 6z" />,
  "square.stack.3d.up": (<><path d="M12 3 4 7l8 4 8-4-8-4z" /><path d="M4 12l8 4 8-4M4 16.5l8 4 8-4" /></>),
  sparkles: (<><path d="M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6z" /><path d="M18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8z" /></>),
  hexagon: <path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z" />,
  "waveform.path.ecg": <path d="M2 12h4l2-5 3 10 3-13 2.5 8H22" />,
  scope: (<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></>),
  "switch.2": (<><path d="M4 7h10M4 17h4" /><circle cx="17" cy="7" r="3" /><circle cx="11" cy="17" r="3" /><path d="M14 17h6" /></>),
  // Gate tiles: phase-space pictures (q to the right, p up, faint axes) and optics symbols.
  "ps.vacuum": (<><path d="M12 3v18M3 12h18" opacity=".35" /><circle cx="12" cy="12" r="4" /></>),
  "ps.coherent": (<><path d="M12 3v18M3 12h18" opacity=".35" /><path d="M12 12l3.2-3.2" /><circle cx="17" cy="7" r="3.4" /></>),
  "ps.squeezed": (<><path d="M12 3v18M3 12h18" opacity=".35" /><ellipse cx="12" cy="12" rx="2.6" ry="7.6" /></>),
  "ps.rotate": (<><path d="M12 3v18M3 12h18" opacity=".35" /><path d="M20 12a8 8 0 0 0-5.2-7.5" /><path d="M18.2 5.6l-3.4-1.1 1.2-3.2" /></>),
  "ps.squeeze": (<><path d="M12 3v18" opacity=".35" /><ellipse cx="12" cy="12" rx="2.6" ry="8" /><path d="M2.5 12h4.5M5 10l2 2-2 2M21.5 12H17M19 10l-2 2 2 2" /></>),
  "ps.displace": (<><circle cx="7" cy="17" r="3.2" strokeDasharray="2 2.2" opacity=".7" /><path d="M9.8 14.2l4-4M14 13.6v-3.6h-3.6" /><circle cx="17.2" cy="6.8" r="3.2" /></>),
  "opt.bs": (<><path d="M3 12h18M12 3v18" /><path d="M6.5 17.5l11-11" strokeWidth="3" /></>),
  "opt.loss": (<><path d="M3 10h18" /><path d="M9 14l6-8" strokeWidth="2.6" /><path d="M12 10v8" opacity=".6" /><path d="M9 20.5h6" /></>),
  "opt.thermal": (<><path d="M3 13h18" /><path d="M9 17l6-8" strokeWidth="2.6" /><path d="M12 13v5" opacity=".6" /><path d="M9.5 20.5h5" /><path d="M12 10c-2-1 2-2 0-3s2-2 0-3" strokeWidth="1.4" /></>),
  "ps.fock": (<><path d="M12 3v18M3 12h18" opacity=".35" /><circle cx="12" cy="12" r="2.6" /><circle cx="12" cy="12" r="6.6" /></>),
  "ps.cat": (<><path d="M3 12h18" opacity=".35" /><circle cx="5.5" cy="12" r="3" /><circle cx="18.5" cy="12" r="3" /><path d="M10.2 9v6M12 7.5v9M13.8 9v6" strokeWidth="1.1" /></>),
  "ps.gkp": (<g fill="currentColor" stroke="none">{[6, 12, 18].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.7" />))}</g>),
  "ps.homodyne": (<><path d="M7 3v18" opacity=".35" /><path d="M3 17h18" strokeWidth="2.4" /><circle cx="15" cy="7.5" r="3" /><path d="M15 10.5V17" strokeDasharray="1.6 2" /></>),
  "ps.heterodyne": (<><path d="M7 3v18M3 17h18" strokeWidth="2.4" /><circle cx="15" cy="7.5" r="3" /><path d="M15 10.5V17M12 7.5H7" strokeDasharray="1.6 2" /></>),
  "ckt.feedforward": (<><path d="M3 15.4h7M3 18.6h7" /><path d="M10 17l3.5-3.5" /><circle cx="17" cy="9" r="4" /></>),
  "ckt.control": (<><path d="M3 10.4h8.5M3 13.6h8.5" /><rect x="12.5" y="6.5" width="8.5" height="11" rx="1.5" /><path d="M15 12h3.5" /></>),
  // photonic devices, drawn as the device (bus waveguide, ring, coupler, heater, grating, nanowire meander)
  "dev.ring": (<><path d="M3 19h18" /><circle cx="12" cy="11" r="6" /></>),
  "dev.dc": (<><path d="M3 6.5h3.5c3 0 3 4 5.5 4s2.5-4 5.5-4H21" /><path d="M3 17.5h3.5c3 0 3-4 5.5-4s2.5 4 5.5 4H21" /></>),
  "dev.mzi": (<><path d="M2.5 12H5c2.2 0 2.2-5 4.5-5h5c2.3 0 2.3 5 4.5 5h2.5" /><path d="M5 12c2.2 0 2.2 5 4.5 5h5c2.3 0 2.3-5 4.5-5" /><path d="M10 3.8h4" strokeWidth="2.6" /></>),
  "dev.heater": (<><path d="M3 16h18" /><path d="M7.5 11h9" strokeWidth="3" /><path d="M7.5 11V5.5M16.5 11V5.5" strokeWidth="1.4" /></>),
  "dev.waveguide": <path d="M3 17h4.5c4.5 0 4.5-10 9-10H21" />,
  "dev.bragg": (<><path d="M3 12h18" /><path d="M7.5 8.5v7M10.5 8.5v7M13.5 8.5v7M16.5 8.5v7" strokeWidth="1.5" /></>),
  "dev.amzi": (<><path d="M3 16h18" /><path d="M6.5 16c2 0 1.5-11 5.5-11s3.5 11 5.5 11" /></>),
  "dev.snspd": <path d="M4 5.5h13a2.2 2.2 0 0 1 0 4.4H7a2.2 2.2 0 0 0 0 4.4h10a2.2 2.2 0 0 1 0 4.4H4" />,
  // photonic components (PhotonicViews.swift systemIcon)
  "circle.dashed": <circle cx="12" cy="12" r="7.5" strokeDasharray="3 2.4" />,
  "arrow.triangle.swap": (<><path d="M4 8h13M14 5l3 3-3 3" /><path d="M20 16H7M10 13l-3 3 3 3" /></>),
  rhombus: <path d="M12 3l9 9-9 9-9-9z" />,
  "line.diagonal": <path d="M5 19 19 5" />,
  "line.3.horizontal.decrease": <path d="M4 7h16M7 12h10M10 17h4" />,
  "dot.radiowaves.left.and.right": (<><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" /></>),
  // chrome
  "square.grid.2x2": (<><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>),
  magnifyingglass: (<><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5" /></>),
  "exclamationmark.circle.fill": (<><circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" /><path d="M12 7.5v6" stroke="var(--panel)" strokeWidth="2.4" /><circle cx="12" cy="16.6" r="1.3" fill="var(--panel)" stroke="none" /></>),
  xmark: <path d="M6 6l12 12M18 6 6 18" />,
  function: <path d="M14.5 4.5c-2 0-3 1-3.4 3L9.5 17c-.4 2-1.4 2.6-3 2.6M7.5 10.5h7M14 13l5 5M19 13l-5 5" />,
  "play.fill": <path d="M8 5.5v13l10-6.5-10-6.5z" fill="currentColor" />,
  checkmark: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  hammer: (<><path d="M13 7 4.5 15.5a2 2 0 0 0 2.8 2.8L16 9.8" /><path d="M12 5.5 15 3l6 6-2.5 3-2-2-1.6 1.4-3.3-3.3L13 7z" /></>),
  "chart.bar": <path d="M5 19V11M10 19V6M15 19v-9M20 19V14M3 20.5h18" />,
  trash: (<><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" /><path d="M10 10.5v6M14 10.5v6" /></>),
  "square.and.arrow.up": (<><path d="M12 15V3.5M8 7.5l4-4 4 4" /><path d="M6.5 11H5v9.5h14V11h-1.5" /></>),
  "moon": <path d="M20 14.2A8.3 8.3 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2z" />,
  "moon.fill": <path d="M20 14.2A8.3 8.3 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2z" fill="currentColor" />,
  "ellipsis": (<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></g>),
  "atom": (<><circle cx="12" cy="12" r="1.6" fill="currentColor" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(60 12 12)" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(120 12 12)" /></>),
};

export function Icon({ name, size = 16, style, weight = 1.9 }: { name: string; size?: number; style?: CSSProperties; weight?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight}
      strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden="true">
      {paths[name] ?? paths.circle}
    </svg>
  );
}

/** Icon per photonic component kind. */
export const componentIcon: Record<string, string> = {
  ring_sfwm: "dev.ring",
  directional_coupler: "dev.dc",
  mzi: "dev.mzi",
  phase_shifter: "dev.heater",
  waveguide: "dev.waveguide",
  bragg_filter: "dev.bragg",
  amzi_demux: "dev.amzi",
  snspd: "dev.snspd",
};
