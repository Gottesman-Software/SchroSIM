// The command line (src/commands.ts): each line edits the circuit as the canvas would.
import { describe, expect, it } from "vitest";
import { type CircuitDoc, emptyDoc, run, validate } from "../src/engine/circuit";
import { complete, execute, gateParamNames, parseValue, refOf } from "../src/commands";

/** Runs lines in order; fails the test on the first error. */
function script(lines: string[], start: CircuitDoc = emptyDoc(4, 10)): CircuitDoc {
  let doc = start;
  for (const line of lines) {
    const r = execute(doc, line);
    expect(r.error, line).toBeUndefined();
    if (r.doc) doc = r.doc;
  }
  return doc;
}

describe("values", () => {
  it("reads numbers, pi and arithmetic", () => {
    expect(parseValue("0.7")).toBe(0.7);
    expect(parseValue("pi/4")).toBeCloseTo(Math.PI / 4, 15);
    expect(parseValue("-2*pi")).toBeCloseTo(-2 * Math.PI, 15);
    expect(parseValue("0.5pi")).toBeCloseTo(Math.PI / 2, 15);
    expect(parseValue("3*(pi/8)+1")).toBeCloseTo(3 * Math.PI / 8 + 1, 15);
    expect(parseValue("1e-3")).toBe(0.001);
  });
  it("refuses anything else", () => {
    for (const bad of ["", "abc", "1/0", "2**3", "pi pi", "(1", "alert(1)"]) expect(() => parseValue(bad), bad).toThrow();
  });
});

