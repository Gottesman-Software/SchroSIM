// Wavelength sweep against SAX (S-parameter circuit simulator, scripts/make-sweep-goldens.py) and
// closed forms. With VALIDATION_REPORT=1 the errors are written to docs/validation/web-studio-sweep.md.
import { afterAll, describe, expect, it } from "vitest";
import { type CircuitDoc, emptyDoc, makeGate, run } from "../src/engine/circuit";
import { C_UM_GHZ, makeComponent } from "../src/engine/photonic";
import { defaultSweep, detuningAt, sweep, sweepCSV, transferColumn } from "../src/engine/sweep";
import { writeReport } from "./write-report.mjs";
import goldens from "./goldens/sweep.json";

const TOL = 1e-10;
const report: { group: string; check: string; points: number; error: number }[] = [];
const record = (group: string, check: string, points: number, error: number) => {
  report.push({ group, check, points, error });
  expect(error, `${group}: ${check}`).toBeLessThan(TOL);
};

/** Process values used by the reference script. */
const reference = (modes = 2, slots = 4): CircuitDoc => {
  const doc = emptyDoc(modes, slots);
  Object.assign(doc.process, { group_index: 2.1, propagation_loss_dB_per_cm: 0.02, dc_kappa0_per_um: 0.0785398163, dc_g_decay_um: 0.2 });
  return doc;
};
const power = (doc: CircuitDoc, input: number, wavelengthNm: number) =>
  transferColumn(doc, input, detuningAt(goldens.center_nm, wavelengthNm)).map(([re, im]) => re * re + im * im);

type Matrix = { name: string; wavelength_nm: number[]; T00: number[]; T10: number[]; T01: number[]; T11: number[] };
const compare = (doc: CircuitDoc, g: Matrix) => {
  let worst = 0;
  g.wavelength_nm.forEach((wl, i) => {
    for (const a of [0, 1]) {
      const t = power(doc, a, wl);
      for (const b of [0, 1]) worst = Math.max(worst, Math.abs(t[b] - (g[`T${b}${a}` as "T00"] as number[])[i]));
    }
  });
  record(g.name, "power transmission, all four port pairs, vs SAX", 4 * g.wavelength_nm.length, worst);
};
const byName = (name: string) => goldens.cases.find((c) => c.name === name)!;

describe("wavelength sweep vs SAX", () => {
  it("unbalanced interferometer from couplers and waveguides", () => {
    const doc = reference();
    doc.components.push(
      makeComponent("directional_coupler", 0, 0),
      makeComponent("waveguide", 0, 1, { span: 1, params: { length_um: 1200 } }),
      makeComponent("waveguide", 1, 1, { span: 1, params: { length_um: 1000 } }),
      makeComponent("directional_coupler", 0, 2),
    );
    compare(doc, byName("unbalanced interferometer from couplers and waveguides") as unknown as Matrix);
  });

  it("dispersive couplers", () => {
    const doc = reference();
    const g = byName("unbalanced interferometer, dispersive couplers") as unknown as Matrix & { dc_dispersion_per_nm: number };
    doc.process.dc_dispersion_per_nm = g.dc_dispersion_per_nm;
    doc.components.push(
      makeComponent("directional_coupler", 0, 0, { params: { gap_um: 0.45, coupling_length_um: 110 } }),
      makeComponent("waveguide", 0, 1, { span: 1, params: { length_um: 1200 } }),
      makeComponent("waveguide", 1, 1, { span: 1, params: { length_um: 1000 } }),
      makeComponent("directional_coupler", 0, 2, { params: { gap_um: 0.55, coupling_length_um: 95 } }),
    );
    compare(doc, g);
  });

  it("MZI component with unequal arms", () => {
    const doc = reference();
    doc.components.push(makeComponent("mzi", 0, 0, { params: { theta_rad: 1.1, arm_a_um: 900, arm_b_um: 50, ps_length_um: 350, ext_b_um: 0, phi_rad: 0 } }));
    // The external heater (350 um on the lower lane after the second coupler) only adds loss to that output.
    const g = byName("MZI component with unequal arms") as unknown as Matrix;
    const ext = 10 ** (-(0.02 * 350 * 1e-4) / 10);
    compare(doc, { ...g, T10: g.T10.map((v) => v * ext), T11: g.T11.map((v) => v * ext) });
  });

  it("AMZI demultiplexer", () => {
    const doc = reference();
    doc.components.push(makeComponent("amzi_demux", 0, 0));
    const g = byName("AMZI demultiplexer (signal and idler routing)") as unknown as { name: string; wavelength_nm: number[]; signal: number[]; idler: number[] };
    let worst = 0;
    g.wavelength_nm.forEach((wl, i) => {
      worst = Math.max(worst, Math.abs(power(doc, 0, wl)[0] - g.signal[i]), Math.abs(power(doc, 1, wl)[1] - g.idler[i]));
    });
    record(g.name, "signal and idler routing efficiency vs SAX", 2 * g.wavelength_nm.length, worst);
  });
});

