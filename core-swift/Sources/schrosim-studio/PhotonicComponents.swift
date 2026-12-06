import Foundation

// Photonic component layer for SchroSIM Studio.
//
// A photonic component (ring source, directional coupler, MZI, heater, waveguide, Bragg filter,
// AMZI demux, SNSPD) sits on the canvas like a gate but carries physical parameters (gap, length,
// pump energy, insertion loss, ...). At run time each component expands into SchroSIM IR gates.
//
// The expansion matches the qpp-netlist compiler (`to_schrosim.py` in the QPP-8 bridge) gate for
// gate, under the runtime conventions hbar = 1, vacuum covariance I/2, xp-interleaved ordering,
// phase(theta): a -> a e^{i theta}, beam_splitter(theta): [a, b] -> [[cos, -sin], [sin, cos]] [a, b].
//
// This file only depends on Foundation so the physics can be checked outside the app.

// MARK: - Process

/// Process-level constants shared by every component (taken from the netlist `process` block).
struct PhotonicProcess: Codable, Hashable {
    var propagationLossDBPerCm: Double = 0.0158
    var groupIndex: Double = 2.1112
    /// Directional-coupler coupling model kappa(g) = kappa0 * exp(-g / g_decay).
    var dcKappa0PerUm: Double = 0.0957
    var dcGapDecayUm: Double = 0.2
    var heaterPPiMW: Double = 49.0
    var mziExtinctionMinDB: Double = 50.0
    /// Pump pulse energy launched into the chip (fibre side of the edge coupler).
    var pumpEnergyAtFibreNJ: Double = 0.5
    var maxSqueezingR: Double = 1.5
    /// Drop every on-chip loss (detector efficiency still applies), for a lossless reference run.
    var lossless: Bool = false

    enum CodingKeys: String, CodingKey {
        case propagationLossDBPerCm = "propagation_loss_dB_per_cm"
        case groupIndex = "group_index"
        case dcKappa0PerUm = "dc_kappa0_per_um"
        case dcGapDecayUm = "dc_g_decay_um"
        case heaterPPiMW = "heater_P_pi_mW"
        case mziExtinctionMinDB = "mzi_extinction_min_dB"
        case pumpEnergyAtFibreNJ = "pump_energy_nJ_at_fibre"
        case maxSqueezingR = "max_squeezing_r"
        case lossless
    }

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = PhotonicProcess.defaults
        propagationLossDBPerCm = try c.decodeIfPresent(Double.self, forKey: .propagationLossDBPerCm) ?? d.propagationLossDBPerCm
        groupIndex = try c.decodeIfPresent(Double.self, forKey: .groupIndex) ?? d.groupIndex
        dcKappa0PerUm = try c.decodeIfPresent(Double.self, forKey: .dcKappa0PerUm) ?? d.dcKappa0PerUm
        dcGapDecayUm = try c.decodeIfPresent(Double.self, forKey: .dcGapDecayUm) ?? d.dcGapDecayUm
        heaterPPiMW = try c.decodeIfPresent(Double.self, forKey: .heaterPPiMW) ?? d.heaterPPiMW
        mziExtinctionMinDB = try c.decodeIfPresent(Double.self, forKey: .mziExtinctionMinDB) ?? d.mziExtinctionMinDB
        pumpEnergyAtFibreNJ = try c.decodeIfPresent(Double.self, forKey: .pumpEnergyAtFibreNJ) ?? d.pumpEnergyAtFibreNJ
        maxSqueezingR = try c.decodeIfPresent(Double.self, forKey: .maxSqueezingR) ?? d.maxSqueezingR
        lossless = try c.decodeIfPresent(Bool.self, forKey: .lossless) ?? d.lossless
    }

    static let defaults = PhotonicProcess()

    func dcTheta(gapUm: Double, lengthUm: Double) -> Double {
        dcKappa0PerUm * exp(-gapUm / max(dcGapDecayUm, 1e-12)) * lengthUm
    }

    /// Transmission of `dB` insertion loss plus `lengthUm` of waveguide.
    func eta(dB: Double, lengthUm: Double = 0.0) -> Double {
        pow(10.0, -(dB + propagationLossDBPerCm * lengthUm * 1e-4) / 10.0)
    }

    func heaterPowerMW(phaseRad: Double) -> Double {
        let wrapped = phaseRad.truncatingRemainder(dividingBy: 2 * .pi)
        let positive = wrapped < 0 ? wrapped + 2 * .pi : wrapped
        return positive / .pi * heaterPPiMW
    }
}

// MARK: - Parameters

struct PhotonicParameterSpec: Identifiable, Hashable {
    /// Where the value lives in a qpp-netlist: `instance` indexes the component's source instances.
    struct NetlistTarget: Hashable {
        let instance: Int
        let path: [String]
    }

    let key: String
    let label: String
    let unit: String
    let defaultValue: Double
    let range: ClosedRange<Double>
    let help: String
    /// Empty when the value is derived (routing lengths, pump share) and cannot be written back.
    let netlist: [NetlistTarget]

    var id: String { key }

    var title: String { unit.isEmpty ? label : "\(label) [\(unit)]" }

    /// Values stored as netlist connection lengths rather than instance parameters.
    static let connectionBackedKeys: Set<String> = ["arm_a_um", "arm_b_um", "ext_b_um", "length_um"]

    /// True when a netlist export cannot write the value back (it is recomputed from the layout).
    var isDerived: Bool { netlist.isEmpty && !Self.connectionBackedKeys.contains(key) }

    init(
        _ key: String,
        _ label: String,
        unit: String = "",
        _ defaultValue: Double,
        _ range: ClosedRange<Double>,
        help: String,
        netlist: [NetlistTarget]? = nil
    ) {
        self.key = key
        self.label = label
        self.unit = unit
        self.defaultValue = defaultValue
        self.range = range
        self.help = help
        self.netlist = netlist ?? [NetlistTarget(instance: 0, path: [key])]
    }
}

// MARK: - Component kinds

enum PhotonicComponentKind: String, CaseIterable, Identifiable, Codable {
    case ringSource = "ring_sfwm"
    case directionalCoupler = "directional_coupler"
    case mzi = "mzi"
    case phaseShifter = "phase_shifter"
    case waveguide = "waveguide"
    case braggFilter = "bragg_filter"
    case amziDemux = "amzi_demux"
    case snspd = "snspd"

    var id: String { rawValue }

    /// Drag-and-drop payload prefix that tells a canvas drop apart from a gate drop.
    static let dragPrefix = "component:"
    var dragPayload: String { Self.dragPrefix + rawValue }

    var displayName: String {
        switch self {
        case .ringSource: return "Ring Source"
        case .directionalCoupler: return "Directional Coupler"
        case .mzi: return "MZI"
        case .phaseShifter: return "Phase Shifter"
        case .waveguide: return "Waveguide"
        case .braggFilter: return "Bragg Filter"
        case .amziDemux: return "AMZI Demux"
        case .snspd: return "SNSPD"
        }
    }

    var symbol: String {
        switch self {
        case .ringSource: return "RING"
        case .directionalCoupler: return "DC"
        case .mzi: return "MZI"
        case .phaseShifter: return "PS"
        case .waveguide: return "WG"
        case .braggFilter: return "BRG"
        case .amziDemux: return "AMZI"
        case .snspd: return "DET"
        }
    }

    var systemIcon: String {
        switch self {
        case .ringSource: return "circle.dashed"
        case .directionalCoupler: return "arrow.triangle.swap"
        case .mzi: return "rhombus"
        case .phaseShifter: return "flame"
        case .waveguide: return "line.diagonal"
        case .braggFilter: return "line.3.horizontal.decrease"
        case .amziDemux: return "arrow.triangle.branch"
        case .snspd: return "dot.radiowaves.left.and.right"
        }
    }

    var summary: String {
        switch self {
        case .ringSource:
            return "SFWM microring: two-mode squeezed signal (upper lane) and idler (lower lane)"
        case .directionalCoupler:
            return "Evanescent coupler; coupling angle from gap and length"
        case .mzi:
            return "Two couplers with an internal (theta) and external (phi) heater"
        case .phaseShifter:
            return "Thermo-optic heater on one waveguide"
        case .waveguide:
            return "Routing waveguide; propagation loss from its length"
        case .braggFilter:
            return "Pump-rejection Bragg grating on the photon bus"
        case .amziDemux:
            return "Unbalanced MZI that splits signal and idler onto separate waveguides"
        case .snspd:
            return "Superconducting nanowire threshold detector"
        }
    }

    /// Lanes the component covers by default and the spans a user may choose.
    var defaultSpan: Int {
        switch self {
        case .ringSource, .directionalCoupler, .mzi, .amziDemux, .braggFilter: return 2
        case .phaseShifter, .waveguide, .snspd: return 1
        }
    }

    var allowedSpans: ClosedRange<Int> {
        switch self {
        case .waveguide, .braggFilter: return 1...8
        default: return defaultSpan...defaultSpan
        }
    }

