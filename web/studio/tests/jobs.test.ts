// Job layer: `execute` must give exactly what the direct calls give, and `startJob` must behave the
// same with a worker (simulated here) and without one.
import { afterEach, describe, expect, it } from "vitest";
import { emptyDoc, monteCarlo, run } from "../src/engine/circuit";
import { JobCancelled, type JobRequest, type WorkerMessage, execute, plainStates, setWorkerFactory, startJob } from "../src/engine/jobs";
import { sweepParameter, sweepTargets } from "../src/engine/paramsweep";
import { jointPatterns } from "../src/engine/patterns";
import { makeComponent } from "../src/engine/photonic";
import { defaultSweep, sweep } from "../src/engine/sweep";

const source = () => {
  const doc = emptyDoc(2, 6);
  doc.components.push(
    makeComponent("ring_sfwm", 0, 0, { label: "ring" }), makeComponent("amzi_demux", 0, 1, { label: "demux" }),
    makeComponent("snspd", 0, 2, { label: "signal" }), makeComponent("snspd", 1, 2, { label: "idler" }),
  );
  return doc;
};
const timeless = <T extends { elapsedMs: number }>(r: T) => ({ ...r, elapsedMs: 0 });
/** What a worker boundary does to a message. */
const clone = <T,>(v: T): T => structuredClone(v);

/** A stand-in for a Web Worker that runs the job on a later tick, through structured clones. */
class FakeWorker {
  onmessage: ((e: { data: WorkerMessage }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  terminated = false;
  static last: FakeWorker | null = null;
  constructor() { FakeWorker.last = this; }
  postMessage(request: JobRequest) {
    const data = clone(request);
    setTimeout(() => {
      if (this.terminated) return;
      try {
        const result = execute(data, (done, total) => this.onmessage?.({ data: { type: "progress", done, total } }));
        if (!this.terminated) this.onmessage?.({ data: clone({ type: "result", result }) });
      } catch (e) {
        this.onmessage?.({ data: { type: "error", message: (e as Error).message } });
      }
    }, 5);
  }
  terminate() { this.terminated = true; }
}
const useFakeWorker = () => {
  (globalThis as { Worker?: unknown }).Worker = FakeWorker;
  setWorkerFactory(() => new FakeWorker() as unknown as Worker);
};

afterEach(() => {
  setWorkerFactory(null);
  delete (globalThis as { Worker?: unknown }).Worker;
});

describe("jobs", () => {
  it("execute equals the direct calls", () => {
    const doc = source();
    const mc = { samples: 12, phaseSigma: 0.02, etaSigma: 0.01, seed: 5 };
    expect(timeless(execute({ kind: "monteCarlo", doc, options: mc }))).toEqual(timeless(monteCarlo(doc, mc)));
    const sw = { ...defaultSweep(), points: 7 };
    expect(timeless(execute({ kind: "wavelengthSweep", doc, options: sw }))).toEqual(timeless(sweep(doc, sw)));
    const target = sweepTargets(doc).find((t) => t.id === "process:pump_energy_nJ_at_fibre")!;
    const ps = { from: 0.1, to: 0.6, points: 6 };
    expect(timeless(execute({ kind: "parameterSweep", doc, targetId: target.id, options: ps }))).toEqual(timeless(sweepParameter(doc, target, ps)));
    const r = run(doc);
    expect(execute({ kind: "patterns", states: plainStates(r.states), detectors: r.detectors, maxPhotons: 5 })).toEqual(jointPatterns(r.states, r.detectors, 5));
    expect(() => execute({ kind: "parameterSweep", doc, targetId: "nope", options: ps })).toThrow(/unknown sweep parameter/);
  });

  it("requests and results survive the worker boundary unchanged", () => {
    const doc = source(), r = run(doc);
    const request: JobRequest = { kind: "patterns", states: plainStates(r.states), detectors: r.detectors, maxPhotons: 4 };
    expect(execute(clone(request))).toEqual(execute(request));
    const sw: JobRequest = { kind: "parameterSweep", doc, targetId: "process:pump_energy_nJ_at_fibre", options: { from: 0.1, to: 0.5, points: 4 } };
    expect(timeless(clone(execute(clone(sw))) as { elapsedMs: number })).toEqual(timeless(execute(sw) as { elapsedMs: number }));
  });

  it("reports progress in order", () => {
    const seen: number[] = [];
    execute({ kind: "wavelengthSweep", doc: source(), options: { ...defaultSweep(), points: 9 } }, (done, total) => { expect(total).toBe(9); seen.push(done); });
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("runs on the main thread without a worker, and can be cancelled before it starts", async () => {
    const doc = source(), opts = { ...defaultSweep(), points: 5 };
    const job = startJob({ kind: "wavelengthSweep", doc, options: opts });
    expect(job.background).toBe(false);
    expect(timeless(await job.promise)).toEqual(timeless(sweep(doc, opts)));
    const stopped = startJob({ kind: "wavelengthSweep", doc, options: opts });
    stopped.cancel();
    await expect(stopped.promise).rejects.toBeInstanceOf(JobCancelled);
  });

  it("runs in a worker, with progress, errors and cancel", async () => {
    useFakeWorker();
    const doc = source(), opts = { ...defaultSweep(), points: 6 };
    let ticks = 0;
    const job = startJob({ kind: "wavelengthSweep", doc, options: opts }, () => { ticks++; });
    expect(job.background).toBe(true);
    expect(timeless(await job.promise)).toEqual(timeless(sweep(doc, opts)));
    expect(ticks).toBe(6);
    expect(FakeWorker.last!.terminated).toBe(true); // released after the result

    const failing = startJob({ kind: "parameterSweep", doc, targetId: "missing", options: { from: 0, to: 1, points: 3 } });
    await expect(failing.promise).rejects.toThrow(/unknown sweep parameter/);

    const stopped = startJob({ kind: "monteCarlo", doc, options: { samples: 50, phaseSigma: 0.02, etaSigma: 0.01, seed: 1 } });
    const worker = FakeWorker.last!;
    stopped.cancel();
    await expect(stopped.promise).rejects.toBeInstanceOf(JobCancelled);
    expect(worker.terminated).toBe(true);
    stopped.cancel(); // a second cancel is harmless
  });

  it("falls back to the main thread if the worker cannot be created", async () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    setWorkerFactory(() => { throw new Error("blocked by policy"); });
    const job = startJob({ kind: "wavelengthSweep", doc: source(), options: { ...defaultSweep(), points: 3 } });
    expect(job.background).toBe(false);
    expect((await job.promise).points).toHaveLength(3);
  });
});
