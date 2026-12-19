import { VERSION } from "./version";
import { exactShots, shotStatistics } from "./engine/shots";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { type CircuitDoc, type RunResult, emptyDoc, fockEdgeTolerance, gateInfo, irDocument, materialize, openDocument, run, toSnapshot, validate } from "./engine/circuit";
import { detectorsOf } from "./engine/photonic";
import { examples, pairSource } from "./examples";
import { decodeShare, encodeShare, shareToken } from "./share";
import { findItem, useEditor } from "./store";
import { AnalysisModal } from "./ui/AnalysisModal";
import { MeasuredModal } from "./ui/MeasuredModal";
import { type MeasuredRow, parseMeasurementsCsv } from "./engine/measured";
import { type ProcessId, layoutOf, layoutProcesses, writeGDS } from "./engine/gds";
import { calibrationChip, structuresCsv } from "./engine/testchip";
import { sentioScript } from "./engine/sentio";
import { type Job, JobCancelled, startJob } from "./engine/jobs";
import { type Studies, type StudyName, defaultStudies, noStudies, studyLabels } from "./engine/studies";
import { hasFoundryRules } from "./engine/drc";
import type { Layout } from "./engine/gds";
import { jointPatterns } from "./engine/patterns";
import { type AuditEntry, type BottomTab, type TermLine, BottomPanel } from "./ui/BottomPanel";
import { complete, execute } from "./commands";
import { layoutStl, stlSummary } from "./engine/stl";
import { Icon } from "./ui/icons";
import { LeftRail } from "./ui/LeftRail";
import { type InspectorTab, RightInspector } from "./ui/RightInspector";
import { type ViewFlags, Workspace } from "./ui/Workspace";

const STORAGE_KEY = "schrosim-web-studio:doc";
const THEME_KEY = "schrosim-web-studio:theme";
const PROCESS_KEY = "schrosim-web-studio:layout-process";
/** Above this many detectors the click statistics get slow, so runs wait for the Run button. */
const AUTO_RUN_DETECTOR_LIMIT = 12;

type Theme = "white" | "black";
type Phase = "standby" | "compiling" | "running" | "finished" | "failed";
const phaseStyle: Record<Phase, { label: string; color: string }> = {
  standby: { label: "Standby", color: "var(--gray)" },
  compiling: { label: "Compiling", color: "var(--orange)" },
  running: { label: "Running", color: "var(--blue)" },
  finished: { label: "Finished", color: "var(--green)" },
  failed: { label: "Failed", color: "var(--red)" },
};

