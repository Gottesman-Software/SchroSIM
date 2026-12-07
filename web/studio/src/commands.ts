// The Studio's command line: a small language that edits the same circuit as the canvas.
// `execute` is pure: it takes the circuit and one line, and returns the new circuit (when the
// line edits it), the text to print, and anything the app has to do itself (run, load, export).
// It is this tool's own language, not a shell and not the native schrosim-cli.
import { type CanvasGate, type CircuitDoc, type GateKind, emptyDoc, gateInfo, gateKinds, gateLanes, isGateKind, makeGate, maxModes, maxSlots, validate } from "./engine/circuit";
import { type ComponentKind, type PhotonicProcess, componentKinds, isComponentKind, kindInfo, lanes, makeComponent, processFields, spectralFields } from "./engine/photonic";
import { type Item, canPlace, findItem } from "./store";

export type Effect =
  | { kind: "run" } | { kind: "validate" } | { kind: "undo" } | { kind: "redo" } | { kind: "clear" }
  | { kind: "load"; example: string } | { kind: "export"; what: "gds" | "stl" | "ir" | "json" } | { kind: "examples" };

export interface CommandResult {
  /** The edited circuit; absent when the line did not change it. */
  doc?: CircuitDoc;
  /** Item to select after the edit. */
  select?: string;
  out: string[];
  error?: string;
  effect?: Effect;
  /** Short text for the audit trail, for lines that edit. */
  audit?: string;
}

// ---------------------------------------------------------------- values

/** A number, with pi and + − * / and brackets: 0.7, pi/4, -2*pi, 3*(pi/8). */
export function parseValue(text: string): number {
  const s = text.replace(/π/g, "pi").replace(/\s+/g, "");
  let i = 0;
  const fail = (): never => { throw new Error(`'${text}' is not a number (use digits, pi, + - * / and brackets)`); };
  const atom = (): number => {
    if (s[i] === "(") { i += 1; const v = sum(); if (s[i] !== ")") fail(); i += 1; return v; }
    if (s[i] === "-") { i += 1; return -atom(); }
    if (s[i] === "+") { i += 1; return atom(); }
    if (s.startsWith("pi", i)) { i += 2; return Math.PI; }
    const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) return fail();
    i += m[0].length;
    const n = Number(m[0]);
    if (s.startsWith("pi", i)) { i += 2; return n * Math.PI; } // 0.5pi
    return n;
  };
  const product = (): number => {
    let v = atom();
    while (s[i] === "*" || s[i] === "/") { const op = s[i]; i += 1; const r = atom(); v = op === "*" ? v * r : v / r; }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (s[i] === "+" || s[i] === "-") { const op = s[i]; i += 1; const r = product(); v = op === "+" ? v + r : v - r; }
    return v;
  };
  if (!s) fail();
  const v = sum();
  if (i !== s.length || !Number.isFinite(v)) fail();
  return v;
}

const lane = (text: string, doc: CircuitDoc): number => {
  if (!/^\d+$/.test(text)) throw new Error(`'${text}' is not a lane number`);
  const m = Number(text);
  if (m >= doc.modes) throw new Error(`lane ${m} does not exist: the circuit has lanes 0 to ${doc.modes - 1} (set modes ${m + 1} adds lanes)`);
  return m;
};
const whole = (text: string, what: string): number => {
  if (!/^\d+$/.test(text)) throw new Error(`'${text}' is not a ${what}`);
  return Number(text);
};
const fmt = (v: number): string => String(Number(v.toPrecision(6)));

// ---------------------------------------------------------------- names

const greek: Record<string, string> = { "θ": "theta", "η": "eta", "α": "alpha", "δ": "delta", "φ": "phi", "n̄": "nth", "g_q": "gq", "g_p": "gp" };
/** Names of a gate's one or two parameters, from its labels: theta, r, q, p, eta, ... */
export function gateParamNames(kind: GateKind): string[] {
  const info = gateInfo(kind);
  return [info.paramA, info.paramB].filter((p) => p !== undefined).map((p) => { const t = p.label.split(" ")[0]; return greek[t] ?? t; });
}

