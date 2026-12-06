// Permalinks must reproduce the circuit exactly.
import { describe, expect, it } from "vitest";
import { importNetlist } from "../src/engine/netlist";
import { emptyDoc, openDocument, run, toSnapshot } from "../src/engine/circuit";
import { decodeShare, encodeShare, shareToken } from "../src/share";
import qpp8Netlist from "../public/examples/qpp8.netlist.json";

describe("permalinks", () => {
  it("round-trips the QPP-8 chip and keeps the link short", async () => {
    const imported = importNetlist(qpp8Netlist as Record<string, unknown>);
    const doc = { ...emptyDoc(imported.modeCount, imported.slotCount), components: imported.components, process: imported.process };
    const token = await encodeShare({ snapshot: toSnapshot(doc), seed: 7 });
    expect(token.length).toBeLessThan(8000);
    expect(token).toMatch(/^1\.[A-Za-z0-9_-]+$/);
    const shared = await decodeShare(shareToken(`#c=${token}`)!);
    expect(shared.seed).toBe(7);
    const reopened = openDocument(shared.snapshot);
    const a = run(doc), b = run(reopened);
    expect(b.gateCount).toBe(a.gateCount);
    expect(Array.from(b.state.cov)).toEqual(Array.from(a.state.cov));
    expect(b.pnr!.total.probabilities).toEqual(a.pnr!.total.probabilities);
  });

  it("rejects malformed links", async () => {
    await expect(decodeShare("9.abc")).rejects.toThrow(/version/);
    await expect(decodeShare("nodot")).rejects.toThrow();
    expect(shareToken("#foo=1")).toBeNull();
  });
});
