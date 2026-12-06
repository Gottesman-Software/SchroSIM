// Desktop tints (PhotonicViews.swift `tint`) as CSS variables, so they follow the White/Black theme.
export const componentTint: Record<string, string> = {
  ring_sfwm: "var(--pink)",
  directional_coupler: "var(--teal)",
  mzi: "var(--indigo)",
  phase_shifter: "var(--orange)",
  waveguide: "var(--gray)",
  bragg_filter: "var(--brown)",
  amzi_demux: "var(--purple)",
  snspd: "var(--green)",
};

export const sectionTitle: Record<string, string> = {
  source: "Source & State Prep",
  gaussian: "Gaussian Ops",
  nonGaussian: "Non-Gaussian Ops",
  channels: "Channels",
  measurements: "Measurements",
  control: "Control",
};

export function fmt(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return "—";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(2);
  return String(+v.toFixed(digits));
}