const itemId = (it: Item) => (it.type === "gate" ? it.gate.id : it.component.id);
const itemKind = (it: Item): string => (it.type === "gate" ? it.gate.kind : it.component.kind);
const itemLanes = (it: Item) => (it.type === "gate" ? gateLanes(it.gate) : lanes(it.component));
const itemSlot = (it: Item) => (it.type === "gate" ? it.gate.slot : it.component.slot);
const allItems = (doc: CircuitDoc): Item[] => [
  ...doc.components.map((component): Item => ({ type: "component", component })),
  ...doc.gates.map((gate): Item => ({ type: "gate", gate })),
].sort((a, b) => itemSlot(a) - itemSlot(b) || itemLanes(a)[0] - itemLanes(b)[0]);

/** The name `list` prints for an item and every command accepts: a component's label when no
 *  other component has it, otherwise kind@lane,slot (a position holds one item at most). */
export function refOf(doc: CircuitDoc, it: Item): string {
  if (it.type === "component") {
    const label = it.component.label;
    if (/^[^\s@=]+$/.test(label) && doc.components.filter((c) => c.label.toLowerCase() === label.toLowerCase()).length === 1 && !isKind(label) && !verbs.has(label.toLowerCase())) return label;
  }
  return `${itemKind(it)}@${itemLanes(it)[0]},${itemSlot(it)}`;
}

function resolve(doc: CircuitDoc, ref: string): Item {
  const byId = findItem(doc, ref);
  if (byId) return byId;
  const at = /^([a-z_]*)@(\d+),(\d+)$/i.exec(ref);
  if (at) {
    const m = Number(at[2]), s = Number(at[3]);
    const hit = allItems(doc).find((it) => itemSlot(it) === s && itemLanes(it).includes(m) && (!at[1] || itemKind(it) === aliasKind(at[1])));
    if (!hit) throw new Error(`nothing ${at[1] ? `of kind ${at[1]} ` : ""}at lane ${m}, slot ${s}`);
    return hit;
  }
  const named = doc.components.filter((c) => c.label.toLowerCase() === ref.toLowerCase());
  if (named.length === 1) return { type: "component", component: named[0] };
  if (named.length > 1) throw new Error(`${named.length} components are labelled '${ref}': use a position, for example @${named[0].mode},${named[0].slot}`);
  throw new Error(`no item named '${ref}' (list shows the names)`);
}

// short names for kinds: the full kind always works
const aliases: Record<string, string> = {
  ring: "ring_sfwm", dc: "directional_coupler", coupler: "directional_coupler", ps: "phase_shifter", heater: "phase_shifter", wg: "waveguide",
  bragg: "bragg_filter", amzi: "amzi_demux", detector: "snspd",
  bs: "beam_splitter", coherent: "source_coherent", squeezed: "source_squeezed", vacuum: "source_vacuum", homodyne: "measure_homodyne", heterodyne: "measure_heterodyne",
  fock: "inject_fock", cat: "inject_cat", gkp: "inject_gkp", thermal: "thermal_loss", feedforward: "feedback_displace", if: "if_then",
};
const aliasKind = (k: string): string => aliases[k.toLowerCase()] ?? k.toLowerCase();
const isKind = (k: string): boolean => { const kind = aliasKind(k); return isGateKind(kind) || isComponentKind(kind); };

/** A key the user typed against the keys that exist: exact, or the only one it begins. */
function matchKey(typed: string, keys: string[], what: string): string {
  const t = typed.toLowerCase();
  const exact = keys.find((k) => k.toLowerCase() === t);
  if (exact) return exact;
  const begins = keys.filter((k) => k.toLowerCase().startsWith(t));
  if (begins.length === 1) return begins[0];
  if (begins.length > 1) throw new Error(`'${typed}' fits ${begins.join(", ")}: type more of the name`);
  throw new Error(`${what} has no parameter '${typed}'. It has: ${keys.join(", ") || "none"}`);
}

// ---------------------------------------------------------------- edits

