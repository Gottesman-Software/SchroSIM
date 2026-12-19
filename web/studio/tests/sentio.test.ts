// The SENTIO test plan: subsite offsets taken from the calibration chip's gratings, and the generated
// script run with Python, once as a dry run and once against a stand-in for MPI's sentio-prober-control
// package that records every call (the real package needs a probe station).
import { afterAll, describe, expect, it } from "vitest";
import { parseMeasurementsCsv } from "../src/engine/measured";
import { sentioScript, sentioSites } from "../src/engine/sentio";
import { calibrationChip } from "../src/engine/testchip";
import { hasPython, sandbox } from "./python-sandbox.mjs";

const chip = calibrationChip();
const input = (n: number) => chip.structures.find((s) => s.number === n)!.gratings.find((g) => g.channel === 0)!;
const python = hasPython();
const box = sandbox("schrosim-sentio-");
afterAll(() => box.remove());

const STUB_PROBER = `
import json, os
from .Enumerations import AxisOrient

LOG = []
def log(*call):
    LOG.append(list(call))
    with open(os.environ["SENTIO_LOG"], "w") as f:
        json.dump(LOG, f)

class Subsites:
    def __init__(self):
        self.sites = []
    def reset(self):
        log("reset"); self.sites = [("0", 0.0, 0.0)]
    def get_num(self, group=None):
        return len(self.sites)
    def add(self, sid, x, y, orient=AxisOrient.UpRight):
        log("add", sid, x, y, orient.name); self.sites.append((sid, float(x), float(y))); return len(self.sites) - 1
    def get(self, idx, orient=None):
        return self.sites[idx]
    def step(self, target):
        log("step", target); return 3, 4, target

class Map:
    def __init__(self):
        self.subsites = Subsites()

class SiPH:
    def move_separation(self, p): log("separation", p.name)
    def move_hover(self, p): log("hover", p.name)
    def fast_alignment(self): log("fast_alignment")
    def gradient_search(self): log("gradient_search")
    def get_intensity(self, channel=1): return 0.5 / channel

class SentioProber:
    def __init__(self):
        self.map, self.siph = Map(), SiPH()
    @staticmethod
    def create_prober(kind, address):
        log("connect", kind, address); return SentioProber()
    def get_chuck_site_status(self, site):
        return True, True, False, True
    def select_module(self, module):
        log("module", module.name)
    def move_chuck_contact(self):
        log("contact"); return 0.0
`;
const STUB_ENUMS = `
from enum import Enum
class AxisOrient(Enum):
    DownRight = 0
    DownLeft = 1
    UpRight = 2
    UpLeft = 3
class ChuckSite(Enum):
    Wafer = 0
class Module(Enum):
    Wafermap = 0
class ProbePosition(Enum):
    East = 0
    West = 1
`;