describe("wavelength sweep", () => {
  const source = () => {
    const doc = emptyDoc(2, 6);
    doc.components.push(
      makeComponent("ring_sfwm", 0, 0), makeComponent("bragg_filter", 0, 1), makeComponent("amzi_demux", 0, 2),
      makeComponent("snspd", 0, 3, { label: "signal" }), makeComponent("snspd", 1, 3, { label: "idler" }),
    );
    return doc;
  };

  it("equals the normal run at the design wavelength", () => {
    const doc = source();
    const res = sweep(doc, { ...defaultSweep(), points: 3 });
    const mid = res.points[1], nominal = run(doc);
    expect(mid.detuningGHz).toBe(0);
    let worst = 0;
    nominal.pnr!.detectors.forEach((d, k) => { worst = Math.max(worst, Math.abs(d.mean - mid.detectorPhotons[k]), Math.abs(1 - d.probabilities[0] - mid.detectorClicks[k])); });
    worst = Math.max(worst, Math.abs(nominal.clicks!.topPatterns.find((p) => p.bits === "11")!.probability - mid.allClick!));
    record("Heralded pair source", "sweep at zero detuning vs the normal run (detector photons, clicks, coincidences)", 5, worst);
    expect(res.detectorLabels).toEqual(["signal", "idler"]);
    // with the sources off a ring is only its escape loss: no light crosses between the lanes
    expect(mid.transmission[1]).toBe(0);
    expect(mid.transmission[0]).toBeGreaterThan(0.3);
  });

  it("AMZI fringe has the period c / (n_g dL)", () => {
    const doc = emptyDoc(2, 2);
    doc.process.lossless = true;
    doc.components.push(makeComponent("amzi_demux", 0, 0, { params: { dc_gap_um: 0.5, dc_length_um: 100 } }));
    const fsr = C_UM_GHZ / (doc.process.group_index * 59.167);
    const at = (dfGHz: number) => {
      const t = transferColumn(doc, 0, { detuningGHz: dfGHz, shiftNm: 0 });
      return t[0][0] ** 2 + t[0][1] ** 2;
    };
    let worst = 0;
    for (const df of [0, 37.5, -410, 903]) worst = Math.max(worst, Math.abs(at(df) - at(df + fsr)), Math.abs(at(df) - at(df - 2 * fsr)));
    record("Closed form", "AMZI routing is periodic with the free spectral range c / (n_g dL)", 8, worst);
    // and the fringe is sinusoidal: T(df) = A + B cos(2 pi df / FSR + phase), so quarter-period samples satisfy T(0) + T(FSR/2) = T(FSR/4) + T(3 FSR/4)
    record("Closed form", "AMZI fringe is sinusoidal in frequency", 1, Math.abs(at(0) + at(fsr / 2) - at(fsr / 4) - at((3 * fsr) / 4)));
  });

  it("is flat for a balanced circuit and conserves power without loss", () => {
    const doc = emptyDoc(2, 3);
    doc.process.lossless = true;
    doc.components.push(makeComponent("mzi", 0, 0, { params: { arm_a_um: 400, arm_b_um: 50, ps_length_um: 350 } }));
    doc.gates.push(makeGate("squeeze", 0, 1), makeGate("displace", 1, 1));
    const res = sweep(doc, { centerNm: 1550, spanNm: 20, points: 9, inputLane: 0 });
    let flat = 0, unit = 0;
    for (const p of res.points) {
      flat = Math.max(flat, Math.abs(p.transmission[0] - res.points[4].transmission[0]));
      unit = Math.max(unit, Math.abs(p.transmission[0] + p.transmission[1] - 1));
    }
    record("Closed form", "balanced MZI (equal optical arms) has a wavelength-independent split", 9, flat);
    record("Closed form", "lossless transmission sums to 1 over the output lanes (sources and canvas gates off)", 9, unit);
  });

  it("writes CSV", () => {
    const res = sweep(source(), { ...defaultSweep(), points: 5 });
    const lines = sweepCSV(res).trim().split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[0].split(",")).toHaveLength(lines[1].split(",").length);
    expect(lines[0]).toContain("p_click_signal");
    expect(res.points[0].wavelengthNm).toBe(1540);
    expect(res.points[4].wavelengthNm).toBe(1560);
    expect(res.points[0].detuningGHz).toBeGreaterThan(0);
  });
});