/** key=value pairs applied to an item; returns the changed item and what to print. */
function assign(it: Item, pairs: [string, string][]): { item: Item; said: string[] } {
  const said: string[] = [];
  if (it.type === "component") {
    const specs = kindInfo(it.component.kind).params, params = { ...it.component.params };
    let label = it.component.label;
    for (const [k, v] of pairs) {
      if (k.toLowerCase() === "label") { label = v; said.push(`label = ${v}`); continue; }
      const key = matchKey(k, specs.map((s) => s.key), kindInfo(it.component.kind).name), sp = specs.find((s) => s.key === key)!;
      const value = parseValue(v);
      params[key] = value;
      said.push(`${key} = ${fmt(value)}${sp.unit ? ` ${sp.unit}` : ""}${value < sp.min || value > sp.max ? ` (outside the usual range ${fmt(sp.min)} to ${fmt(sp.max)})` : ""}`);
    }
    return { item: { type: "component", component: { ...it.component, params, label } }, said };
  }
  const names = gateParamNames(it.gate.kind), info = gateInfo(it.gate.kind);
  const gate: CanvasGate = { ...it.gate };
  for (const [k, v] of pairs) {
    const key = matchKey(k, names.length ? [...names, "a", "b"] : [], info.name);
    const index = key === "a" ? 0 : key === "b" ? 1 : names.indexOf(key);
    if (index >= names.length) throw new Error(`${info.name} has no second parameter`);
    const p = index === 0 ? info.paramA! : info.paramB!;
    let value = parseValue(v);
    if (p.integer) value = Math.round(value);
    if (index === 0) gate.a = value; else gate.b = value;
    said.push(`${names[index]} = ${fmt(value)}${value < p.min || value > p.max ? ` (outside the usual range ${fmt(p.min)} to ${fmt(p.max)})` : ""}`);
  }
  return { item: { type: "gate", gate }, said };
}

const replace = (doc: CircuitDoc, it: Item): CircuitDoc => (it.type === "gate"
  ? { ...doc, gates: doc.gates.map((g) => (g.id === it.gate.id ? it.gate : g)) }
  : { ...doc, components: doc.components.map((c) => (c.id === it.component.id ? it.component : c)) });

const growSlots = (doc: CircuitDoc, slot: number) => Math.min(Math.max(doc.slots, slot + 2), maxSlots);

/** First slot after everything already on these lanes. */
function nextSlot(doc: CircuitDoc, ls: number[]): number {
  let last = -1;
  for (const it of allItems(doc)) if (itemLanes(it).some((m) => ls.includes(m))) last = Math.max(last, itemSlot(it));
  return last + 1;
}

/** What the circuit's validation says after an edit: nothing when it is clean. */
function health(doc: CircuitDoc): string[] {
  const errors = validate(doc).filter((i) => i.severity === "error");
  return errors.length ? [`! ${errors.length} validation error${errors.length === 1 ? "" : "s"}: ${errors[0].message}${errors.length > 1 ? " …" : ""}`] : [];
}

const splitPairs = (words: string[]): { plain: string[]; pairs: [string, string][] } => {
  const plain: string[] = [], pairs: [string, string][] = [];
  for (const w of words) { const eq = w.indexOf("="); if (eq > 0) pairs.push([w.slice(0, eq), w.slice(eq + 1)]); else plain.push(w); }
  return { plain, pairs };
};

