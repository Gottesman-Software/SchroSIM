// Photonic component layer, ported from core-swift/Sources/schrosim-studio/PhotonicComponents.swift.
// Each component expands to SchroSIM IR gates in the same order as the desktop Studio and the
// qpp-netlist compiler, so the two Studios give identical circuits for the same layout.

import { type SpectralParams, schmidtDecomposition } from "./spectral";
import type { IRGate } from "./gaussian";

const PI = Math.PI;

// ---------------------------------------------------------------- process

export interface PhotonicProcess {
  propagation_loss_dB_per_cm: number;
  group_index: number;
  /** Directional-coupler coupling model kappa(g) = kappa0 exp(-g / g_decay). */
  dc_kappa0_per_um: number;
  dc_g_decay_um: number;
  heater_P_pi_mW: number;
  mzi_extinction_min_dB: number;
  /** Pump pulse energy launched into the chip (fibre side of the edge coupler). */
  pump_energy_nJ_at_fibre: number;
  max_squeezing_r: number;
  /** Extra loss of the coupler that brings the pump from the fibre onto the chip (0 when the circuit already accounts for it). */
  input_coupler_loss_dB: number;
  /** Loss of the coupler between the chip and each detector, for a detector that is off the chip. */
  output_coupler_loss_dB: number;
  /** Drop every on-chip loss (detector efficiency still applies). */
  lossless: boolean;
  /** Loaded linewidth (FWHM) of the ring's signal and idler resonances. */
  ring_linewidth_GHz: number;
  /** Loaded linewidth (FWHM) of the ring's pump resonance. */
  pump_linewidth_GHz: number;
  /** Pump pulse duration (intensity FWHM, transform-limited Gaussian). 0 = much broader than the resonances. */
  pump_pulse_fwhm_ps: number;
  /** Relative change of the coupler angle per nm of wavelength (used by wavelength sweeps; 0 = wavelength-independent couplers). */
  dc_dispersion_per_nm: number;
  /** Simulate every Schmidt (spectral) mode of the ring sources instead of a single mode. */
  spectral_modes: boolean;
}

export const defaultProcess = (): PhotonicProcess => ({
  propagation_loss_dB_per_cm: 0.0158,
  group_index: 2.1112,
  dc_kappa0_per_um: 0.0957,
  dc_g_decay_um: 0.2,
  heater_P_pi_mW: 49.0,
  mzi_extinction_min_dB: 50.0,
  pump_energy_nJ_at_fibre: 0.5,
  max_squeezing_r: 1.5,
  input_coupler_loss_dB: 0,
  output_coupler_loss_dB: 0,
  lossless: false,
  ring_linewidth_GHz: 1.0,
  pump_linewidth_GHz: 1.0,
  pump_pulse_fwhm_ps: 200,
  dc_dispersion_per_nm: 0,
  spectral_modes: false,
});

/** Published figures of a fabrication process, to set the process values in one step. */
export interface ProcessPreset { id: string; name: string; source: string; note: string; values: Partial<PhotonicProcess> }
export const processPresets: ProcessPreset[] = [
  {
    id: "cornerstone_sin300", name: "CORNERSTONE SiN 300 nm",
    source: "CORNERSTONE SiN 300 nm MPW #11 design guidelines (July 2025) and the device models of gdsfactory/cspdk",
    note: "Loss and heater power are the foundry's upper limits (under 0.6 dB/cm, under 175 mW per pi); the group index and the 6 dB grating couplers are the kit's model values. Coupler strengths and device insertion losses are not changed.",
    values: { propagation_loss_dB_per_cm: 0.6, group_index: 1.95, heater_P_pi_mW: 175, input_coupler_loss_dB: 6, output_coupler_loss_dB: 6 },
  },
];

export interface ProcessField {
  key: Exclude<keyof PhotonicProcess, "lossless" | "spectral_modes">;
  label: string;
  unit: string;
  min: number;
  max: number;
}

export const processFields: ProcessField[] = [
  { key: "propagation_loss_dB_per_cm", label: "Propagation loss", unit: "dB/cm", min: 0, max: 10 },
  { key: "group_index", label: "Group index", unit: "", min: 1, max: 5 },
  { key: "dc_kappa0_per_um", label: "Coupler kappa0", unit: "1/um", min: 0, max: 1 },
  { key: "dc_g_decay_um", label: "Coupler gap decay", unit: "um", min: 0.01, max: 2 },
  { key: "heater_P_pi_mW", label: "Heater P_pi", unit: "mW", min: 0, max: 500 },
  { key: "mzi_extinction_min_dB", label: "MZI extinction spec", unit: "dB", min: 0, max: 100 },
  { key: "pump_energy_nJ_at_fibre", label: "Pump energy at fibre", unit: "nJ", min: 0, max: 10 },
  { key: "max_squeezing_r", label: "Squeezing limit r", unit: "", min: 0, max: 5 },
  { key: "input_coupler_loss_dB", label: "Coupler loss, fibre to chip (pump)", unit: "dB", min: 0, max: 20 },
  { key: "output_coupler_loss_dB", label: "Coupler loss, chip to detector", unit: "dB", min: 0, max: 20 },
  { key: "dc_dispersion_per_nm", label: "Coupler dispersion (wavelength sweeps)", unit: "1/nm", min: -0.05, max: 0.05 },
];

