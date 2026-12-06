// Loss and heater-power budget, and the coupler-loss process values behind it.
import { describe, expect, it } from "vitest";
import { emptyDoc, materialize, run, type CircuitDoc } from "../src/engine/circuit";
import { budgetOf } from "../src/engine/budget";
import { importNetlist } from "../src/engine/netlist";
import { componentGates, defaultProcess, makeComponent, processFields, processPresets, ringPumpNJ } from "../src/engine/photonic";
import { pairSource } from "../src/examples";
import qpp8Netlist from "../public/examples/qpp8.netlist.json";

const qpp8 = (): CircuitDoc => {
  const im = importNetlist(qpp8Netlist as Record<string, unknown>);
  const doc = emptyDoc(im.modeCount, Math.max(...im.components.map((c) => c.slot)) + 1);
  doc.components.push(...im.components);
  doc.process = im.process;
  return doc;
};
const cornerstone = processPresets.find((p) => p.id === "cornerstone_sin300")!;
const withPreset = (doc: CircuitDoc): CircuitDoc => ({ ...doc, process: { ...doc.process, ...cornerstone.values } });

describe("coupler loss in the process", () => {
  it("is zero by default, and then changes nothing", () => {
    const p = defaultProcess();
    expect(p.input_coupler_loss_dB).toBe(0);
    expect(p.output_coupler_loss_dB).toBe(0);
    const doc = pairSource();
    const old = { ...doc, process: { ...doc.process } } as CircuitDoc;
    delete (old.process as Partial<typeof p>).input_coupler_loss_dB; // a document saved before these values existed
    delete (old.process as Partial<typeof p>).output_coupler_loss_dB;
    expect(materialize(old)).toEqual(materialize(doc));
    expect(processFields.map((f) => f.key)).toEqual(expect.arrayContaining(["input_coupler_loss_dB", "output_coupler_loss_dB"]));
  });

  it("puts the output coupler in front of each detector and the input coupler in the pump", () => {
    const p = { ...defaultProcess(), output_coupler_loss_dB: 6, input_coupler_loss_dB: 6 };
    const det = makeComponent("snspd", 0, 0, { params: { efficiency: 0.9 } });
    const gates = componentGates(det, p);
    expect(gates).toHaveLength(1);
    expect(gates[0]).toMatchObject({ type: "loss", mode: 0 });
    expect((gates[0] as { eta: number }).eta).toBeCloseTo(0.9 * Math.pow(10, -0.6), 12);
    const ring = makeComponent("ring_sfwm", 0, 0);
    expect(ringPumpNJ(ring, p) / ringPumpNJ(ring, defaultProcess())).toBeCloseTo(Math.pow(10, -0.6), 12);
    // a lossless run keeps only the detector efficiency
    const lossless = { ...p, lossless: true };
    expect((componentGates(det, lossless)[0] as { eta: number }).eta).toBeCloseTo(0.9, 12);
    expect(ringPumpNJ(ring, lossless)).toBeCloseTo(ringPumpNJ(ring, defaultProcess()), 12);
  });

  it("has the foundry's published figures in the preset", () => {
    expect(cornerstone.values).toEqual({ propagation_loss_dB_per_cm: 0.6, group_index: 1.95, heater_P_pi_mW: 175, input_coupler_loss_dB: 6, output_coupler_loss_dB: 6 });
  });
});

describe("budget", () => {
  it("adds up to the loss the simulation applies along the lane", () => {
    for (const doc of [pairSource(), withPreset(pairSource()), withPreset(qpp8())]) {
      const b = budgetOf(doc);
      for (const lane of b.lanes) {
        expect(lane.items.reduce((a, i) => a + i.dB, 0)).toBeCloseTo(lane.totalDB, 9);
        expect(lane.transmission).toBeCloseTo(Math.pow(10, -lane.totalDB / 10), 12);
        expect(lane.squeezingLimitDB).toBeCloseTo(-10 * Math.log10(1 - lane.transmission), 9);
      }
    }
    // pair source: lane 0 is ring, Bragg filter, AMZI, detector. The budget equals the product of the lane's loss gates.
    const doc = withPreset(pairSource()), b = budgetOf(doc);
    const eta = materialize(doc).reduce((acc, g) => (g.type === "loss" && g.mode === 0 ? acc * g.eta : acc), 1);
    expect(b.lanes[0].transmission).toBeCloseTo(eta, 10);
    expect(b.lanes[0].source).toBe("ring");
    expect(b.lanes[0].items.find((i) => i.label === "Coupler, chip to detector")!.dB).toBeCloseTo(6, 12);
    expect(b.pumpFactor).toBeCloseTo(Math.pow(10, 0.6), 12);
    expect(budgetOf(pairSource()).pumpFactor).toBe(1);
  });

  it("agrees with the simulated photon numbers", () => {
    // with the same pump in the ring, the photons at the detectors scale with the budget's transmission
    const base = pairSource();
    const lossy = { ...base, process: { ...base.process, propagation_loss_dB_per_cm: 0.6, output_coupler_loss_dB: 6 } };
    const ratio = run(lossy).perMode[0].meanPhotons / run(base).perMode[0].meanPhotons;
    expect(ratio).toBeCloseTo(budgetOf(lossy).lanes[0].transmission / budgetOf(base).lanes[0].transmission, 6);
  });

  it("limits the measurable squeezing: a 6 dB coupler alone allows 1.26 dB", () => {
    const doc = emptyDoc(1, 2);
    doc.components.push(makeComponent("snspd", 0, 0, { params: { efficiency: 1 } }));
    doc.process = { ...doc.process, output_coupler_loss_dB: 6 };
    const lane = budgetOf(doc).worst!;
    expect(lane.totalDB).toBeCloseTo(6, 12);
    expect(lane.squeezingLimitDB).toBeCloseTo(-10 * Math.log10(1 - Math.pow(10, -0.6)), 9);
    expect(lane.squeezingLimitDB).toBeCloseTo(1.256, 3);
  });

  it("adds up the heaters of QPP-8", () => {
    const shipped = budgetOf(qpp8()).heaters, foundry = budgetOf(withPreset(qpp8())).heaters;
    expect(shipped.count).toBe(60); // 28 MZIs with two heaters each, 4 AMZIs
    expect(shipped.allPiW).toBeCloseTo(60 * 0.049, 9);
    expect(foundry.allPiW).toBeCloseTo(10.5, 9);
    expect(foundry.setW / shipped.setW).toBeCloseTo(175 / 49, 9);
    expect(foundry.maxMW).toBeLessThanOrEqual(350 + 1e-9);
    expect(foundry.setW).toBeGreaterThan(7);
    expect(foundry.setW).toBeLessThan(9);
  });

  it("reports no detector lane when there is none", () => {
    const doc = emptyDoc(2, 2);
    doc.components.push(makeComponent("directional_coupler", 0, 0));
    const b = budgetOf(doc);
    expect(b.worst).toBeNull();
    expect(b.lanes.map((l) => l.detector)).toEqual([null, null]);
    expect(b.heaters.count).toBe(0);
  });
});
