// Loss and heater-power budget of a photonic circuit: where the photons go between a source and its
// detector, and what the heaters draw. Everything is read from the same gates the simulator runs
// (componentGates), so the budget and the simulation cannot disagree about a loss.

import type { CircuitDoc } from "./circuit";
import { type PhotonicComponent, componentGates, heaterPowerMW, kindInfo, lanes, value } from "./photonic";

export interface BudgetItem { label: string; dB: number }
export interface LaneBudget {
  lane: number;
  /** Label of the detector that ends the lane, if any. */
  detector: string | null;
  /** Label of the source the budget starts at, if the lane has one; otherwise it starts at the chip input. */
  source: string | null;
  items: BudgetItem[];
  totalDB: number;
  /** Fraction of the photons that reach the detector (and are detected). */
  transmission: number;
  /** Largest squeezing that can be measured through this loss, dB (positive number): -10 log10(1 - transmission). */
  squeezingLimitDB: number;
}
export interface HeaterBudget {
  count: number;
  /** Total at the phases set in the circuit, W. */
  setW: number;
  /** Largest single heater at the set phases, mW. */
  maxMW: number;
  /** Total with every heater at pi, W. */
  allPiW: number;
}
export interface Budget {
  lanes: LaneBudget[];
  /** The detector lane that loses the most. */
  worst: LaneBudget | null;
  heaters: HeaterBudget;
  /** Pump energy needed at the fibre, relative to a loss-free input coupler. */
  pumpFactor: number;
}

const heaterKeys: Partial<Record<PhotonicComponent["kind"], string[]>> = {
  mzi: ["theta_rad", "phi_rad"], phase_shifter: ["phase_rad"], amzi_demux: ["heater_phase_rad"],
};
const dBOf = (eta: number) => -10 * Math.log10(Math.max(eta, 1e-300));

export function budgetOf(doc: CircuitDoc): Budget {
  const p = doc.process, ordered = [...doc.components].sort((a, b) => a.slot - b.slot || a.mode - b.mode);
  const out: LaneBudget[] = [];
  for (let lane = 0; lane < doc.modes; lane++) {
    const mine = ordered.filter((c) => lanes(c).includes(lane));
    if (mine.length === 0) continue;
    // start at the last source on the lane: loss before it acts on the pump, not on the photons
    const sourceAt = mine.map((c) => c.kind).lastIndexOf("ring_sfwm");
    const path = sourceAt >= 0 ? mine.slice(sourceAt) : mine;
    const sums = new Map<string, number>();
    const add = (label: string, dB: number) => { if (dB > 1e-12) sums.set(label, (sums.get(label) ?? 0) + dB); };
    let detector: string | null = null;
    for (const c of path) {
      const dB = componentGates(c, p).reduce((acc, g) => (g.type === "loss" && g.mode === lane ? acc + dBOf(g.eta) : acc), 0);
      if (c.kind === "snspd") {
        detector = c.label;
        const coupler = p.lossless ? 0 : p.output_coupler_loss_dB || 0;
        add("Coupler, chip to detector", coupler);
        add("Detector efficiency", dB - coupler);
        break; // nothing after the detector
      }
      add(c.kind === "ring_sfwm" ? "Ring escape" : kindInfo(c.kind).name, dB);
    }
    const items = [...sums.entries()].map(([label, dB]) => ({ label, dB }));
    const totalDB = items.reduce((acc, i) => acc + i.dB, 0), transmission = Math.pow(10, -totalDB / 10);
    out.push({
      lane, detector, source: sourceAt >= 0 ? mine[sourceAt].label : null, items, totalDB, transmission,
      squeezingLimitDB: transmission >= 1 ? Number.POSITIVE_INFINITY : -10 * Math.log10(1 - transmission),
    });
  }
  const detected = out.filter((l) => l.detector !== null);
  const worst = detected.length > 0 ? detected.reduce((a, b) => (b.totalDB > a.totalDB ? b : a)) : null;
  const powers = doc.components.flatMap((c) => (heaterKeys[c.kind] ?? []).map((k) => heaterPowerMW(p, value(c, k))));
  return {
    lanes: out, worst,
    heaters: { count: powers.length, setW: powers.reduce((a, b) => a + b, 0) / 1000, maxMW: Math.max(0, ...powers), allPiW: (powers.length * p.heater_P_pi_mW) / 1000 },
    pumpFactor: p.lossless ? 1 : Math.pow(10, (p.input_coupler_loss_dB || 0) / 10),
  };
}
