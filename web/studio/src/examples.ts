// Built-in examples. The QPP-8 chip is the 8-mode netlist shipped in docs/examples/photonic.
import { type CircuitDoc, emptyDoc, makeGate, openDocument } from "./engine/circuit";
import { type PhotonicComponent, type PhotonicProcess, dcTheta, makeComponent } from "./engine/photonic";

/** The paper a circuit is taken from. `result` is what the paper predicts and this example shows. */
export interface Reference { citation: string; doi: string; result: string }
export interface Example { id: string; name: string; summary: string; load: () => Promise<CircuitDoc>; reference?: Reference }

function pairSource(): CircuitDoc {
  const doc = emptyDoc(2, 6);
  doc.name = "Heralded pair source";
  doc.components.push(
    makeComponent("ring_sfwm", 0, 0, { label: "ring" }),
    makeComponent("bragg_filter", 0, 1, { label: "bragg" }),
    makeComponent("amzi_demux", 0, 2, { label: "demux" }),
    makeComponent("snspd", 0, 3, { label: "signal" }),
    makeComponent("snspd", 1, 3, { label: "idler" }),
  );
  doc.notes = ["A ring makes signal/idler pairs; the Bragg filter rejects the pump, the AMZI splits signal and idler, and two SNSPDs count clicks. Try the pump energy in Circuit settings."];
  return doc;
}

function interferometer(): CircuitDoc {
  const doc = emptyDoc(4, 8);
  doc.name = "Two sources into an MZI mesh";
  doc.components.push(
    makeComponent("ring_sfwm", 0, 0, { label: "ringA", params: { pump_transmission: 0.7 } }),
    makeComponent("ring_sfwm", 2, 0, { label: "ringB", params: { pump_transmission: 0.7 } }),
    makeComponent("mzi", 1, 1, { label: "mzi1", params: { theta_rad: 1.2 } }),
    makeComponent("mzi", 0, 2, { label: "mzi2" }),
    makeComponent("mzi", 2, 2, { label: "mzi3", params: { phi_rad: 0.6 } }),
    makeComponent("snspd", 0, 3, { label: "d0" }),
    makeComponent("snspd", 1, 3, { label: "d1" }),
    makeComponent("snspd", 2, 3, { label: "d2" }),
    makeComponent("snspd", 3, 3, { label: "d3" }),
  );
  doc.notes = ["Select an MZI and drag its theta slider: the click statistics update as you move it."];
  return doc;
}

function gaussianGates(): CircuitDoc {
  const doc = emptyDoc(2, 6);
  doc.name = "Two-mode squeezer (gates)";
  doc.gates.push(
    makeGate("source_squeezed", 0, 0, { a: 0.6 }),
    makeGate("source_squeezed", 1, 0, { a: -0.6 }),
    makeGate("beam_splitter", 0, 1, { mode2: 1, a: Math.PI / 4 }),
    makeGate("loss", 0, 2, { a: 0.9 }),
    makeGate("loss", 1, 2, { a: 0.9 }),
  );
  doc.components.push(makeComponent("snspd", 0, 3, { label: "a" }), makeComponent("snspd", 1, 3, { label: "b" }));
  return doc;
}

function eprHomodyne(): CircuitDoc {
  const doc = emptyDoc(2, 7);
  doc.name = "EPR correlations (homodyne)";
  doc.gates.push(
    makeGate("source_squeezed", 0, 0, { a: 0.8 }),
    makeGate("source_squeezed", 1, 0, { a: 0.8 }),
    makeGate("phase", 1, 1, { a: Math.PI / 2 }),
    makeGate("beam_splitter", 0, 2, { mode2: 1, a: Math.PI / 4 }),
    makeGate("loss", 0, 3, { a: 0.95 }),
    makeGate("loss", 1, 3, { a: 0.95 }),
    // measuring q on lane 0 squeezes q on lane 1 below vacuum: the second measurement shows it
    makeGate("measure_homodyne", 0, 4, { a: 0 }),
    makeGate("measure_homodyne", 1, 5, { a: 0 }),
  );
  return doc;
}

function catState(): CircuitDoc {
  const doc = emptyDoc(1, 4);
  doc.name = "Cat state (Fock path)";
  // alpha = 2: about 4 photons, so 30 levels hold the state with room to spare
  doc.cutoff = 30;
  doc.gates.push(makeGate("inject_cat", 0, 0, { a: 2 }), makeGate("phase", 0, 1, { a: Math.PI / 6 }));
  return doc;
}

