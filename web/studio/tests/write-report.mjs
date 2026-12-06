// Writes the validation report when VALIDATION_REPORT is set (kept in plain JS so the app's
// TypeScript config needs no Node typings).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function writeReport(relativePath, text) {
  if (!process.env.VALIDATION_REPORT) return false;
  const out = resolve(dirname(fileURLToPath(import.meta.url)), relativePath);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  return true;
}

const here = dirname(fileURLToPath(import.meta.url));

/** Writes a binary fixture when the named environment variable is set. */
export function writeFixture(envName, relativePath, bytes) {
  if (!process.env[envName]) return false;
  const out = resolve(here, relativePath);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes);
  return true;
}

/** Reads a binary fixture, or null if it does not exist. */
export function readFixture(relativePath) {
  const path = resolve(here, relativePath);
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
}