/** Spectral parameters of the ring sources (shared by all rings on the chip). */
export const spectralFields: ProcessField[] = [
  { key: "ring_linewidth_GHz", label: "Ring linewidth (signal, idler)", unit: "GHz", min: 0.05, max: 20 },
  { key: "pump_linewidth_GHz", label: "Ring linewidth (pump)", unit: "GHz", min: 0.05, max: 50 },
  { key: "pump_pulse_fwhm_ps", label: "Pump pulse duration", unit: "ps", min: 0, max: 5000 },
];

/** Speed of light in um GHz. */
export const C_UM_GHZ = 299792.458;

/** Offset from the design wavelength at which a circuit is evaluated (both zero at the design point). */
export interface Detuning { detuningGHz: number; shiftNm: number }
export const onDesign: Detuning = { detuningGHz: 0, shiftNm: 0 };

export function dcTheta(p: PhotonicProcess, gapUm: number, lengthUm: number, shiftNm = 0): number {
  const theta = p.dc_kappa0_per_um * Math.exp(-gapUm / Math.max(p.dc_g_decay_um, 1e-12)) * lengthUm;
  return shiftNm === 0 ? theta : theta * (1 + (p.dc_dispersion_per_nm || 0) * shiftNm);
}

/** Transmission of `dB` insertion loss plus `lengthUm` of waveguide. */
export function etaOf(p: PhotonicProcess, dB: number, lengthUm = 0): number {
  return Math.pow(10, -(dB + p.propagation_loss_dB_per_cm * lengthUm * 1e-4) / 10);
}

export function heaterPowerMW(p: PhotonicProcess, phaseRad: number): number {
  const wrapped = phaseRad % (2 * PI);
  const positive = wrapped < 0 ? wrapped + 2 * PI : wrapped;
  return (positive / PI) * p.heater_P_pi_mW;
}

// ---------------------------------------------------------------- kinds and parameters

export type ComponentKind =
  | "ring_sfwm"
  | "directional_coupler"
  | "mzi"
  | "phase_shifter"
  | "waveguide"
  | "bragg_filter"
  | "amzi_demux"
  | "snspd";

export interface ParameterSpec {
  key: string;
  label: string;
  unit: string;
  default: number;
  min: number;
  max: number;
  help: string;
}

const spec = (key: string, label: string, unit: string, def: number, min: number, max: number, help: string): ParameterSpec =>
  ({ key, label, unit, default: def, min, max, help });

export interface KindInfo {
  kind: ComponentKind;
  name: string;
  symbol: string;
  summary: string;
  defaultSpan: number;
  minSpan: number;
  maxSpan: number;
  color: string;
  params: ParameterSpec[];
}

