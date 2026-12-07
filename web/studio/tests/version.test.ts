// One version for the whole release: the web Studio, the Python package and its module agree.
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version";
import pyproject from "../../../pyproject.toml?raw";
import module from "../../../src/schrosim/_version.py?raw";

describe("version", () => {
  it("is the same in the Studio, pyproject.toml and the Python module", () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(/^version = "([^"]+)"/m.exec(pyproject)?.[1]).toBe(VERSION);
    expect(/__version__ = "([^"]+)"/.exec(module)?.[1]).toBe(VERSION);
  });
});
