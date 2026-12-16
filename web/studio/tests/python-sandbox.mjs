// Runs Python scripts the app generates, in a temporary folder (kept in plain JS so the app's
// TypeScript config needs no Node typings).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const hasPython = () => spawnSync("python3", ["--version"]).status === 0;

/** A temporary folder: write(relativePath, text), read(relativePath), run(args, { input, env, isolated }), remove(). */
export function sandbox(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return {
    write(path, text) {
      const out = join(dir, path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, text);
    },
    read: (path) => readFileSync(join(dir, path), "utf8"),
    path: (path) => join(dir, path),
    /** Runs python3 in the folder; `env` adds variables, with paths relative to the folder given as { rel: "..." }. */
    run(args, { input = "", env = {}, isolated = false } = {}) {
      const extra = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, typeof v === "object" ? join(dir, v.rel) : v]));
      const r = spawnSync("python3", [...(isolated ? ["-I"] : []), ...args], { cwd: dir, encoding: "utf8", input, env: { ...process.env, ...extra } });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    },
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}