    var parameterSpecs: [PhotonicParameterSpec] {
        typealias T = PhotonicParameterSpec.NetlistTarget
        switch self {
        case .ringSource:
            return [
                .init("pump_transmission", "Pump share", 1.0, 0.0...1.0,
                      help: "Fraction of the fibre pump energy that reaches this ring (pump tree and routing).",
                      netlist: []),
                .init("sfwm_r_per_nJ", "SFWM gain", unit: "1/nJ", 2.0, 0.0...5.0,
                      help: "Two-mode squeezing r per nJ of pump energy in the ring."),
                .init("escape_efficiency", "Escape efficiency", 0.75, 0.0...1.0,
                      help: "Fraction of generated photons that leave the ring into the bus."),
                .init("radius_um", "Radius", unit: "um", 113.0, 10.0...500.0,
                      help: "Ring radius (geometry; sets the FSR, not used by the simulation)."),
            ]
        case .directionalCoupler:
            return [
                .init("gap_um", "Gap", unit: "um", 0.5, 0.1...2.0, help: "Waveguide gap in the coupling region."),
                .init("coupling_length_um", "Coupling length", unit: "um", 100.0, 0.0...1000.0,
                      help: "Length of the straight coupling section."),
                .init("il_dB", "Insertion loss", unit: "dB", 0.0005, 0.0...1.0, help: "Excess loss per arm."),
                .init("arm_length_um", "Arm length", unit: "um", 554.91, 0.0...5000.0,
                      help: "Waveguide length through the coupler, including bends."),
            ]
        case .mzi:
            let dc1 = 0, ps = 1, dc2 = 2, ext = 3
            return [
                .init("theta_rad", "Internal phase theta", unit: "rad", .pi / 2, 0.0...(2 * .pi),
                      help: "Heater between the couplers; sets the split ratio.",
                      netlist: [T(instance: ps, path: ["phase_rad"])]),
                .init("phi_rad", "External phase phi", unit: "rad", 0.0, 0.0...(2 * .pi),
                      help: "Heater after the second coupler on the lower arm.",
                      netlist: [T(instance: ext, path: ["phase_rad"])]),
                .init("dc1_gap_um", "Coupler 1 gap", unit: "um", 0.5, 0.1...2.0, help: "Input coupler gap.",
                      netlist: [T(instance: dc1, path: ["gap_um"])]),
                .init("dc1_length_um", "Coupler 1 length", unit: "um", 100.0, 0.0...1000.0,
                      help: "Input coupler coupling length.",
                      netlist: [T(instance: dc1, path: ["coupling_length_um"])]),
                .init("dc2_gap_um", "Coupler 2 gap", unit: "um", 0.5, 0.1...2.0, help: "Output coupler gap.",
                      netlist: [T(instance: dc2, path: ["gap_um"])]),
                .init("dc2_length_um", "Coupler 2 length", unit: "um", 100.0, 0.0...1000.0,
                      help: "Output coupler coupling length.",
                      netlist: [T(instance: dc2, path: ["coupling_length_um"])]),
                .init("dc_il_dB", "Coupler loss", unit: "dB", 0.0005, 0.0...1.0, help: "Excess loss per coupler arm.",
                      netlist: [T(instance: dc1, path: ["il_dB"]), T(instance: dc2, path: ["il_dB"])]),
                .init("dc_arm_length_um", "Coupler arm length", unit: "um", 554.91, 0.0...5000.0,
                      help: "Waveguide length through each coupler.",
                      netlist: [T(instance: dc1, path: ["arm_length_um"]), T(instance: dc2, path: ["arm_length_um"])]),
                .init("ps_il_dB", "Heater loss", unit: "dB", 0.0, 0.0...1.0, help: "Insertion loss of each heater.",
                      netlist: [T(instance: ps, path: ["il_dB"]), T(instance: ext, path: ["il_dB"])]),
                .init("ps_length_um", "Heater length", unit: "um", 350.0, 0.0...2000.0, help: "Length of each heater.",
                      netlist: [T(instance: ps, path: ["length_um"]), T(instance: ext, path: ["length_um"])]),
                .init("arm_a_um", "Upper arm routing", unit: "um", 400.0, 0.0...5000.0,
                      help: "Waveguide between the couplers on the upper lane.", netlist: []),
                .init("arm_b_um", "Lower arm routing", unit: "um", 50.0, 0.0...5000.0,
                      help: "Waveguide between the couplers on the lower lane (around the heater).", netlist: []),
                .init("ext_b_um", "External heater routing", unit: "um", 25.0, 0.0...5000.0,
                      help: "Waveguide from coupler 2 to the external heater.", netlist: []),
            ]
        case .phaseShifter:
            return [
                .init("phase_rad", "Phase", unit: "rad", 0.0, 0.0...(2 * .pi), help: "Programmed phase."),
                .init("il_dB", "Insertion loss", unit: "dB", 0.0, 0.0...1.0, help: "Heater excess loss."),
                .init("length_um", "Length", unit: "um", 350.0, 0.0...2000.0, help: "Heated waveguide length."),
            ]
        case .waveguide:
            return [
                .init("length_um", "Length", unit: "um", 1000.0, 0.0...100_000.0,
                      help: "Routing length; loss = propagation loss x length.", netlist: []),
                .init("extra_il_dB", "Extra loss", unit: "dB", 0.0, 0.0...10.0,
                      help: "Additional lumped loss (crossings, transitions).", netlist: []),
            ]
        case .braggFilter:
            return [
                .init("il_dB", "Insertion loss", unit: "dB", 0.1, 0.0...3.0, help: "Loss seen by signal and idler."),
                .init("length_um", "Length", unit: "um", 550.0, 0.0...5000.0, help: "Grating length."),
                .init("pump_rejection_dB", "Pump rejection", unit: "dB", 99.1, 0.0...150.0,
                      help: "Suppression of the residual pump (the pump is not a simulated mode)."),
            ]
        case .amziDemux:
            return [
                .init("heater_phase_rad", "Heater phase", unit: "rad", 3.67822, 0.0...(2 * .pi),
                      help: "Bias heater that aligns the AMZI fringe with signal and idler.",
                      netlist: [T(instance: 0, path: ["heater", "phase_rad"])]),
                .init("delta_length_um", "Arm imbalance", unit: "um", 59.167, 0.0...500.0,
                      help: "Path difference between the arms; sets the AMZI FSR."),
                .init("dc_gap_um", "Coupler gap", unit: "um", 0.5, 0.1...2.0, help: "Gap of both couplers.",
                      netlist: [T(instance: 0, path: ["dc", "gap_um"])]),
                .init("dc_length_um", "Coupler length", unit: "um", 100.0, 0.0...1000.0,
                      help: "Coupling length of both couplers.",
                      netlist: [T(instance: 0, path: ["dc", "coupling_length_um"])]),
                .init("signal_GHz", "Signal frequency", unit: "GHz", 193_404.977, 150_000.0...250_000.0,
                      help: "Signal carrier frequency."),
                .init("idler_GHz", "Idler frequency", unit: "GHz", 192_204.977, 150_000.0...250_000.0,
                      help: "Idler carrier frequency."),
                .init("il_dB", "Insertion loss", unit: "dB", 0.001, 0.0...3.0, help: "Excess loss."),
                .init("arm_length_um", "Arm length", unit: "um", 1609.83, 0.0...10_000.0, help: "Mean arm length."),
            ]
        case .snspd:
            return [
                .init("efficiency", "Detection efficiency", 0.934, 0.0...1.0,
                      help: "System detection efficiency (applied as loss before the click)."),
                .init("dark_count_rate_Hz", "Dark count rate", unit: "Hz", 100.0, 0.0...1e6,
                      help: "Dark counts per second."),
                .init("gate_window_ns", "Gate window", unit: "ns", 1.5, 0.01...100.0,
                      help: "Detection window per pulse; dark-click probability = rate x window."),
            ]
        }
    }

    func spec(_ key: String) -> PhotonicParameterSpec? {
        parameterSpecs.first { $0.key == key }
    }

    var defaultParams: [String: Double] {
        Dictionary(uniqueKeysWithValues: parameterSpecs.map { ($0.key, $0.defaultValue) })
    }
}

// MARK: - Component

struct PhotonicComponent: Identifiable, Codable, Hashable {
    var id: UUID
    var kind: PhotonicComponentKind
    /// Top lane; the component covers `mode ..< mode + span`.
    var mode: Int
    var slot: Int
    var span: Int
    var params: [String: Double]
    var label: String
    /// Netlist instance names this component was imported from (empty for components drawn in Studio).
    var sourceInstances: [String]

    init(
        id: UUID = UUID(),
        kind: PhotonicComponentKind,
        mode: Int,
        slot: Int,
        span: Int? = nil,
        params: [String: Double] = [:],
        label: String? = nil,
        sourceInstances: [String] = []
    ) {
        self.id = id
        self.kind = kind
        self.mode = mode
        self.slot = slot
        self.span = span ?? kind.defaultSpan
        self.params = kind.defaultParams.merging(params) { _, new in new }
        self.label = label ?? kind.symbol
        self.sourceInstances = sourceInstances
    }

    enum CodingKeys: String, CodingKey {
        case id, kind, mode, slot, span, params, label
        case sourceInstances = "source_instances"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(PhotonicComponentKind.self, forKey: .kind)
        self.init(
            id: try c.decodeIfPresent(UUID.self, forKey: .id) ?? UUID(),
            kind: kind,
            mode: try c.decode(Int.self, forKey: .mode),
            slot: try c.decode(Int.self, forKey: .slot),
            span: try c.decodeIfPresent(Int.self, forKey: .span),
            params: try c.decodeIfPresent([String: Double].self, forKey: .params) ?? [:],
            label: try c.decodeIfPresent(String.self, forKey: .label),
            sourceInstances: try c.decodeIfPresent([String].self, forKey: .sourceInstances) ?? []
        )
    }

    var modes: Range<Int> { mode..<(mode + span) }

    func covers(mode m: Int, slot s: Int) -> Bool {
        s == slot && modes.contains(m)
    }

    func value(_ key: String) -> Double {
        params[key] ?? kind.spec(key)?.defaultValue ?? 0.0
    }
}

// MARK: - Device physics (same formulas as the netlist compiler)

struct AMZIRouting: Hashable {
    let etaSignal: Double
    let etaIdler: Double
    let crosstalkDB: Double
}

struct PhotonicDerivedValue: Identifiable, Hashable {
    let label: String
    let value: String
    var id: String { label }
}

enum PhotonicPhysics {
    /// AMZI = DC . diag(e^{i phi_heater}, e^{i 2 pi n_g dL f / c}) . DC on (lo, hi); light enters on hi.
    /// Signal must cross to lo, idler must stay on hi; wrong-port light counts as loss.
    static func amziRouting(_ c: PhotonicComponent, process: PhotonicProcess) -> AMZIRouting {
        let theta = process.dcTheta(gapUm: c.value("dc_gap_um"), lengthUm: c.value("dc_length_um"))
        let cs = cos(theta), sn = sin(theta)
        // complex numbers as (re, im)
        typealias Cx = (Double, Double)
        func mul(_ a: Cx, _ b: Cx) -> Cx { (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0) }
        func add(_ a: Cx, _ b: Cx) -> Cx { (a.0 + b.0, a.1 + b.1) }
        func abs2(_ a: Cx) -> Double { a.0 * a.0 + a.1 * a.1 }
        let dc: [[Cx]] = [[(cs, 0), (0, sn)], [(0, sn), (cs, 0)]]
        let heater = c.value("heater_phase_rad")
        let dL = c.value("delta_length_um")
        func transfer(_ fGHz: Double) -> [[Cx]] {
            let delay = 2 * Double.pi * process.groupIndex * dL * fGHz / 299_792.458
            let ph: [Cx] = [(cos(heater), sin(heater)), (cos(delay), sin(delay))]
            var t: [[Cx]] = [[(0, 0), (0, 0)], [(0, 0), (0, 0)]]
            for a in 0..<2 {
                for b in 0..<2 {
                    var acc: Cx = (0, 0)
                    for k in 0..<2 { acc = add(acc, mul(mul(dc[a][k], ph[k]), dc[k][b])) }
                    t[a][b] = acc
                }
            }
            return t
        }
        let ts = transfer(c.value("signal_GHz")), ti = transfer(c.value("idler_GHz"))
        let xt = 10 * log10(max(abs2(ts[1][1]), abs2(ti[0][1]), 1e-30))
        return AMZIRouting(etaSignal: max(abs2(ts[0][1]), 1e-15), etaIdler: max(abs2(ti[1][1]), 1e-15), crosstalkDB: xt)
    }

    /// MZI extinction from its two coupler angles: ER = cos^2(t1 - t2) / cos^2(t1 + t2).
    static func mziExtinctionDB(_ c: PhotonicComponent, process: PhotonicProcess) -> Double {
        let t1 = process.dcTheta(gapUm: c.value("dc1_gap_um"), lengthUm: c.value("dc1_length_um"))
        let t2 = process.dcTheta(gapUm: c.value("dc2_gap_um"), lengthUm: c.value("dc2_length_um"))
        return 10 * log10(pow(cos(t1 - t2), 2) / max(pow(cos(t1 + t2), 2), 1e-30))
    }

    static func ringPumpNJ(_ c: PhotonicComponent, process: PhotonicProcess) -> Double {
        process.pumpEnergyAtFibreNJ * c.value("pump_transmission")
    }

