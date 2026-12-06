import { useEffect, useRef, useState } from "react";
import { type CircuitDoc, type MonteCarloResult, type RunResult, type Stat, monteCarlo } from "../engine/circuit";

interface Props {
  doc: CircuitDoc;
  result: RunResult | null;
  error: string | null;
  stale: boolean;
  onRun: () => void;
}

const f = (v: number, d = 4) => (Number.isFinite(v) ? v.toFixed(d) : "—");

function Bar({ label, value, max, text, gold }: { label: string; value: number; max: number; text: string; gold?: boolean }) {
  const pct = max > 0 ? Math.min(100, (100 * value) / max) : 0;
  return (
    <div className="bar-row">
      <span>{label}</span>
      <div className="track"><div className={`fill${gold ? " gold" : ""}`} style={{ width: `${pct}%` }} /></div>
      <span>{text}</span>
    </div>
  );
}

function Heatmap({ result }: { result: RunResult }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { state } = result;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const n = state.dim;
    cv.width = n;
    cv.height = n;
    const ctx = cv.getContext("2d")!;
    const img = ctx.createImageData(n, n);
    let maxAbs = 1e-12;
    for (let i = 0; i < n * n; i++) maxAbs = Math.max(maxAbs, Math.abs(state.cov[i]));
    for (let i = 0; i < n * n; i++) {
      const t = state.cov[i] / maxAbs; // -1 ... 1
      const k = i * 4;
      const a = Math.abs(t);
      // cyan for positive, orange for negative, on near-black
      img.data[k] = t < 0 ? 12 + 239 * a : 12 + 22 * a;
      img.data[k + 1] = t < 0 ? 14 + 132 * a : 14 + 197 * a;
      img.data[k + 2] = t < 0 ? 20 + 40 * a : 20 + 218 * a;
      img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [state]);
  const size = Math.min(210, Math.max(120, state.dim * 8));
  return (
    <>
      <canvas ref={ref} className="heatmap" style={{ width: size, height: size }} />
      <div className="empty">Covariance σ ({state.dim}×{state.dim}, xp-interleaved). Cyan positive, orange negative; scaled to max |σ|.</div>
    </>
  );
}

function StatRow({ label, s, d = 4 }: { label: string; s: Stat | null; d?: number }) {
  if (!s) return null;
  return <div className="kv"><span>{label}</span><span>{f(s.mean, d)} ± {f(s.std, d)}</span></div>;
}

function MonteCarloPanel({ doc }: { doc: CircuitDoc }) {
  const [samples, setSamples] = useState(200);
  const [phaseSigma, setPhaseSigma] = useState(0.02);
  const [etaSigma, setEtaSigma] = useState(0.005);
  const [seed, setSeed] = useState(7);
  const [res, setRes] = useState<MonteCarloResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRes(null), [doc]);
  const go = () => {
    setBusy(true);
    setErr(null);
    // Let the button repaint before the (synchronous) run.
    setTimeout(() => {
      try {
        setRes(monteCarlo(doc, { samples: Math.max(1, Math.min(5000, Math.round(samples))), phaseSigma, etaSigma, seed }));
      } catch (e) {
        setErr((e as Error).message);
      }
      setBusy(false);
    }, 20);
  };
  return (
    <>
      <h3>Monte Carlo</h3>
      <div className="empty" style={{ paddingTop: 0 }}>Random per-lane phase and transmission errors on every component and phase/loss gate.</div>
      <div className="mc-grid">
        <label>Samples<input type="number" value={samples} min={1} max={5000} onChange={(e) => setSamples(Number(e.target.value))} /></label>
        <label>Seed<input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} /></label>
        <label>σ phase [rad]<input type="number" value={phaseSigma} step={0.005} min={0} onChange={(e) => setPhaseSigma(Number(e.target.value))} /></label>
        <label>σ transmission<input type="number" value={etaSigma} step={0.001} min={0} onChange={(e) => setEtaSigma(Number(e.target.value))} /></label>
      </div>
      <div style={{ padding: "6px 14px" }}><button className="primary" disabled={busy} onClick={go}>{busy ? "Running…" : "Run Monte Carlo"}</button></div>
      {err && <div className="error-box">{err}</div>}
      {res && (
        <div style={{ padding: "0 14px" }}>
          <StatRow label="⟨n⟩ total" s={res.meanPhotonNumber} />
          <StatRow label="P(no click)" s={res.noClickProbability} d={5} />
          <StatRow label="Mean clicks" s={res.meanClicks} />
          <div className="kv"><span>Samples / time</span><span>{res.samples} / {res.elapsedMs.toFixed(0)} ms</span></div>
        </div>
      )}
    </>
  );
}

