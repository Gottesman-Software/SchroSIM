import { useEffect, useRef, useState } from "react";
import type { Issue } from "../engine/photonic";

export interface TermLine { kind: "in" | "out" | "err"; text: string }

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
  /** The command line beside the console. */
  term: TermLine[];
  onCommand: (text: string) => void;
  completeCommand: (text: string) => { text: string; options: string[] };
}

export function BottomPanel({ tab, setTab, issues, status, output, audit, onLocate, locate, term, onCommand, completeCommand }: Props) {
  const titles: Record<BottomTab, string> = { validation: "Validation Console", output: "Run Output", audit: "Audit Trail" };
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  return (
    <section className="bottom">
      <div className="bottom-pane">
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
      </div>
      <CommandLine lines={term} onCommand={onCommand} complete={completeCommand} />
    </section>
  );
}

/** A prompt that edits the circuit on the canvas. The language is in src/commands.ts. */
function CommandLine({ lines, onCommand, complete }: { lines: TermLine[]; onCommand: (text: string) => void; complete: (text: string) => { text: string; options: string[] } }) {
  const [text, setText] = useState("");
  const [options, setOptions] = useState<string[]>([]);
  const history = useRef<string[]>([]);
  const at = useRef(0); // position in the history; history.length = the line being typed
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [lines, options]);
  const submit = (value: string) => {
    const typed = value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!typed.length) return;
    history.current = [...history.current.filter((h) => !typed.includes(h)), ...typed].slice(-200);
    at.current = history.current.length;
    setText(""); setOptions([]);
    onCommand(typed.join("\n"));
  };
  return (
    <div className="bottom-pane term" aria-label="Command line" onClick={() => { if (!window.getSelection()?.toString()) input.current?.focus(); }}>
      <div className="term-head">
        <span className="subheadline">Command Line</span>
        <span className="caption secondary">edits this circuit · type help</span>
      </div>
      <div className="sub bordered term-body" ref={scroll}>
        <div className="log" role="log" aria-live="polite">
          {lines.length === 0 && <div className="secondary">Build the circuit by typing, for example:  add ring 0   ·   add mzi 0 theta=pi/2   ·   list   ·   run</div>}
          {lines.map((l, k) => <div key={k} className={`term-${l.kind}`}>{l.kind === "in" ? `> ${l.text}` : l.text}</div>)}
          {options.length > 1 && <div className="secondary">{options.join("   ")}</div>}
        </div>
        <div className="term-prompt">
          <span aria-hidden="true">&gt;</span>
          <input ref={input} className="term-input" value={text} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
            aria-label="Command" placeholder="help"
            onChange={(e) => { setText(e.target.value); setOptions([]); }}
            onPaste={(e) => {
              // several pasted lines run one after another
              const pasted = e.clipboardData.getData("text");
              if (/\n/.test(pasted.trim())) { e.preventDefault(); submit(text + pasted); }
            }}
            onKeyDown={(e) => {
              e.stopPropagation(); // the canvas shortcuts (Delete, undo) are not meant for text typed here
              if (e.key === "Enter") submit(text);
              else if (e.key === "Tab") {
                e.preventDefault();
                const c = complete(text);
                setText(c.text); setOptions(c.options.length > 1 ? c.options : []);
              } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                const h = history.current;
                at.current = Math.max(0, Math.min(h.length, at.current + (e.key === "ArrowUp" ? -1 : 1)));
                setText(h[at.current] ?? "");
              } else if (e.key === "Escape") { setText(""); setOptions([]); }
            }} />
        </div>
      </div>
    </div>
  );
}