function teleportation(): CircuitDoc {
  const doc = emptyDoc(3, 9);
  doc.name = "CV teleportation";
  doc.gates.push(
    makeGate("source_coherent", 0, 0, { a: 0.9, b: -0.5 }),
    // entangled pair on lanes 1 and 2: q1 - q2 and p1 + p2 squeezed
    makeGate("source_squeezed", 1, 0, { a: 1.2 }),
    makeGate("phase", 1, 1, { a: Math.PI / 2 }),
    makeGate("source_squeezed", 2, 0, { a: 1.2 }),
    makeGate("beam_splitter", 1, 2, { mode2: 2, a: Math.PI / 4 }),
    // joint measurement of the input and one half of the pair
    makeGate("beam_splitter", 0, 3, { mode2: 1, a: Math.PI / 4 }),
    makeGate("measure_homodyne", 0, 4, { a: 0, id: "tele-q" }),
    makeGate("measure_homodyne", 1, 4, { a: Math.PI / 2, id: "tele-p" }),
    // unity-gain correction on the other half
    makeGate("feedback_displace", 2, 5, { a: Math.SQRT2, b: 0, control: { source: "tele-q", valueIndex: 0 } }),
    makeGate("feedback_displace", 2, 6, { a: 0, b: Math.SQRT2, control: { source: "tele-p", valueIndex: 0 } }),
  );
  return doc;
}


// ---- Circuits from published papers. tests/published.test.ts checks the stated result of each. ----

/** Squeezing used by the published examples: 0.8 is about 6.9 dB. */
const R = 0.8;
// which squeezing sign and homodyne angle put the phase signal in the squeezed quadrature (found in tests/published.test.ts)
const SQUEEZE_SIGN = 1, READ_ANGLE = 0;

/** An ideal chip: no on-chip loss, and a pump that gives every ring the squeezing r. */
function idealChip(doc: CircuitDoc, r: number): PhotonicProcess {
  return { ...doc.process, lossless: true, pump_energy_nJ_at_fibre: r / 2 };
}
/** Coupling length of a directional coupler (default gap) with the coupling angle theta. */
const couplerLength = (p: PhotonicProcess, theta: number) => theta / dcTheta(p, 0.5, 1);
const ring = (mode: number, label: string) => makeComponent("ring_sfwm", mode, 0, { label, params: { sfwm_r_per_nJ: 2, escape_efficiency: 1 } });
const detector = (mode: number, slot: number, label: string) => makeComponent("snspd", mode, slot, { label, params: { efficiency: 1, dark_count_rate_Hz: 0 } });
/** The six MZIs of a rectangular 4-lane mesh starting at lane `top` and slot `slot`. */
function mesh4(top: number, slot: number, prefix: string): PhotonicComponent[] {
  const at: [number, number, number, number][] = [[0, 0, 1.1, 0.3], [2, 0, 0.7, 1.2], [1, 1, 1.9, 2.0], [0, 2, 0.5, 0.9], [2, 2, 1.4, 0.2], [1, 3, 0.8, 1.6]];
  return at.map(([mode, dx, theta, phi], i) => makeComponent("mzi", top + mode, slot + dx, { label: `${prefix}${i + 1}`, params: { theta_rad: theta, phi_rad: phi } }));
}

/** Gaussian boson sampling on a chip: two ring sources, a mesh of MZIs, threshold detectors. */
export function gaussianBosonSampling(): CircuitDoc {
  const doc = emptyDoc(4, 6);
  doc.name = "Gaussian boson sampling";
  doc.process = idealChip(doc, R);
  doc.components.push(ring(0, "ringA"), ring(2, "ringB"), ...mesh4(0, 1, "mzi"));
  for (let m = 0; m < 4; m++) doc.components.push(detector(m, 5, `d${m}`));
  doc.notes = ["Hamilton et al., Phys. Rev. Lett. 119, 170501 (2017). Each ring squeezes its two lanes (a two-mode squeezer is two single-lane squeezers and a 50:50 coupler), and the six MZIs are the interferometer. Without loss the interferometer cannot change the chance that no detector clicks: it is 1/cosh(r) per squeezed lane, here 1/cosh(0.8)^4 = 0.3125. The click patterns are the samples. The chip is ideal: no loss, perfect detectors."];
  return doc;
}

/** The rectangular mesh of Clements et al.: six MZIs make any 4-mode interferometer. */
export function universalInterferometer(): CircuitDoc {
  const doc = emptyDoc(4, 6);
  doc.name = "Universal 4-mode interferometer";
  doc.process = { ...doc.process, lossless: true };
  doc.gates.push(makeGate("source_coherent", 0, 0, { a: 2, b: 0 }));
  doc.components.push(...mesh4(0, 1, "mzi"));
  doc.notes = ["Clements et al., Optica 3, 1460 (2016). Six MZIs in a rectangle, each with two phases, reach every 4 x 4 unitary; here the devices are lossless, so the light put into lane 0 is only redistributed: the four lanes still add up to 2 photons. Chip Layout shows the mesh as it would be drawn."];
  return doc;
}

