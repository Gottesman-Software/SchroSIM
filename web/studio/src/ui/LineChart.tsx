// Line chart shared by the sweeps of the Analysis window: up to eight series in fixed colour order,
// a legend, recessive grid, and a crosshair that reads out every series at the nearest x.
import { useRef, useState } from "react";
import { type ImageFormat, ImageMenu, rasterize, svgMarkup } from "./imageExport";

export interface ChartSeries { name: string; values: (number | null)[] }

interface Props {
  xs: number[];
  series: ChartSeries[];
  xLabel: string;
  yLabel: string;
  /** Lower and upper bound of the y axis; values outside are drawn at the edge. */
  yRange: [number, number];
  formatY: (v: number) => string;
  formatX: (x: number, index: number) => string;
  /** Series left out of the chart (they are in the CSV). */
  dropped?: number;
  label: string;
  /** Without the copy and save buttons (in the report). */
  plain?: boolean;
}

export function ticks(lo: number, hi: number, target = 5): number[] {
  const span = hi - lo || 1, raw = span / target, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => span / s <= target + 1) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

const W = 1000, H = 300, M = { l: 58, r: 16, t: 12, b: 36 };

export function LineChart({ xs, series, xLabel, yLabel, yRange, formatY, formatX, dropped = 0, label, plain = false }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const x0 = Math.min(xs[0], xs[xs.length - 1]), x1 = Math.max(xs[0], xs[xs.length - 1]);
  const [lo, hi] = yRange[1] > yRange[0] ? yRange : [yRange[0], yRange[0] + 1];
  const px = (v: number) => M.l + ((v - x0) / (x1 - x0 || 1)) * (W - M.l - M.r);
  const py = (v: number) => H - M.b - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * (H - M.t - M.b);
  const move = (e: React.PointerEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const v = x0 + (((e.clientX - box.left) / box.width) * W - M.l) / (W - M.l - M.r) * (x1 - x0);
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - v) < Math.abs(xs[best] - v)) best = i;
    setHover(best);
  };
  // a line is broken where a value is missing
  const segments = (s: ChartSeries): string[] => {
    const out: string[] = [];
    let cur: string[] = [];
    s.values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) { if (cur.length) out.push(cur.join(" ")); cur = []; return; }
      cur.push(`${px(xs[i]).toFixed(2)},${py(v).toFixed(2)}`);
    });
    if (cur.length) out.push(cur.join(" "));
    return out;
  };
  const left = hover === null ? 0 : px(xs[hover]) / W;
  // the picture as shown: the theme's colours, with the legend drawn into it
  const picture = (format: ImageFormat): Promise<Blob> => {
    const css = getComputedStyle(ref.current!), color = (name: string) => css.getPropertyValue(name).trim();
    const { markup, width, height } = svgMarkup(ref.current!, { background: color("--panel") || "#ffffff", text: color("--text") || "#000000", legend: series.map((s, k) => ({ name: s.name, color: color(`--series-${k + 1}`) })) });
    return format === "svg" ? Promise.resolve(new Blob([markup], { type: "image/svg+xml" })) : rasterize(markup, width, height, format === "png" ? "image/png" : "image/jpeg");
  };
  return (
    <div className="sweep">
      <div className="sweep-legend">
        {series.map((s, k) => <span key={s.name}><i style={{ background: `var(--series-${k + 1})` }} />{s.name}</span>)}
        {dropped > 0 && <span className="secondary">+{dropped} more in the CSV</span>}
        {!plain && <ImageMenu name={fileSlug(label)} make={picture} />}
      </div>
      <div className="sweep-plot">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onPointerMove={move} onPointerLeave={() => setHover(null)}>
          {ticks(lo, hi).map((v) => (
            <g key={`y${v}`}>
              <line x1={M.l} x2={W - M.r} y1={py(v)} y2={py(v)} className="sweep-grid" />
              <text x={M.l - 8} y={py(v) + 3.5} textAnchor="end" className="sweep-tick">{Number(v.toPrecision(4))}</text>
            </g>
          ))}
          {ticks(x0, x1, 6).map((v) => <text key={`x${v}`} x={px(v)} y={H - M.b + 16} textAnchor="middle" className="sweep-tick">{Number(v.toPrecision(6))}</text>)}
          <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} className="sweep-axis" />
          <text x={(M.l + W - M.r) / 2} y={H - 3} textAnchor="middle" className="sweep-tick">{xLabel}</text>
          <text transform={`translate(12 ${(M.t + H - M.b) / 2}) rotate(-90)`} textAnchor="middle" className="sweep-tick">{yLabel}</text>
          {series.map((s, k) => segments(s).map((points, j) => (
            <polyline key={`${s.name}-${j}`} fill="none" stroke={`var(--series-${k + 1})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={points} />
          )))}
          {hover !== null && (
            <>
              <line x1={px(xs[hover])} x2={px(xs[hover])} y1={M.t} y2={H - M.b} className="sweep-cross" />
              {series.map((s, k) => {
                const v = s.values[hover];
                return v === null || !Number.isFinite(v) ? null : <circle key={s.name} cx={px(xs[hover])} cy={py(v)} r={4} fill={`var(--series-${k + 1})`} stroke="var(--panel)" strokeWidth={2} />;
              })}
            </>
          )}
        </svg>
        {hover !== null && (
          <div className="sweep-tip" style={left > 0.6 ? { right: `${(1 - left) * 100 + 2}%` } : { left: `${left * 100 + 2}%` }}>
            <div className="mono">{formatX(xs[hover], hover)}</div>
            {series.map((s, k) => {
              const v = s.values[hover];
              return (
                <div key={s.name} className="sweep-tip-row">
                  <i style={{ background: `var(--series-${k + 1})` }} /><b className="mono">{v === null || !Number.isFinite(v) ? "n/a" : formatY(v)}</b><span className="secondary">{s.name}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function saveText(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const fileSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "circuit";
