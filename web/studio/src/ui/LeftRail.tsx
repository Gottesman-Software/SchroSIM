import { useMemo, useState } from "react";
import { type PaletteSection, desktopOnlyGates, gateKinds } from "../engine/circuit";
import { componentKinds } from "../engine/photonic";
import { beginDrag, endDrag } from "./drag";
import { Icon, componentIcon } from "./icons";
import { componentTint, sectionTitle } from "./theme";

type Filter = "All" | "Gaussian" | "Non-Gaussian" | "Channels" | "Measurement" | "Control" | "Photonic";
const filterSections: Record<Filter, PaletteSection[] | "photonic" | "all"> = {
  All: "all", Gaussian: ["source", "gaussian"], "Non-Gaussian": ["nonGaussian"], Channels: ["channels"],
  Measurement: ["measurements"], Control: ["control"], Photonic: "photonic",
};
const sections: PaletteSection[] = ["source", "gaussian", "nonGaussian", "channels", "measurements", "control"];
const DESKTOP_ONLY = "Desktop Studio only for now.";

interface Props {
  armed: { isComponent: boolean; kind: string } | null;
  onArm: (a: { isComponent: boolean; kind: string } | null) => void;
}

interface Tile { kind: string; name: string; symbol: string; icon: string; isComponent: boolean; disabled?: boolean; tint?: string; summary?: string }

export function LeftRail({ armed, onArm }: Props) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [hover, setHover] = useState<string | null>(null);
  const q = search.trim().toLowerCase();
  const match = (t: Tile) => !q || t.name.toLowerCase().includes(q) || t.symbol.toLowerCase().includes(q) || t.kind.includes(q);
  const allowed = filterSections[filter];

  const groups = useMemo(() => {
    const out: { title: string; tiles: Tile[] }[] = [];
    if (allowed !== "photonic") {
      for (const s of sections) {
        if (allowed !== "all" && !allowed.includes(s)) continue;
        const tiles: Tile[] = [
          ...gateKinds.filter((g) => g.section === s).map((g) => ({ kind: g.kind, name: g.hoverName, symbol: g.symbol, icon: g.icon, isComponent: false, summary: g.summary })),
          ...desktopOnlyGates.filter((g) => g.section === s).map((g) => ({ kind: g.kind, name: g.name, symbol: g.symbol, icon: g.icon, isComponent: false, disabled: true, summary: g.summary })),
        ].filter(match);
        if (tiles.length) out.push({ title: sectionTitle[s], tiles });
      }
    }
    if (allowed === "all" || allowed === "photonic") {
      const tiles = componentKinds.map((k) => ({
        kind: k.kind, name: k.name, symbol: k.symbol, icon: componentIcon[k.kind], isComponent: true, tint: componentTint[k.kind], summary: k.summary,
      })).filter(match);
      if (tiles.length) out.push({ title: "Photonic Components", tiles });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, filter]);

  const enabledCount = gateKinds.length + componentKinds.length;
  const total = enabledCount + desktopOnlyGates.length;

  return (
    <aside className="card">
      <label className="search">
        <Icon name="magnifyingglass" size={14} />
        <input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div className="chips">
        {(Object.keys(filterSections) as Filter[]).map((f) => (
          <span key={f} className={`chip${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>{f}</span>
        ))}
      </div>
      <div className="scroll" style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
        {groups.map((g) => (
          <div key={g.title} className="sub bordered group">
            <div className="group-head"><span>{g.title}</span><span className="pill">{g.tiles.length}</span></div>
            <div className="tiles">
              {g.tiles.map((t) => {
                const on = armed?.kind === t.kind && armed.isComponent === t.isComponent;
                const label = t.disabled ? `${t.name}: ${t.summary}. ${DESKTOP_ONLY}` : t.summary ? `${t.name}: ${t.summary}` : t.name;
                return (
                  <div
                    key={t.kind}
                    className={`tile${on ? " armed" : ""}${t.disabled ? " disabled" : ""}`}
                    title={label}
                    draggable={!t.disabled}
                    onDragStart={(e) => beginDrag(e, { action: "add", isComponent: t.isComponent, kind: t.kind })}
                    onDragEnd={endDrag}
                    onMouseEnter={() => setHover(label)}
                    onMouseLeave={() => setHover((h) => (h === label ? null : h))}
                    onClick={() => !t.disabled && onArm(on ? null : { isComponent: t.isComponent, kind: t.kind })}
                  >
                    <Icon name={t.icon} size={21} weight={1.7} style={t.tint ? { color: t.tint } : undefined} />
                    <span className="sym">{t.symbol}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {groups.length === 0 && <div className="secondary caption">No palette items match “{search}”.</div>}
      </div>
      <div className="hover-desc">{hover ?? (armed ? "Click a slot to place it · Esc to cancel" : "Hover icons for descriptions · drag onto a slot, or click then click a slot")}</div>
      <div className="caption2 secondary">{desktopOnlyGates.length === 0 ? `All ${total} icons run in the browser` : `Icons ${enabledCount}/${total} available in the browser · ${desktopOnlyGates.length} desktop-only`}</div>
    </aside>
  );
}