export const componentKinds: KindInfo[] = [
  {
    kind: "ring_sfwm", name: "Ring Source", symbol: "RING", color: "#c084fc",
    summary: "SFWM microring: two-mode squeezed signal (upper lane) and idler (lower lane)",
    defaultSpan: 2, minSpan: 2, maxSpan: 2,
    params: [
      spec("pump_transmission", "Pump share", "", 1.0, 0, 1, "Fraction of the fibre pump energy that reaches this ring (pump tree and routing)."),
      spec("sfwm_r_per_nJ", "SFWM gain", "1/nJ", 2.0, 0, 5, "Two-mode squeezing r per nJ of pump energy in the ring."),
      spec("escape_efficiency", "Escape efficiency", "", 0.75, 0, 1, "Fraction of generated photons that leave the ring into the bus."),
      spec("radius_um", "Radius", "um", 113.0, 10, 500, "Ring radius (geometry; sets the FSR, not used by the simulation)."),
    ],
  },
  {
    kind: "directional_coupler", name: "Directional Coupler", symbol: "DC", color: "#60a5fa",
    summary: "Evanescent coupler; coupling angle from gap and length",
    defaultSpan: 2, minSpan: 2, maxSpan: 2,
    params: [
      spec("gap_um", "Gap", "um", 0.5, 0.1, 2, "Waveguide gap in the coupling region."),
      spec("coupling_length_um", "Coupling length", "um", 100, 0, 1000, "Length of the straight coupling section."),
      spec("il_dB", "Insertion loss", "dB", 0.0005, 0, 1, "Excess loss per arm."),
      spec("arm_length_um", "Arm length", "um", 554.91, 0, 5000, "Waveguide length through the coupler, including bends."),
    ],
  },
  {
    kind: "mzi", name: "MZI", symbol: "MZI", color: "#22d3ee",
    summary: "Two couplers with an internal (theta) and external (phi) heater",
    defaultSpan: 2, minSpan: 2, maxSpan: 2,
    params: [
      spec("theta_rad", "Internal phase theta", "rad", PI / 2, 0, 2 * PI, "Heater between the couplers; sets the split ratio."),
      spec("phi_rad", "External phase phi", "rad", 0, 0, 2 * PI, "Heater after the second coupler on the lower arm."),
      spec("dc1_gap_um", "Coupler 1 gap", "um", 0.5, 0.1, 2, "Input coupler gap."),
      spec("dc1_length_um", "Coupler 1 length", "um", 100, 0, 1000, "Input coupler coupling length."),
      spec("dc2_gap_um", "Coupler 2 gap", "um", 0.5, 0.1, 2, "Output coupler gap."),
      spec("dc2_length_um", "Coupler 2 length", "um", 100, 0, 1000, "Output coupler coupling length."),
      spec("dc_il_dB", "Coupler loss", "dB", 0.0005, 0, 1, "Excess loss per coupler arm."),
      spec("dc_arm_length_um", "Coupler arm length", "um", 554.91, 0, 5000, "Waveguide length through each coupler."),
      spec("ps_il_dB", "Heater loss", "dB", 0, 0, 1, "Insertion loss of each heater."),
      spec("ps_length_um", "Heater length", "um", 350, 0, 2000, "Length of each heater."),
      spec("arm_a_um", "Upper arm routing", "um", 400, 0, 5000, "Waveguide between the couplers on the upper lane."),
      spec("arm_b_um", "Lower arm routing", "um", 50, 0, 5000, "Waveguide between the couplers on the lower lane (around the heater)."),
      spec("ext_b_um", "External heater routing", "um", 25, 0, 5000, "Waveguide from coupler 2 to the external heater."),
    ],
  },
  {
    kind: "phase_shifter", name: "Phase Shifter", symbol: "PS", color: "#fb923c",
    summary: "Thermo-optic heater on one waveguide",
    defaultSpan: 1, minSpan: 1, maxSpan: 1,
    params: [
      spec("phase_rad", "Phase", "rad", 0, 0, 2 * PI, "Programmed phase."),
      spec("il_dB", "Insertion loss", "dB", 0, 0, 1, "Heater excess loss."),
      spec("length_um", "Length", "um", 350, 0, 2000, "Heated waveguide length."),
    ],
  },
  {
    kind: "waveguide", name: "Waveguide", symbol: "WG", color: "#94a3b8",
    summary: "Routing waveguide; propagation loss from its length",
    defaultSpan: 1, minSpan: 1, maxSpan: 8,
    params: [
      spec("length_um", "Length", "um", 1000, 0, 100000, "Routing length; loss = propagation loss x length."),
      spec("extra_il_dB", "Extra loss", "dB", 0, 0, 10, "Additional lumped loss (crossings, transitions)."),
    ],
  },
  {
    kind: "bragg_filter", name: "Bragg Filter", symbol: "BRG", color: "#a3e635",
    summary: "Pump-rejection Bragg grating on the photon bus",
    defaultSpan: 2, minSpan: 1, maxSpan: 8,
    params: [
      spec("il_dB", "Insertion loss", "dB", 0.1, 0, 3, "Loss seen by signal and idler."),
      spec("length_um", "Length", "um", 550, 0, 5000, "Grating length."),
      spec("pump_rejection_dB", "Pump rejection", "dB", 99.1, 0, 150, "Suppression of the residual pump (the pump is not a simulated mode)."),
    ],
  },
  {
    kind: "amzi_demux", name: "AMZI Demux", symbol: "AMZI", color: "#f472b6",
    summary: "Unbalanced MZI that splits signal and idler onto separate waveguides",
    defaultSpan: 2, minSpan: 2, maxSpan: 2,
    params: [
      spec("heater_phase_rad", "Heater phase", "rad", 3.67822, 0, 2 * PI, "Bias heater that aligns the AMZI fringe with signal and idler."),
      spec("delta_length_um", "Arm imbalance", "um", 59.167, 0, 500, "Path difference between the arms; sets the AMZI FSR."),
      spec("dc_gap_um", "Coupler gap", "um", 0.5, 0.1, 2, "Gap of both couplers."),
      spec("dc_length_um", "Coupler length", "um", 100, 0, 1000, "Coupling length of both couplers."),
      spec("signal_GHz", "Signal frequency", "GHz", 193404.977, 150000, 250000, "Signal carrier frequency."),
      spec("idler_GHz", "Idler frequency", "GHz", 192204.977, 150000, 250000, "Idler carrier frequency."),
      spec("il_dB", "Insertion loss", "dB", 0.001, 0, 3, "Excess loss."),
      spec("arm_length_um", "Arm length", "um", 1609.83, 0, 10000, "Mean arm length."),
    ],
  },
  {
    kind: "snspd", name: "SNSPD", symbol: "DET", color: "#facc15",
    summary: "Superconducting nanowire threshold detector",
    defaultSpan: 1, minSpan: 1, maxSpan: 1,
    params: [
      spec("efficiency", "Detection efficiency", "", 0.934, 0, 1, "System detection efficiency (applied as loss before the click)."),
      spec("dark_count_rate_Hz", "Dark count rate", "Hz", 100, 0, 1e6, "Dark counts per second."),
      spec("gate_window_ns", "Gate window", "ns", 1.5, 0.01, 100, "Detection window per pulse; dark-click probability = rate x window."),
    ],
  },
];