    static func ringSqueezing(_ c: PhotonicComponent, process: PhotonicProcess) -> Double {
        c.value("sfwm_r_per_nJ") * ringPumpNJ(c, process: process)
    }

    static func darkClickProbability(_ c: PhotonicComponent) -> Double {
        min(max(c.value("dark_count_rate_Hz") * c.value("gate_window_ns") * 1e-9, 0), 1)
    }

    static func derivedValues(_ c: PhotonicComponent, process: PhotonicProcess) -> [PhotonicDerivedValue] {
        func f(_ v: Double, _ digits: Int = 4) -> String { String(format: "%.\(digits)f", v) }
        func g(_ v: Double) -> String { String(format: "%.4g", v) }
        switch c.kind {
        case .ringSource:
            let r = ringSqueezing(c, process: process)
            return [
                .init(label: "Pump in ring", value: "\(f(ringPumpNJ(c, process: process))) nJ"),
                .init(label: "Squeezing r", value: f(r)),
                .init(label: "Squeezing", value: "\(f(20 * log10(exp(1.0)) * r, 2)) dB"),
                .init(label: "Pairs per pulse (lossless)", value: f(pow(sinh(r), 2))),
                .init(label: "Signal lane / idler lane", value: "\(c.mode) / \(c.mode + 1)"),
            ]
        case .directionalCoupler:
            let th = process.dcTheta(gapUm: c.value("gap_um"), lengthUm: c.value("coupling_length_um"))
            return [
                .init(label: "Coupling angle", value: "\(f(th)) rad"),
                .init(label: "Cross-coupling", value: "\(f(100 * pow(sin(th), 2), 2)) %"),
                .init(label: "Arm transmission", value: f(process.eta(dB: c.value("il_dB"), lengthUm: c.value("arm_length_um")), 6)),
            ]
        case .mzi:
            let t1 = process.dcTheta(gapUm: c.value("dc1_gap_um"), lengthUm: c.value("dc1_length_um"))
            let t2 = process.dcTheta(gapUm: c.value("dc2_gap_um"), lengthUm: c.value("dc2_length_um"))
            return [
                .init(label: "Coupler angles", value: "\(f(t1)) / \(f(t2)) rad"),
                .init(label: "Extinction ratio", value: "\(f(mziExtinctionDB(c, process: process), 1)) dB"),
                .init(label: "Heater power theta", value: "\(f(process.heaterPowerMW(phaseRad: c.value("theta_rad")), 2)) mW"),
                .init(label: "Heater power phi", value: "\(f(process.heaterPowerMW(phaseRad: c.value("phi_rad")), 2)) mW"),
            ]
        case .phaseShifter:
            return [
                .init(label: "Heater power", value: "\(f(process.heaterPowerMW(phaseRad: c.value("phase_rad")), 2)) mW"),
                .init(label: "Transmission", value: f(process.eta(dB: c.value("il_dB"), lengthUm: c.value("length_um")), 6)),
            ]
        case .waveguide:
            let eta = process.eta(dB: c.value("extra_il_dB"), lengthUm: c.value("length_um"))
            return [
                .init(label: "Transmission", value: f(eta, 6)),
                .init(label: "Loss", value: "\(g(-10 * log10(eta))) dB"),
            ]
        case .braggFilter:
            return [
                .init(label: "Photon transmission", value: f(process.eta(dB: c.value("il_dB"), lengthUm: c.value("length_um")), 6)),
            ]
        case .amziDemux:
            let routing = amziRouting(c, process: process)
            let fsr = 299_792.458 / (process.groupIndex * max(c.value("delta_length_um"), 1e-12))
            return [
                .init(label: "Signal routing", value: f(routing.etaSignal, 6)),
                .init(label: "Idler routing", value: f(routing.etaIdler, 6)),
                .init(label: "Crosstalk", value: "\(f(routing.crosstalkDB, 1)) dB"),
                .init(label: "AMZI FSR", value: "\(f(fsr, 1)) GHz"),
            ]
        case .snspd:
            return [
                .init(label: "Dark click per gate", value: g(darkClickProbability(c))),
            ]
        }
    }
}

// MARK: - Layout (all components on the canvas plus the process)

struct PhotonicIssue: Hashable {
    enum Severity: String { case info, warning, error }
    let severity: Severity
    let code: String
    let message: String
    let componentID: UUID?
}

struct PhotonicDetector: Hashable {
    let componentID: UUID
    let label: String
    let mode: Int
    let darkClickProbability: Double
}

struct PhotonicLayout: Codable, Hashable {
    var process = PhotonicProcess()
    var components: [PhotonicComponent] = []
    /// Netlist the layout was imported from (used to write edited parameters back).
    var netlistPath: String?
    var netlistName: String?

    enum CodingKeys: String, CodingKey {
        case process, components
        case netlistPath = "netlist_path"
        case netlistName = "netlist_name"
    }

    var isEmpty: Bool { components.isEmpty }

    func component(at mode: Int, slot: Int) -> PhotonicComponent? {
        components.first { $0.covers(mode: mode, slot: slot) }
    }

    var maxMode: Int { components.map { $0.mode + $0.span - 1 }.max() ?? -1 }
    var maxSlot: Int { components.map(\.slot).max() ?? -1 }

    var detectors: [PhotonicDetector] {
        components
            .filter { $0.kind == .snspd }
            .sorted { $0.mode < $1.mode }
            .flatMap { c in
                c.modes.map { m in
                    PhotonicDetector(
                        componentID: c.id,
                        label: c.label,
                        mode: m,
                        darkClickProbability: PhotonicPhysics.darkClickProbability(c)
                    )
                }
            }
    }

    // MARK: expansion

    /// IR gates for one component, in the same order the netlist compiler emits them.
    func gates(for c: PhotonicComponent) -> [[String: Any]] {
        let p = process
        var out: [[String: Any]] = []
        func loss(_ mode: Int, dB: Double = 0, lengthUm: Double = 0) {
            let eta = p.eta(dB: dB, lengthUm: lengthUm)
            if !p.lossless && eta < 1 - 1e-12 {
                out.append(["type": "loss", "eta": eta, "mode": mode])
            }
        }
        func phase(_ mode: Int, _ theta: Double) {
            out.append(["type": "phase", "theta": theta, "mode": mode])
        }
        func bs(_ theta: Double, _ a: Int, _ b: Int) {
            out.append(["type": "beam_splitter", "theta": theta, "mode_a": a, "mode_b": b])
        }
        func squeeze(_ mode: Int, _ r: Double) {
            out.append(["type": "squeeze", "r": r, "mode": mode])
        }
        // Physical coupler [[c, i s], [i s, c]] = phase(+pi/2, b) . BS(theta) . phase(-pi/2, b).
        func coupler(_ a: Int, _ b: Int, theta: Double, ilDB: Double, armUm: Double) {
            phase(b, -.pi / 2)
            bs(theta, a, b)
            phase(b, .pi / 2)
            loss(a, dB: ilDB, lengthUm: armUm)
            loss(b, dB: ilDB, lengthUm: armUm)
        }

        let a = c.mode, b = c.mode + 1
        switch c.kind {
        case .ringSource:
            let r = PhotonicPhysics.ringSqueezing(c, process: p)
            squeeze(a, r)
            squeeze(b, -r)
            bs(.pi / 4, a, b)
            let escape = max(c.value("escape_efficiency"), 1e-15)
            loss(a, dB: -10 * log10(escape))
            loss(b, dB: -10 * log10(escape))
        case .directionalCoupler:
            coupler(a, b, theta: p.dcTheta(gapUm: c.value("gap_um"), lengthUm: c.value("coupling_length_um")),
                    ilDB: c.value("il_dB"), armUm: c.value("arm_length_um"))
        case .mzi:
            let il = c.value("dc_il_dB"), arm = c.value("dc_arm_length_um")
            coupler(a, b, theta: p.dcTheta(gapUm: c.value("dc1_gap_um"), lengthUm: c.value("dc1_length_um")),
                    ilDB: il, armUm: arm)
            loss(a, lengthUm: c.value("arm_a_um"))
            loss(b, lengthUm: c.value("arm_b_um"))
            phase(b, c.value("theta_rad"))
            loss(b, dB: c.value("ps_il_dB"), lengthUm: c.value("ps_length_um"))
            coupler(a, b, theta: p.dcTheta(gapUm: c.value("dc2_gap_um"), lengthUm: c.value("dc2_length_um")),
                    ilDB: il, armUm: arm)
            loss(b, lengthUm: c.value("ext_b_um"))
            phase(b, c.value("phi_rad"))
            loss(b, dB: c.value("ps_il_dB"), lengthUm: c.value("ps_length_um"))
        case .phaseShifter:
            phase(a, c.value("phase_rad"))
            loss(a, dB: c.value("il_dB"), lengthUm: c.value("length_um"))
        case .waveguide:
            for m in c.modes { loss(m, dB: c.value("extra_il_dB"), lengthUm: c.value("length_um")) }
        case .braggFilter:
            for m in c.modes { loss(m, dB: c.value("il_dB"), lengthUm: c.value("length_um")) }
        case .amziDemux:
            let routing = PhotonicPhysics.amziRouting(c, process: p)
            let il = c.value("il_dB"), arm = c.value("arm_length_um")
            loss(a, dB: il - 10 * log10(routing.etaSignal), lengthUm: arm)
            loss(b, dB: il - 10 * log10(routing.etaIdler), lengthUm: arm)
        case .snspd:
            // Detector efficiency is part of the detector, so it applies in lossless runs too.
            let eta = c.value("efficiency")
            for m in c.modes where eta < 1 - 1e-12 {
                out.append(["type": "loss", "eta": max(eta, 0), "mode": m])
            }
        }
        return out
    }

    // MARK: validation

