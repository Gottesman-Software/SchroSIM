import { gateKinds } from "../engine/circuit";
import { componentKinds } from "../engine/photonic";
import { beginDrag, endDrag } from "./Canvas";

interface Props {
  armed: { isComponent: boolean; kind: string } | null;
  onArm: (a: { isComponent: boolean; kind: string } | null) => void;
}

export function Palette({ armed, onArm }: Props) {
  const entry = (isComponent: boolean, kind: string, symbol: string, name: string, summary: string, color: string) => {
    const on = armed?.kind === kind && armed.isComponent === isComponent;
    return (
      <div
        key={kind}
        className={`palette-item${on ? " armed" : ""}`}
        draggable
        title={summary}
        onDragStart={(e) => beginDrag(e, { action: "add", isComponent, kind })}
        onDragEnd={endDrag}
        onClick={() => onArm(on ? null : { isComponent, kind })}
      >
        <span className="chip" style={{ background: color }}>{symbol}</span>
        <div className="meta">
          <div>{name}</div>
          <div>{summary}</div>
        </div>
      </div>
    );
  };
  return (
    <aside className="panel">
      <h3>Photonic components</h3>
      <div className="palette-hint">Drag onto a lane, or click one and then click a cell.</div>
      {componentKinds.map((k) => entry(true, k.kind, k.symbol, k.name, k.summary, k.color))}
      <h3>Gates</h3>
      {gateKinds.map((g) => entry(false, g.kind, g.symbol, g.name, g.summary, g.color))}
    </aside>
  );
}