const kindMap = new Map(componentKinds.map((k) => [k.kind, k]));

export function kindInfo(kind: ComponentKind): KindInfo {
  const info = kindMap.get(kind);
  if (!info) throw new Error(`unknown component kind '${kind}'`);
  return info;
}

export function isComponentKind(kind: string): kind is ComponentKind {
  return kindMap.has(kind as ComponentKind);
}

export function defaultParams(kind: ComponentKind): Record<string, number> {
  return Object.fromEntries(kindInfo(kind).params.map((s) => [s.key, s.default]));
}

// ---------------------------------------------------------------- components

export interface PhotonicComponent {
  id: string;
  kind: ComponentKind;
  /** Top lane; the component covers mode ... mode + span - 1. */
  mode: number;
  slot: number;
  span: number;
  params: Record<string, number>;
  label: string;
  /** Netlist instance names this component was imported from. */
  source_instances: string[];
}

let idCounter = 0;
export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().toUpperCase();
  idCounter += 1;
  return `ID-${Date.now().toString(36)}-${idCounter}`;
}

export function makeComponent(
  kind: ComponentKind,
  mode: number,
  slot: number,
  opts: { span?: number; params?: Record<string, number>; label?: string; sources?: string[]; id?: string } = {},
): PhotonicComponent {
  const info = kindInfo(kind);
  return {
    id: opts.id ?? newId(),
    kind,
    mode,
    slot,
    span: opts.span ?? info.defaultSpan,
    params: { ...defaultParams(kind), ...(opts.params ?? {}) },
    label: opts.label ?? info.symbol,
    source_instances: opts.sources ?? [],
  };
}

export function value(c: PhotonicComponent, key: string): number {
  const v = c.params[key];
  if (v !== undefined) return v;
  return kindInfo(c.kind).params.find((s) => s.key === key)?.default ?? 0;
}

export function lanes(c: PhotonicComponent): number[] {
  return Array.from({ length: c.span }, (_, i) => c.mode + i);
}

// ---------------------------------------------------------------- device physics

export interface AMZIRouting { etaSignal: number; etaIdler: number; crosstalkDB: number }

/** AMZI = DC . diag(e^{i phi_heater}, e^{i 2 pi n_g dL f / c}) . DC; signal crosses, idler stays. */
export function amziRouting(c: PhotonicComponent, p: PhotonicProcess, d: Detuning = onDesign): AMZIRouting {
  const theta = dcTheta(p, value(c, "dc_gap_um"), value(c, "dc_length_um"), d.shiftNm);
  const cs = Math.cos(theta), sn = Math.sin(theta);
  type Cx = [number, number];
  const mul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const add = (a: Cx, b: Cx): Cx => [a[0] + b[0], a[1] + b[1]];
  const abs2 = (a: Cx) => a[0] * a[0] + a[1] * a[1];
  const dc: Cx[][] = [[[cs, 0], [0, sn]], [[0, sn], [cs, 0]]];
  const heater = value(c, "heater_phase_rad");
  const dL = value(c, "delta_length_um");
  const transfer = (fGHz: number): Cx[][] => {
    const delay = (2 * PI * p.group_index * dL * fGHz) / 299792.458;
    const ph: Cx[] = [[Math.cos(heater), Math.sin(heater)], [Math.cos(delay), Math.sin(delay)]];
    const t: Cx[][] = [[[0, 0], [0, 0]], [[0, 0], [0, 0]]];
    for (let a = 0; a < 2; a++) {
      for (let b = 0; b < 2; b++) {
        let acc: Cx = [0, 0];
        for (let k = 0; k < 2; k++) acc = add(acc, mul(mul(dc[a][k], ph[k]), dc[k][b]));
        t[a][b] = acc;
      }
    }
    return t;
  };
  const ts = transfer(value(c, "signal_GHz") + d.detuningGHz), ti = transfer(value(c, "idler_GHz") + d.detuningGHz);
  const xt = 10 * Math.log10(Math.max(abs2(ts[1][1]), abs2(ti[0][1]), 1e-30));
  return { etaSignal: Math.max(abs2(ts[0][1]), 1e-15), etaIdler: Math.max(abs2(ti[1][1]), 1e-15), crosstalkDB: xt };
}

