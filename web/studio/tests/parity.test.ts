// Parity with the Swift reference: gates from the desktop Studio's photonic layer, final states
// from `schrosim-cli run --compute-backend cpu`, click statistics from the desktop code.
// Regenerate the goldens with scripts/make-goldens.sh.
import { describe, expect, it } from "vitest";
import { type IRGate, simulate } from "../src/engine/gaussian";
import { componentGates, detectorsOf, makeComponent, defaultProcess, type PhotonicProcess, type ComponentKind } from "../src/engine/photonic";
import { clickStatistics } from "../src/engine/clicks";
import { importNetlist } from "../src/engine/netlist";
import { emptyDoc, materialize, openDocument, run, toSnapshot, makeGate, monteCarlo } from "../src/engine/circuit";
import qpp8Netlist from "../public/examples/qpp8.netlist.json";
import gatesCircuit from "./goldens/gates.circuit.json";
import gatesState from "./goldens/gates.state.json";
import qpp8Reference from "./goldens/qpp8.reference.json";
import qpp8State from "./goldens/qpp8.state.json";
import qpp8Clicks from "./goldens/qpp8.clicks.json";
import chainLayout from "./goldens/chain.layout.json";
import chainReference from "./goldens/chain.reference.json";
import chainState from "./goldens/chain.state.json";
import chainClicks from "./goldens/chain.clicks.json";

type Golden = { covariance: number[][]; mean: number[]; mean_photon_number: number };

function maxDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length);
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return d;
}

function expectState(modes: number, gates: IRGate[], golden: Golden, tol = 1e-12) {
  const s = simulate(modes, gates);
  expect(maxDiff(s.cov, golden.covariance.flat())).toBeLessThan(tol);
  expect(maxDiff(s.mean, golden.mean)).toBeLessThan(tol);
  expect(Math.abs(s.totalMeanPhotonNumber() - golden.mean_photon_number)).toBeLessThan(tol);
  return s;
}

function expectGates(actual: IRGate[], reference: Record<string, unknown>[]) {
  expect(actual.length).toBe(reference.length);
  actual.forEach((g, i) => {
    const r = reference[i];
    expect(g.type).toBe(r.type);
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === "number") expect(Math.abs((g as unknown as Record<string, number>)[k] - v), `gate ${i} ${k}`).toBeLessThan(1e-12);
    }
  });
}

describe("Gaussian engine vs schrosim-cli", () => {
  it("matches every gate type, including reversed and non-adjacent beam splitters", () => {
    expectState(4, gatesCircuit as IRGate[], gatesState);
  });

  it("rejects bad gates with the gate index", () => {
    expect(() => simulate(2, [{ type: "loss", eta: 1.5, mode: 0 }])).toThrow(/gate 0/);
    expect(() => simulate(2, [{ type: "phase", theta: 1, mode: 2 }])).toThrow(/outside/);
  });
});

describe("photonic layer vs desktop Studio", () => {
  it("imports QPP-8 like the desktop and expands to identical gates", () => {
    const imported = importNetlist(qpp8Netlist as Record<string, unknown>);
    expect(imported.components.length).toBe(qpp8Reference.components.length);
    expect(imported.modeCount).toBe(8);
    const doc = openDocument(qpp8Netlist);
    const ordered = [...doc.components].sort((x, y) => (x.slot === y.slot ? x.mode - y.mode : x.slot - y.slot));
    ordered.forEach((c, i) => {
      const r = qpp8Reference.components[i];
      expect([c.kind, c.mode, c.slot, c.span, c.label]).toEqual([r.kind, r.mode, r.slot, r.span, r.label]);
    });
    expectGates(materialize(doc), qpp8Reference.gates as Record<string, unknown>[]);
  });

  it("simulates QPP-8 to the CLI state and the desktop click statistics", () => {
    const doc = openDocument(qpp8Netlist);
    const result = run(doc);
    expect(maxDiff(result.state.cov, qpp8State.covariance.flat())).toBeLessThan(1e-12);
    expect(Math.abs(result.meanPhotonNumber - qpp8State.mean_photon_number)).toBeLessThan(1e-12);
    expect(result.clicks).not.toBeNull();
    expect(maxDiff(result.clicks!.distribution, qpp8Clicks.distribution)).toBeLessThan(1e-12);
    expect(result.clicks!.topPatterns.map((p) => p.bits)).toEqual(qpp8Clicks.top_patterns.map((p) => p.bits));
  });

  it("expands every component kind like the desktop", () => {
    const doc = openDocument(chainLayout);
    expect(doc.components.length).toBe(13);
    const gates = materialize(doc);
    expectGates(gates, chainReference.gates as Record<string, unknown>[]);
    const s = expectState(4, gates, chainState);
    const clicks = clickStatistics(s.cov, s.mean, s.dim, detectorsOf(doc.components))!;
    expect(maxDiff(clicks.distribution, chainClicks.distribution)).toBeLessThan(1e-12);
    expect(Math.abs(clicks.totalProbability - 1)).toBeLessThan(1e-9);
  });

  it("drops on-chip loss in lossless mode but keeps detector efficiency", () => {
    const p: PhotonicProcess = { ...defaultProcess(), lossless: true };
    for (const kind of ["waveguide", "bragg_filter", "phase_shifter", "directional_coupler"] as ComponentKind[]) {
      expect(componentGates(makeComponent(kind, 0, 0), p).some((g) => g.type === "loss")).toBe(false);
    }
    expect(componentGates(makeComponent("snspd", 0, 0), p)).toEqual([{ type: "loss", eta: 0.934, mode: 0 }]);
  });
});