function loadSaved(): CircuitDoc {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return openDocument(JSON.parse(raw));
  } catch { /* fall through to the example */ }
  return pairSource();
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBytes(name: string, bytes: Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function sha256(text: string): Promise<string> {
  if (!globalThis.crypto?.subtle) return "";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "circuit";
const clock = () => new Date().toLocaleTimeString([], { hour12: false });
const embedded = (() => { try { return window.self !== window.top; } catch { return true; } })();

function runLines(doc: CircuitDoc, r: RunResult): string[] {
  const lines = [
    `schrosim-web ${VERSION} · backend=${r.fock ? `fock · cutoff=${r.fock.cutoff}` : "gaussian"} · device=browser-cpu · hbar=1`,
    `circuit "${doc.name}" · modes=${doc.modes} · ir_gates=${r.gateCount} · components=${doc.components.length}`,
    `status: success · elapsed=${r.elapsedMs.toFixed(2)} ms`,
    `mean_photon_number = ${r.meanPhotonNumber.toFixed(10)}`,
    ...r.perMode.map((p) => `  mode ${String(p.mode).padStart(2)}  <n>=${p.meanPhotons.toFixed(8)}  ${p.measured ? "(measured)" : `purity=${p.purity.toFixed(8)}`}`),
  ];
  if (r.fock) {
    lines.push(`fock: parity=${r.fock.parity.toFixed(8)}  <q>=${r.fock.moments.q.toFixed(8)}  <p>=${r.fock.moments.p.toFixed(8)}  edge_population=${r.fock.edge.toExponential(3)}`);
    lines.push(`  P(n=0..${Math.min(7, r.fock.cutoff - 1)}) = ${r.fock.probabilities.slice(0, 8).map((p) => p.toFixed(6)).join(" ")}`);
    if (r.fock.edge > fockEdgeTolerance) lines.push("  warning: the state reaches the cutoff; raise the Fock cutoff");
  }
  if (r.clicks) {
    lines.push(`clicks (${r.clicks.labels.length} SNSPD): p_no_click=${r.clicks.noClickProbability.toFixed(8)}  mean_clicks=${r.clicks.meanClicks.toFixed(8)}  sum_p=${r.clicks.totalProbability.toFixed(8)}`);
    for (const t of r.clicks.topPatterns.slice(0, 4)) lines.push(`  ${t.bits}  ${t.probability.toFixed(8)}`);
  } else if (r.clickNote) lines.push(`clicks: ${r.clickNote}`);
  for (const m of r.measurements) {
    const what = m.kind === "homodyne" ? `homodyne phi=${(m.theta ?? 0).toFixed(6)}` : "heterodyne";
    lines.push(`measurement gate ${m.index} · mode ${m.mode} · ${what} · outcome=[${m.values.map((v) => v.toFixed(8)).join(", ")}] · mean=[${m.mean.map((v) => v.toFixed(8)).join(", ")}] · cov=[${m.cov.map((v) => v.toFixed(8)).join(", ")}]`);
  }
  for (const ff of r.feedForward) {
    lines.push(`feed_forward gate ${ff.index} · mode ${ff.mode} · reads measurement ${ff.on} (y=${ff.value.toFixed(8)}) · ${ff.kind === "displace" ? `dq=${(ff.q ?? 0).toFixed(8)} dp=${(ff.p ?? 0).toFixed(8)}` : ff.applied ? "applied" : "not applied"}`);
  }
  if (r.spectral) {
    lines.push(`spectral: ${r.spectral.weights.length} Schmidt modes (${(100 * r.spectral.captured).toFixed(2)}% of pairs)  purity=${r.spectral.purity.toFixed(6)}  K=${r.spectral.schmidtNumber.toFixed(4)}`);
  }
  if (r.pnr) {
    const t = r.pnr.total;
    lines.push(`pnr (${r.pnr.detectors.length} detectors): <N>=${t.mean.toFixed(8)}  var(N)=${t.variance.toFixed(8)}  P(N=0..3)=${t.probabilities.slice(0, 4).map((p) => p.toFixed(6)).join(" ")}`);
    for (const d of r.pnr.detectors) lines.push(`  ${d.label.padEnd(10)} mode ${String(d.mode).padStart(2)}  <n>=${d.mean.toFixed(8)}  g2(0)=${d.g2 === null ? "n/a" : d.g2.toFixed(6)}`);
  }
  return lines;
}

export function App() {
  const { state, dispatch } = useEditor(loadSaved);
  const { doc, selected } = state;
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem(THEME_KEY) as Theme) || "black");
  const [layoutProcess, setLayoutProcessState] = useState<ProcessId>(() => { const p = localStorage.getItem(PROCESS_KEY); return p && p in layoutProcesses ? (p as ProcessId) : "generic"; });
  const setLayoutProcess = (p: ProcessId) => { setLayoutProcessState(p); localStorage.setItem(PROCESS_KEY, p); };
  const [armed, setArmed] = useState<{ isComponent: boolean; kind: string } | null>(null);
  const [selectedMode, setSelectedMode] = useState<number | null>(null);
  const [flags, setFlags] = useState<ViewFlags>({ grid: true, connector: true, photon: true, selection: true, validation: true });
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("selection");
  const [bottomTab, setBottomTab] = useState<BottomTab>("validation");
  const [live, setLive] = useState(true);
  const [phase, setPhase] = useState<Phase>("standby");
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [manual, setManual] = useState<{ doc: CircuitDoc; result: RunResult | null; error: string | null } | null>(null);
  const [runLog, setRunLog] = useState<string[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [analysis, setAnalysis] = useState(false);
  const [seed, setSeed] = useState(42);
  const [role, setRole] = useState("Designer");
  const [lastSave, setLastSave] = useState<string | null>(null);
  const [savedDoc, setSavedDoc] = useState<CircuitDoc | null>(null);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [irHash, setIrHash] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const openMenu = (x: number, y: number) => setMenu({ x: Math.max(4, Math.min(x, window.innerWidth - 244)), y: Math.max(4, Math.min(y, window.innerHeight - 470)) });
  const fileRef = useRef<HTMLInputElement>(null);
  const netlistRef = useRef<HTMLInputElement>(null);
  const measuredRef = useRef<HTMLInputElement>(null);
  const [measured, setMeasured] = useState<{ fileName: string; rows: MeasuredRow[] } | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const notify = useCallback((text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), err ? 6000 : 2800);
  }, []);
  const log = useCallback((action: string, detail: string) => {
    setAudit((a) => [...a.slice(-199), { time: clock(), actor: role, action, detail }]);
  }, [role]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(toSnapshot(doc))); } catch { /* storage full or disabled */ }
  }, [doc]);
  useEffect(() => { if (selectedMode !== null && selectedMode >= doc.modes) setSelectedMode(null); }, [doc.modes, selectedMode]);
  useEffect(() => { if (selected) { setSelectedMode(null); setInspectorTab("selection"); } }, [selected]);

  useEffect(() => {
    const fromHash = async () => {
      const token = shareToken(window.location.hash);
      if (!token) return;
      try {
        const shared = await decodeShare(token);
        const loaded = openDocument(shared.snapshot);
        dispatch({ type: "load", doc: loaded });
        if (typeof shared.seed === "number") setSeed(shared.seed);
        notify(`Opened "${loaded.name}" from the link.`);
      } catch (e) {
        notify(`Could not open the link: ${(e as Error).message}`, true);
      }
      // Drop the fragment so a reload keeps later edits instead of reopening the link.
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    void fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [dispatch, notify]);

  const issues = useMemo(() => validate(doc), [doc]);
  // the circuit with the seed of its measurement outcomes, for exports and background jobs
  const seeded = useMemo(() => ({ ...doc, seed }), [doc, seed]);
  const blocking = issues.filter((i) => i.severity === "error");
  useEffect(() => {
    let alive = true;
    if (blocking.length) { setIrHash(""); return; }
    void sha256(JSON.stringify(irDocument(seeded))).then((h) => alive && setIrHash(h));
    return () => { alive = false; };
  }, [seeded, blocking.length]);

  const liveAllowed = live && detectorsOf(doc.components).length <= AUTO_RUN_DETECTOR_LIMIT;
  const deferred = useDeferredValue(doc);
  const compute = useCallback((d: CircuitDoc): { result: RunResult | null; error: string | null } => {
    const errs = validate(d).filter((i) => i.severity === "error");
    if (d.gates.length === 0 && d.components.length === 0) return { result: null, error: null };
    if (errs.length > 0) return { result: null, error: `Fix ${errs.length} error${errs.length > 1 ? "s" : ""} to run: ${errs[0].message}` };
    try { return { result: run({ ...d, seed }), error: null }; } catch (e) { return { result: null, error: (e as Error).message }; }
  }, [seed]);
  const liveOutput = useMemo(() => (liveAllowed ? compute(deferred) : null), [liveAllowed, deferred, compute]);
  const output = liveAllowed ? liveOutput : manual;
  const result = output?.result ?? null;

  const statusText = output?.error ? `Blocked: ${output.error}`
    : result ? `${liveAllowed ? "Live" : "Manual"} run complete in ${result.elapsedMs.toFixed(2)} ms`
    : liveAllowed ? "Waiting for a circuit" : "Press Run to simulate";
  const shownLog = runLog.length ? runLog : result ? runLines(doc, result) : output?.error ? [`status: blocked`, output.error] : [];

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  // Run also starts the Analysis studies at their default settings, in workers; the Analysis window shows them.
  const [studies, setStudies] = useState<Studies>(noStudies);
  const studyJobs = useRef<Job<unknown>[]>([]);
  const stopStudies = () => { studyJobs.current.forEach((j) => j.cancel()); studyJobs.current = []; };
  const startStudies = (d: CircuitDoc) => {
    stopStudies();
    const { jobs, skipped } = defaultStudies({ ...d, seed }, seed);
    setStudies({ ...noStudies(), running: jobs.map((j) => j.name), skipped });
    const done = (name: StudyName, patch: Partial<Studies>, line: string) => {
      setStudies((s) => ({ ...s, ...patch, running: s.running.filter((n) => n !== name) }));
      log(`study.${name}`, line);
    };
    for (const { name, request } of jobs) {
      const job = startJob(request);
      studyJobs.current.push(job as Job<unknown>);
      job.promise.then(
        (r) => {
          if (!studyJobs.current.includes(job as Job<unknown>)) return; // replaced by a later Run
          const drc = name === "foundryRules" ? (r as Studies["foundryRules"]) : undefined;
          done(name, { [name]: r ?? undefined }, drc ? `${drc.rules.length - drc.rules.filter((x) => x.count).length} of ${drc.rules.length} rules pass, ${drc.violations} violations` : "finished at the default settings");
        },
        (e: unknown) => {
          if (e instanceof JobCancelled || !studyJobs.current.includes(job as Job<unknown>)) return;
          const message = e instanceof Error ? e.message : String(e);
          setStudies((s) => ({ ...s, errors: { ...s.errors, [name]: message }, running: s.running.filter((n) => n !== name) }));
          log(`study.${name}`, `failed: ${message}`);
        },
      );
    }
    if (jobs.length) log("studies.started", jobs.map((j) => studyLabels[j.name]).join(", "));
  };
  const runNow = () => {
    clearTimers();
    setPhase("compiling");
    log("run.requested", `${doc.name} (${doc.modes} modes)`);
    timers.current.push(window.setTimeout(() => {
      setPhase("running");
      timers.current.push(window.setTimeout(() => {
        const out = compute(doc);
        setManual({ doc, ...out });
        if (out.result) {
          setRunLog(runLines(doc, out.result));
          setPhase("finished");
          setLastRunAt(clock());
          log("run.finished", `${out.result.gateCount} IR gates, <n>=${out.result.meanPhotonNumber.toFixed(6)}`);
          startStudies(doc);
        } else {
          setRunLog(out.error ? ["status: blocked", out.error] : ["status: empty circuit"]);
          setPhase(out.error ? "failed" : "standby");
          log("run.blocked", out.error ?? "empty circuit");
        }
        setBottomTab("output");
      }, 180));
    }, 220));
  };
  // Live edits clear an earlier manual transcript and return the indicator to standby.
  useEffect(() => { setRunLog([]); if (phase === "finished" || phase === "failed") setPhase("standby"); }, [doc]); // eslint-disable-line react-hooks/exhaustive-deps
  // the studies belong to the circuit and seed they were run for
  useEffect(() => { stopStudies(); setStudies(noStudies()); }, [doc, seed]);
  useEffect(() => stopStudies, []);

  const validateNow = () => {
    setBottomTab("validation");
    log("validate", `${blocking.length} errors, ${issues.length - blocking.length} warnings/info`);
    notify(blocking.length ? `${blocking.length} validation error${blocking.length > 1 ? "s" : ""}` : "Validation passed");
  };
  const compileNow = () => {
    if (blocking.length) { setBottomTab("validation"); notify("Fix validation errors before compiling", true); return; }
    const ir = irDocument(seeded) as { gates?: unknown[] };
    setRunLog([`compile: ${doc.name}`, `schema_version=1 · modes=${doc.modes} · ir_gates=${ir.gates?.length ?? 0}`, `sha256=${irHash || "(computing)"}`, "status: compiled (use Export to download the IR)"]);
    setBottomTab("output");
    setPhase("finished");
    log("compile", `${ir.gates?.length ?? 0} IR gates`);
  };

  const load = (d: CircuitDoc, why: string) => {
    dispatch({ type: "load", doc: d });
    setSelectedMode(null);
    setSavedDoc(d);
    log("document.load", why);
  };
  const openMeasured = async (file: File) => {
    try {
      const rows = parseMeasurementsCsv(await file.text());
      setMeasured({ fileName: file.name, rows });
      log("measured.open", `${file.name}  ${rows.length} readings`);
    } catch (e) {
      notify(`Could not open ${file.name}: ${(e as Error).message}`, true);
    }
  };
  const openFile = async (file: File, expectNetlist = false) => {
    try {
      const loaded = openDocument(JSON.parse(await file.text()));
      if (loaded.seed !== undefined) setSeed(loaded.seed);
      if (expectNetlist && loaded.notes.length === 0 && loaded.components.length === 0) throw new Error("not a qpp-netlist");
      if (loaded.name === "Imported circuit" || loaded.name === "IR circuit") loaded.name = file.name.replace(/\.json$/i, "");
      load(loaded, file.name);
      notify(`Opened ${file.name}: ${loaded.components.length} components, ${loaded.gates.length} gates.`);
    } catch (e) {
      notify(`Could not open ${file.name}: ${(e as Error).message}`, true);
    }
  };
  const save = (as: boolean) => {
    let name = doc.name;
    if (as) {
      const n = window.prompt("Save circuit as", doc.name);
      if (!n) return;
      name = n;
      dispatch({ type: "rename", name });
    }
    download(`${slug(name)}.studio.json`, toSnapshot({ ...doc, name }));
    setLastSave(clock());
    setSavedDoc(doc);
    log("document.save", `${slug(name)}.studio.json`);
  };
  const permalink = async () => {
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}#c=${await encodeShare({ snapshot: toSnapshot(doc), seed })}`;
  };
  const copyLink = async () => {
    try {
      const link = await permalink();
      try { await navigator.clipboard.writeText(link); notify(`Link copied (${link.length} characters). It reproduces this circuit and seed.`); }
      catch { window.prompt("Copy this link", link); }
      log("share.link", `${link.length} characters`);
    } catch (e) { notify(`Could not make a link: ${(e as Error).message}`, true); }
  };
  const exportBundle = async () => {
    if (blocking.length) { notify("Fix validation errors before exporting a run bundle", true); return; }
    const r = result ?? compute(doc).result;
    if (!r) { notify("Nothing to export: the circuit is empty", true); return; }
    download(`${slug(doc.name)}.run.json`, {
      format: "schrosim-run-bundle/1",
      created: new Date().toISOString(),
      engine: { name: "schrosim-web", version: VERSION, backend: r.fock ? "fock" : "gaussian", hbar: 1, quadrature_order: "q0 p0 q1 p1 ..." },
      circuit_sha256: irHash,
      seed,
      permalink: await permalink(),
      snapshot: toSnapshot(doc),
      ir: irDocument(seeded),
      results: {
        gate_count: r.gateCount,
        mean_photon_number: r.meanPhotonNumber,
        per_mode: r.perMode,
        measurements: r.measurements,
        feed_forward: r.feedForward,
        // average over all shots, when it can be computed exactly
        shot_statistics: r.measurements.length && exactShots(materialize(seeded)) ? shotStatistics(seeded) : null,
        // Fock path: the state vector; `mean` and `covariance` below are then its quadrature moments, not the state
        fock: r.fock ? {
          representation: "fock_number_basis", cutoff: r.fock.cutoff, probabilities: r.fock.probabilities,
          amplitudes: r.fock.probabilities.map((_, n) => ({ n, re: r.fock!.state.re[n], im: r.fock!.state.im[n] })),
          parity: r.fock.parity, edge_population: r.fock.edge,
        } : undefined,
        mean: Array.from(r.state.mean),
        covariance: r.state.covariance(),
        clicks: r.clicks,
        photon_numbers: r.pnr,
        photon_patterns: jointPatterns(r.states, r.detectors),
        spectral: r.spectral,
        // with spectral modes on, `mean` and `covariance` above are the first Schmidt mode
        spectral_states: r.spectral ? r.states.map((st) => ({ mean: Array.from(st.mean), covariance: st.covariance() })) : undefined,
      },
    });
    log("export.bundle", `${slug(doc.name)}.run.json`);
  };
  const exportIR = () => {
    if (blocking.length) { notify("Fix validation errors before exporting IR", true); return; }
    download(`${slug(doc.name)}.ir.json`, irDocument(seeded));
  };
  /** Runs the foundry's rules on an exported layout (after the download has started) and reports the result. */
  const reportFoundryRules = (layout: Layout, file: string) => {
    if (!hasFoundryRules(layout.process)) return;
    void startJob({ kind: "foundryRules", layout }).promise.then((report) => {
      if (!report) return;
      const failed = report.rules.filter((r) => r.count);
      for (const r of failed) log("drc", `${file}  ${r.name}: ${r.count} at ${r.where.slice(0, 5).map(([x, y]) => `(${x.toFixed(2)}, ${y.toFixed(2)})`).join(" ")}${r.count > 5 ? " ..." : ""} um`);
      log("drc", `${file}  foundry pre-DRC rules: ${report.rules.length - failed.length} of ${report.rules.length} pass, ${report.violations} violations (${report.elapsedMs.toFixed(0)} ms)`);
      notify(report.violations === 0
        ? `${file}: all ${report.rules.length} foundry pre-DRC rules pass (checked here; the foundry runs its own DRC on submission).`
        : `${file}: ${report.violations} foundry pre-DRC violation${report.violations === 1 ? "" : "s"} (${failed.map((r) => r.name).join("; ")}). Chip Layout > 3D > Foundry rules shows where.`, report.violations > 0);
      if (report.sharpCorners.count) log("drc", `${file}  ${report.sharpCorners.count} path corners sharper than 90 degrees (not part of the comparison with KLayout), first at (${report.sharpCorners.where[0].map((v) => v.toFixed(2)).join(", ")}) um`);
    }, (e: unknown) => log("drc", `${file}  the foundry rule check failed: ${e instanceof Error ? e.message : String(e)}`));
  };
  const exportGDS = () => {
    const layout = layoutOf(doc, null, layoutProcess);
    const bytes = writeGDS(layout);
    downloadBytes(`${slug(doc.name)}.gds`, bytes, "application/octet-stream");
    const [x0, y0, x1, y1] = layout.bbox;
    log("export.gds", `${slug(doc.name)}.gds  ${(x1 - x0).toFixed(0)} x ${(y1 - y0).toFixed(0)} um, ${layout.shapes.length} shapes, ${bytes.length} bytes`);
    const failed = layout.checks.filter((c) => !c.ok).length;
    notify([`Exported GDS layout draft (${layoutProcesses[layoutProcess].name} layers; ${layout.checks.length - failed} of ${layout.checks.length} own checks pass${layout.process === "generic" ? "; this process has no foundry rule set" : ""}).`, ...layout.notes].join(" "), failed > 0);
    reportFoundryRules(layout, `${slug(doc.name)}.gds`);
    log("export.ir", `${slug(doc.name)}.ir.json`);
  };
  /** The relief model the 3D view's STL button saves, for the process chosen in Chip Layout. */
  const exportSTL = () => {
    const model = layoutStl(layoutOf(doc, null, layoutProcess)), file = `${slug(doc.name)}-model.stl`;
    downloadBytes(file, model.bytes, "model/stl");
    log("export.stl", `${file}  ${stlSummary(model)}`);
    notify(`Exported ${file}: ${stlSummary(model)} A display model for an ordinary 3D printer, not a working device.`);
  };
  const exportCalibration = () => {
    const chip = calibrationChip(), bytes = writeGDS(chip.layout), [x0, y0, x1, y1] = chip.layout.bbox;
    downloadBytes("calibration-chip-cornerstone-sin300.gds", bytes, "application/octet-stream");
    downloadBytes("calibration-chip-structures.csv", new TextEncoder().encode(structuresCsv(chip)), "text/csv");
    log("export.gds", `calibration-chip-cornerstone-sin300.gds  ${chip.structures.length} structures, ${(x1 - x0).toFixed(0)} x ${(y1 - y0).toFixed(0)} um, ${bytes.length} bytes; calibration-chip-structures.csv`);
    notify(`Exported the calibration chip (${chip.structures.length} test structures, CORNERSTONE SiN 300 nm layers) and the list of its structures. It is a draft: parameter ranges are a first guess, and the foundry runs its own DRC.`);
    reportFoundryRules(chip.layout, "calibration-chip-cornerstone-sin300.gds");
  };
  const exportSentio = () => {
    const chip = calibrationChip(), file = "calibration_chip_sentio.py", text = sentioScript(chip, { generator: `SchroSIM Studio ${VERSION}` });
    downloadBytes(file, new TextEncoder().encode(text), "text/x-python");
    log("export.sentio", `${file}  ${chip.structures.length} subsites, die home = input grating of structure 07`);
    notify(`Exported ${file}: the calibration chip's ${chip.structures.length} test structures as subsites for an MPI probe station running SENTIO. Run it without options first: it prints the plan and moves nothing. It has not been run on a probe station.`);
  };
  // ---- command line: lines wait in a queue and run one at a time, each against the circuit as
  // the line before it left it (an edit is applied by React before the next line is read)
  const [term, setTerm] = useState<TermLine[]>([]);
  const queue = useRef<string[]>([]);
  const waiting = useRef(false); // an example is being fetched
  const say = (kind: TermLine["kind"], lines: string[]) => { if (lines.length) setTerm((t) => [...t, ...lines.map((text) => ({ kind, text }))].slice(-400)); };
  const pump = () => {
    while (queue.current.length && !waiting.current) {
      const line = queue.current.shift()!;
      say("in", [line]);
      const r = execute(doc, line);
      say("out", r.out);
      if (r.error) { say("err", [r.error]); if (queue.current.length) say("err", [`stopped: ${queue.current.length} line${queue.current.length === 1 ? "" : "s"} not run`]); queue.current = []; return; }
      if (r.select && !r.doc) dispatch({ type: "select", id: r.select });
      if (r.doc) {
        dispatch({ type: "load", doc: r.doc });
        if (r.select) dispatch({ type: "select", id: r.select });
        log("command", r.audit ?? line);
        return; // the rest runs after the circuit has changed (see the effect below)
      }
      const e = r.effect;
      if (!e) continue;
      if (e.kind === "clear") setTerm([]);
      else if (e.kind === "examples") say("out", examples.map((x) => `  ${x.id.padEnd(10)} ${x.name}`));
      else if (e.kind === "validate") {
        say(blocking.length ? "err" : "out", issues.length ? issues.map((i) => `${i.severity}  ${i.code}  ${i.message}`) : ["No validation issues."]);
        setBottomTab("validation");
      } else if (e.kind === "undo" || e.kind === "redo") {
        if ((e.kind === "undo" ? state.past : state.future).length === 0) { say("out", [`nothing to ${e.kind}`]); continue; }
        dispatch({ type: e.kind });
        say("out", [e.kind === "undo" ? "undone" : "redone"]);
        return;
      } else if (e.kind === "run") {
        const ran = compute(doc);
        if (ran.error) say("err", [`blocked: ${ran.error}`]);
        else if (!ran.result) say("out", ["nothing to run: the circuit is empty"]);
        else say("out", [`ran ${doc.name}: ${ran.result.gateCount} IR gates, mean photon number ${ran.result.meanPhotonNumber.toFixed(6)} (Run Output has the rest)`]);
        runNow();
      } else if (e.kind === "export") {
        if (e.what === "ir" && blocking.length) say("err", ["fix the validation errors before exporting IR"]);
        else if ((e.what === "gds" || e.what === "stl") && doc.components.length === 0) say("err", ["a layout needs photonic components; this circuit has gates only"]);
        else {
          if (e.what === "gds") exportGDS(); else if (e.what === "stl") exportSTL(); else if (e.what === "ir") exportIR(); else save(false);
          say("out", [`saved ${slug(doc.name)}${e.what === "gds" ? ".gds" : e.what === "stl" ? "-model.stl" : e.what === "ir" ? ".ir.json" : ".studio.json"}`]);
        }
      } else if (e.kind === "load") {
        const ex = examples.find((x) => x.id === e.example);
        if (!ex) { say("err", [`no example '${e.example}' (examples lists them)`]); queue.current = []; return; }
        waiting.current = true;
        void ex.load().then((d) => { waiting.current = false; say("out", [`loaded ${ex.name}: ${d.modes} lanes, ${d.components.length} components, ${d.gates.length} gates`]); load(d, ex.name); },
          (err: unknown) => { waiting.current = false; queue.current = []; say("err", [(err as Error).message]); });
        return;
      }
    }
  };
  const pumpRef = useRef(pump);
  pumpRef.current = pump;
  useEffect(() => { pumpRef.current(); }, [doc]);
  const onCommand = (text: string) => { queue.current.push(...text.split("\n")); pump(); };

  const deleteSelection = () => {
    if (selected) {
      const item = findItem(doc, selected);
      dispatch({ type: "delete", id: selected });
      log("delete", item?.type === "gate" ? gateInfo(item.gate.kind).name : item ? item.component.label : selected);
    } else if (selectedMode !== null) {
      dispatch({ type: "deleteMode", mode: selectedMode });
      log("delete.mode", `Mode ${selectedMode}`);
      setSelectedMode(null);
    }
  };
  const locate = (id?: string) => {
    const item = findItem(doc, id ?? null);
    if (!item) return "circuit";
    if (item.type === "gate") return `t${item.gate.slot} · mode ${item.gate.mode}`;
    return `t${item.component.slot} · ${item.component.label}`;
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        if (typing) return;
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && e.key.toLowerCase() === "y" && !typing) {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save(e.shiftKey);
      } else if ((e.key === "Delete" || e.key === "Backspace") && !typing && (selected || selectedMode !== null)) {
        e.preventDefault();
        deleteSelection();
      } else if (e.key === "Escape") {
        setMenu(null);
        setArmed(null);
        setAnalysis(false);
        setSelectedMode(null);
        dispatch({ type: "select", id: null });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const currentExample = examples.find((x) => x.name === doc.name)?.id ?? "";
  const ph = phaseStyle[phase];
  const busy = phase === "compiling" || phase === "running";

  return (
    <div className="app"
      onContextMenu={(e) => {
        const t = e.target as HTMLElement;
        if (t.closest("input, textarea, select")) return;
        e.preventDefault();
        const id = t.closest<HTMLElement>("[data-id]")?.dataset.id;
        if (id) dispatch({ type: "select", id });
        openMenu(e.clientX, e.clientY);
      }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={(e) => {
      const file = e.dataTransfer.files?.[0];
      if (file) { e.preventDefault(); void openFile(file); }
    }}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-text">
            <span className="brand-name">SchroSIM <span className="pill" title="TypeScript engine in your browser; matches schrosim-cli to 1e-12">web</span></span>
            <span className="brand-tag">Quantum Photonic Circuit <i>|</i> Designer &amp; Simulator</span>
          </div>
        </div>
        <div className="topbar-doc">
          <select className="select" value={currentExample} aria-label="Example circuits" title="Load an example circuit" onChange={async (e) => {
            const ex = examples.find((x) => x.id === e.target.value);
            if (!ex) return;
            try { load(await ex.load(), ex.name); notify(`Loaded ${ex.name}.`); } catch (err) { notify((err as Error).message, true); }
          }}>
            {currentExample === "" && <option value="">Examples…</option>}
            {examples.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <input className="field-input" value={doc.name} onChange={(e) => dispatch({ type: "rename", name: e.target.value })} aria-label="Circuit name" title="Circuit name" />
        </div>
        <div className="spacer" />
        <span className={`phase${busy ? " flash" : ""}`} style={{ color: ph.color, borderColor: `color-mix(in srgb, ${ph.color} 55%, transparent)`, background: `color-mix(in srgb, ${ph.color} 12%, transparent)` }}>
          <i style={{ background: ph.color }} />{ph.label}
        </span>
        <label className="check" title={`Re-simulate on every edit (up to ${AUTO_RUN_DETECTOR_LIMIT} detectors)`} style={{ fontSize: 12 }}>
          <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Live
        </label>
        <button className="btn prominent" onClick={runNow} disabled={busy}><Icon name="play.fill" size={11} /> Run</button>
        <button className="btn" onClick={() => { setAnalysis(true); log("analysis.open", doc.name); }}><Icon name="chart.bar" size={12} /> Analysis</button>
        <span className="topbar-sep" />
        <button className="btn icon" aria-label={theme === "black" ? "Switch to the white theme" : "Switch to the black theme"} title={theme === "black" ? "Switch to the white theme" : "Switch to the black theme"}
          aria-pressed={theme === "black"} onClick={() => setTheme(theme === "black" ? "white" : "black")}>
          <Icon name={theme === "black" ? "moon.fill" : "moon"} size={14} />
        </button>
        <button className="btn icon" aria-label="Menu" title="File, edit and circuit actions (also on right-click anywhere)"
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(r.right - 236, r.bottom + 4); }}>
          <Icon name="ellipsis" size={14} />
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => {
          const file = e.target.files?.[0]; if (file) void openFile(file); e.target.value = "";
        }} />
        <input ref={netlistRef} type="file" accept=".json,application/json" hidden onChange={(e) => {
          const file = e.target.files?.[0]; if (file) void openFile(file, true); e.target.value = "";
        }} />
        <input ref={measuredRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => {
          const file = e.target.files?.[0]; if (file) void openMeasured(file); e.target.value = "";
        }} />
      </header>
      <div className="main">
        <LeftRail armed={armed} onArm={setArmed} />
        <Workspace layoutProcess={layoutProcess} setLayoutProcess={setLayoutProcess} doc={doc} selected={selected} selectedMode={selectedMode} issues={issues} armed={armed} flags={flags} setFlags={setFlags}
          dispatch={dispatch}
          onSelectMode={(m) => { setSelectedMode(m); if (m !== null) { dispatch({ type: "select", id: null }); setInspectorTab("selection"); } }}
          onPlaced={() => setArmed(null)} />
        <RightInspector tab={inspectorTab} setTab={setInspectorTab} doc={doc} selected={selected} selectedMode={selectedMode} issues={issues}
          result={result} setSeed={setSeed} setRole={setRole} dispatch={dispatch}
          onLoadPreset={async (id) => {
            const ex = examples.find((x) => x.id === id);
            if (!ex) return;
            try { load(await ex.load(), ex.name); notify(`Loaded ${ex.name}.`); } catch (err) { notify((err as Error).message, true); }
          }}
          session={{
            workspace: "Personal", project: doc.name, environment: "Browser · local", role,
            dirty: savedDoc !== doc, lastSave, seed, live: liveAllowed, irHash, lastRunAt,
          }} />
      </div>
      <BottomPanel tab={bottomTab} setTab={setBottomTab} issues={issues} status={statusText} output={shownLog} audit={audit}
        locate={locate} onLocate={(id) => { dispatch({ type: "select", id }); }}
        term={term} onCommand={onCommand} completeCommand={(text) => complete(doc, text, examples.map((x) => x.id))} />
      {measured && <MeasuredModal fileName={measured.fileName} rows={measured.rows} onClose={() => setMeasured(null)} onLog={(line) => log(line.split(" ")[0], line.split(" ").slice(1).join(" "))}
        process={doc.process} onApply={(patch) => { dispatch({ type: "updateProcess", patch }); notify("The circuit now uses the measured process figures. Run to simulate with them; ⌘Z undoes."); }} />}
      {analysis && <AnalysisModal doc={seeded} result={result} seed={seed} blocked={blocking.length > 0} studies={studies} onRun={runNow} errors={blocking.length} warnings={issues.filter((i) => i.severity === "warning").length} irHash={irHash} onClose={() => setAnalysis(false)}
        onLog={(line) => { setRunLog((l) => [...(l.length ? l : result ? runLines(doc, result) : []), line]); log(`analysis.${line.split(" ")[0]}`, line.split(" (")[0]); }}
        onApply={(target, value) => {
          // one undoable edit: the whole document with that parameter changed
          dispatch({ type: "load", doc: target.apply(doc, value) });
          notify(`${target.group}: ${target.label} set to ${Number(value.toPrecision(6))}${target.unit ? ` ${target.unit}` : ""}`);
          log("analysis.apply", `${target.id} = ${value}`);
        }} />}
      {embedded && (
        <a className="embed-note" href={window.location.href} target="_blank" rel="noreferrer"
          style={{ position: "fixed", right: 12, bottom: 228, zIndex: 25 }}>Open in a full window ↗</a>
      )}
      {menu && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 49 }} onMouseDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} onWheel={() => setMenu(null)} />
          <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} role="menu" onClick={() => setMenu(null)}>
            <div className="ctx-title">File</div>
            <button role="menuitem" onClick={() => load(emptyDoc(4, 10), "new")}>New circuit</button>
            <button role="menuitem" onClick={() => fileRef.current?.click()}>Open…<kbd>snapshot / IR</kbd></button>
            <button role="menuitem" onClick={() => netlistRef.current?.click()}>Import Netlist…<kbd>qpp-netlist</kbd></button>
            <button role="menuitem" onClick={() => save(false)}>Save<kbd>⌘S</kbd></button>
            <button role="menuitem" onClick={() => save(true)}>Save As…<kbd>⇧⌘S</kbd></button>
            <button role="menuitem" disabled={blocking.length > 0} onClick={exportIR}>Export IR<kbd>schrosim-cli</kbd></button>
            <button role="menuitem" disabled={blocking.length > 0} onClick={() => void exportBundle()}>Export Run Bundle<kbd>circuit + results</kbd></button>
            <button role="menuitem" disabled={doc.components.length === 0} onClick={exportGDS}>Export GDS Layout<kbd>.gds</kbd></button>
            <button role="menuitem" disabled={doc.components.length === 0} title="A relief model of the chip layout for an ordinary 3D printer: a display model, not a working device" onClick={exportSTL}>Export 3D-Print Model<kbd>.stl</kbd></button>
            <button role="menuitem" onClick={exportCalibration}>Export Calibration Chip<kbd>.gds .csv</kbd></button>
            <button role="menuitem" title="A Python script that sets up the calibration chip's test structures as subsites on an MPI probe station running SENTIO, and aligns the fibres and measures each one" onClick={exportSentio}>Export Probe-Station Test Plan<kbd>SENTIO .py</kbd></button>
            <button role="menuitem" title="The CSV the probe-station test plan writes: the calibration chip shaded by measured loss, with the measured figures beside what the Studio assumed" onClick={() => measuredRef.current?.click()}>Open Probe-Station Results…<kbd>SENTIO .csv</kbd></button>
            <button role="menuitem" onClick={() => void copyLink()}>Copy Link to This Circuit</button>
            <hr />
            <div className="ctx-title">Edit</div>
            <button role="menuitem" disabled={state.past.length === 0} onClick={() => dispatch({ type: "undo" })}>Undo<kbd>⌘Z</kbd></button>
            <button role="menuitem" disabled={state.future.length === 0} onClick={() => dispatch({ type: "redo" })}>Redo<kbd>⇧⌘Z</kbd></button>
            <button role="menuitem" disabled={!selected && selectedMode === null} onClick={deleteSelection}>
              {selected ? `Delete ${(() => { const it = findItem(doc, selected); return it?.type === "gate" ? gateInfo(it.gate.kind).name : it?.component.label ?? "item"; })()}` : selectedMode !== null ? `Delete Mode ${selectedMode}` : "Delete"}<kbd>⌫</kbd>
            </button>
            <hr />
            <div className="ctx-title">Circuit</div>
            <button role="menuitem" onClick={validateNow}>Validate</button>
            <button role="menuitem" onClick={compileNow}>Compile<kbd>IR hash</kbd></button>
            <button role="menuitem" disabled={busy} onClick={runNow}>Run</button>
            <button role="menuitem" onClick={() => { setAnalysis(true); log("analysis.open", doc.name); }}>Analysis…</button>
          </div>
        </>
      )}
      {toast && <div className={`toast${toast.err ? " err" : ""}`}>{toast.text}</div>}
    </div>
  );
}