    func issues(modeCount: Int, isCellTakenByGate: (Int, Int) -> Bool) -> [PhotonicIssue] {
        var issues: [PhotonicIssue] = []
        var occupied: [String: UUID] = [:]
        let detectorLanes = Dictionary(grouping: components.filter { $0.kind == .snspd }, by: \.mode)

        for c in components {
            let name = "\(c.label) (\(c.kind.displayName))"
            if c.mode < 0 || c.mode + c.span > modeCount {
                issues.append(.init(severity: .error, code: "PHOTONIC_SPAN_OUT_OF_RANGE",
                                    message: "\(name) covers lanes \(c.mode)...\(c.mode + c.span - 1) but the circuit has \(modeCount) modes.",
                                    componentID: c.id))
            }
            if !c.kind.allowedSpans.contains(c.span) {
                issues.append(.init(severity: .error, code: "PHOTONIC_SPAN_INVALID",
                                    message: "\(name) cannot cover \(c.span) lanes.", componentID: c.id))
            }
            for m in c.modes {
                let key = "\(m):\(c.slot)"
                if let other = occupied[key], other != c.id {
                    issues.append(.init(severity: .error, code: "PHOTONIC_OVERLAP",
                                        message: "\(name) overlaps another component at mode \(m), slot \(c.slot).",
                                        componentID: c.id))
                }
                occupied[key] = c.id
                if isCellTakenByGate(m, c.slot) {
                    issues.append(.init(severity: .error, code: "PHOTONIC_OVERLAP_GATE",
                                        message: "\(name) overlaps a gate at mode \(m), slot \(c.slot).",
                                        componentID: c.id))
                }
            }
            for spec in c.kind.parameterSpecs {
                let v = c.value(spec.key)
                if !v.isFinite {
                    issues.append(.init(severity: .error, code: "PHOTONIC_PARAM_NAN",
                                        message: "\(name): \(spec.label) is not a number.", componentID: c.id))
                } else if v < spec.range.lowerBound || v > spec.range.upperBound {
                    issues.append(.init(severity: .warning, code: "PHOTONIC_PARAM_RANGE",
                                        message: "\(name): \(spec.label) = \(v) is outside \(spec.range.lowerBound)...\(spec.range.upperBound) \(spec.unit).",
                                        componentID: c.id))
                }
            }
            switch c.kind {
            case .ringSource:
                let r = PhotonicPhysics.ringSqueezing(c, process: process)
                if r > process.maxSqueezingR {
                    issues.append(.init(severity: .error, code: "PHOTONIC_SQUEEZING_LIMIT",
                                        message: "\(name): r = \(String(format: "%.3f", r)) exceeds the foundry limit \(process.maxSqueezingR).",
                                        componentID: c.id))
                }
            case .mzi:
                let er = PhotonicPhysics.mziExtinctionDB(c, process: process)
                if er < process.mziExtinctionMinDB {
                    issues.append(.init(severity: .warning, code: "PHOTONIC_MZI_EXTINCTION",
                                        message: "\(name): extinction \(String(format: "%.1f", er)) dB is below the \(process.mziExtinctionMinDB) dB spec.",
                                        componentID: c.id))
                }
            case .amziDemux:
                let routing = PhotonicPhysics.amziRouting(c, process: process)
                if routing.crosstalkDB > -20 {
                    issues.append(.init(severity: .warning, code: "PHOTONIC_AMZI_CROSSTALK",
                                        message: "\(name): crosstalk \(String(format: "%.1f", routing.crosstalkDB)) dB; tune the heater phase.",
                                        componentID: c.id))
                }
            default:
                break
            }
            if c.kind != .snspd {
                for m in c.modes {
                    if let det = detectorLanes[m]?.first(where: { $0.slot < c.slot }) {
                        issues.append(.init(severity: .error, code: "PHOTONIC_AFTER_DETECTOR",
                                            message: "\(name) sits after detector \(det.label) on mode \(m).",
                                            componentID: c.id))
                    }
                }
            }
        }
        return issues
    }
}

// MARK: - Monte Carlo perturbation

/// One Monte Carlo draw, per mode: phase error [rad] and transmission error (additive on eta).
struct PhotonicNoiseSample {
    var phase: [Double]
    var eta: [Double]
    var phaseDrift: Double = 0
    var etaDrift: Double = 0

    func phase(_ mode: Int) -> Double { (phase.indices.contains(mode) ? phase[mode] : 0) + phaseDrift }
    func eta(_ mode: Int) -> Double { (eta.indices.contains(mode) ? eta[mode] : 0) + etaDrift }
}

extension PhotonicLayout {
    /// Apply one noise draw to every component, using the same per-mode errors that perturb gates:
    /// heater phases shift by the phase error of their lane, coupler angles by the phase error of
    /// their upper lane (as a coupling-length change), transmissions (escape, detector, pump share)
    /// by the eta error, and insertion losses by the equivalent dB change (never below 0 dB).
    func perturbed(by noise: PhotonicNoiseSample) -> PhotonicLayout {
        var out = self
        let p = process
        func clamp01(_ v: Double) -> Double { min(max(v, 0), 1) }
        func dB(_ il: Double, lane: Int) -> Double {
            max(0, il - 10 * log10(max(1 + noise.eta(lane), 1e-6)))
        }
        // Coupling length that changes the coupler angle by `dTheta` at this gap.
        func length(_ L: Double, gap: Double, dTheta: Double) -> Double {
            let kappa = p.dcKappa0PerUm * exp(-gap / max(p.dcGapDecayUm, 1e-12))
            return kappa > 0 ? max(0, L + dTheta / kappa) : L
        }
        for i in out.components.indices {
            var c = out.components[i]
            let a = c.mode, b = c.mode + 1
            func set(_ key: String, _ v: Double) { c.params[key] = v }
            switch c.kind {
            case .ringSource:
                set("escape_efficiency", clamp01(c.value("escape_efficiency") + noise.eta(a)))
                set("pump_transmission", max(0, c.value("pump_transmission") * (1 + noise.eta(a))))
            case .directionalCoupler:
                set("coupling_length_um", length(c.value("coupling_length_um"), gap: c.value("gap_um"), dTheta: noise.phase(a)))
                set("il_dB", dB(c.value("il_dB"), lane: a))
            case .mzi:
                set("theta_rad", c.value("theta_rad") + noise.phase(b))
                set("phi_rad", c.value("phi_rad") + noise.phase(b))
                set("dc1_length_um", length(c.value("dc1_length_um"), gap: c.value("dc1_gap_um"), dTheta: noise.phase(a)))
                set("dc2_length_um", length(c.value("dc2_length_um"), gap: c.value("dc2_gap_um"), dTheta: noise.phase(a)))
                set("dc_il_dB", dB(c.value("dc_il_dB"), lane: a))
                set("ps_il_dB", dB(c.value("ps_il_dB"), lane: b))
            case .phaseShifter:
                set("phase_rad", c.value("phase_rad") + noise.phase(a))
                set("il_dB", dB(c.value("il_dB"), lane: a))
            case .waveguide:
                set("extra_il_dB", dB(c.value("extra_il_dB"), lane: a))
            case .braggFilter:
                set("il_dB", dB(c.value("il_dB"), lane: a))
            case .amziDemux:
                set("heater_phase_rad", c.value("heater_phase_rad") + noise.phase(a))
                set("il_dB", dB(c.value("il_dB"), lane: a))
            case .snspd:
                set("efficiency", clamp01(c.value("efficiency") + noise.eta(a)))
            }
            out.components[i] = c
        }
        return out
    }
}

// MARK: - Netlist import / export (qpp-netlist/0.x)

enum PhotonicNetlistError: LocalizedError {
    case invalid(String)
    case unsupported(String)

    var errorDescription: String? {
        switch self {
        case .invalid(let m): return "Netlist is invalid: \(m)"
        case .unsupported(let m): return "Netlist is not supported by Studio: \(m)"
        }
    }
}

struct PhotonicNetlistImport {
    var layout: PhotonicLayout
    var modeCount: Int
    var slotCount: Int
    var notes: [String]
}

enum PhotonicNetlist {
    static func isNetlist(_ payload: [String: Any]) -> Bool {
        (payload["schema"] as? String)?.hasPrefix("qpp-netlist/") == true
    }

    private struct Signal {
        var pumpNJ: Double = 0
        var modes: [Int] = []
    }

    private struct Connection {
        let fromInstance: String
        let fromPort: String
        let toInstance: String
        let toPort: String
        let lengthUm: Double
    }

    private struct MZIGroup {
        let prefix: String
        var members: [String] { ["\(prefix)_dc1", "\(prefix)_ps_int", "\(prefix)_dc2", "\(prefix)_ps_ext"] }
    }

    private static func number(_ any: Any?) -> Double? {
        switch any {
        case let v as Double: return v
        case let v as Int: return Double(v)
        case let v as NSNumber: return v.doubleValue
        default: return nil
        }
    }

    private static func dict(_ any: Any?) -> [String: Any] { any as? [String: Any] ?? [:] }

    private static func value(_ d: [String: Any], _ path: [String]) -> Double? {
        guard let first = path.first else { return nil }
        if path.count == 1 { return number(d[first]) }
        return value(dict(d[first]), Array(path.dropFirst()))
    }

    static func process(from net: [String: Any]) -> PhotonicProcess {
        var p = PhotonicProcess()
        let proc = dict(net["process"])
        let globals = dict(net["globals"])
        p.propagationLossDBPerCm = number(proc["propagation_loss_dB_per_cm"]) ?? p.propagationLossDBPerCm
        p.groupIndex = number(proc["group_index"]) ?? p.groupIndex
        p.dcKappa0PerUm = value(proc, ["dc_coupling_model", "kappa0_per_um"]) ?? p.dcKappa0PerUm
        p.dcGapDecayUm = value(proc, ["dc_coupling_model", "g_decay_um"]) ?? p.dcGapDecayUm
        p.heaterPPiMW = value(proc, ["heater", "P_pi_mW"]) ?? p.heaterPPiMW
        p.mziExtinctionMinDB = number(proc["mzi_extinction_min_dB"]) ?? p.mziExtinctionMinDB
        p.pumpEnergyAtFibreNJ = value(globals, ["pump", "pulse_energy_nJ_at_fibre"]) ?? p.pumpEnergyAtFibreNJ
        p.maxSqueezingR = value(globals, ["foundry_limits", "max_squeezing_r"]) ?? p.maxSqueezingR
        return p
    }

    /// Paths of process values inside a netlist, for writing edits back.
    static let processTargets: [(WritableKeyPath<PhotonicProcess, Double>, [String])] = [
        (\.propagationLossDBPerCm, ["process", "propagation_loss_dB_per_cm"]),
        (\.groupIndex, ["process", "group_index"]),
        (\.dcKappa0PerUm, ["process", "dc_coupling_model", "kappa0_per_um"]),
        (\.dcGapDecayUm, ["process", "dc_coupling_model", "g_decay_um"]),
        (\.heaterPPiMW, ["process", "heater", "P_pi_mW"]),
        (\.mziExtinctionMinDB, ["process", "mzi_extinction_min_dB"]),
        (\.pumpEnergyAtFibreNJ, ["globals", "pump", "pulse_energy_nJ_at_fibre"]),
        (\.maxSqueezingR, ["globals", "foundry_limits", "max_squeezing_r"]),
    ]