export function Results({ doc, result, error, stale, onRun }: Props) {
  const [tab, setTab] = useState<"clicks" | "cov" | "ir">("clicks");
  const maxN = result ? Math.max(1e-12, ...result.perMode.map((p) => p.meanPhotons)) : 1;
  return (
    <section className="results">
      <div>
        <h3>Simulation {stale && <button style={{ marginLeft: 8, padding: "1px 8px" }} onClick={onRun}>Run</button>}</h3>
        {error && <div className="error-box">{error}</div>}
        {!result && !error && <div className="empty">Add components or gates to see results.</div>}
        {result && (
          <>
            <div className="big">
              <div><span>⟨n⟩ total</span><b>{f(result.meanPhotonNumber)}</b></div>
              {result.clicks && <div><span>P(no click)</span><b>{f(result.clicks.noClickProbability, 5)}</b></div>}
              <div><span>Gates</span><b>{result.gateCount}</b></div>
            </div>
            <div className="bars">
              {result.perMode.map((p) => (
                <Bar key={p.mode} label={`q${p.mode}`} value={p.meanPhotons} max={maxN} text={f(p.meanPhotons, 4)} />
              ))}
            </div>
            <div className="empty">⟨n⟩ per lane · Gaussian engine in your browser · {result.elapsedMs.toFixed(1)} ms{stale ? " · out of date" : ""}</div>
          </>
        )}
      </div>
      <div>
        <div className="tabs">
          <button className={tab === "clicks" ? "on" : ""} onClick={() => setTab("clicks")}>Click statistics</button>
          <button className={tab === "cov" ? "on" : ""} onClick={() => setTab("cov")}>Covariance</button>
          <button className={tab === "ir" ? "on" : ""} onClick={() => setTab("ir")}>Lane purity</button>
        </div>
        {result && tab === "clicks" && (
          result.clicks ? (
            <>
              <div className="big">
                <div><span>Mean clicks</span><b>{f(result.clicks.meanClicks, 4)}</b></div>
                <div><span>Detectors</span><b>{result.clicks.labels.length}</b></div>
              </div>
              <div className="bars">
                {result.clicks.distribution.map((p, k) => (
                  <Bar key={k} label={`${k} click${k === 1 ? "" : "s"}`} value={p} max={Math.max(...result.clicks!.distribution)} text={f(p, 5)} gold />
                ))}
              </div>
              <h3>Most likely patterns</h3>
              <div className="empty" style={{ paddingTop: 0, wordBreak: "break-word" }}>Bit order: {result.clicks.labels.join(", ")}</div>
              <div className="patterns">
                {result.clicks.topPatterns.map((p) => <div key={p.bits}><span className="bits">{p.bits}</span><span>{f(p.probability, 6)}</span></div>)}
              </div>
            </>
          ) : <div className="empty">{result.clickNote ?? "Add SNSPD detectors to get threshold click statistics."}</div>
        )}
        {result && tab === "cov" && <Heatmap result={result} />}
        {result && tab === "ir" && (
          <div className="bars" style={{ paddingTop: 8 }}>
            {result.perMode.map((p) => <Bar key={p.mode} label={`q${p.mode}`} value={p.purity} max={1} text={f(p.purity, 4)} />)}
            <div className="empty" style={{ padding: "6px 0" }}>Purity of each lane's reduced state, 1/(2√det σ). Entangled or lossy lanes are mixed (&lt; 1). {result.gateCount} IR gates.</div>
          </div>
        )}
      </div>
      <div><MonteCarloPanel doc={doc} /></div>
    </section>
  );
}