/** MZI extinction from its two coupler angles: ER = cos^2(t1 - t2) / cos^2(t1 + t2). */
export function mziExtinctionDB(c: PhotonicComponent, p: PhotonicProcess): number {
  const t1 = dcTheta(p, value(c, "dc1_gap_um"), value(c, "dc1_length_um"));
  const t2 = dcTheta(p, value(c, "dc2_gap_um"), value(c, "dc2_length_um"));
  return 10 * Math.log10(Math.cos(t1 - t2) ** 2 / Math.max(Math.cos(t1 + t2) ** 2, 1e-30));
}

export const ringPumpNJ = (c: PhotonicComponent, p: PhotonicProcess) =>
  p.pump_energy_nJ_at_fibre * value(c, "pump_transmission") * (p.lossless ? 1 : Math.pow(10, -(p.input_coupler_loss_dB || 0) / 10));
export const ringSqueezing = (c: PhotonicComponent, p: PhotonicProcess) => value(c, "sfwm_r_per_nJ") * ringPumpNJ(c, p);
export const darkClickProbability = (c: PhotonicComponent) =>
  Math.min(Math.max(value(c, "dark_count_rate_Hz") * value(c, "gate_window_ns") * 1e-9, 0), 1);

export interface DerivedValue { label: string; value: string }

const positive = (v: number, fallback: number) => (Number.isFinite(v) && v > 0 ? v : fallback);

/** Spectral parameters of the ring sources, with unusable values replaced by the defaults. */
export function spectralParams(p: PhotonicProcess): SpectralParams {
  const d = defaultProcess();
  return {
    linewidthGHz: positive(p.ring_linewidth_GHz, d.ring_linewidth_GHz),
    pumpLinewidthGHz: positive(p.pump_linewidth_GHz, d.pump_linewidth_GHz),
    pulseFwhmPs: Number.isFinite(p.pump_pulse_fwhm_ps) && p.pump_pulse_fwhm_ps >= 0 ? p.pump_pulse_fwhm_ps : d.pump_pulse_fwhm_ps,
  };
}

function spectralDerived(p: PhotonicProcess): DerivedValue[] {
  const d = schmidtDecomposition(spectralParams(p));
  return [
    { label: "Spectral purity (heralded photon)", value: d.purity.toFixed(4) },
    { label: "Schmidt number K", value: d.schmidtNumber.toFixed(4) },
    { label: "Unheralded g2(0), low gain", value: (1 + d.purity).toFixed(4) },
  ];
}