    // swiftlint:disable:next function_body_length cyclomatic_complexity
    static func importNetlist(_ net: [String: Any], path: String? = nil) throws -> PhotonicNetlistImport {
        guard isNetlist(net) else { throw PhotonicNetlistError.invalid("missing 'schema: qpp-netlist/...'") }
        guard let rawInstances = net["instances"] as? [String: Any], !rawInstances.isEmpty else {
            throw PhotonicNetlistError.invalid("missing 'instances'")
        }
        let proc = process(from: net)
        var instances: [String: (component: String, params: [String: Any])] = [:]
        for (name, raw) in rawInstances {
            let d = dict(raw)
            guard let comp = d["component"] as? String else {
                throw PhotonicNetlistError.invalid("instance '\(name)' has no 'component'")
            }
            instances[name] = (comp, dict(d["params"]))
        }
        var connections: [Connection] = []
        for raw in (net["connections"] as? [Any]) ?? [] {
            let d = dict(raw)
            guard let from = d["from"] as? String, let to = d["to"] as? String else {
                throw PhotonicNetlistError.invalid("connection without 'from'/'to'")
            }
            let f = from.split(separator: ".", maxSplits: 1).map(String.init)
            let t = to.split(separator: ".", maxSplits: 1).map(String.init)
            guard f.count == 2, t.count == 2, instances[f[0]] != nil, instances[t[0]] != nil else {
                throw PhotonicNetlistError.invalid("connection \(from) -> \(to) names an unknown port")
            }
            connections.append(Connection(fromInstance: f[0], fromPort: f[1], toInstance: t[0], toPort: t[1],
                                          lengthUm: number(d["length_um"]) ?? 0))
        }

        // Group dc1 / ps_int / dc2 / ps_ext quadruples into one MZI component when they are wired
        // the standard way and both heaters share loss and length.
        func conn(_ a: String, _ ap: String, _ b: String, _ bp: String) -> Connection? {
            connections.first { $0.fromInstance == a && $0.fromPort == ap && $0.toInstance == b && $0.toPort == bp }
        }
        var groups: [String: MZIGroup] = [:]   // member -> group
        var groupInternal: [String: [String: Double]] = [:]
        for name in instances.keys where name.hasSuffix("_dc1") {
            let prefix = String(name.dropLast(4))
            let g = MZIGroup(prefix: prefix)
            let kinds = g.members.map { instances[$0]?.component }
            guard kinds == ["directional_coupler", "phase_shifter", "directional_coupler", "phase_shifter"] else { continue }
            let (dc1, ps, dc2, ext) = (g.members[0], g.members[1], g.members[2], g.members[3])
            guard
                let armA = conn(dc1, "o4", dc2, "o1"),
                let armB1 = conn(dc1, "o3", ps, "o1"),
                let armB2 = conn(ps, "o2", dc2, "o2"),
                let extB = conn(dc2, "o3", ext, "o1")
            else { continue }
            let pp = instances[ps]!.params, pe = instances[ext]!.params
            let d1 = instances[dc1]!.params, d2 = instances[dc2]!.params
            guard number(pp["il_dB"]) == number(pe["il_dB"]), number(pp["length_um"]) == number(pe["length_um"]),
                  number(d1["il_dB"]) == number(d2["il_dB"]), number(d1["arm_length_um"]) == number(d2["arm_length_um"])
            else { continue }
            for m in g.members { groups[m] = g }
            groupInternal[prefix] = [
                "arm_a_um": armA.lengthUm,
                "arm_b_um": armB1.lengthUm + armB2.lengthUm,
                "ext_b_um": extB.lengthUm,
            ]
        }

        // Collapse grouped instances into super-nodes with external ports o1, o2 (in) and oa, ob (out).
        func superNode(_ instance: String, _ port: String) -> (String, String)? {
            guard let g = groups[instance] else { return (instance, port) }
            let m = g.members
            if instance == m[0] && (port == "o1" || port == "o2") { return (g.prefix, port) }
            if instance == m[2] && port == "o4" { return (g.prefix, "oa") }
            if instance == m[3] && port == "o2" { return (g.prefix, "ob") }
            return nil   // internal port
        }
        var nodeKinds: [String: String] = [:]
        for (name, inst) in instances {
            if let g = groups[name] { nodeKinds[g.prefix] = "mzi" } else { nodeKinds[name] = inst.component }
        }
        var outgoing: [String: [(fromPort: String, to: String, toPort: String, lengthUm: Double)]] = [:]
        var indegree: [String: Int] = Dictionary(uniqueKeysWithValues: nodeKinds.keys.map { ($0, 0) })
        for c in connections {
            guard let (fn, fp) = superNode(c.fromInstance, c.fromPort),
                  let (tn, tp) = superNode(c.toInstance, c.toPort) else { continue }
            if fn == tn { continue }
            outgoing[fn, default: []].append((fp, tn, tp, c.lengthUm))
            indegree[tn, default: 0] += 1
        }

        var layout = PhotonicLayout(process: proc, components: [], netlistPath: path, netlistName: net["name"] as? String)
        var notes: [String] = []
        var pendingRoute: [Int: Double] = [:]
        var lastSlot: [Int: Int] = [:]
        var pumpOnly: [String] = []

        func place(_ kind: PhotonicComponentKind, modes: [Int], params: [String: Double], label: String, sources: [String]) throws {
            let sorted = modes.sorted()
            guard let top = sorted.first else { return }
            guard sorted == Array(top..<(top + sorted.count)) else {
                throw PhotonicNetlistError.unsupported("\(label) acts on non-adjacent modes \(sorted)")
            }
            // Flush routing on these lanes as waveguides first.
            for m in sorted {
                if let len = pendingRoute.removeValue(forKey: m), len > 0 {
                    let slot = (lastSlot[m] ?? -1) + 1
                    layout.components.append(PhotonicComponent(kind: .waveguide, mode: m, slot: slot, span: 1,
                                                               params: ["length_um": len], label: "WG"))
                    lastSlot[m] = slot
                }
            }
            let slot = (sorted.map { lastSlot[$0] ?? -1 }.max() ?? -1) + 1
            layout.components.append(PhotonicComponent(kind: kind, mode: top, slot: slot, span: sorted.count,
                                                       params: params, label: label, sourceInstances: sources))
            for m in sorted { lastSlot[m] = slot }
        }

        func numericParams(_ d: [String: Any], kind: PhotonicComponentKind) -> [String: Double] {
            var out: [String: Double] = [:]
            for spec in kind.parameterSpecs {
                guard let target = spec.netlist.first, target.instance == 0, let v = value(d, target.path) else { continue }
                out[spec.key] = v
            }
            return out
        }

        var signals: [String: [String: Signal]] = [:]
        var ready = indegree.filter { $0.value == 0 }.map(\.key).sorted()
        var visited = 0
        let fibre = proc.pumpEnergyAtFibreNJ
        while !ready.isEmpty {
            let n = ready.removeFirst()
            visited += 1
            let sig = signals[n] ?? [:]
            func get(_ port: String) -> Signal { sig[port] ?? Signal() }
            var outs: [String: Signal] = [:]
            let kind = nodeKinds[n]!
            let params = instances[n]?.params ?? [:]
            func eta(_ dB: Double) -> Double { pow(10, -dB / 10) }
            switch kind {
            case "edge_coupler":
                let p = sig.isEmpty ? fibre : get("o1").pumpNJ
                outs["o2"] = Signal(pumpNJ: p * eta(number(params["il_dB"]) ?? 0))
                pumpOnly.append(n)
            case "mmi1x2":
                let p = get("o1").pumpNJ * (number(params["split"]) ?? 0.5) * eta(number(params["il_dB"]) ?? 0)
                outs["o2"] = Signal(pumpNJ: p)
                outs["o3"] = Signal(pumpNJ: p)
                pumpOnly.append(n)
            case "ring_sfwm":
                let pump = get("o1").pumpNJ
                let om = dict(params["out_modes"])
                guard let s = number(om["signal"]).map(Int.init), let i = number(om["idler"]).map(Int.init) else {
                    throw PhotonicNetlistError.invalid("\(n) has no out_modes.signal/idler")
                }
                guard i == s + 1 else {
                    throw PhotonicNetlistError.unsupported("\(n): idler lane must directly follow the signal lane")
                }
                var p = numericParams(params, kind: .ringSource)
                p["pump_transmission"] = fibre > 0 ? pump / fibre : 0
                try place(.ringSource, modes: [s, i], params: p, label: n, sources: [n])
                outs["o2"] = Signal(pumpNJ: pump, modes: [s, i])
            case "bragg_filter":
                let x = get("o1")
                if !x.modes.isEmpty {
                    try place(.braggFilter, modes: x.modes, params: numericParams(params, kind: .braggFilter), label: n, sources: [n])
                }
                outs["o2"] = Signal(pumpNJ: x.pumpNJ * eta(number(params["pump_rejection_dB"]) ?? 0), modes: x.modes)
            case "amzi_demux":
                let bus = get("o2").modes
                guard bus.count == 2 else { throw PhotonicNetlistError.invalid("\(n): bus must carry [signal, idler]") }
                let demux = dict(params["demux"])
                guard (demux["signal"] as? String) == "o4", (demux["idler"] as? String) == "o3" else {
                    throw PhotonicNetlistError.unsupported("\(n): only demux {signal: o4, idler: o3} is modelled")
                }
                guard bus[1] == bus[0] + 1 else {
                    throw PhotonicNetlistError.unsupported("\(n): idler lane must directly follow the signal lane")
                }
                try place(.amziDemux, modes: bus, params: numericParams(params, kind: .amziDemux), label: n, sources: [n])
                outs["o4"] = Signal(modes: [bus[0]])
                outs["o3"] = Signal(modes: [bus[1]])
            case "directional_coupler":
                guard let a = get("o1").modes.first, let b = get("o2").modes.first else {
                    throw PhotonicNetlistError.invalid("\(n): both inputs must carry a photon mode")
                }
                guard b == a + 1 || a == b + 1 else {
                    throw PhotonicNetlistError.unsupported("\(n) couples non-adjacent lanes \(a), \(b)")
                }
                // The physical coupler is symmetric, so lane order does not matter for the simulation;
                // `port_swap` remembers that o1 feeds the lower lane, for netlist export.
                var p = numericParams(params, kind: .directionalCoupler)
                if a > b { p["port_swap"] = 1 }
                try place(.directionalCoupler, modes: [a, b], params: p, label: n, sources: [n])
                outs["o4"] = Signal(modes: [a])
                outs["o3"] = Signal(modes: [b])
            case "mzi":
                guard let a = get("o1").modes.first, let b = get("o2").modes.first else {
                    throw PhotonicNetlistError.invalid("\(n): both MZI inputs must carry a photon mode")
                }
                guard b == a + 1 else {
                    throw PhotonicNetlistError.unsupported("\(n): heaters must sit on the lower lane (got lanes \(a), \(b))")
                }
                let g = MZIGroup(prefix: n)
                let dc1 = instances[g.members[0]]!.params, ps = instances[g.members[1]]!.params
                let dc2 = instances[g.members[2]]!.params, ext = instances[g.members[3]]!.params
                var p = groupInternal[n] ?? [:]
                p["dc1_gap_um"] = number(dc1["gap_um"])
                p["dc1_length_um"] = number(dc1["coupling_length_um"])
                p["dc2_gap_um"] = number(dc2["gap_um"])
                p["dc2_length_um"] = number(dc2["coupling_length_um"])
                p["dc_il_dB"] = number(dc1["il_dB"])
                p["dc_arm_length_um"] = number(dc1["arm_length_um"])
                p["theta_rad"] = number(ps["phase_rad"])
                p["phi_rad"] = number(ext["phase_rad"])
                p["ps_il_dB"] = number(ps["il_dB"])
                p["ps_length_um"] = number(ps["length_um"])
                try place(.mzi, modes: [a, b], params: p.compactMapValues { $0 }, label: n, sources: g.members)
                outs["oa"] = Signal(modes: [a])
                outs["ob"] = Signal(modes: [b])
            case "phase_shifter":
                guard let a = get("o1").modes.first else {
                    throw PhotonicNetlistError.invalid("\(n): input carries no photon mode")
                }
                try place(.phaseShifter, modes: [a], params: numericParams(params, kind: .phaseShifter), label: n, sources: [n])
                outs["o2"] = Signal(modes: [a])
            case "snspd":
                guard let a = get("o1").modes.first else {
                    throw PhotonicNetlistError.invalid("\(n): input carries no photon mode")
                }
                try place(.snspd, modes: [a], params: numericParams(params, kind: .snspd), label: n, sources: [n])
            default:
                throw PhotonicNetlistError.unsupported("component '\(kind)' (\(n))")
            }
            for o in outgoing[n] ?? [] {
                let s = outs[o.fromPort] ?? Signal()
                for m in s.modes { pendingRoute[m, default: 0] += o.lengthUm }
                let pump = s.pumpNJ * pow(10, -(proc.propagationLossDBPerCm * o.lengthUm * 1e-4) / 10)
                signals[o.to, default: [:]][o.toPort] = Signal(pumpNJ: pump, modes: s.modes)
                indegree[o.to, default: 0] -= 1
                if indegree[o.to] == 0 { ready.append(o.to) }
            }
        }
        guard visited == nodeKinds.count else {
            throw PhotonicNetlistError.invalid("graph has a cycle or a dangling input")
        }
        // Routing after the last component on a lane (only when a lane has no detector).
        for (m, len) in pendingRoute.sorted(by: { $0.key < $1.key }) where len > 0 {
            let slot = (lastSlot[m] ?? -1) + 1
            layout.components.append(PhotonicComponent(kind: .waveguide, mode: m, slot: slot, span: 1,
                                                       params: ["length_um": len], label: "WG"))
            lastSlot[m] = slot
        }

        let globals = dict(net["globals"])
        let declaredModes = number(globals["n_modes"]).map(Int.init) ?? 0
        let modeCount = max(declaredModes, layout.maxMode + 1, 1)
        if !pumpOnly.isEmpty {
            notes.append("Pump network (\(pumpOnly.sorted().joined(separator: ", "))) folded into each ring's pump share.")
        }
        let mziCount = layout.components.filter { $0.kind == .mzi }.count
        if mziCount > 0 {
            notes.append("\(mziCount) coupler/heater quadruples grouped into MZI components.")
        }
        notes.append("Routing lengths between components became waveguide components.")
        return PhotonicNetlistImport(layout: layout, modeCount: modeCount, slotCount: max(layout.maxSlot + 1, 1), notes: notes)
    }