afterAll(() => {
  const rows = report.map((r) => `| ${r.group} | ${r.check} | ${r.points} | ${r.error === 0 ? "0" : r.error.toExponential(1)} |`);
  const worst = Math.max(...report.map((r) => r.error));
  writeReport("../../../docs/validation/web-studio-sweep.md", [
    "<!-- Generated by `VALIDATION_REPORT=1 npm test` in web/studio (tests/sweep.test.ts). Do not edit by hand. -->",
    "# Wavelength Sweep Validation",
    "",
    "The web Studio can evaluate a circuit over a range of wavelengths around its design wavelength",
    "(**Analysis > Wavelength sweep**). It reports the classical power transmission from one input lane to",
    "every lane, and the detector statistics (mean photons, click and coincidence probabilities) at each wavelength.",
    "This page states the dispersion model and compares the transmission spectra with SAX.",
    "",
    "## Model",
    "",
    "The sweep is relative to the design point: at zero detuning it reproduces the normal run exactly.",
    "With df the frequency offset and dlambda the wavelength offset from the design wavelength:",
    "",
    "- **Waveguide lengths.** A length L adds the phase 2 pi n_g L df / c. This is",
    "  phi(lambda) = 2 pi n_eff(lambda) L / lambda with n_eff linear in lambda and group index n_g",
    "  (first-order dispersion), minus its value at the design wavelength. It applies to every length that",
    "  also carries propagation loss: routing waveguides, coupler arms, interferometer arms and heaters.",
    "- **AMZI demultiplexer.** Evaluated at its signal and idler frequencies shifted by df.",
    "- **Couplers.** The coupling angle scales by 1 + s dlambda, with s the process parameter",
    "  *Coupler dispersion* (0 by default: wavelength-independent couplers).",
    "- **Unchanged.** Losses, heater phases and detector efficiencies. The ring sources follow the sweep:",
    "  it is the experiment in which the source wavelength is tuned and the rest of the chip is left alone.",
    "",
    "The transmission spectrum switches the sources off (ring squeezing, canvas sources and displacements) and",
    "sends classical light into the chosen lane; ring escape efficiency and all other losses are included.",
    "",
    "## Result",
    "",
    `- Reference: ${goldens.reference} (\`web/studio/scripts/make-sweep-goldens.py\`), the S-parameter circuit simulator of the gdsfactory ecosystem.`,
    `- Largest absolute error ${worst.toExponential(1)}; CI fails above ${TOL.toExponential(0)} (job \`web-studio\`).`,
    "",
    "| Circuit | Quantity | Values | Max abs. error |",
    "|---|---|---:|---:|",
    ...rows,
    "",
    "The SAX circuits are built from its own `coupler_ideal` and `straight` models (41 wavelengths over 1540 to 1560 nm);",
    "the Studio circuits are built from Studio components with the same geometry.",
    "",
    "## Scope",
    "",
    "- First-order dispersion only: the group index is constant over the sweep.",
    "- No wavelength dependence of loss, of the Bragg filter passband or of detector efficiency.",
    "- Ring resonances are not transmission features here (a ring is a source, not a filter, in this model).",
    "- Lanes before the AMZI demultiplexer are the signal and idler bands of one waveguide; the transmission of",
    "  a lane is the transmission of light in that band.",
    "",
    "## Reproduce",
    "",
    "```bash",
    "cd web/studio",
    "npm ci && npm test",
    "python3 -m venv .venv && .venv/bin/pip install sax",
    "PYTHONPATH= .venv/bin/python scripts/make-sweep-goldens.py   # regenerates tests/goldens/sweep.json",
    "VALIDATION_REPORT=1 npm test                                 # rewrites this page",
    "```",
    "",
  ].join("\n"));
});
