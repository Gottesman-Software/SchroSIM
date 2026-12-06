// Runs engine jobs from a component: busy state, progress, cancel, and cancel-on-unmount.
import { useCallback, useEffect, useRef, useState } from "react";
import { type Job, type JobRequest, type JobResult, JobCancelled, startJob } from "../engine/jobs";

export interface JobState {
  busy: boolean;
  /** Fraction done, 0 ... 1. */
  progress: number;
  error: string | null;
}

export function useJob() {
  const [state, setState] = useState<JobState>({ busy: false, progress: 0, error: null });
  const current = useRef<Job<unknown> | null>(null);
  const cancel = useCallback(() => { current.current?.cancel(); }, []);
  useEffect(() => () => { current.current?.cancel(); current.current = null; }, []);
  const run = useCallback(<R extends JobRequest>(request: R, onDone: (result: JobResult<R>) => void) => {
    current.current?.cancel();
    setState({ busy: true, progress: 0, error: null });
    const job = startJob(request, (done, total) => {
      if (current.current === job) setState((s) => (s.busy ? { ...s, progress: total > 0 ? done / total : 0 } : s));
    });
    current.current = job as Job<unknown>;
    job.promise.then(
      (result) => {
        if (current.current !== job) return;
        current.current = null;
        setState({ busy: false, progress: 1, error: null });
        onDone(result);
      },
      (e: unknown) => {
        if (current.current !== job) return;
        current.current = null;
        setState({ busy: false, progress: 0, error: e instanceof JobCancelled ? null : e instanceof Error ? e.message : String(e) });
      },
    );
  }, []);
  return { ...state, run, cancel };
}

/** Run button that turns into a progress bar with Cancel while the job runs. */
export function JobButton({ job, label, disabled, onRun }: { job: JobState & { cancel: () => void }; label: string; disabled?: boolean; onRun: () => void }) {
  if (!job.busy) return <button className="btn prominent" disabled={disabled} onClick={onRun}>{label}</button>;
  return (
    <span className="job">
      <span className="job-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)} aria-label={label}>
        <span className="job-fill" style={{ width: `${Math.round(job.progress * 100)}%` }} />
      </span>
      <span className="caption secondary num">{Math.round(job.progress * 100)}%</span>
      <button className="btn" onClick={job.cancel}>Cancel</button>
    </span>
  );
}
