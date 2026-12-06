// Reference dumper for the web Studio goldens. Built with swiftc together with the desktop
// Studio's AppModels.swift and PhotonicComponents.swift (see scripts/make-goldens.sh).
//
//   reference gates  <netlist-or-layout.json>             -> {"modes", "components", "gates"}
//   reference clicks <netlist-or-layout.json> <cli.json>   -> click statistics of the CLI final state
import Foundation

func load(_ path: String) throws -> [String: Any] {
    let data = try Data(contentsOf: URL(fileURLWithPath: path))
    return try JSONSerialization.jsonObject(with: data) as! [String: Any]
}

func layout(from path: String) throws -> (PhotonicLayout, Int) {
    let payload = try load(path)
    if PhotonicNetlist.isNetlist(payload) {
        let imported = try PhotonicNetlist.importNetlist(payload)
        return (imported.layout, imported.modeCount)
    }
    let data = try JSONSerialization.data(withJSONObject: payload["photonic"] ?? payload)
    let layout = try JSONDecoder().decode(PhotonicLayout.self, from: data)
    let modes = (payload["mode_count"] as? Int) ?? (layout.maxMode + 1)
    return (layout, modes)
}

func emit(_ object: Any) throws {
    let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

let args = CommandLine.arguments
let (lay, modes) = try layout(from: args[2])
switch args[1] {
case "gates":
    let ordered = lay.components.sorted { $0.slot == $1.slot ? $0.mode < $1.mode : $0.slot < $1.slot }
    let components: [[String: Any]] = ordered.map {
        ["kind": $0.kind.rawValue, "mode": $0.mode, "slot": $0.slot, "span": $0.span, "label": $0.label, "params": $0.params]
    }
    try emit(["modes": modes, "components": components, "gates": ordered.flatMap { lay.gates(for: $0) }])
case "clicks":
    let cli = try load(args[3])
    let state = cli["final_state"] as! [String: Any]
    let cov = state["covariance"] as! [[Double]]
    let mean = state["mean"] as? [Double]
    guard let stats = PhotonicClicks.compute(covariance: cov, mean: mean, detectors: lay.detectors, top: 8) else {
        fatalError("no click statistics")
    }
    try emit([
        "distribution": stats.clickCountDistribution,
        "top_patterns": stats.topPatterns.map { ["bits": $0.bits, "probability": $0.probability] },
        "total_probability": stats.totalProbability,
    ])
default:
    fatalError("usage: reference gates|clicks ...")
}