function add(doc: CircuitDoc, words: string[]): CommandResult {
  const { plain, pairs } = splitPairs(words);
  if (plain.length < 2) throw new Error("usage: add <kind> <lane> [slot] [key=value …]   for example: add mzi 0 theta=pi/2");
  const kind = aliasKind(plain[0]);
  if (!isGateKind(kind) && !isComponentKind(kind)) throw new Error(`'${plain[0]}' is not a kind of gate or component (kinds lists them)`);
  const [l1, l2] = plain[1].split(",");
  const mode = lane(l1, doc);
  let item: Item;
  if (isComponentKind(kind)) {
    if (l2 !== undefined) throw new Error(`a ${kindInfo(kind).name} takes its top lane only; it covers ${kindInfo(kind).defaultSpan} lane${kindInfo(kind).defaultSpan === 1 ? "" : "s"}`);
    const taken = new Set(doc.components.map((c) => c.label.toLowerCase()));
    let n = 1, label = "";
    const stem = (plain[0].toLowerCase() in aliases ? plain[0].toLowerCase() : kindInfo(kind).symbol.toLowerCase()).replace(/[^a-z0-9]/g, "");
    do { label = `${stem}${n}`; n += 1; } while (taken.has(label));
    item = { type: "component", component: makeComponent(kind as ComponentKind, mode, 0, { label }) };
  } else {
    if (l2 !== undefined && kind !== "beam_splitter") throw new Error("only a beam splitter takes two lanes");
    const mode2 = l2 !== undefined ? lane(l2, doc) : undefined;
    if (mode2 === mode) throw new Error("a beam splitter needs two different lanes");
    item = { type: "gate", gate: makeGate(kind, mode, 0, mode2 !== undefined ? { mode2 } : {}) };
  }
  const ls = itemLanes(item);
  if (ls.some((m) => m >= doc.modes)) throw new Error(`a ${itemKind(item)} at lane ${mode} needs lanes ${ls[0]} to ${ls[ls.length - 1]}; the circuit has lanes 0 to ${doc.modes - 1}`);
  const slot = plain[2] !== undefined ? whole(plain[2], "slot number") : nextSlot(doc, ls);
  if (plain.length > 3) throw new Error(`'${plain[3]}' is not understood: parameters are written key=value`);
  if (slot >= maxSlots) throw new Error(`slot ${slot} is past the last slot (${maxSlots - 1})`);
  item = item.type === "gate" ? { type: "gate", gate: { ...item.gate, slot } } : { type: "component", component: { ...item.component, slot } };
  const grown = { ...doc, slots: growSlots(doc, slot) };
  if (!canPlace(grown, item, mode, slot)) throw new Error(`lane${ls.length > 1 ? "s" : ""} ${ls.join(", ")} at slot ${slot} ${ls.length > 1 ? "are" : "is"} not free`);
  const done = assign(item, pairs);
  item = done.item;
  const next = item.type === "gate" ? { ...grown, gates: [...grown.gates, item.gate] } : { ...grown, components: [...grown.components, item.component] };
  const name = refOf(next, item);
  return {
    doc: next, select: itemId(item), audit: `add ${name}`,
    out: [`added ${name}: ${itemKind(item)} on lane${ls.length > 1 ? "s" : ""} ${ls.length > 1 ? `${ls[0]}–${ls[ls.length - 1]}` : ls[0]}, slot ${slot}${done.said.length ? `, ${done.said.join(", ")}` : ""}`, ...health(next)],
  };
}

const processKeys = (): string[] => [...processFields, ...spectralFields].map((f) => f.key as string);

function set(doc: CircuitDoc, words: string[]): CommandResult {
  if (words.length < 2) throw new Error("usage: set <name> <key> <value>   or   set modes|slots|name|cutoff|process …");
  const target = words[0].toLowerCase(), rest = words.slice(1);
  if (target === "modes" || target === "lanes") {
    const n = whole(rest[0], "number of lanes");
    if (n < 1 || n > maxModes) throw new Error(`a circuit has 1 to ${maxModes} lanes`);
    const lost = allItems(doc).filter((it) => itemLanes(it).some((m) => m >= n));
    if (lost.length) throw new Error(`${lost.length} item${lost.length === 1 ? " is" : "s are"} on lanes that would go (${lost.slice(0, 3).map((it) => refOf(doc, it)).join(", ")}${lost.length > 3 ? " …" : ""}): remove or move them first`);
    return { doc: { ...doc, modes: n }, out: [`the circuit has ${n} lane${n === 1 ? "" : "s"}`], audit: `set modes ${n}` };
  }
  if (target === "slots") {
    const n = whole(rest[0], "number of slots"), used = Math.max(-1, ...allItems(doc).map(itemSlot)) + 1;
    if (n < Math.max(1, used) || n > maxSlots) throw new Error(`slots must be ${Math.max(1, used)} to ${maxSlots} (slot ${used - 1} is in use)`);
    return { doc: { ...doc, slots: n }, out: [`the circuit has ${n} slots`], audit: `set slots ${n}` };
  }
  if (target === "name") { const name = rest.join(" "); return { doc: { ...doc, name }, out: [`the circuit is named ${name}`], audit: `set name ${name}` }; }
  if (target === "cutoff") { const n = Math.max(1, whole(rest[0], "cutoff")); return { doc: { ...doc, cutoff: n }, out: [`Fock cutoff ${n}`], audit: `set cutoff ${n}` }; }
  const pairs = splitPairs(rest);
  const assigned: [string, string][] = pairs.pairs.length ? pairs.pairs : rest.length === 2 ? [[rest[0], rest[1]]] : [];
  if (!assigned.length || (pairs.pairs.length && pairs.plain.length)) throw new Error("write  set <name> <key> <value>  or  set <name> key=value key=value");
  if (target === "process") {
    const process = { ...doc.process } as PhotonicProcess & Record<string, unknown>, said: string[] = [];
    const flags = Object.keys(doc.process).filter((k) => typeof (doc.process as unknown as Record<string, unknown>)[k] === "boolean");
    for (const [k, v] of assigned) {
      const key = matchKey(k, [...processKeys(), ...flags], "the process");
      if (flags.includes(key)) {
        if (!/^(on|off|true|false)$/i.test(v)) throw new Error(`${key} is on or off`);
        process[key] = /^(on|true)$/i.test(v);
        said.push(`${key} ${process[key] ? "on" : "off"}`);
      } else { process[key] = parseValue(v); said.push(`${key} = ${fmt(process[key] as number)}`); }
    }
    const next = { ...doc, process: process as PhotonicProcess };
    return { doc: next, out: [`process: ${said.join(", ")}`, ...health(next)], audit: `set process ${said.join(", ")}` };
  }
  const it = resolve(doc, words[0]);
  const done = assign(it, assigned), next = replace(doc, done.item);
  const name = refOf(next, done.item);
  return { doc: next, select: itemId(it), out: [`${name}: ${done.said.join(", ")}`, ...health(next)], audit: `set ${name} ${done.said.join(", ")}` };
}