    private static func set(_ value: Double, at path: [String], in d: inout [String: Any]) -> Bool {
        guard let first = path.first else { return false }
        if path.count == 1 {
            guard d[first] != nil else { return false }
            d[first] = value
            return true
        }
        guard var child = d[first] as? [String: Any] else { return false }
        let ok = set(value, at: Array(path.dropFirst()), in: &child)
        d[first] = child
        return ok
    }

    /// Netlist component kinds that only carry the classical pump (no simulated mode).
    static let pumpOnlyComponents: Set<String> = ["edge_coupler", "mmi1x2"]

    private struct PortRef: Hashable {
        let instance: String
        let port: String
        var key: String { "\(instance).\(port)" }
    }

    /// Netlist ports a component uses on each of its lanes, given its instance names.
    private static func lanePorts(_ c: PhotonicComponent, _ names: [String]) -> (inputs: [Int: PortRef], outputs: [Int: PortRef]) {
        let a = c.mode, b = c.mode + 1
        var inputs: [Int: PortRef] = [:], outputs: [Int: PortRef] = [:]
        switch c.kind {
        case .ringSource:
            for m in c.modes { outputs[m] = PortRef(instance: names[0], port: "o2") }
        case .braggFilter:
            for m in c.modes {
                inputs[m] = PortRef(instance: names[0], port: "o1")
                outputs[m] = PortRef(instance: names[0], port: "o2")
            }
        case .amziDemux:
            inputs[a] = PortRef(instance: names[0], port: "o2")
            inputs[b] = PortRef(instance: names[0], port: "o2")
            outputs[a] = PortRef(instance: names[0], port: "o4")
            outputs[b] = PortRef(instance: names[0], port: "o3")
        case .directionalCoupler:
            let swap = c.value("port_swap") > 0.5
            inputs[swap ? b : a] = PortRef(instance: names[0], port: "o1")
            inputs[swap ? a : b] = PortRef(instance: names[0], port: "o2")
            outputs[swap ? b : a] = PortRef(instance: names[0], port: "o4")
            outputs[swap ? a : b] = PortRef(instance: names[0], port: "o3")
        case .mzi:
            inputs[a] = PortRef(instance: names[0], port: "o1")
            inputs[b] = PortRef(instance: names[0], port: "o2")
            outputs[a] = PortRef(instance: names[2], port: "o4")
            outputs[b] = PortRef(instance: names[3], port: "o2")
        case .phaseShifter:
            inputs[a] = PortRef(instance: names[0], port: "o1")
            outputs[a] = PortRef(instance: names[0], port: "o2")
        case .snspd:
            inputs[a] = PortRef(instance: names[0], port: "o1")
        case .waveguide:
            break
        }
        return (inputs, outputs)
    }

    private static func couplerParams(_ gap: Double, _ length: Double, il: Double, arm: Double, role: String, process: PhotonicProcess) -> [String: Any] {
        ["gap_um": gap, "coupling_length_um": length, "bend_dx_um": 200.0, "pitch_um": 200.0, "arm_length_um": arm,
         "il_dB": il, "theta_rad_nominal": process.dcTheta(gapUm: gap, lengthUm: length), "role": role]
    }

    /// Netlist instances (name -> component, params) for a component drawn in Studio.
    private static func newInstances(_ c: PhotonicComponent, names: [String], process p: PhotonicProcess) -> [(String, String, [String: Any])] {
        func v(_ k: String) -> Double { c.value(k) }
        switch c.kind {
        case .ringSource:
            return [(names[0], "ring_sfwm", [
                "radius_um": v("radius_um"), "gap_um": 0.5, "escape_efficiency": v("escape_efficiency"),
                "sfwm_r_per_nJ": v("sfwm_r_per_nJ"), "out_modes": ["signal": c.mode, "idler": c.mode + 1],
            ])]
        case .directionalCoupler:
            return [(names[0], "directional_coupler",
                     couplerParams(v("gap_um"), v("coupling_length_um"), il: v("il_dB"), arm: v("arm_length_um"), role: "studio", process: p))]
        case .mzi:
            let ps: (Double, String) -> [String: Any] = { phase, role in
                ["length_um": v("ps_length_um"), "il_dB": v("ps_il_dB"), "P_pi_mW": p.heaterPPiMW, "phase_rad": phase, "role": role]
            }
            return [
                (names[0], "directional_coupler", couplerParams(v("dc1_gap_um"), v("dc1_length_um"), il: v("dc_il_dB"), arm: v("dc_arm_length_um"), role: "mzi input", process: p)),
                (names[1], "phase_shifter", ps(v("theta_rad"), "internal (theta)")),
                (names[2], "directional_coupler", couplerParams(v("dc2_gap_um"), v("dc2_length_um"), il: v("dc_il_dB"), arm: v("dc_arm_length_um"), role: "mzi output", process: p)),
                (names[3], "phase_shifter", ps(v("phi_rad"), "external (phi)")),
            ]
        case .phaseShifter:
            return [(names[0], "phase_shifter", ["length_um": v("length_um"), "il_dB": v("il_dB"), "P_pi_mW": p.heaterPPiMW, "phase_rad": v("phase_rad"), "role": "studio"])]
        case .braggFilter:
            return [(names[0], "bragg_filter", ["length_um": v("length_um"), "period_um": 0.52, "corrugation_um": 0.3,
                                                "pump_rejection_dB": v("pump_rejection_dB"), "il_dB": v("il_dB")])]
        case .amziDemux:
            return [(names[0], "amzi_demux", [
                "dc": couplerParams(v("dc_gap_um"), v("dc_length_um"), il: 0.0005, arm: 554.91, role: "amzi 50:50", process: p),
                "delta_length_um": v("delta_length_um"), "arm_length_um": v("arm_length_um"), "il_dB": v("il_dB"),
                "fsr_GHz": 299_792.458 / (p.groupIndex * max(v("delta_length_um"), 1e-12)),
                "heater": ["phase_rad": v("heater_phase_rad"), "length_um": 400.0],
                "demux": ["signal": "o4", "idler": "o3"],
                "signal_GHz": v("signal_GHz"), "idler_GHz": v("idler_GHz"),
            ])]
        case .snspd:
            return [(names[0], "snspd", ["length_um": 700.0, "efficiency": v("efficiency"), "dark_count_rate_Hz": v("dark_count_rate_Hz"),
                                         "gate_window_ns": v("gate_window_ns"), "wire_width_um": 0.09, "film_nm": 5.0])]
        case .waveguide:
            return []
        }
    }

