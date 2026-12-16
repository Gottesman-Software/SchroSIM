export function hasPython(): boolean;
export interface RunResult { status: number | null; stdout: string; stderr: string }
export interface Sandbox {
  write(path: string, text: string): void;
  read(path: string): string;
  path(path: string): string;
  run(args: string[], options?: { input?: string; env?: Record<string, string | { rel: string }>; isolated?: boolean }): RunResult;
  remove(): void;
}
export function sandbox(prefix: string): Sandbox;
