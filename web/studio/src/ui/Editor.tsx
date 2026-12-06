import { useEffect, useState } from "react";

interface Props {
  title: string;
  unit?: string;
  value: number;
  range?: [number, number];
  help?: string;
  onChange: (v: number) => void;
  integer?: boolean;
}

/** Desktop NumericParameterEditor: 120 pt number field, slider over the suggested range, range caption. */
export function NumericParameterEditor({ title, unit, value, range, help, onChange, integer }: Props) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(+value.toPrecision(10)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const out = range ? value < range[0] || value > range[1] : false;
  const f6 = (v: number) => (integer ? String(v) : v.toFixed(6));
  return (
    <div className={`editor${out ? " out" : ""}`} title={help}>
      <div className="label">{title}{unit ? <span className="unit"> [{unit}]</span> : null}</div>
      <div className="controls">
        <input
          className="field-input"
          type="text"
          inputMode="decimal"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value.replace(",", "."));
            if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(integer ? Math.round(v) : v);
          }}
        />
        {range && (
          <input type="range" min={range[0]} max={range[1]} step={integer ? 1 : (range[1] - range[0]) / 1000 || 0.001}
            value={Math.min(Math.max(value, range[0]), range[1])} onChange={(e) => onChange(Number(e.target.value))} />
        )}
      </div>
      <div className="hint">
        {range ? `${out ? "Outside suggested range: " : "Suggested range: "}${f6(range[0])} ... ${f6(range[1])}` : f6(value)}
      </div>
    </div>
  );
}

export function KeyValueRow({ title, value }: { title: string; value: string }) {
  return <div className="kv"><span>{title}</span><span title={value}>{value}</span></div>;
}