    /// Write the canvas back into the netlist it came from.
    ///
    /// - Parameters and process values are written into their instances.
    /// - Photon-lane connections are rebuilt from the canvas order: deleted components drop out and
    ///   their lanes are rewired, components drawn in Studio become new instances (with an estimated
    ///   placement flagged `studio_placement: auto`), and waveguide lengths become connection lengths.
    /// - The pump network and the layout waypoints of connections that still exist are kept.
    static func exportNetlist(_ layout: PhotonicLayout, into original: [String: Any]) throws -> (netlist: [String: Any], notes: [String]) {
        var net = original
        var notes: [String] = []
        var written = 0
        for (keyPath, path) in processTargets {
            if set(layout.process[keyPath: keyPath], at: path, in: &net) { written += 1 }
        }
        var instances = dict(net["instances"])
        let originalConnections = (net["connections"] as? [Any] ?? []).map { dict($0) }

        // 1. Instance names per component; delete imported instances whose component is gone.
        var used = Set(layout.components.flatMap(\.sourceInstances))
        let photonNames = instances.filter { !pumpOnlyComponents.contains(dict($0.value)["component"] as? String ?? "") }.map(\.key)
        let deleted = photonNames.filter { !used.contains($0) }.sorted()
        for name in deleted { instances.removeValue(forKey: name) }

        func uniqueName(_ base: String) -> String {
            let cleaned = String(base.map { $0.isLetter || $0.isNumber || $0 == "_" ? $0 : "_" })
            var name = cleaned.isEmpty ? "studio" : cleaned
            var i = 1
            while instances[name] != nil || used.contains(name) { name = "\(cleaned)_\(i)"; i += 1 }
            used.insert(name)
            return name
        }
        var names: [UUID: [String]] = [:]
        var added: [PhotonicComponent] = []
        for c in layout.components {
            if !c.sourceInstances.isEmpty { names[c.id] = c.sourceInstances; continue }
            switch c.kind {
            case .waveguide: names[c.id] = []
            case .mzi:
                let base = uniqueName(c.label)
                names[c.id] = ["dc1", "ps_int", "dc2", "ps_ext"].map { uniqueName("\(base)_\($0)") }
                added.append(c)
            default:
                names[c.id] = [uniqueName(c.label)]
                added.append(c)
            }
        }

        // 2. Estimated placement for new instances, from the ports of imported neighbours.
        func portXY(_ ref: PortRef) -> (Double, Double)? {
            guard let xy = dict(instances[ref.instance])["ports"].flatMap({ dict($0)[ref.port] as? [Any] }), xy.count >= 2,
                  let x = number(xy[0]), let y = number(xy[1]) else { return nil }
            return (x, y)
        }
        var laneY: [Int: Double] = [:]
        var laneX: [Int: [(slot: Int, x: Double)]] = [:]
        for c in layout.components where !c.sourceInstances.isEmpty {
            let ports = lanePorts(c, c.sourceInstances)
            for (lane, ref) in ports.outputs.merging(ports.inputs, uniquingKeysWith: { o, _ in o }) {
                guard let (x, y) = portXY(ref) else { continue }
                // Ring and Bragg ports sit on the shared bus, not on one lane.
                if c.kind != .ringSource && c.kind != .braggFilter {
                    laneY[lane] = laneY[lane] ?? y
                }
                laneX[lane, default: []].append((c.slot, x))
            }
        }
        let pitch = value(dict(net["floorplan"]), ["mode_pitch_u"]) ?? 0.4
        func y(_ lane: Int) -> Double { laneY[lane] ?? Double(lane) * pitch }
        func xCenter(_ c: PhotonicComponent) -> Double {
            let xs = c.modes.flatMap { laneX[$0] ?? [] }
            let before = xs.filter { $0.slot < c.slot }.map(\.x).max()
            let after = xs.filter { $0.slot > c.slot }.map(\.x).min()
            switch (before, after) {
            case let (b?, a?): return (b + a) / 2
            case let (b?, nil): return b + 0.6
            case let (nil, a?): return a - 0.6
            default: return Double(c.slot) * 1.2
            }
        }
        for c in added {
            let n = names[c.id]!
            let xc = xCenter(c)
            let lanes = Array(c.modes)
            let yBus = lanes.map(y).reduce(0, +) / Double(max(lanes.count, 1))
            for (index, (name, component, params)) in newInstances(c, names: n, process: layout.process).enumerated() {
                var ports: [String: [Double]] = [:]
                let shift = c.kind == .mzi ? Double(index) * 0.2 - 0.3 : 0
                let x0 = xc + shift - 0.1, x1 = xc + shift + 0.1
                switch component {
                case "directional_coupler":
                    ports = ["o1": [x0, y(c.mode)], "o2": [x0, y(c.mode + 1)], "o4": [x1, y(c.mode)], "o3": [x1, y(c.mode + 1)]]
                case "phase_shifter":
                    let lane = c.kind == .mzi ? c.mode + 1 : c.mode
                    ports = ["o1": [x0, y(lane)], "o2": [x1, y(lane)]]
                case "ring_sfwm":
                    ports = ["o1": [x0, yBus], "o2": [x1, yBus]]
                case "bragg_filter":
                    ports = ["o1": [x0, yBus], "o2": [x1, yBus]]
                case "amzi_demux":
                    ports = ["o1": [x0, y(c.mode)], "o2": [x0, y(c.mode + 1)], "o4": [x1, y(c.mode)], "o3": [x1, y(c.mode + 1)]]
                case "snspd":
                    ports = ["o1": [x0, y(c.mode)]]
                default:
                    break
                }
                var p = params
                if component == "ring_sfwm" { p["center_u"] = [xc, yBus] }
                instances[name] = ["component": component, "params": p, "ports": ports, "studio_placement": "auto"]
            }
        }

        // 3. Parameters (imported and new instances alike).
        for c in layout.components {
            let n = names[c.id] ?? []
            guard !n.isEmpty else { continue }
            for spec in c.kind.parameterSpecs {
                guard let v = c.params[spec.key] else { continue }
                for target in spec.netlist where target.instance < n.count {
                    guard var inst = instances[n[target.instance]] as? [String: Any], var params = inst["params"] as? [String: Any] else { continue }
                    if set(v, at: target.path, in: &params) { written += 1 }
                    inst["params"] = params
                    instances[n[target.instance]] = inst
                }
            }
            if c.kind == .ringSource, var inst = instances[n[0]] as? [String: Any], var params = inst["params"] as? [String: Any] {
                params["out_modes"] = ["signal": c.mode, "idler": c.mode + 1]
                inst["params"] = params
                instances[n[0]] = inst
            }
        }
        net["instances"] = instances

        // 4. Connections.
        struct Link { let from: PortRef; let to: PortRef; var length: Double }
        var links: [String: Link] = [:]
        var linkOrder: [String] = []
        func addLink(_ from: PortRef, _ to: PortRef, _ length: Double) {
            let key = "\(from.key)->\(to.key)"
            if var existing = links[key] {
                if abs(existing.length - length) > 1e-9 {
                    notes.append("Bus \(key) had different lane lengths; wrote the longer one.")
                    existing.length = max(existing.length, length)
                    links[key] = existing
                }
                return
            }
            links[key] = Link(from: from, to: to, length: length)
            linkOrder.append(key)
        }
        func ref(_ s: String) -> PortRef? {
            let parts = s.split(separator: ".", maxSplits: 1).map(String.init)
            return parts.count == 2 ? PortRef(instance: parts[0], port: parts[1]) : nil
        }
        func kind(_ instance: String) -> String { dict(instances[instance])["component"] as? String ?? "" }

        // 4a. Pump network and ring pump feeds stay as they are.
        for c in originalConnections {
            guard let f = (c["from"] as? String).flatMap(ref), let t = (c["to"] as? String).flatMap(ref),
                  instances[f.instance] != nil, instances[t.instance] != nil else { continue }
            if pumpOnlyComponents.contains(kind(f.instance)) && (pumpOnlyComponents.contains(kind(t.instance)) || (kind(t.instance) == "ring_sfwm" && t.port == "o1")) {
                addLink(f, t, number(c["length_um"]) ?? 0)
            }
        }
        // 4b. Inside each MZI.
        for c in layout.components where c.kind == .mzi {
            let n = names[c.id]!
            let originalLength = { (f: PortRef, t: PortRef) -> Double? in
                originalConnections.first { ($0["from"] as? String) == f.key && ($0["to"] as? String) == t.key }.flatMap { number($0["length_um"]) }
            }
            let armB1 = (PortRef(instance: n[0], port: "o3"), PortRef(instance: n[1], port: "o1"))
            let armB2 = (PortRef(instance: n[1], port: "o2"), PortRef(instance: n[2], port: "o2"))
            let b1 = originalLength(armB1.0, armB1.1), b2 = originalLength(armB2.0, armB2.1)
            let armB = c.value("arm_b_um")
            let split = (b1 != nil && b2 != nil && (b1! + b2!) > 0) ? b1! / (b1! + b2!) : 0.5
            let keepB = b1 != nil && b2 != nil && abs(b1! + b2! - armB) < 1e-9
            addLink(PortRef(instance: n[0], port: "o4"), PortRef(instance: n[2], port: "o1"), c.value("arm_a_um"))
            addLink(armB1.0, armB1.1, keepB ? b1! : armB * split)
            addLink(armB2.0, armB2.1, keepB ? b2! : armB * (1 - split))
            addLink(PortRef(instance: n[2], port: "o3"), PortRef(instance: n[3], port: "o1"), c.value("ext_b_um"))
        }
        // 4c. Photon lanes, from the canvas order.
        var dangling: [String] = []
        var trailing: [Int] = []
        var extraLoss = 0
        let lanes = Set(layout.components.flatMap(\.modes)).sorted()
        for lane in lanes {
            var from: PortRef?
            var length = 0.0
            for c in layout.components.filter({ $0.modes.contains(lane) }).sorted(by: { $0.slot < $1.slot }) {
                if c.kind == .waveguide {
                    length += c.value("length_um")
                    if c.value("extra_il_dB") > 0 { extraLoss += 1 }
                    continue
                }
                let ports = lanePorts(c, names[c.id] ?? [])
                if let to = ports.inputs[lane] {
                    if let from {
                        addLink(from, to, length)
                    } else {
                        dangling.append("\(c.label) (lane \(lane))")
                    }
                }
                from = ports.outputs[lane]
                length = 0
            }
            if from != nil && length > 0 { trailing.append(lane) }
        }

        // Keep the original connection objects (waypoints, order) where they still exist.
        var originalIndex: [String: Int] = [:]
        for (i, c) in originalConnections.enumerated() {
            if let f = c["from"] as? String, let t = c["to"] as? String { originalIndex["\(f)->\(t)"] = i }
        }
        var rewired = 0, lengthEdits = 0
        let ordered = linkOrder.sorted { (originalIndex[$0] ?? Int.max, linkOrder.firstIndex(of: $0)!) < (originalIndex[$1] ?? Int.max, linkOrder.firstIndex(of: $1)!) }
        var connections: [Any] = []
        for key in ordered {
            let link = links[key]!
            if let i = originalIndex[key] {
                var c = originalConnections[i]
                if abs((number(c["length_um"]) ?? 0) - link.length) > 1e-9 {
                    c["length_um"] = link.length
                    lengthEdits += 1
                }
                connections.append(c)
            } else {
                rewired += 1
                var waypoints: [[Double]] = []
                if let a = portXY(link.from), let b = portXY(link.to) { waypoints = [[a.0, a.1], [b.0, b.1]] }
                connections.append(["from": link.from.key, "to": link.to.key, "length_um": link.length, "waypoints_u": waypoints])
            }
        }
        let removedConnections = originalConnections.filter {
            guard let f = $0["from"] as? String, let t = $0["to"] as? String else { return true }
            return links["\(f)->\(t)"] == nil
        }.count
        net["connections"] = connections

        // 5. Electrical pads of deleted heaters, and the detector -> lane map.
        let deletedSet = Set(deleted)
        if var electrical = net["electrical"] as? [String: Any], let pads = electrical["pads"] as? [Any] {
            let kept = pads.filter { pad in
                let netName = dict(pad)["net"] as? String ?? ""
                return !deletedSet.contains(String(netName.split(separator: ".").first ?? ""))
            }
            let removed = pads.count - kept.count
            if removed > 0 {
                let removedHeaters = Set(pads.compactMap { pad -> String? in
                    let instance = String((dict(pad)["net"] as? String ?? "").split(separator: ".").first ?? "")
                    return deletedSet.contains(instance) ? instance : nil
                }).count
                electrical["pads"] = kept
                if let n = number(electrical["n_heater_pads"]) { electrical["n_heater_pads"] = Int(n) - removed }
                if let n = number(electrical["n_heaters"]) { electrical["n_heaters"] = Int(n) - removedHeaters }
                notes.append("Removed \(removed) electrical pad(s) of deleted heaters.")
            }
            let originalInstances = dict(original["instances"])
            let deletedDetectors = deleted.filter { dict(originalInstances[$0])["component"] as? String == "snspd" }.count
            if deletedDetectors > 0, let n = number(electrical["n_snspd_pads"]) {
                electrical["n_snspd_pads"] = Int(n) - 2 * deletedDetectors
            }
            net["electrical"] = electrical
        }
        if net["outputs"] is [String: Any] {
            var outputs: [String: Any] = [:]
            for c in layout.components where c.kind == .snspd {
                if let name = names[c.id]?.first { outputs[name] = c.mode }
            }
            net["outputs"] = outputs
        }
        let addedHeaters = added.filter { [.phaseShifter, .mzi, .ringSource, .amziDemux].contains($0.kind) }.count
        if addedHeaters > 0 {
            notes.append("\(addedHeaters) new component(s) with heaters have no electrical pads yet; route them in the layout.")
        }

        notes.append("Wrote \(written) parameter values.")
        if !added.isEmpty {
            notes.append("Added \(added.count) component(s) drawn in Studio as new instances with an estimated placement (studio_placement: auto); floorplan them before generating GDS.")
        }
        if !deleted.isEmpty {
            notes.append("Removed \(deleted.count) instance(s) deleted in Studio: \(deleted.joined(separator: ", ")).")
        }
        if rewired > 0 || removedConnections > 0 {
            notes.append("Connections: \(rewired) new, \(removedConnections) removed, \(lengthEdits) length(s) updated.")
        } else if lengthEdits > 0 {
            notes.append("Updated \(lengthEdits) connection length(s).")
        }
        if added.contains(where: { $0.kind == .ringSource }) {
            notes.append("New rings have no pump feed in the netlist; connect them to the pump network in the layout.")
        }
        if layout.components.contains(where: { $0.kind == .ringSource }) {
            notes.append("Ring pump share comes from the pump network and is not written.")
        }
        if extraLoss > 0 {
            notes.append("\(extraLoss) waveguide(s) have extra loss, which a netlist connection cannot hold; it was not written.")
        }
        if !dangling.isEmpty {
            notes.append("Inputs without a source: \(dangling.joined(separator: ", ")).")
        }
        if !trailing.isEmpty {
            notes.append("Routing after the last component on lane(s) \(trailing.map(String.init).joined(separator: ", ")) has no endpoint and was dropped.")
        }
        return (net, notes)
    }
}

