// Writes the validation report when VALIDATION_REPORT is set (kept in plain JS so the app's
// TypeScript config needs no Node typings).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function writeReport(relativePath, text) {
  if (!process.env.VALIDATION_REPORT) return false;
  const out = resolve(dirname(fileURLToPath(import.meta.url)), relativePath);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  return true;
}
