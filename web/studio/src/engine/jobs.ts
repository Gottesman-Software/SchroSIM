// Long computations as jobs: one request object in, one result out, with progress. `execute` is the
// plain function; `startJob` runs it in a Web Worker so the page stays responsive and the job can
// be cancelled, and falls back to the main thread where workers are not available.

import { type CircuitDoc, type MonteCarloOptions, type MonteCarloResult, type Progress, monteCarlo } from "./circuit";
import type { PhaseSpaceState } from "./clicks";
import { type ParameterSweepOptions, type ParameterSweepResult, sweepParameter, sweepTargets } from "./paramsweep";
import { type JointPatterns, jointPatterns } from "./patterns";
import type { Detector } from "./photonic";
import { type ShotOptions, type ShotStatistics, shotStatistics } from "./shots";
import { type SweepOptions, type SweepResult, sweep } from "./sweep";
import { type DrcReport, foundryRules } from "./drc";
import type { Layout } from "./gds";

export type JobRequest =
  | { kind: "monteCarlo"; doc: CircuitDoc; options: MonteCarloOptions }
  | { kind: "wavelengthSweep"; doc: CircuitDoc; options: SweepOptions }
  /** The parameter is named by its target id (functions cannot be sent to a worker). */
  | { kind: "parameterSweep"; doc: CircuitDoc; targetId: string; options: ParameterSweepOptions }
  | { kind: "shotStatistics"; doc: CircuitDoc; options: ShotOptions }
  | { kind: "patterns"; states: PhaseSpaceState[]; detectors: Detector[]; maxPhotons: number }
  /** The foundry's pre-DRC rules on a layout (plain data: shapes and their layers). */
  | { kind: "foundryRules"; layout: Layout };

export interface JobResults {
  monteCarlo: MonteCarloResult;
  wavelengthSweep: SweepResult;
  parameterSweep: ParameterSweepResult;
  patterns: JointPatterns | null;
  shotStatistics: ShotStatistics | null;
  foundryRules: DrcReport | null;
}
export type JobResult<R extends JobRequest> = JobResults[R["kind"]];

export function execute<R extends JobRequest>(request: R, onProgress?: Progress): JobResult<R> {
  const r: JobRequest = request;
  switch (r.kind) {
    case "monteCarlo": return monteCarlo(r.doc, r.options, onProgress) as JobResult<R>;
    case "wavelengthSweep": return sweep(r.doc, r.options, onProgress) as JobResult<R>;
    case "parameterSweep": {
      const target = sweepTargets(r.doc).find((t) => t.id === r.targetId);
      if (!target) throw new Error(`unknown sweep parameter '${r.targetId}'`);
      return sweepParameter(r.doc, target, r.options, onProgress) as JobResult<R>;
    }
    case "shotStatistics": return shotStatistics(r.doc, r.options, onProgress) as JobResult<R>;
    case "patterns": return jointPatterns(r.states, r.detectors, r.maxPhotons) as JobResult<R>;
    case "foundryRules": return foundryRules(r.layout, onProgress) as JobResult<R>;
  }
}

/** Messages from the worker. */
export type WorkerMessage =
  | { type: "progress"; done: number; total: number }
  | { type: "result"; result: unknown }
  | { type: "error"; message: string };

export class JobCancelled extends Error {
  constructor() { super("cancelled"); }
}

export interface Job<T> {
  promise: Promise<T>;
  /** Stops the computation (the promise rejects with JobCancelled). */
  cancel: () => void;
  /** False when the job runs on the main thread because workers are unavailable. */
  background: boolean;
}

/** Plain-data copy of the states, so they can be sent to a worker. */
export const plainStates = (states: PhaseSpaceState[]): PhaseSpaceState[] => states.map((s) => ({ cov: s.cov, mean: s.mean, dim: s.dim }));

export type WorkerFactory = () => Worker;
let factory: WorkerFactory | null | undefined;

/** Sets how workers are made (the app registers its bundled worker; tests pass null to stay on the main thread). */
export function setWorkerFactory(f: WorkerFactory | null): void { factory = f; }

export function startJob<R extends JobRequest>(request: R, onProgress?: Progress): Job<JobResult<R>> {
  let worker: Worker | null = null;
  if (factory && typeof Worker !== "undefined") {
    try { worker = factory(); } catch { worker = null; }
  }
  if (!worker) {
    // Main-thread fallback: deferred so the caller can show a busy state first.
    let cancelled = false;
    const promise = new Promise<JobResult<R>>((resolve, reject) => {
      setTimeout(() => {
        if (cancelled) { reject(new JobCancelled()); return; }
        try { resolve(execute(request, onProgress)); } catch (e) { reject(e instanceof Error ? e : new Error(String(e))); }
      }, 0);
    });
    return { promise, cancel: () => { cancelled = true; }, background: false };
  }
  const w = worker;
  let settle: ((e: Error) => void) | null = null;
  const promise = new Promise<JobResult<R>>((resolve, reject) => {
    settle = reject;
    w.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const m = e.data;
      if (m.type === "progress") { onProgress?.(m.done, m.total); return; }
      settle = null;
      w.terminate();
      if (m.type === "result") resolve(m.result as JobResult<R>);
      else reject(new Error(m.message));
    };
    w.onerror = (e) => { settle = null; w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage(request);
  });
  return {
    promise,
    cancel: () => { if (settle) { const s = settle; settle = null; w.terminate(); s(new JobCancelled()); } },
    background: true,
  };
}