describe("SENTIO test plan", () => {
  const sites = sentioSites(chip);

  it("puts the reference loop-back at the die home and every other structure at its input grating's offset", () => {
    expect(sites).toHaveLength(chip.structures.length);
    expect(sites[0]).toMatchObject({ id: "S07_loopback", number: 7, x: 0, y: 0 });
    expect(sites.slice(1).map((s) => s.number)).toEqual(chip.structures.map((s) => s.number).filter((n) => n !== 7));
    for (const s of sites) {
      expect(s.x).toBeCloseTo(input(s.number).x - input(7).x, 3);
      expect(s.y).toBeCloseTo(input(s.number).y - input(7).y, 3);
      expect(s.id).toMatch(/^S\d\d_[a-z]+$/);
    }
    expect(new Set(sites.map((s) => s.id)).size).toBe(sites.length);
    // structure 08 is the loop-back below 07 in the same column: same x, 198 um lower
    expect(sites.find((s) => s.number === 8)).toMatchObject({ x: 0, y: -198 });
  });

  it("can use another reference structure", () => {
    const other = sentioSites(chip, 8);
    expect(other[0]).toMatchObject({ number: 8, x: 0, y: 0 });
    expect(other.find((s) => s.number === 7)).toMatchObject({ x: 0, y: 198 });
    expect(() => sentioSites(chip, 99)).toThrow(/no structure 99/);
  });

  const script = sentioScript(chip, { generator: "SchroSIM Studio test" });
  const file = "calibration_chip_sentio.py";
  box.write(file, script);

  it.skipIf(!python)("prints the plan and sends nothing without --run", () => {
    const r = box.run([file], { isolated: true }), out = r.stdout;
    expect(r.status, r.stderr).toBe(0);
    expect(out).toMatch(/^21 subsites\. Die home = input grating of structure 07/);
    expect(out).toMatch(/\n\s+0  S07_loopback\s+0\.000\s+0\.000  0:in 1:out\n/);
    expect(out).toMatch(/\n\s+7  S08_loopback\s+0\.000\s+-198\.000  0:in 1:out\n/);
    expect(out).toMatch(/dry run: nothing was sent to the prober/);
  });

  it.skipIf(!python)("defines the subsites, reads them back and aligns and measures at each one in turn", () => {
    box.write("stub/sentio_prober_control/__init__.py", "");
    box.write("stub/sentio_prober_control/Sentio/__init__.py", "");
    box.write("stub/sentio_prober_control/Sentio/ProberSentio.py", STUB_PROBER);
    box.write("stub/sentio_prober_control/Sentio/Enumerations.py", STUB_ENUMS);
    const r = box.run([file, "--run", "--positioner", "west", "--out", "measured.csv"], { input: "yes\n", env: { PYTHONPATH: { rel: "stub" }, SENTIO_LOG: { rel: "calls.json" } } });
    expect(r.status, r.stderr).toBe(0);
    const out = r.stdout;
    expect(out).toMatch(/defined 21 subsites and read them back/);
    const calls: unknown[][] = JSON.parse(box.read("calls.json"));
    expect(calls.slice(0, 3)).toEqual([["connect", "tcpip", "127.0.0.1:35555"], ["module", "Wafermap"], ["reset"]]);
    const adds = calls.filter((c) => c[0] === "add");
    expect(adds).toEqual(sites.slice(1).map((s) => ["add", s.id, s.x, s.y, "UpRight"]));
    const perSite = ["separation", "step", "contact", "hover", "fast_alignment", "gradient_search"];
    const measuring = calls.slice(3 + adds.length);
    for (let i = 0; i < sites.length; i++) {
      expect(measuring.slice(i * 6, i * 6 + 6).map((c) => c[0])).toEqual(perSite);
      expect(measuring[i * 6 + 1]).toEqual(["step", i]);
      expect(measuring[i * 6]).toEqual(["separation", "West"]);
    }
    expect(measuring.at(-1)).toEqual(["separation", "West"]);
    const rows = box.read("measured.csv").trim().split(/\r?\n/);
    expect(rows).toHaveLength(22);
    expect(rows[1]).toMatch(/^0,S07_loopback,7,3,4,0\.5,0\.25,0:in 1:out,/);
    // the Studio reads back what the script wrote
    const read = parseMeasurementsCsv(box.read("measured.csv"));
    expect(read.map((r) => r.structure)).toEqual(sentioSites(chip).map((s) => s.number));
    expect(read[0]).toMatchObject({ subsite: "S07_loopback", ch1: 0.5, ch2: 0.25 });
  });

  it.skipIf(!python)("stops before moving anything unless the operator answers yes", () => {
    const r = box.run([file, "--run", "--positioner", "east"], { input: "no\n", env: { PYTHONPATH: { rel: "stub" }, SENTIO_LOG: { rel: "calls-no.json" } } });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/stopped; nothing was changed/);
    expect(JSON.parse(box.read("calls-no.json"))).toEqual([["connect", "tcpip", "127.0.0.1:35555"]]);
  });
});