/** Caves' interferometer: squeezed vacuum in the unused port lowers the noise of the phase measurement. */
export function squeezedInterferometer(): CircuitDoc {
  const doc = emptyDoc(2, 5);
  doc.name = "Squeezed-light interferometer";
  doc.process = { ...doc.process, lossless: true };
  const half = couplerLength(doc.process, Math.PI / 4);
  doc.gates.push(
    makeGate("source_coherent", 0, 0, { a: 3, b: 0 }),
    makeGate("source_squeezed", 1, 0, { a: SQUEEZE_SIGN * R }),
    makeGate("measure_homodyne", 1, 2, { a: READ_ANGLE }),
  );
  // the interferometer is on the chip: two 50:50 couplers, and a heater that sets the arm phase 0.1 rad off the dark fringe
  doc.components.push(makeComponent("mzi", 0, 1, { label: "mzi", params: { theta_rad: Math.PI + 0.1, phi_rad: 0, dc1_length_um: half, dc2_length_um: half } }));
  doc.notes = ["Caves, Phys. Rev. D 23, 1693 (1981). The MZI is the interferometer: its heater holds the arms 0.1 rad away from the dark fringe. The laser and the squeezed vacuum enter from off the chip, and the homodyne detector on the dark port reads the arm phase with the squeezed vacuum's noise: close to exp(-2r) times the vacuum noise, here 0.22 of it (6.7 dB below; the 0.1 rad offset lets in a little of the other quadrature). Set the squeezing to 0 to see the vacuum noise return."];
  return doc;
}

/** SU(1,1) interferometer: two ring sources take the place of the beam splitters. */
export function su11Interferometer(): CircuitDoc {
  const doc = emptyDoc(2, 6);
  doc.name = "SU(1,1) interferometer";
  doc.process = idealChip(doc, R);
  const heater = (mode: number, slot: number, phase: number, label: string) => makeComponent("phase_shifter", mode, slot, { label, params: { phase_rad: phase } });
  doc.components.push(
    ring(0, "ringA"),
    // the phase of the interferometer, on the signal lane
    heater(0, 1, Math.PI / 2, "phase"), heater(1, 1, Math.PI / 2, "pre"),
    // a 50:50 coupler and two fixed phases turn the first ring's output into what the second ring undoes
    makeComponent("directional_coupler", 0, 2, { label: "dc", params: { coupling_length_um: couplerLength(doc.process, Math.PI / 4) } }),
    heater(0, 3, Math.PI, "flip"), heater(1, 3, 1.5 * Math.PI, "post"),
    { ...ring(0, "ringB"), slot: 4 },
    detector(0, 5, "a"), detector(1, 5, "b"),
  );
  doc.notes = ["Yurke, McCall and Klauder, Phys. Rev. A 33, 4033 (1986). Two ring sources with the same pump: the second undoes the first when the phase is 0, and no light comes out. Any phase lets light through, sinh(2r)^2 (1 - cos(phase)) / 2 photons per lane; at the phase of pi/2 set on the heater named phase that is 2.82. Set it to 0 and the detectors go dark. The coupler and the three fixed heaters between the rings are what this simulator's ring model needs for the second ring to act as the inverse of the first; the chip is ideal (no loss)."];
  return doc;
}

/** The layout of the programmable chip of Arrazola et al.: four ring sources, and the same interferometer on the signals and on the idlers. */
export function nanophotonicChip(): CircuitDoc {
  const doc = emptyDoc(8, 9);
  doc.name = "Programmable nanophotonic chip (8 modes)";
  doc.process = idealChip(doc, 0.5);
  for (let k = 0; k < 4; k++) doc.components.push(ring(2 * k, `ring${k}`));
  // Each ring puts its signal on the upper and its idler on the lower of two lanes. Couplers at full transfer
  // act as crossings and sort the lanes into four signals (0-3) and four idlers (4-7).
  const full = couplerLength(doc.process, Math.PI / 2);
  const crossings: [number, number][] = [[1, 1], [3, 1], [5, 1], [2, 2], [4, 2], [3, 3]];
  crossings.forEach(([mode, slot], i) => doc.components.push(makeComponent("directional_coupler", mode, slot, { label: `x${i + 1}`, params: { coupling_length_um: full } })));
  // one 4-lane interferometer, drawn twice with the same settings
  doc.components.push(...mesh4(0, 4, "s"), ...mesh4(4, 4, "i"));
  for (let m = 0; m < 8; m++) doc.components.push(detector(m, 8, m < 4 ? `s${m}` : `i${m - 4}`));
  doc.notes = ["Arrazola et al., Nature 591, 54 (2021). Four ring sources make signal and idler photons in pairs. Six couplers at full transfer cross the lanes so that the four signals and the four idlers lie side by side, and the same six-MZI interferometer acts on each group. Pairs are never split: the signal half and the idler half carry the same number of photons, here 4 sinh(0.5)^2 = 1.086 each. On the paper's chip signal and idler share a waveguide and differ in colour; here they are separate lanes. The paper's chip counts photons; the detectors here report clicks. The chip is ideal (no loss)."];
  return doc;
}

