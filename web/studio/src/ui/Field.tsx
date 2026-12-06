import { useEffect, useState } from "react";

interface Props {
  label: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  help?: string;
  onChange: (v: number) => void;
  slider?: boolean;
}

/** Number input plus slider. The text box keeps what the user types until it parses. */
export function Field({ label, unit, value, min, max, help, onChange, slider = true }: Props) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(+value.toPrecision(10)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const out = value < min || value > max;
  const step = (max - min) / 1000 || 0.001;
  return (
    <div className={`field${out ? " out" : ""}`} title={help}>
      <label>
        {label} {unit ? <span className="unit">[{unit}]</span> : null}
      </label>
      <input
        type="number"
        value={text}
        step="any"
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(v);
        }}
      />
      {slider && (
        <input type="range" min={min} max={max} step={step} value={Math.min(Math.max(value, min), max)}
          onChange={(e) => onChange(Number(e.target.value))} />
      )}
    </div>
  );
}
