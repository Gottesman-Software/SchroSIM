// Built-in examples. The QPP-8 chip is the 8-mode netlist shipped in docs/examples/photonic.
import { type CircuitDoc, emptyDoc, makeGate, openDocument } from "./engine/circuit";
import { makeComponent } from "./engine/photonic";

export interface Example { id: string; name: string; summary: string; load: () => Promise<CircuitDoc> }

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

export const examples: Example[] = [
  { id: "pair", name: "Heralded pair source", summary: "Ring, Bragg filter, AMZI demux, 2 SNSPDs", load: async () => pairSource() },
  { id: "mesh", name: "Two sources into an MZI mesh", summary: "2 rings, 3 MZIs, 4 SNSPDs", load: async () => interferometer() },
  { id: "gates", name: "Two-mode squeezer (gates)", summary: "Squeezed sources, a beam splitter and loss", load: async () => gaussianGates() },
  { id: "epr", name: "EPR correlations (homodyne)", summary: "Two-mode squeezing, loss, homodyne on both lanes", load: async () => eprHomodyne() },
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