function move(doc: CircuitDoc, words: string[]): CommandResult {
  if (words.length !== 3) throw new Error("usage: move <name> <lane> <slot>");
  const it = resolve(doc, words[0]), mode = lane(words[1], doc), slot = whole(words[2], "slot number");
  if (slot >= maxSlots) throw new Error(`slot ${slot} is past the last slot (${maxSlots - 1})`);
  const grown = { ...doc, slots: growSlots(doc, slot) };
  if (!canPlace(grown, it, mode, slot)) throw new Error(`${refOf(doc, it)} does not fit at lane ${mode}, slot ${slot}: the place is taken or off the grid`);
  const moved: Item = it.type === "gate"
    ? { type: "gate", gate: { ...it.gate, mode, slot, ...(it.gate.mode2 !== undefined ? { mode2: it.gate.mode2 + (mode - it.gate.mode) } : {}) } }
    : { type: "component", component: { ...it.component, mode, slot } };
  const next = replace(grown, moved);
  return { doc: next, select: itemId(it), out: [`moved ${refOf(next, moved)} to lane ${mode}, slot ${slot}`, ...health(next)], audit: `move ${refOf(next, moved)} to ${mode},${slot}` };
}

function remove(doc: CircuitDoc, words: string[]): CommandResult {
  if (words.length !== 1) throw new Error("usage: remove <name>");
  const it = resolve(doc, words[0]), id = itemId(it), name = refOf(doc, it);
  const next = { ...doc, gates: doc.gates.filter((g) => g.id !== id), components: doc.components.filter((c) => c.id !== id) };
  return { doc: next, out: [`removed ${name}`, ...health(next)], audit: `remove ${name}` };
}

// ---------------------------------------------------------------- reading

const paramsOf = (it: Item): string => (it.type === "component"
  ? kindInfo(it.component.kind).params.map((s) => [s, it.component.params[s.key] ?? s.default] as const)
  : gateParamNames(it.gate.kind).map((n, i) => [{ key: n, unit: "", default: NaN }, i === 0 ? it.gate.a : it.gate.b] as const)
).map(([s, v]) => `${s.key}=${fmt(v)}${s.unit ? ` ${s.unit}` : ""}`).join("  ");

function list(doc: CircuitDoc): string[] {
  const items = allItems(doc);
  if (!items.length) return [`${doc.name}: ${doc.modes} lanes, no items. Try: add ring 0`];
  const rows = items.map((it) => {
    const ls = itemLanes(it);
    const main = it.type === "component" ? kindInfo(it.component.kind).params.slice(0, 2).map((s) => `${s.key}=${fmt(it.component.params[s.key] ?? s.default)}`).join(" ") : paramsOf(it);
    return [refOf(doc, it), itemKind(it), ls.length > 1 ? `${ls[0]}-${ls[ls.length - 1]}` : String(ls[0]), String(itemSlot(it)), main];
  });
  const head = ["name", "kind", "lanes", "slot", "parameters"];
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(width[i]))).join("  ").trimEnd();
  return [`${doc.name}: ${doc.modes} lanes, ${doc.components.length} component${doc.components.length === 1 ? "" : "s"}, ${doc.gates.length} gate${doc.gates.length === 1 ? "" : "s"}`, line(head), ...rows.map(line)];
}