export function derivedValues(c: PhotonicComponent, p: PhotonicProcess): DerivedValue[] {
  const f = (v: number, d = 4) => v.toFixed(d);
  const g = (v: number) => v.toPrecision(4);
  switch (c.kind) {
    case "ring_sfwm": {
      const r = ringSqueezing(c, p);
      return [
        { label: "Pump in ring", value: `${f(ringPumpNJ(c, p))} nJ` },
        { label: "Squeezing r", value: f(r) },
        { label: "Squeezing", value: `${f(20 * Math.log10(Math.E) * r, 2)} dB` },
        { label: "Pairs per pulse (lossless)", value: f(Math.sinh(r) ** 2) },
        { label: "Signal lane / idler lane", value: `${c.mode} / ${c.mode + 1}` },
        ...spectralDerived(p),
      ];
    }
    case "directional_coupler": {
      const th = dcTheta(p, value(c, "gap_um"), value(c, "coupling_length_um"));
      return [
        { label: "Coupling angle", value: `${f(th)} rad` },
        { label: "Cross-coupling", value: `${f(100 * Math.sin(th) ** 2, 2)} %` },
        { label: "Arm transmission", value: f(etaOf(p, value(c, "il_dB"), value(c, "arm_length_um")), 6) },
      ];
    }
    case "mzi": {
      const t1 = dcTheta(p, value(c, "dc1_gap_um"), value(c, "dc1_length_um"));
      const t2 = dcTheta(p, value(c, "dc2_gap_um"), value(c, "dc2_length_um"));
      return [
        { label: "Coupler angles", value: `${f(t1)} / ${f(t2)} rad` },
        { label: "Extinction ratio", value: `${f(mziExtinctionDB(c, p), 1)} dB` },
        { label: "Heater power theta", value: `${f(heaterPowerMW(p, value(c, "theta_rad")), 2)} mW` },
        { label: "Heater power phi", value: `${f(heaterPowerMW(p, value(c, "phi_rad")), 2)} mW` },
      ];
    }
    case "phase_shifter":
      return [
        { label: "Heater power", value: `${f(heaterPowerMW(p, value(c, "phase_rad")), 2)} mW` },
        { label: "Transmission", value: f(etaOf(p, value(c, "il_dB"), value(c, "length_um")), 6) },
      ];
    case "waveguide": {
      const eta = etaOf(p, value(c, "extra_il_dB"), value(c, "length_um"));
      return [
        { label: "Transmission", value: f(eta, 6) },
        { label: "Loss", value: `${g(-10 * Math.log10(eta))} dB` },
      ];
    }
    case "bragg_filter":
      return [{ label: "Photon transmission", value: f(etaOf(p, value(c, "il_dB"), value(c, "length_um")), 6) }];
    case "amzi_demux": {
      const r = amziRouting(c, p);
      const fsr = 299792.458 / (p.group_index * Math.max(value(c, "delta_length_um"), 1e-12));
      return [
        { label: "Signal routing", value: f(r.etaSignal, 6) },
        { label: "Idler routing", value: f(r.etaIdler, 6) },
        { label: "Crosstalk", value: `${f(r.crosstalkDB, 1)} dB` },
        { label: "AMZI FSR", value: `${f(fsr, 1)} GHz` },
      ];
    }
    case "snspd":
      return [{ label: "Dark click per gate", value: g(darkClickProbability(c)) }];
  }
}

// ---------------------------------------------------------------- expansion

/** IR gates for one component, in the order the desktop Studio and the netlist compiler emit them. */
export function componentGates(c: PhotonicComponent, p: PhotonicProcess, ringScale = 1, d: Detuning = onDesign): IRGate[] {
  const out: IRGate[] = [];
  const loss = (mode: number, dB = 0, lengthUm = 0) => {
    const eta = etaOf(p, dB, lengthUm);
    if (!p.lossless && eta < 1 - 1e-12) out.push({ type: "loss", eta, mode });
    // Away from the design wavelength every length adds the phase 2 pi n_g L df / c (first-order dispersion).
    if (d.detuningGHz !== 0 && lengthUm > 0) out.push({ type: "phase", theta: (2 * PI * p.group_index * lengthUm * d.detuningGHz) / C_UM_GHZ, mode });
  };
  const phase = (mode: number, theta: number) => out.push({ type: "phase", theta, mode });
  const bs = (theta: number, a: number, b: number) => out.push({ type: "beam_splitter", theta, mode_a: a, mode_b: b });
  const squeeze = (mode: number, r: number) => out.push({ type: "squeeze", r, mode });
  // Physical coupler [[c, i s], [i s, c]] = phase(+pi/2, b) . BS(theta) . phase(-pi/2, b).
  const coupler = (a: number, b: number, theta: number, ilDB: number, armUm: number) => {
    phase(b, -PI / 2);
    bs(theta, a, b);
    phase(b, PI / 2);
    loss(a, ilDB, armUm);
    loss(b, ilDB, armUm);
  };
  const v = (k: string) => value(c, k);
  const a = c.mode, b = c.mode + 1;
  switch (c.kind) {
    case "ring_sfwm": {
      // ringScale 0 switches the source off (transmission spectra): the ring is then only its escape loss.
      if (ringScale !== 0) {
        const r = ringSqueezing(c, p) * ringScale;
        squeeze(a, r);
        squeeze(b, -r);
        bs(PI / 4, a, b);
      }
      const escape = Math.max(v("escape_efficiency"), 1e-15);
      loss(a, -10 * Math.log10(escape));
      loss(b, -10 * Math.log10(escape));
      break;
    }
    case "directional_coupler":
      coupler(a, b, dcTheta(p, v("gap_um"), v("coupling_length_um"), d.shiftNm), v("il_dB"), v("arm_length_um"));
      break;
    case "mzi": {
      const il = v("dc_il_dB"), arm = v("dc_arm_length_um");
      coupler(a, b, dcTheta(p, v("dc1_gap_um"), v("dc1_length_um"), d.shiftNm), il, arm);
      loss(a, 0, v("arm_a_um"));
      loss(b, 0, v("arm_b_um"));
      phase(b, v("theta_rad"));
      loss(b, v("ps_il_dB"), v("ps_length_um"));
      coupler(a, b, dcTheta(p, v("dc2_gap_um"), v("dc2_length_um"), d.shiftNm), il, arm);
      loss(b, 0, v("ext_b_um"));
      phase(b, v("phi_rad"));
      loss(b, v("ps_il_dB"), v("ps_length_um"));
      break;
    }
    case "phase_shifter":
      phase(a, v("phase_rad"));
      loss(a, v("il_dB"), v("length_um"));
      break;
    case "waveguide":
      for (const m of lanes(c)) loss(m, v("extra_il_dB"), v("length_um"));
      break;
    case "bragg_filter":
      for (const m of lanes(c)) loss(m, v("il_dB"), v("length_um"));
      break;
    case "amzi_demux": {
      const r = amziRouting(c, p, d);
      const il = v("il_dB"), arm = v("arm_length_um");
      loss(a, il - 10 * Math.log10(r.etaSignal), arm);
      loss(b, il - 10 * Math.log10(r.etaIdler), arm);
      break;
    }
    case "snspd": {
      // Detector efficiency is part of the detector, so it applies in lossless runs too.
      // The coupler between the chip and an off-chip detector is on-chip loss: a lossless run drops it.
      const eta = v("efficiency") * (p.lossless ? 1 : Math.pow(10, -(p.output_coupler_loss_dB || 0) / 10));
      if (eta < 1 - 1e-12) for (const m of lanes(c)) out.push({ type: "loss", eta: Math.max(eta, 0), mode: m });
      break;
    }
  }
  return out;
}