// MARK: - IR import (schema_version 1 gate list -> canvas gates)

enum PhotonicIRImport {
    struct Result {
        let nodes: [CircuitNode]
        let modeCount: Int
        let slotCount: Int
    }

    static func isIRCircuit(_ payload: [String: Any]) -> Bool {
        payload["gates"] is [Any] && payload["nodes"] == nil
    }

    /// Place each IR gate in the earliest free column. A beam splitter blocks every lane between
    /// its two modes so Studio's same-column pairing reconnects the right two nodes.
    static func nodes(from payload: [String: Any]) throws -> Result {
        guard let gates = payload["gates"] as? [Any] else {
            throw PhotonicNetlistError.invalid("missing 'gates'")
        }
        func num(_ d: [String: Any], _ k: String) -> Double? {
            switch d[k] {
            case let v as Double: return v
            case let v as Int: return Double(v)
            case let v as NSNumber: return v.doubleValue
            default: return nil
            }
        }
        func mode(_ d: [String: Any], _ k: String) throws -> Int {
            guard let v = num(d, k), v >= 0 else { throw PhotonicNetlistError.invalid("gate without '\(k)'") }
            return Int(v)
        }
        var nodes: [CircuitNode] = []
        var last: [Int: Int] = [:]
        var modeCount = Int(num(payload, "modes") ?? 1)
        func slotFor(_ lanes: ClosedRange<Int>) -> Int {
            (lanes.map { last[$0] ?? -1 }.max() ?? -1) + 1
        }
        for (index, raw) in gates.enumerated() {
            guard let g = raw as? [String: Any], let type = g["type"] as? String else {
                throw PhotonicNetlistError.invalid("gate \(index) has no 'type'")
            }
            switch type {
            case "beam_splitter":
                let a = try mode(g, "mode_a"), b = try mode(g, "mode_b")
                guard a != b else { throw PhotonicNetlistError.invalid("gate \(index): beam splitter on one mode") }
                // Studio emits mode_a = min, mode_b = max; BS(theta) on (b, a) equals BS(-theta) on (a, b).
                let theta = (num(g, "theta") ?? 0) * (a < b ? 1 : -1)
                let lanes = min(a, b)...max(a, b)
                let slot = slotFor(lanes)
                nodes.append(CircuitNode(kind: .beamSplitter, mode: min(a, b), slot: slot, paramA: theta))
                nodes.append(CircuitNode(kind: .beamSplitter, mode: max(a, b), slot: slot, paramA: theta))
                for m in lanes { last[m] = slot }
                modeCount = max(modeCount, max(a, b) + 1)
                continue
            default:
                break
            }
            let m = try mode(g, "mode")
            let node: CircuitNode
            switch type {
            case "squeeze":
                if let phi = num(g, "phi"), abs(phi) > 1e-15 {
                    throw PhotonicNetlistError.unsupported("gate \(index): squeeze with phi")
                }
                node = CircuitNode(kind: .squeeze, mode: m, slot: 0, paramA: num(g, "r") ?? 0)
            case "phase":
                node = CircuitNode(kind: .phase, mode: m, slot: 0, paramA: num(g, "theta") ?? 0)
            case "displace":
                node = CircuitNode(kind: .displace, mode: m, slot: 0, paramA: num(g, "q") ?? 0, paramB: num(g, "p") ?? 0)
            case "loss":
                node = CircuitNode(kind: .loss, mode: m, slot: 0, paramA: num(g, "eta") ?? 1)
            case "thermal_loss":
                node = CircuitNode(kind: .thermalLoss, mode: m, slot: 0, paramA: num(g, "eta") ?? 1, paramB: num(g, "n_th") ?? 0)
            case "measure_homodyne":
                node = CircuitNode(kind: .measureHomodyne, mode: m, slot: 0, paramA: num(g, "theta") ?? 0)
            case "measure_heterodyne":
                node = CircuitNode(kind: .measureHeterodyne, mode: m, slot: 0)
            case "inject_fock":
                node = CircuitNode(kind: .injectFock, mode: m, slot: 0, paramA: num(g, "n") ?? 1)
            case "inject_cat":
                node = CircuitNode(kind: .injectCat, mode: m, slot: 0, paramA: num(g, "alpha") ?? 1)
            case "inject_gkp":
                node = CircuitNode(kind: .injectGkp, mode: m, slot: 0, paramA: num(g, "delta") ?? 0.3)
            default:
                throw PhotonicNetlistError.unsupported("gate \(index): type '\(type)'")
            }
            let slot = slotFor(m...m)
            var placed = node
            placed.slot = slot
            nodes.append(placed)
            last[m] = slot
            modeCount = max(modeCount, m + 1)
        }
        let slotCount = (nodes.map(\.slot).max() ?? -1) + 1
        return Result(nodes: nodes, modeCount: max(modeCount, 1), slotCount: max(slotCount, 1))
    }
}

// MARK: - Threshold-detector click statistics

struct PhotonicClickStatistics: Hashable {
    struct Pattern: Hashable, Identifiable {
        let clicks: [Bool]
        let probability: Double
        var id: String { clicks.map { $0 ? "1" : "0" }.joined() }
        var bits: String { id }
    }

    let detectorLabels: [String]
    let modes: [Int]
    /// P(k clicks), k = 0 ... n.
    let clickCountDistribution: [Double]
    let topPatterns: [Pattern]
    let totalProbability: Double

    var noClickProbability: Double { clickCountDistribution.first ?? 0 }
    var meanClicks: Double {
        clickCountDistribution.enumerated().reduce(0) { $0 + Double($1.offset) * $1.element }
    }
}

enum PhotonicClicks {
    static let maxDetectors = 16

    /// Click statistics of threshold detectors on a Gaussian state (hbar = 1, vacuum covariance I/2,
    /// xp-interleaved ordering). P(no click on set A) = prod_{k in A}(1 - p_dark,k)
    /// * exp(-1/2 mu_A^T Q_A^-1 mu_A) / sqrt(det Q_A), Q_A = sigma_A + I/2; patterns by inclusion-exclusion.
    static func compute(covariance: [[Double]], mean: [Double]?, detectors: [PhotonicDetector], top: Int = 8) -> PhotonicClickStatistics? {
        let n = detectors.count
        guard n > 0, n <= maxDetectors else { return nil }
        let dim = covariance.count
        guard dim % 2 == 0, covariance.allSatisfy({ $0.count == dim }) else { return nil }
        guard detectors.allSatisfy({ 2 * $0.mode + 1 < dim }) else { return nil }
        let mu = mean ?? Array(repeating: 0, count: dim)
        guard mu.count == dim else { return nil }

        let full = 1 << n
        var noClick = [Double](repeating: 0, count: full)
        noClick[0] = 1
        for mask in 1..<full {
            var idx: [Int] = []
            var darkFactor = 1.0
            for k in 0..<n where mask & (1 << k) != 0 {
                idx.append(2 * detectors[k].mode)
                idx.append(2 * detectors[k].mode + 1)
                darkFactor *= 1 - detectors[k].darkClickProbability
            }
            let m = idx.count
            var q = [Double](repeating: 0, count: m * m)
            for i in 0..<m {
                for j in 0..<m { q[i * m + j] = covariance[idx[i]][idx[j]] + (i == j ? 0.5 : 0) }
            }
            let v = idx.map { mu[$0] }
            guard let (logDet, solved) = choleskySolve(q, m, v) else { return nil }
            let quad = zip(v, solved).reduce(0) { $0 + $1.0 * $1.1 }
            noClick[mask] = darkFactor * exp(-0.5 * quad - 0.5 * logDet)
        }
        // P(clicks exactly on C) = sum_{T subset C} (-1)^|T| noClick[(D \ C) | T]: superset Moebius on noClick.
        var f = noClick
        for k in 0..<n {
            let bit = 1 << k
            for mask in 0..<full where mask & bit == 0 {
                f[mask] -= f[mask | bit]
            }
        }
        // f[S] is now P(no click exactly on S, clicks everywhere else).
        var distribution = [Double](repeating: 0, count: n + 1)
        var patterns: [PhotonicClickStatistics.Pattern] = []
        patterns.reserveCapacity(full)
        var total = 0.0
        for s in 0..<full {
            let p = max(f[s], 0)
            let clicks = (0..<n).map { s & (1 << $0) == 0 }
            distribution[clicks.filter { $0 }.count] += p
            total += f[s]
            patterns.append(.init(clicks: clicks, probability: p))
        }
        patterns.sort { $0.probability > $1.probability }
        return PhotonicClickStatistics(
            detectorLabels: detectors.map(\.label),
            modes: detectors.map(\.mode),
            clickCountDistribution: distribution,
            topPatterns: Array(patterns.prefix(top)),
            totalProbability: total
        )
    }

    /// Cholesky of a symmetric positive-definite m x m matrix: returns log det and A^-1 b.
    static func choleskySolve(_ a: [Double], _ m: Int, _ b: [Double]) -> (Double, [Double])? {
        var l = [Double](repeating: 0, count: m * m)
        var logDet = 0.0
        for i in 0..<m {
            for j in 0...i {
                var s = a[i * m + j]
                for k in 0..<j { s -= l[i * m + k] * l[j * m + k] }
                if i == j {
                    guard s > 0 else { return nil }
                    l[i * m + i] = s.squareRoot()
                    logDet += 2 * log(l[i * m + i])
                } else {
                    l[i * m + j] = s / l[j * m + j]
                }
            }
        }
        var y = [Double](repeating: 0, count: m)
        for i in 0..<m {
            var s = b[i]
            for k in 0..<i { s -= l[i * m + k] * y[k] }
            y[i] = s / l[i * m + i]
        }
        var x = [Double](repeating: 0, count: m)
        for i in stride(from: m - 1, through: 0, by: -1) {
            var s = y[i]
            for k in (i + 1)..<m where i + 1 < m { s -= l[k * m + i] * x[k] }
            x[i] = s / l[i * m + i]
        }
        return (logDet, x)
    }
}
