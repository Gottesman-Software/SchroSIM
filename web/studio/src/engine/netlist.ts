// qpp-netlist/0.x import, ported from the desktop Studio (PhotonicNetlist.importNetlist):
// the pump network (edge coupler, MMI tree) folds into each ring's pump share,
// *_dc1 / *_ps_int / *_dc2 / *_ps_ext quadruples become MZI components, and routing lengths
// between components become waveguide components.

import {
  type ComponentKind,
  type PhotonicComponent,
  type PhotonicProcess,
  defaultProcess,
  makeComponent,
} from "./photonic";

type Json = Record<string, unknown>;

export interface NetlistImport {
  process: PhotonicProcess;
  components: PhotonicComponent[];
  modeCount: number;
  slotCount: number;
  name?: string;
  notes: string[];
}

export class NetlistError extends Error {}

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
const dict = (x: unknown): Json => (x && typeof x === "object" && !Array.isArray(x) ? (x as Json) : {});
const at = (d: Json, path: string[]): number | undefined => {
  let cur: unknown = d;
  for (const k of path) cur = dict(cur)[k];
  return num(cur);
};

export function isNetlist(payload: unknown): boolean {
  const schema = dict(payload).schema;
  return typeof schema === "string" && schema.startsWith("qpp-netlist/");
}

export function processFromNetlist(net: Json): PhotonicProcess {
  const p = defaultProcess();
  const proc = dict(net.process), globals = dict(net.globals);
  p.propagation_loss_dB_per_cm = num(proc.propagation_loss_dB_per_cm) ?? p.propagation_loss_dB_per_cm;
  p.group_index = num(proc.group_index) ?? p.group_index;
  p.dc_kappa0_per_um = at(proc, ["dc_coupling_model", "kappa0_per_um"]) ?? p.dc_kappa0_per_um;
  p.dc_g_decay_um = at(proc, ["dc_coupling_model", "g_decay_um"]) ?? p.dc_g_decay_um;
  p.heater_P_pi_mW = at(proc, ["heater", "P_pi_mW"]) ?? p.heater_P_pi_mW;
  p.mzi_extinction_min_dB = num(proc.mzi_extinction_min_dB) ?? p.mzi_extinction_min_dB;
  p.pump_energy_nJ_at_fibre = at(globals, ["pump", "pulse_energy_nJ_at_fibre"]) ?? p.pump_energy_nJ_at_fibre;
  p.max_squeezing_r = at(globals, ["foundry_limits", "max_squeezing_r"]) ?? p.max_squeezing_r;
  return p;
}

/** Netlist parameter paths per component kind (instance 0 only; MZIs are read explicitly). */
const netlistPaths: Partial<Record<ComponentKind, Record<string, string[]>>> = {
  ring_sfwm: { sfwm_r_per_nJ: ["sfwm_r_per_nJ"], escape_efficiency: ["escape_efficiency"], radius_um: ["radius_um"] },
  directional_coupler: {
    gap_um: ["gap_um"], coupling_length_um: ["coupling_length_um"], il_dB: ["il_dB"], arm_length_um: ["arm_length_um"],
  },
  phase_shifter: { phase_rad: ["phase_rad"], il_dB: ["il_dB"], length_um: ["length_um"] },
  bragg_filter: { il_dB: ["il_dB"], length_um: ["length_um"], pump_rejection_dB: ["pump_rejection_dB"] },
  amzi_demux: {
    heater_phase_rad: ["heater", "phase_rad"], delta_length_um: ["delta_length_um"], dc_gap_um: ["dc", "gap_um"],
    dc_length_um: ["dc", "coupling_length_um"], signal_GHz: ["signal_GHz"], idler_GHz: ["idler_GHz"], il_dB: ["il_dB"],
    arm_length_um: ["arm_length_um"],
  },
  snspd: { efficiency: ["efficiency"], dark_count_rate_Hz: ["dark_count_rate_Hz"], gate_window_ns: ["gate_window_ns"] },
};

interface Signal { pumpNJ: number; modes: number[] }
interface Connection { fromInstance: string; fromPort: string; toInstance: string; toPort: string; lengthUm: number }