export const examples: Example[] = [
  { id: "pair", name: "Heralded pair source", summary: "Ring, Bragg filter, AMZI demux, 2 SNSPDs", load: async () => pairSource() },
  { id: "mesh", name: "Two sources into an MZI mesh", summary: "2 rings, 3 MZIs, 4 SNSPDs", load: async () => interferometer() },
  { id: "gates", name: "Two-mode squeezer (gates)", summary: "Squeezed sources, a beam splitter and loss", load: async () => gaussianGates() },
  {
    id: "epr", name: "EPR correlations (homodyne)", summary: "Two-mode squeezing, loss, homodyne on both lanes", load: async () => eprHomodyne(),
    reference: { citation: "Ou, Pereira, Kimble and Peng, Phys. Rev. Lett. 68, 3663 (1992)", doi: "10.1103/PhysRevLett.68.3663", result: "measuring one lane leaves the other squeezed below the vacuum noise" },
  },
  { id: "cat", name: "Cat state (Fock path)", summary: "One lane: even cat state, rotated; photon numbers and Wigner function", load: async () => catState() },
  {
    id: "teleport", name: "CV teleportation", summary: "Entangled pair, two homodynes, feed-forward displacement", load: async () => teleportation(),
    reference: { citation: "Furusawa et al., Science 282, 706 (1998)", doi: "10.1126/science.282.5389.706", result: "the input state appears on the third lane after the two corrections" },
  },
  {
    id: "gbs", name: "Gaussian boson sampling", summary: "2 ring sources, a mesh of 6 MZIs, 4 threshold detectors", load: async () => gaussianBosonSampling(),
    reference: { citation: "Hamilton et al., Phys. Rev. Lett. 119, 170501 (2017)", doi: "10.1103/PhysRevLett.119.170501", result: "the chance of no click is 1/cosh(r) per squeezed lane, whatever the interferometer" },
  },
  {
    id: "clements", name: "Universal 4-mode interferometer", summary: "Rectangular mesh of 6 MZIs", load: async () => universalInterferometer(),
    reference: { citation: "Clements et al., Optica 3, 1460 (2016)", doi: "10.1364/OPTICA.3.001460", result: "six MZIs in a rectangle redistribute the light of four lanes without losing any" },
  },
  {
    id: "caves", name: "Squeezed-light interferometer", summary: "Laser and squeezed vacuum into an on-chip MZI, homodyne at the dark port", load: async () => squeezedInterferometer(),
    reference: { citation: "Caves, Phys. Rev. D 23, 1693 (1981)", doi: "10.1103/PhysRevD.23.1693", result: "the phase readout has exp(-2r) of the vacuum noise" },
  },
  {
    id: "su11", name: "SU(1,1) interferometer", summary: "Two ring sources around a phase, 2 detectors", load: async () => su11Interferometer(),
    reference: { citation: "Yurke, McCall and Klauder, Phys. Rev. A 33, 4033 (1986)", doi: "10.1103/PhysRevA.33.4033", result: "the output is dark at phase 0 and carries sinh(2r)^2 (1 - cos(phase)) / 2 photons per lane otherwise" },
  },
  {
    id: "x8", name: "Programmable nanophotonic chip (8 modes)", summary: "4 ring sources, 6 crossings, the same 6-MZI mesh on signals and idlers, 8 detectors", load: async () => nanophotonicChip(),
    reference: { citation: "Arrazola et al., Nature 591, 54 (2021)", doi: "10.1038/s41586-021-03202-1", result: "the signal half and the idler half carry the same number of photons" },
  },
  {
    id: "qpp8", name: "QPP-8 chip (netlist)", summary: "8 modes, 4 rings, 28-MZI mesh, 8 SNSPDs",
    load: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}examples/qpp8.netlist.json`);
      if (!res.ok) throw new Error(`could not load the QPP-8 netlist (${res.status})`);
      return openDocument(await res.json());
    },
  },
  { id: "empty", name: "Empty circuit", summary: "4 lanes", load: async () => emptyDoc(4, 10) },
];

export { pairSource };
