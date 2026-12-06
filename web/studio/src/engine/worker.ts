// Web Worker entry: runs one job and posts progress (at most about 30 times a second) and the result.
import { type JobRequest, type WorkerMessage, execute } from "./jobs";

const scope = self as unknown as { onmessage: ((e: MessageEvent<JobRequest>) => void) | null; postMessage: (m: WorkerMessage) => void };

scope.onmessage = (e) => {
  let last = 0;
  try {
    const result = execute(e.data, (done, total) => {
      const now = performance.now();
      if (now - last < 33) return;
      last = now;
      scope.postMessage({ type: "progress", done, total });
    });
    scope.postMessage({ type: "result", result });
  } catch (err) {
    scope.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
