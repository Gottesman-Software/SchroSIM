// What Run starts besides the simulation: each study at the default settings of its Analysis card.
import { describe, expect, it } from "vitest";
import { emptyDoc, makeGate, isFockPath } from "../src/engine/circuit";
import { execute } from "../src/engine/jobs";
import { makeComponent } from "../src/engine/photonic";
import { defaultSweep } from "../src/engine/sweep";
import { defaultMonteCarlo, defaultStudies } from "../src/engine/studies";
import { ruleText } from "../src/ui/AnalysisModal";

const pairSource = () => {
  const d = emptyDoc(2, 6);
  d.components.push(makeComponent("ring_sfwm", 0, 0), makeComponent("bragg_filter", 0, 1), makeComponent("amzi_demux", 0, 2), makeComponent("snspd", 0, 3), makeComponent("snspd", 1, 3));
  return d;
};

describe("studies started by Run", () => {
  it("starts all four for a Gaussian circuit with photonic components, at the cards' defaults", () => {
    const { jobs, skipped } = defaultStudies(pairSource(), 42);
    expect(jobs.map((j) => j.name)).toEqual(["monteCarlo", "wavelengthSweep", "parameterSweep", "foundryRules"]);
    expect(skipped).toEqual({});
    const [mc, sweep, param, drc] = jobs.map((j) => j.request);
    expect(mc.kind === "monteCarlo" && mc.options).toEqual({ ...defaultMonteCarlo, seed: 42 });
    expect(sweep.kind === "wavelengthSweep" && sweep.options).toEqual(defaultSweep());
    // the pump energy, over a window around its present value
    expect(param.kind === "parameterSweep" && param.targetId).toBe("process:pump_energy_nJ_at_fibre");
    expect(param.kind === "parameterSweep" && param.options.points).toBe(101);
    expect(param.kind === "parameterSweep" && param.options.from < param.options.to).toBe(true);
    expect(drc.kind === "foundryRules" && drc.layout.process).toBe("cornerstone_sin300");
  });

  it("every started study runs to a result, and the layout passes the foundry rules", () => {
    const results = Object.fromEntries(defaultStudies(pairSource(), 42).jobs.map((j) => [j.name, execute(j.request)]));
    expect((results.monteCarlo as { samples: number }).samples).toBe(200);
    expect((results.wavelengthSweep as { points: unknown[] }).points).toHaveLength(201);
    expect((results.parameterSweep as { values: number[] }).values).toHaveLength(101);
    expect((results.foundryRules as { violations: number; rules: unknown[] }).violations).toBe(0);
    expect((results.foundryRules as { rules: unknown[] }).rules).toHaveLength(16);
  });

  it("says why a study does not apply instead of starting it", () => {
    const empty = defaultStudies(emptyDoc(2, 4), 1);
    expect(empty.jobs.map((j) => j.name)).not.toContain("foundryRules");
    expect(empty.skipped.foundryRules).toMatch(/no photonic components/);
    const fock = emptyDoc(2, 4);
    fock.gates.push(makeGate("inject_fock", 0, 0));
    expect(isFockPath(fock)).toBe(true);
    const f = defaultStudies(fock, 1);
    expect(f.jobs.map((j) => j.name)).not.toContain("monteCarlo");
    expect(f.jobs.map((j) => j.name)).not.toContain("wavelengthSweep");
    expect(f.skipped.monteCarlo).toMatch(/Gaussian engine/);
  });

  it("names the foundry rules in words", () => {
    expect(ruleText("203 gap < 250 nm")).toBe("Nitride (waveguides): no gap smaller than 250 nm");
    expect(ruleText("203 width < 350 nm, long")).toBe("Nitride (waveguides): no feature narrower than 350 nm over a long stretch");
    expect(ruleText("41 gap < 10 um")).toBe("Contact pads: no gap smaller than 10 µm");
    expect(ruleText("grid (1 nm)")).toBe("Every coordinate on the 1 nm grid");
    expect(ruleText("design area (99/0 is 15450 x 11470 um)")).toMatch(/design area/);
  });
});
