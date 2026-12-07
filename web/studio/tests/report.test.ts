// The decision summary of the analysis report: statuses come from facts only.
import { describe, expect, it } from "vitest";
import { emptyDoc, run } from "../src/engine/circuit";
import { execute } from "../src/engine/jobs";
import { makeComponent } from "../src/engine/photonic";
import { decisionSummary } from "../src/engine/report";
import { type Studies, defaultStudies, noStudies } from "../src/engine/studies";

const pairSource = () => {
  const d = emptyDoc(2, 6);
  d.name = "Pair source";
  d.components.push(makeComponent("ring_sfwm", 0, 0), makeComponent("bragg_filter", 0, 1), makeComponent("amzi_demux", 0, 2), makeComponent("snspd", 0, 3), makeComponent("snspd", 1, 3));
  return d;
};
const ranStudies = (doc: ReturnType<typeof pairSource>): Studies => {
  const { jobs, skipped } = defaultStudies(doc, 42), s: Studies = { ...noStudies(), skipped };
  for (const j of jobs) (s as unknown as Record<string, unknown>)[j.name] = execute(j.request);
  return s;
};
const status = (s: ReturnType<typeof decisionSummary>) => Object.fromEntries(s.items.map((i) => [i.id, i.status]));

describe("analysis report: decision summary", () => {
  const doc = pairSource(), result = run(doc), studies = ranStudies(doc);

  it("after Run nothing is open, and a clean circuit has nothing that blocks", () => {
    const s = decisionSummary({ doc, result, studies, errors: 0, warnings: 1 });
    expect(status(s)).toEqual({ validation: "ok", simulation: "ok", loss: "info", heaters: "info", monteCarlo: "info", wavelengthSweep: "info", parameterSweep: "info", foundryRules: "ok", layout: "ok" });
    expect(s.blocking).toBe(0);
    expect(s.open).toBe(0);
    expect(s.headline).toMatch(/^Nothing that this tool checks blocks/);
    // the figures are those of the studies
    const item = (id: string) => s.items.find((i) => i.id === id)!;
    expect(item("validation").value).toBe("0 errors, 1 warning");
    expect(item("loss").value).toMatch(/^1\.\d\d dB on the worst lane; \d+\.\d % of the photons are detected$/);
    expect(item("monteCarlo").detail).toMatch(/^200 samples/);
    expect(item("foundryRules").value).toBe("all 16 rules pass");
    expect(item("parameterSweep").title).toBe("Sweep of pump energy at fibre");
  });

  it("before Run the studies are open, not failed", () => {
    const s = decisionSummary({ doc, result, studies: noStudies(), errors: 0, warnings: 0 });
    expect(s.blocking).toBe(0);
    expect(s.items.filter((i) => i.status === "open").map((i) => i.id)).toEqual(["monteCarlo", "wavelengthSweep", "parameterSweep", "foundryRules"]);
    expect(s.headline).toMatch(/4 items are not known yet/);
    const running = decisionSummary({ doc, result, studies: { ...noStudies(), running: ["monteCarlo"] }, errors: 0, warnings: 0 });
    expect(running.items.find((i) => i.id === "monteCarlo")!.value).toBe("still running");
  });

  it("a validation error, a broken foundry rule and a failed study each block", () => {
    const errors = decisionSummary({ doc, result: null, studies, errors: 2, warnings: 0 });
    expect(status(errors).validation).toBe("fail");
    expect(status(errors).simulation).toBe("fail");
    expect(errors.blocking).toBe(2);

    const bad = emptyDoc(2, 3);
    bad.components.push(makeComponent("directional_coupler", 0, 0, { params: { gap_um: 0.2 } }));
    const s = decisionSummary({ doc: bad, result: run(bad), studies: ranStudies(bad), errors: 0, warnings: 0 });
    expect(status(s).foundryRules).toBe("fail");
    expect(s.items.find((i) => i.id === "foundryRules")!.detail).toMatch(/203 gap < 250 nm: 1/);
    expect(status(s).layout).toBe("fail"); // this tool's own gap check agrees
    expect(s.headline).toMatch(/block this circuit/);

    const failed = decisionSummary({ doc, result, studies: { ...studies, wavelengthSweep: undefined, errors: { wavelengthSweep: "boom" } }, errors: 0, warnings: 0 });
    expect(failed.items.find((i) => i.id === "wavelengthSweep")).toMatchObject({ status: "fail", detail: "boom" });
  });

  it("a study that does not apply is neither open nor blocking", () => {
    const empty = emptyDoc(2, 4), s = decisionSummary({ doc: empty, result: null, studies: { ...noStudies(), skipped: defaultStudies(empty, 1).skipped }, errors: 0, warnings: 0 });
    expect(s.items.find((i) => i.id === "foundryRules")).toMatchObject({ status: "info", value: "does not apply" });
    expect(s.items.some((i) => i.id === "layout" || i.id === "loss")).toBe(false);
  });
});