describe("building a circuit", () => {
  it("adds components after what is already on their lanes, with labels", () => {
    const doc = script(["add ring 0", "add mzi 0 theta=pi/2 phi=0.3", "add detector 0", "add detector 1"]);
    expect(doc.components.map((c) => [c.label, c.kind, c.mode, c.slot])).toEqual([
      ["ring1", "ring_sfwm", 0, 0], ["mzi1", "mzi", 0, 1], ["detector1", "snspd", 0, 2], ["detector2", "snspd", 1, 2],
    ]);
    expect(doc.components[1].params.theta_rad).toBeCloseTo(Math.PI / 2, 15);
    expect(doc.components[1].params.phi_rad).toBe(0.3);
    expect(validate(doc).filter((i) => i.severity === "error")).toEqual([]);
    expect(run(doc).meanPhotonNumber).toBeGreaterThan(0);
  });

  it("gives the same circuit as the same edits made by hand", () => {
    const typed = script(["new 2", "add squeezed 0 r=0.8", "add squeezed 1 r=0.8", "add bs 0,1 theta=pi/4", "add loss 0 eta=0.9"]);
    expect(typed.gates.map((g) => [g.kind, g.mode, g.mode2, g.slot, g.a])).toEqual([
      ["source_squeezed", 0, undefined, 0, 0.8], ["source_squeezed", 1, undefined, 0, 0.8],
      ["beam_splitter", 0, 1, 1, Math.PI / 4], ["loss", 0, undefined, 2, 0.9],
    ]);
    expect(run(typed).meanPhotonNumber).toBeCloseTo(2 * Math.sinh(0.8) ** 2 - 0.1 * Math.sinh(0.8) ** 2, 9);
  });

  it("sets, moves and removes by label and by position", () => {
    let doc = script(["add mzi 0", "add phase 2 theta=0.1"]);
    doc = script(["set mzi1 theta 0.7", "set @2,0 theta=pi", "move mzi1 1 3", "set mzi1 label=mesh_a"], doc);
    expect(doc.components[0]).toMatchObject({ label: "mesh_a", mode: 1, slot: 3 });
    expect(doc.components[0].params.theta_rad).toBe(0.7);
    expect(doc.gates[0].a).toBeCloseTo(Math.PI, 15);
    doc = script(["remove mesh_a", "rm phase@2,0"], doc);
    expect(doc.components.length + doc.gates.length).toBe(0);
  });

  it("changes the grid and the process", () => {
    const doc = script(["set modes 6", "set name Test chip", "set process lossless on", "set process pump_energy 0.4"]);
    expect(doc.modes).toBe(6);
    expect(doc.name).toBe("Test chip");
    expect(doc.process.lossless).toBe(true);
    expect(doc.process.pump_energy_nJ_at_fibre).toBe(0.4);
  });

  it("does not change the circuit it was given", () => {
    const doc = script(["add mzi 0"]), before = JSON.stringify(doc);
    execute(doc, "set mzi1 theta 1");
    execute(doc, "remove mzi1");
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe("mistakes are reported, not applied", () => {
  const doc = script(["add mzi 0", "add mzi 2", "set mzi2 label=mzi1"]);
  const cases: [string, RegExp][] = [
    ["frobnicate", /no command/],
    ["add widget 0", /not a kind/],
    ["add mzi 9", /lane 9 does not exist/],
    ["add mzi 3", /needs lanes 3 to 4/],
    ["add mzi 0 0", /not free/],
    ["add phase 0,1", /only a beam splitter/],
    ["add mzi 0 theta=abc", /not a number/],
    ["set mzi1 theta 1", /2 components are labelled/],
    ["set @0,0 nothing 1", /no parameter 'nothing'/],
    ["set @0,0 dc 1", /type more of the name/],
    ["remove ghost", /no item named/],
    ["move @0,0 2 0", /does not fit/],
    ["set modes 2", /remove or move them first/],
    ["export pdf", /usage/],
  ];
  for (const [line, message] of cases) {
    it(line, () => {
      const r = execute(doc, line);
      expect(r.error).toMatch(message);
      expect(r.doc).toBeUndefined();
    });
  }
  it("says when an edit leaves the circuit invalid", () => {
    const r = execute(emptyDoc(1, 10), "add fock 0");
    const again = execute(r.doc!, "add squeeze 0");
    expect(again.doc).toBeDefined();
    expect(again.out.join("\n")).toMatch(/validation error/);
  });
});

describe("reading and completing", () => {
  const doc = script(["add ring 0", "add mzi 0", "add phase 3 theta=0.5"]);
  it("lists every item under a name that the other commands accept", () => {
    const out = execute(doc, "list").out;
    expect(out).toHaveLength(2 + 3);
    for (const c of doc.components) expect(execute(doc, `show ${refOf(doc, { type: "component", component: c })}`).error).toBeUndefined();
    for (const g of doc.gates) expect(execute(doc, `show ${refOf(doc, { type: "gate", gate: g })}`).out[0]).toMatch(/phase@3,0: phase, lane 3, slot 0/);
  });
  it("names gate parameters", () => {
    expect(gateParamNames("beam_splitter")).toEqual(["theta"]);
    expect(gateParamNames("source_coherent")).toEqual(["q", "p"]);
    expect(gateParamNames("thermal_loss")).toEqual(["eta", "nth"]);
    expect(gateParamNames("measure_heterodyne")).toEqual([]);
  });
  it("hands run, load and export to the app", () => {
    expect(execute(doc, "run").effect).toEqual({ kind: "run" });
    expect(execute(doc, "load gbs").effect).toEqual({ kind: "load", example: "gbs" });
    expect(execute(doc, "export gds").effect).toEqual({ kind: "export", what: "gds" });
    expect(execute(doc, "export stl").effect).toEqual({ kind: "export", what: "stl" });
    expect(execute(doc, "  # a comment").out).toEqual([]);
  });
  it("completes commands, kinds, names and parameters", () => {
    expect(complete(doc, "rem").text).toBe("remove ");
    expect(complete(doc, "add mz").text).toBe("add mzi ");
    expect(complete(doc, "set mz").text).toBe("set mzi1 ");
    expect(complete(doc, "set mzi1 th").text).toBe("set mzi1 theta_rad ");
    expect(complete(doc, "add mzi 0 ph").text).toBe("add mzi 0 phi_rad=");
    expect(complete(doc, "load g", ["gbs", "gates", "pair"]).options).toEqual(["gates", "gbs"]);
    expect(complete(doc, "zzz").options).toEqual([]);
  });
  it("help covers every command", () => {
    for (const verb of ["add", "set", "move", "remove", "list", "show", "kinds", "new", "load", "examples", "run", "validate", "export", "undo", "clear"]) {
      expect(execute(doc, `help ${verb}`).error, verb).toBeUndefined();
    }
  });
});