export function importNetlist(net: Json): NetlistImport {
  if (!isNetlist(net)) throw new NetlistError("Netlist is invalid: missing 'schema: qpp-netlist/...'");
  const rawInstances = dict(net.instances);
  if (Object.keys(rawInstances).length === 0) throw new NetlistError("Netlist is invalid: missing 'instances'");
  const proc = processFromNetlist(net);
  const instances = new Map<string, { component: string; params: Json }>();
  for (const [name, raw] of Object.entries(rawInstances)) {
    const d = dict(raw);
    if (typeof d.component !== "string") throw new NetlistError(`Netlist is invalid: instance '${name}' has no 'component'`);
    instances.set(name, { component: d.component, params: dict(d.params) });
  }
  const connections: Connection[] = [];
  for (const raw of Array.isArray(net.connections) ? net.connections : []) {
    const d = dict(raw);
    if (typeof d.from !== "string" || typeof d.to !== "string") throw new NetlistError("Netlist is invalid: connection without 'from'/'to'");
    const fi = d.from.indexOf("."), ti = d.to.indexOf(".");
    const f = fi < 0 ? [d.from] : [d.from.slice(0, fi), d.from.slice(fi + 1)];
    const t = ti < 0 ? [d.to] : [d.to.slice(0, ti), d.to.slice(ti + 1)];
    if (f.length !== 2 || t.length !== 2 || !instances.has(f[0]) || !instances.has(t[0])) {
      throw new NetlistError(`Netlist is invalid: connection ${d.from} -> ${d.to} names an unknown port`);
    }
    connections.push({ fromInstance: f[0], fromPort: f[1], toInstance: t[0], toPort: t[1], lengthUm: num(d.length_um) ?? 0 });
  }

  // Group dc1 / ps_int / dc2 / ps_ext quadruples wired the standard way into MZI components.
  const conn = (a: string, ap: string, b: string, bp: string) =>
    connections.find((c) => c.fromInstance === a && c.fromPort === ap && c.toInstance === b && c.toPort === bp);
  const members = (prefix: string) => [`${prefix}_dc1`, `${prefix}_ps_int`, `${prefix}_dc2`, `${prefix}_ps_ext`];
  const groups = new Map<string, string>(); // member -> prefix
  const groupInternal = new Map<string, Record<string, number>>();
  for (const name of instances.keys()) {
    if (!name.endsWith("_dc1")) continue;
    const prefix = name.slice(0, -4);
    const ms = members(prefix);
    const kinds = ms.map((m) => instances.get(m)?.component);
    if (kinds.join() !== "directional_coupler,phase_shifter,directional_coupler,phase_shifter") continue;
    const [dc1, ps, dc2, ext] = ms;
    const armA = conn(dc1, "o4", dc2, "o1"), armB1 = conn(dc1, "o3", ps, "o1");
    const armB2 = conn(ps, "o2", dc2, "o2"), extB = conn(dc2, "o3", ext, "o1");
    if (!armA || !armB1 || !armB2 || !extB) continue;
    const pp = instances.get(ps)!.params, pe = instances.get(ext)!.params;
    const d1 = instances.get(dc1)!.params, d2 = instances.get(dc2)!.params;
    if (num(pp.il_dB) !== num(pe.il_dB) || num(pp.length_um) !== num(pe.length_um)) continue;
    if (num(d1.il_dB) !== num(d2.il_dB) || num(d1.arm_length_um) !== num(d2.arm_length_um)) continue;
    for (const m of ms) groups.set(m, prefix);
    groupInternal.set(prefix, { arm_a_um: armA.lengthUm, arm_b_um: armB1.lengthUm + armB2.lengthUm, ext_b_um: extB.lengthUm });
  }

  // Super-nodes: grouped MZIs expose o1, o2 (in) and oa, ob (out).
  const superNode = (instance: string, port: string): [string, string] | null => {
    const prefix = groups.get(instance);
    if (prefix === undefined) return [instance, port];
    const ms = members(prefix);
    if (instance === ms[0] && (port === "o1" || port === "o2")) return [prefix, port];
    if (instance === ms[2] && port === "o4") return [prefix, "oa"];
    if (instance === ms[3] && port === "o2") return [prefix, "ob"];
    return null;
  };
  const nodeKinds = new Map<string, string>();
  for (const [name, inst] of instances) {
    const prefix = groups.get(name);
    if (prefix !== undefined) nodeKinds.set(prefix, "mzi");
    else nodeKinds.set(name, inst.component);
  }
  const outgoing = new Map<string, { fromPort: string; to: string; toPort: string; lengthUm: number }[]>();
  const indegree = new Map<string, number>([...nodeKinds.keys()].map((k) => [k, 0]));
  for (const c of connections) {
    const f = superNode(c.fromInstance, c.fromPort), t = superNode(c.toInstance, c.toPort);
    if (!f || !t || f[0] === t[0]) continue;
    const list = outgoing.get(f[0]) ?? [];
    list.push({ fromPort: f[1], to: t[0], toPort: t[1], lengthUm: c.lengthUm });
    outgoing.set(f[0], list);
    indegree.set(t[0], (indegree.get(t[0]) ?? 0) + 1);
  }

  const components: PhotonicComponent[] = [];
  const notes: string[] = [];
  const pendingRoute = new Map<number, number>();
  const lastSlot = new Map<number, number>();
  const pumpOnly: string[] = [];

  const place = (kind: ComponentKind, modes: number[], params: Record<string, number>, label: string, sources: string[]) => {
    const sorted = [...modes].sort((x, y) => x - y);
    if (sorted.length === 0) return;
    const top = sorted[0];
    if (sorted.some((m, i) => m !== top + i)) throw new NetlistError(`Netlist is not supported: ${label} acts on non-adjacent modes ${sorted}`);
    for (const m of sorted) {
      const len = pendingRoute.get(m);
      pendingRoute.delete(m);
      if (len !== undefined && len > 0) {
        const slot = (lastSlot.get(m) ?? -1) + 1;
        components.push(makeComponent("waveguide", m, slot, { span: 1, params: { length_um: len }, label: "WG" }));
        lastSlot.set(m, slot);
      }
    }
    const slot = Math.max(...sorted.map((m) => lastSlot.get(m) ?? -1)) + 1;
    components.push(makeComponent(kind, top, slot, { span: sorted.length, params, label, sources }));
    for (const m of sorted) lastSlot.set(m, slot);
  };
  const numericParams = (d: Json, kind: ComponentKind): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [key, path] of Object.entries(netlistPaths[kind] ?? {})) {
      const v = at(d, path);
      if (v !== undefined) out[key] = v;
    }
    return out;
  };

  const signals = new Map<string, Map<string, Signal>>();
  const ready = [...indegree.entries()].filter(([, v]) => v === 0).map(([k]) => k).sort();
  let visited = 0;
  const fibre = proc.pump_energy_nJ_at_fibre;
  const etaDB = (dB: number) => Math.pow(10, -dB / 10);
  while (ready.length > 0) {
    const n = ready.shift()!;
    visited++;
    const sig = signals.get(n) ?? new Map<string, Signal>();
    const get = (port: string): Signal => sig.get(port) ?? { pumpNJ: 0, modes: [] };
    const outs = new Map<string, Signal>();
    const kind = nodeKinds.get(n)!;
    const params = instances.get(n)?.params ?? {};
    switch (kind) {
      case "edge_coupler": {
        const p = sig.size === 0 ? fibre : get("o1").pumpNJ;
        outs.set("o2", { pumpNJ: p * etaDB(num(params.il_dB) ?? 0), modes: [] });
        pumpOnly.push(n);
        break;
      }
      case "mmi1x2": {
        const p = get("o1").pumpNJ * (num(params.split) ?? 0.5) * etaDB(num(params.il_dB) ?? 0);
        outs.set("o2", { pumpNJ: p, modes: [] });
        outs.set("o3", { pumpNJ: p, modes: [] });
        pumpOnly.push(n);
        break;
      }
      case "ring_sfwm": {
        const pump = get("o1").pumpNJ;
        const om = dict(params.out_modes);
        const s = num(om.signal), i = num(om.idler);
        if (s === undefined || i === undefined) throw new NetlistError(`Netlist is invalid: ${n} has no out_modes.signal/idler`);
        if (i !== s + 1) throw new NetlistError(`Netlist is not supported: ${n}: idler lane must directly follow the signal lane`);
        const p = numericParams(params, "ring_sfwm");
        p.pump_transmission = fibre > 0 ? pump / fibre : 0;
        place("ring_sfwm", [s, i], p, n, [n]);
        outs.set("o2", { pumpNJ: pump, modes: [s, i] });
        break;
      }
      case "bragg_filter": {
        const x = get("o1");
        if (x.modes.length > 0) place("bragg_filter", x.modes, numericParams(params, "bragg_filter"), n, [n]);
        outs.set("o2", { pumpNJ: x.pumpNJ * etaDB(num(params.pump_rejection_dB) ?? 0), modes: x.modes });
        break;
      }
      case "amzi_demux": {
        const bus = get("o2").modes;
        if (bus.length !== 2) throw new NetlistError(`Netlist is invalid: ${n}: bus must carry [signal, idler]`);
        const demux = dict(params.demux);
        if (demux.signal !== "o4" || demux.idler !== "o3") {
          throw new NetlistError(`Netlist is not supported: ${n}: only demux {signal: o4, idler: o3} is modelled`);
        }
        if (bus[1] !== bus[0] + 1) throw new NetlistError(`Netlist is not supported: ${n}: idler lane must directly follow the signal lane`);
        place("amzi_demux", bus, numericParams(params, "amzi_demux"), n, [n]);
        outs.set("o4", { pumpNJ: 0, modes: [bus[0]] });
        outs.set("o3", { pumpNJ: 0, modes: [bus[1]] });
        break;
      }
      case "directional_coupler": {
        const a = get("o1").modes[0], b = get("o2").modes[0];
        if (a === undefined || b === undefined) throw new NetlistError(`Netlist is invalid: ${n}: both inputs must carry a photon mode`);
        if (Math.abs(a - b) !== 1) throw new NetlistError(`Netlist is not supported: ${n} couples non-adjacent lanes ${a}, ${b}`);
        const p = numericParams(params, "directional_coupler");
        if (a > b) p.port_swap = 1;
        place("directional_coupler", [a, b], p, n, [n]);
        outs.set("o4", { pumpNJ: 0, modes: [a] });
        outs.set("o3", { pumpNJ: 0, modes: [b] });
        break;
      }
      case "mzi": {
        const a = get("o1").modes[0], b = get("o2").modes[0];
        if (a === undefined || b === undefined) throw new NetlistError(`Netlist is invalid: ${n}: both MZI inputs must carry a photon mode`);
        if (b !== a + 1) throw new NetlistError(`Netlist is not supported: ${n}: heaters must sit on the lower lane (got lanes ${a}, ${b})`);
        const ms = members(n);
        const [dc1, ps, dc2, ext] = ms.map((m) => instances.get(m)!.params);
        const p: Record<string, number | undefined> = {
          ...groupInternal.get(n),
          dc1_gap_um: num(dc1.gap_um), dc1_length_um: num(dc1.coupling_length_um),
          dc2_gap_um: num(dc2.gap_um), dc2_length_um: num(dc2.coupling_length_um),
          dc_il_dB: num(dc1.il_dB), dc_arm_length_um: num(dc1.arm_length_um),
          theta_rad: num(ps.phase_rad), phi_rad: num(ext.phase_rad),
          ps_il_dB: num(ps.il_dB), ps_length_um: num(ps.length_um),
        };
        const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Record<string, number>;
        place("mzi", [a, b], clean, n, ms);
        outs.set("oa", { pumpNJ: 0, modes: [a] });
        outs.set("ob", { pumpNJ: 0, modes: [b] });
        break;
      }
      case "phase_shifter": {
        const a = get("o1").modes[0];
        if (a === undefined) throw new NetlistError(`Netlist is invalid: ${n}: input carries no photon mode`);
        place("phase_shifter", [a], numericParams(params, "phase_shifter"), n, [n]);
        outs.set("o2", { pumpNJ: 0, modes: [a] });
        break;
      }
      case "snspd": {
        const a = get("o1").modes[0];
        if (a === undefined) throw new NetlistError(`Netlist is invalid: ${n}: input carries no photon mode`);
        place("snspd", [a], numericParams(params, "snspd"), n, [n]);
        break;
      }
      default:
        throw new NetlistError(`Netlist is not supported: component '${kind}' (${n})`);
    }
    for (const o of outgoing.get(n) ?? []) {
      const s = outs.get(o.fromPort) ?? { pumpNJ: 0, modes: [] };
      for (const m of s.modes) pendingRoute.set(m, (pendingRoute.get(m) ?? 0) + o.lengthUm);
      const pump = s.pumpNJ * Math.pow(10, -(proc.propagation_loss_dB_per_cm * o.lengthUm * 1e-4) / 10);
      const target = signals.get(o.to) ?? new Map<string, Signal>();
      target.set(o.toPort, { pumpNJ: pump, modes: s.modes });
      signals.set(o.to, target);
      const left = (indegree.get(o.to) ?? 0) - 1;
      indegree.set(o.to, left);
      if (left === 0) ready.push(o.to);
    }
  }
  if (visited !== nodeKinds.size) throw new NetlistError("Netlist is invalid: graph has a cycle or a dangling input");
  for (const [m, len] of [...pendingRoute.entries()].sort((x, y) => x[0] - y[0])) {
    if (len <= 0) continue;
    const slot = (lastSlot.get(m) ?? -1) + 1;
    components.push(makeComponent("waveguide", m, slot, { span: 1, params: { length_um: len }, label: "WG" }));
    lastSlot.set(m, slot);
  }

  const maxMode = Math.max(-1, ...components.map((c) => c.mode + c.span - 1));
  const maxSlot = Math.max(-1, ...components.map((c) => c.slot));
  const declared = num(dict(net.globals).n_modes) ?? 0;
  if (pumpOnly.length > 0) notes.push(`Pump network (${pumpOnly.sort().join(", ")}) folded into each ring's pump share.`);
  const mziCount = components.filter((c) => c.kind === "mzi").length;
  if (mziCount > 0) notes.push(`${mziCount} coupler/heater quadruples grouped into MZI components.`);
  notes.push("Routing lengths between components became waveguide components.");
  return {
    process: proc,
    components,
    modeCount: Math.max(declared, maxMode + 1, 1),
    slotCount: Math.max(maxSlot + 1, 1),
    name: typeof net.name === "string" ? net.name : undefined,
    notes,
  };
}