export interface Detector { componentId: string; label: string; mode: number; darkClickProbability: number }

export function detectorsOf(components: PhotonicComponent[]): Detector[] {
  return components
    .filter((c) => c.kind === "snspd")
    .sort((x, y) => x.mode - y.mode)
    .flatMap((c) => lanes(c).map((m) => ({ componentId: c.id, label: c.label, mode: m, darkClickProbability: darkClickProbability(c) })));
}

// ---------------------------------------------------------------- validation

export type Severity = "info" | "warning" | "error";
export interface Issue { severity: Severity; code: string; message: string; itemId?: string }

export function componentIssues(
  components: PhotonicComponent[],
  p: PhotonicProcess,
  modeCount: number,
  isCellTakenByGate: (mode: number, slot: number) => boolean,
): Issue[] {
  const issues: Issue[] = [];
  const occupied = new Map<string, string>();
  const detectorsByLane = new Map<number, PhotonicComponent[]>();
  for (const c of components) {
    if (c.kind !== "snspd") continue;
    const list = detectorsByLane.get(c.mode) ?? [];
    list.push(c);
    detectorsByLane.set(c.mode, list);
  }
  for (const c of components) {
    const info = kindInfo(c.kind);
    const name = `${c.label} (${info.name})`;
    const err = (code: string, message: string, severity: Severity = "error") => issues.push({ severity, code, message, itemId: c.id });
    if (c.mode < 0 || c.mode + c.span > modeCount) {
      err("PHOTONIC_SPAN_OUT_OF_RANGE", `${name} covers lanes ${c.mode}...${c.mode + c.span - 1} but the circuit has ${modeCount} modes.`);
    }
    if (c.span < info.minSpan || c.span > info.maxSpan) err("PHOTONIC_SPAN_INVALID", `${name} cannot cover ${c.span} lanes.`);
    for (const m of lanes(c)) {
      const key = `${m}:${c.slot}`;
      const other = occupied.get(key);
      if (other && other !== c.id) err("PHOTONIC_OVERLAP", `${name} overlaps another component at mode ${m}, slot ${c.slot}.`);
      occupied.set(key, c.id);
      if (isCellTakenByGate(m, c.slot)) err("PHOTONIC_OVERLAP_GATE", `${name} overlaps a gate at mode ${m}, slot ${c.slot}.`);
    }
    for (const s of info.params) {
      const v = value(c, s.key);
      if (!Number.isFinite(v)) err("PHOTONIC_PARAM_NAN", `${name}: ${s.label} is not a number.`);
      else if (v < s.min || v > s.max) {
        err("PHOTONIC_PARAM_RANGE", `${name}: ${s.label} = ${v} is outside ${s.min}...${s.max} ${s.unit}.`, "warning");
      }
    }
    if (c.kind === "ring_sfwm") {
      const r = ringSqueezing(c, p);
      if (r > p.max_squeezing_r) err("PHOTONIC_SQUEEZING_LIMIT", `${name}: r = ${r.toFixed(3)} exceeds the foundry limit ${p.max_squeezing_r}.`);
    } else if (c.kind === "mzi") {
      const er = mziExtinctionDB(c, p);
      if (er < p.mzi_extinction_min_dB) {
        err("PHOTONIC_MZI_EXTINCTION", `${name}: extinction ${er.toFixed(1)} dB is below the ${p.mzi_extinction_min_dB} dB spec.`, "warning");
      }
    } else if (c.kind === "amzi_demux") {
      const r = amziRouting(c, p);
      if (r.crosstalkDB > -20) err("PHOTONIC_AMZI_CROSSTALK", `${name}: crosstalk ${r.crosstalkDB.toFixed(1)} dB; tune the heater phase.`, "warning");
    }
    if (c.kind !== "snspd") {
      for (const m of lanes(c)) {
        const det = (detectorsByLane.get(m) ?? []).find((d) => d.slot < c.slot);
        if (det) err("PHOTONIC_AFTER_DETECTOR", `${name} sits after detector ${det.label} on mode ${m}.`);
      }
    }
  }
  return issues;
}

