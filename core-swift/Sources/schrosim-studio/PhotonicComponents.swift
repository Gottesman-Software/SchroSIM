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
                // The physical coupler is symmetric, so lane order does not matter.
                try place(.directionalCoupler, modes: [a, b], params: numericParams(params, kind: .directionalCoupler), label: n, sources: [n])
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

    /// Write the layout's parameters back into the netlist it came from. Geometry and topology are
    /// untouched; components drawn in Studio and derived values (routing, pump share) are reported.
    static func exportNetlist(_ layout: PhotonicLayout, into original: [String: Any]) -> (netlist: [String: Any], notes: [String]) {
        var net = original
        var notes: [String] = []
        var written = 0
        for (keyPath, path) in processTargets {
            if set(layout.process[keyPath: keyPath], at: path, in: &net) { written += 1 }
        }
        var instances = dict(net["instances"])
        var skippedNew = 0
        var derivedEdits = Set<String>()
        for c in layout.components {
            if c.sourceInstances.isEmpty {
                if c.kind != .waveguide { skippedNew += 1 }
                continue
            }
            for spec in c.kind.parameterSpecs {
                guard let v = c.params[spec.key] else { continue }
                if spec.netlist.isEmpty {
                    derivedEdits.insert("\(c.kind.displayName) \(spec.label)")
                    continue
                }
                for target in spec.netlist where target.instance < c.sourceInstances.count {
                    let name = c.sourceInstances[target.instance]
                    guard var inst = instances[name] as? [String: Any], var params = inst["params"] as? [String: Any] else { continue }
                    if set(v, at: target.path, in: &params) { written += 1 }
                    inst["params"] = params
                    instances[name] = inst
                }
            }
        }
        net["instances"] = instances
        notes.append("Wrote \(written) parameter values.")
        if skippedNew > 0 {
            notes.append("\(skippedNew) component(s) drawn in Studio have no layout geometry and were not added to the netlist.")
        }
        if !derivedEdits.isEmpty {
            notes.append("Derived values are recomputed from the layout, not written: \(derivedEdits.sorted().joined(separator: ", ")).")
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
