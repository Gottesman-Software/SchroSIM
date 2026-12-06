import type { Issue } from "../engine/photonic";

export type BottomTab = "validation" | "output" | "audit";
export interface AuditEntry { time: string; actor: string; action: string; detail: string }

interface Props {
  tab: BottomTab;
  setTab: (t: BottomTab) => void;
  issues: Issue[];
  status: string;
  output: string[];
  audit: AuditEntry[];
  onLocate: (id: string) => void;
  locate: (id?: string) => string;
}

export function BottomPanel({ tab, setTab, issues, status, output, audit, onLocate, locate }: Props) {
  const titles: Record<BottomTab, string> = { validation: "Validation Console", output: "Run Output", audit: "Audit Trail" };
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  return (
    <section className="bottom">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div className="seg full">
          {(Object.keys(titles) as BottomTab[]).map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{titles[t]}</button>)}
        </div>
        <span className="caption secondary num" style={{ whiteSpace: "nowrap" }}>
          {errors} error{errors === 1 ? "" : "s"} · {warnings} warning{warnings === 1 ? "" : "s"} · {issues.length - errors - warnings} info
        </span>
      </div>
      <div className="sub bordered console">
        {tab === "validation" && (issues.length === 0
          ? <div className="caption secondary">No validation issues. The circuit compiles to SchroSIM IR.</div>
          : issues.map((i, k) => (
            <div key={k} className="console-row" onClick={() => i.itemId && onLocate(i.itemId)} style={{ cursor: i.itemId ? "pointer" : "default" }}>
              <span className={`sev severity-${i.severity}`}>{i.severity}</span>
              <code className="secondary">{i.code}</code>
              <span>{i.message}</span>
              <span className="caption secondary mono">{locate(i.itemId)}</span>
            </div>
          )))}
        {tab === "output" && (
          <>
            <div className="subheadline" style={{ marginBottom: 6 }}>Status: {status}</div>
            <div className="log">{output.length ? output.join("\n") : "No run yet."}</div>
          </>
        )}
        {tab === "audit" && (audit.length === 0
          ? <div className="caption secondary">No actions recorded in this session.</div>
          : [...audit].reverse().map((a, k) => (
            <div key={k} className="console-row" style={{ gridTemplateColumns: "84px 120px 160px 1fr" }}>
              <span className="mono caption secondary">{a.time}</span>
              <span className="caption">{a.actor}</span>
              <code>{a.action}</code>
              <span className="caption secondary">{a.detail}</span>
            </div>
          )))}
      </div>
    </section>
  );
}