// ---------------------------------------------------------------- Monte Carlo perturbation

/** One Monte Carlo draw, per mode: phase error [rad] and transmission error (additive on eta). */
export interface NoiseSample { phase: number[]; eta: number[]; phaseDrift?: number; etaDrift?: number }

const noisePhase = (n: NoiseSample, m: number) => (n.phase[m] ?? 0) + (n.phaseDrift ?? 0);
const noiseEta = (n: NoiseSample, m: number) => (n.eta[m] ?? 0) + (n.etaDrift ?? 0);

/** Same mapping as the desktop Studio: heater phases and coupler angles take the lane's phase
 * error; transmissions and insertion losses take its transmission error. */
export function perturbComponents(components: PhotonicComponent[], p: PhotonicProcess, noise: NoiseSample): PhotonicComponent[] {
  const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
  const dB = (il: number, lane: number) => Math.max(0, il - 10 * Math.log10(Math.max(1 + noiseEta(noise, lane), 1e-6)));
  const length = (L: number, gap: number, dTheta: number) => {
    const kappa = p.dc_kappa0_per_um * Math.exp(-gap / Math.max(p.dc_g_decay_um, 1e-12));
    return kappa > 0 ? Math.max(0, L + dTheta / kappa) : L;
  };
  return components.map((orig) => {
    const c: PhotonicComponent = { ...orig, params: { ...orig.params } };
    const v = (k: string) => value(c, k);
    const set = (k: string, x: number) => { c.params[k] = x; };
    const a = c.mode, b = c.mode + 1;
    switch (c.kind) {
      case "ring_sfwm":
        set("escape_efficiency", clamp01(v("escape_efficiency") + noiseEta(noise, a)));
        set("pump_transmission", Math.max(0, v("pump_transmission") * (1 + noiseEta(noise, a))));
        break;
      case "directional_coupler":
        set("coupling_length_um", length(v("coupling_length_um"), v("gap_um"), noisePhase(noise, a)));
        set("il_dB", dB(v("il_dB"), a));
        break;
      case "mzi":
        set("theta_rad", v("theta_rad") + noisePhase(noise, b));
        set("phi_rad", v("phi_rad") + noisePhase(noise, b));
        set("dc1_length_um", length(v("dc1_length_um"), v("dc1_gap_um"), noisePhase(noise, a)));
        set("dc2_length_um", length(v("dc2_length_um"), v("dc2_gap_um"), noisePhase(noise, a)));
        set("dc_il_dB", dB(v("dc_il_dB"), a));
        set("ps_il_dB", dB(v("ps_il_dB"), b));
        break;
      case "phase_shifter":
        set("phase_rad", v("phase_rad") + noisePhase(noise, a));
        set("il_dB", dB(v("il_dB"), a));
        break;
      case "waveguide":
        set("extra_il_dB", dB(v("extra_il_dB"), a));
        break;
      case "bragg_filter":
        set("il_dB", dB(v("il_dB"), a));
        break;
      case "amzi_demux":
        set("heater_phase_rad", v("heater_phase_rad") + noisePhase(noise, a));
        set("il_dB", dB(v("il_dB"), a));
        break;
      case "snspd":
        set("efficiency", clamp01(v("efficiency") + noiseEta(noise, a)));
        break;
    }
    return c;
  });
}