function kinds(): string[] {
  const short = (kind: string) => Object.entries(aliases).filter(([, k]) => k === kind).map(([a]) => a);
  const row = (kind: string, name: string, params: string[]) => `  ${[kind, ...short(kind)].join(" | ").padEnd(34)} ${name}${params.length ? `: ${params.join(", ")}` : ""}`;
  return [
    "components (have a chip layout):",
    ...componentKinds.map((k) => row(k.kind, k.name, k.params.slice(0, 4).map((p) => p.key).concat(k.params.length > 4 ? ["…"] : []))),
    "gates:",
    ...gateKinds.map((g) => row(g.kind, g.name, gateParamNames(g.kind))),
    "show <name> lists every parameter of an item.",
  ];
}

const helpText: Record<string, string[]> = {
  add: ["add <kind> <lane> [slot] [key=value …]", "  Adds a gate or component. Without a slot it goes after everything on its lanes.", "  A beam splitter takes two lanes: add bs 0,2 theta=pi/4", "  Examples: add ring 0    add mzi 1 theta=pi/2 phi=0.3    add detector 0"],
  set: ["set <name> <key> <value>      set <name> key=value key=value", "  Changes parameters. A key may be shortened while it stays unambiguous (theta for theta_rad).", "  Values take pi and arithmetic: pi/4, 2*pi, 0.5pi. label=<text> renames a component.", "set modes <n> | slots <n> | name <text> | cutoff <n>", "set process <key> <value>      for example: set process lossless on"],
  move: ["move <name> <lane> <slot>"],
  remove: ["remove <name>      (also: rm, delete)"],
  list: ["list      (also: ls)  every item with the name the other commands take"],
  show: ["show <name>      every parameter of one item", "show process     the process values"],
  kinds: ["kinds      the gates and components that add accepts, with their short names"],
  new: ["new [lanes] [slots]      an empty circuit (4 lanes when not given)"],
  load: ["load <example>      opens an example; examples lists them"],
  examples: ["examples      the examples that load accepts"],
  run: ["run      runs the circuit, as the Run button does"],
  validate: ["validate      shows the validation result"],
  export: ["export gds | stl | ir | json      saves the layout, a 3D-print model of it, the SchroSIM IR, or the circuit file"],
  undo: ["undo, redo      every command that edits is one undo step"],
  clear: ["clear      empties this window"],
};
const verbs = new Set([...Object.keys(helpText), "redo", "help", "rm", "delete", "ls", "?"]);

function help(topic?: string): string[] {
  if (topic) {
    const t = ({ rm: "remove", delete: "remove", ls: "list", redo: "undo" } as Record<string, string>)[topic] ?? topic;
    if (helpText[t]) return helpText[t];
    throw new Error(`no command '${topic}'`);
  }
  return [
    "Commands edit the circuit on the canvas; each edit is one undo step.",
    "  add <kind> <lane> [slot] [key=value …]     set <name> <key> <value>",
    "  move <name> <lane> <slot>                  remove <name>",
    "  list   show <name>   kinds   examples      new [lanes]   load <example>",
    "  run    validate      undo    redo          export gds|stl|ir|json   clear",
    "Names: a component's label (mzi1), or a position (@0,2 is what sits on lane 0 in slot 2).",
    "help <command> says more. Tab completes; ↑ and ↓ recall earlier lines.",
  ];
}

// ---------------------------------------------------------------- entry