describe("click statistics", () => {
  it("gives the thermal no-click probability 1/(1+n)", () => {
    // Two-mode squeezed vacuum: each arm is thermal with n = sinh^2 r.
    const r = 0.5;
    const s = simulate(2, [
      { type: "squeeze", r, mode: 0 },
      { type: "squeeze", r: -r, mode: 1 },
      { type: "beam_splitter", theta: Math.PI / 4, mode_a: 0, mode_b: 1 },
    ]);
    const n = Math.sinh(r) ** 2;
    const det = [{ componentId: "a", label: "a", mode: 0, darkClickProbability: 0 }];
    expect(Math.abs(clickStatistics(s.cov, s.mean, s.dim, det)!.noClickProbability - 1 / (1 + n))).toBeLessThan(1e-12);
  });

  it("gives the coherent no-click probability exp(-|alpha|^2)", () => {
    const s = simulate(1, [{ type: "displace", q: 0.8, p: -0.6, mode: 0 }]);
    const det = [{ componentId: "a", label: "a", mode: 0, darkClickProbability: 0.01 }];
    // hbar = 1: |alpha|^2 = (q^2 + p^2) / 2.
    expect(Math.abs(clickStatistics(s.cov, s.mean, s.dim, det)!.noClickProbability - 0.99 * Math.exp(-0.5))).toBeLessThan(1e-12);
  });
});

describe("documents", () => {
  it("round-trips a snapshot with gates, a beam splitter and components", () => {
    const doc = emptyDoc(3, 6);
    doc.gates.push(makeGate("source_squeezed", 0, 0), makeGate("beam_splitter", 0, 1, { mode2: 2, a: 0.6 }), makeGate("thermal_loss", 1, 2));
    doc.components.push(makeComponent("mzi", 0, 3), makeComponent("snspd", 2, 4));
    const back = openDocument(JSON.parse(JSON.stringify(toSnapshot(doc))));
    expect(back.gates.length).toBe(3);
    expect(back.components.length).toBe(2);
    expect(materialize(back)).toEqual(materialize(doc));
  });

  it("opens an IR gate list onto the canvas and reproduces its state", () => {
    const doc = openDocument({ schema_version: 1, modes: 4, gates: gatesCircuit });
    expectState(doc.modes, materialize(doc), gatesState);
  });

  it("puts components of a slot before the gates of that slot, like the desktop", () => {
    const doc = emptyDoc(2, 3);
    doc.gates.push(makeGate("phase", 0, 1, { a: 0.3 }));
    doc.components.push(makeComponent("phase_shifter", 1, 1, { params: { phase_rad: 0.2, length_um: 0 } }));
    expect(materialize(doc).map((g) => g.type + ("mode" in g ? g.mode : ""))).toEqual(["phase1", "phase0"]);
  });

  it("Monte Carlo with zero noise reproduces the nominal run", () => {
    const doc = openDocument(qpp8Netlist);
    const mc = monteCarlo(doc, { samples: 3, phaseSigma: 0, etaSigma: 0, seed: 1 });
    expect(Math.abs(mc.meanPhotonNumber.mean - qpp8State.mean_photon_number)).toBeLessThan(1e-12);
    expect(mc.meanPhotonNumber.std).toBeLessThan(1e-12);
    const noisy = monteCarlo(doc, { samples: 20, phaseSigma: 0.05, etaSigma: 0.01, seed: 7 });
    expect(noisy.noClickProbability!.std).toBeGreaterThan(0);
  });
});

describe("examples", () => {
  it("ships the same QPP-8 netlist as docs/examples", async () => {
    const docsCopy = await import("../../../docs/examples/photonic/qpp8.netlist.json");
    expect(qpp8Netlist).toEqual(docsCopy.default);
  });
});