/** Runs one line against the circuit. Never throws: mistakes come back in `error`. */
export function execute(doc: CircuitDoc, line: string): CommandResult {
  const text = line.replace(/#.*$/, "").trim();
  if (!text) return { out: [] };
  const [verb, ...words] = text.split(/\s+/);
  try {
    switch (verb.toLowerCase()) {
      case "help": case "?": return { out: help(words[0]?.toLowerCase()) };
      case "add": return add(doc, words);
      case "set": return set(doc, words);
      case "move": case "mv": return move(doc, words);
      case "remove": case "rm": case "delete": return remove(doc, words);
      case "list": case "ls": return { out: list(doc) };
      case "kinds": return { out: kinds() };
      case "show": {
        if (words.length !== 1) throw new Error("usage: show <name>   or   show process");
        if (words[0].toLowerCase() === "process") {
          const p = doc.process as unknown as Record<string, unknown>;
          return { out: Object.keys(p).filter((k) => typeof p[k] !== "object").map((k) => `  ${k.padEnd(30)} ${typeof p[k] === "boolean" ? (p[k] ? "on" : "off") : typeof p[k] === "number" ? fmt(p[k] as number) : String(p[k])}`) };
        }
        const it = resolve(doc, words[0]), ls = itemLanes(it);
        return { select: itemId(it), out: [`${refOf(doc, it)}: ${itemKind(it)}, lane${ls.length > 1 ? "s" : ""} ${ls.join(", ")}, slot ${itemSlot(it)}`, ...paramsOf(it).split("  ").filter(Boolean).map((p) => `  ${p.replace("=", " = ")}`)] };
      }
      case "new": {
        const modes = words[0] !== undefined ? whole(words[0], "number of lanes") : 4, slots = words[1] !== undefined ? whole(words[1], "number of slots") : 10;
        if (modes < 1 || modes > maxModes) throw new Error(`a circuit has 1 to ${maxModes} lanes`);
        if (slots < 1 || slots > maxSlots) throw new Error(`a circuit has 1 to ${maxSlots} slots`);
        return { doc: emptyDoc(modes, slots), out: [`new circuit: ${modes} lanes`], audit: `new ${modes}` };
      }
      case "load": {
        if (words.length !== 1) throw new Error("usage: load <example>   (examples lists them)");
        return { out: [], effect: { kind: "load", example: words[0].toLowerCase() } };
      }
      case "examples": return { out: [], effect: { kind: "examples" } };
      case "run": return { out: [], effect: { kind: "run" } };
      case "validate": return { out: [], effect: { kind: "validate" } };
      case "undo": return { out: [], effect: { kind: "undo" } };
      case "redo": return { out: [], effect: { kind: "redo" } };
      case "clear": case "cls": return { out: [], effect: { kind: "clear" } };
      case "export": {
        const what = words[0]?.toLowerCase();
        if (what !== "gds" && what !== "stl" && what !== "ir" && what !== "json") throw new Error("usage: export gds | stl | ir | json");
        return { out: [], effect: { kind: "export", what } };
      }
      default: throw new Error(`no command '${verb}' (help lists the commands)`);
    }
  } catch (e) {
    return { out: [], error: (e as Error).message };
  }
}

/** Completions for the word being typed: the candidates, and the text with their common start filled in. */
export function complete(doc: CircuitDoc, text: string, exampleIds: string[] = []): { text: string; options: string[] } {
  const words = text.split(/\s+/), last = words[words.length - 1], verb = words[0].toLowerCase();
  let pool: string[] = [];
  if (words.length === 1) pool = Object.keys(helpText).concat("redo", "help");
  else if (words.length === 2 && verb === "add") pool = [...componentKinds.map((k) => k.kind as string), ...gateKinds.map((g) => g.kind as string), ...Object.keys(aliases)];
  else if (words.length === 2 && ["set", "show", "move", "mv", "remove", "rm", "delete"].includes(verb)) pool = [...allItems(doc).map((it) => refOf(doc, it)), ...(verb === "set" ? ["modes", "slots", "name", "cutoff", "process"] : verb === "show" ? ["process"] : [])];
  else if (words.length === 2 && verb === "load") pool = exampleIds;
  else if (words.length === 2 && verb === "export") pool = ["gds", "stl", "ir", "json"];
  else if (words.length === 2 && verb === "help") pool = Object.keys(helpText);
  else if (verb === "set" && words[1]?.toLowerCase() === "process") pool = processKeys();
  else if (verb === "set" || verb === "add") {
    try {
      const kind = verb === "add" ? aliasKind(words[1]) : itemKind(resolve(doc, words[1]));
      pool = isComponentKind(kind) ? kindInfo(kind).params.map((p) => p.key) : isGateKind(kind) ? gateParamNames(kind) : [];
      if (verb === "add") pool = pool.map((k) => `${k}=`);
    } catch { pool = []; }
  }
  const options = [...new Set(pool.filter((p) => p.toLowerCase().startsWith(last.toLowerCase())))].sort();
  if (!options.length) return { text, options };
  let common = options[0];
  for (const o of options) while (!o.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1);
  const filled = common.length > last.length ? common : last;
  words[words.length - 1] = options.length === 1 ? options[0] + (options[0].endsWith("=") ? "" : " ") : filled;
  return { text: words.join(" "), options };
}
