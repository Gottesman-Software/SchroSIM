import Foundation

enum EnvironmentBadge: String, CaseIterable, Identifiable {
    case dev
    case stage
    case prod

    var id: String { rawValue }
}

enum UserRoleBadge: String, CaseIterable, Identifiable {
    case viewer
    case editor
    case approver
    case admin

    var id: String { rawValue }
}

enum AppTheme: String, CaseIterable, Identifiable {
    case white = "White"
    case black = "Black"

    var id: String { rawValue }
}

enum BackendSelection: String, CaseIterable, Identifiable {
    case gaussian
    case fock
    case hybrid

    var id: String { rawValue }

    var title: String {
        switch self {
        case .gaussian:
            return "Gaussian"
        case .fock:
            return "Fock"
        case .hybrid:
            return "Hybrid"
        }
    }
}

enum RuntimeEngineSelection: String, CaseIterable, Identifiable {
    case swift
    case rust

    var id: String { rawValue }

    var title: String {
        switch self {
        case .swift:
            return "Swift"
        case .rust:
            return "Rust"
        }
    }
}

enum RightInspectorTab: String, CaseIterable, Identifiable {
    case selectionInspector = "SelectionInspector"
    case circuitConfigInspector = "CircuitConfigInspector"
    case statusInspector = "StatusInspector"
    case quantumStateInspector = "QuantumStateInspector"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .selectionInspector:
            return "Selection Panel"
        case .circuitConfigInspector:
            return "Circuit Config"
        case .statusInspector:
            return "Status"
        case .quantumStateInspector:
            return "State"
        }
    }
}

enum BottomTab: String, CaseIterable, Identifiable {
    case validationConsole = "ValidationConsole"
    case runOutputPanel = "RunOutputPanel"
    case auditTrailPanel = "AuditTrailPanel"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .validationConsole:
            return "Validation Console"
        case .runOutputPanel:
            return "Run Output"
        case .auditTrailPanel:
            return "Audit Trail"
        }
    }
}

enum RuntimePhase: String, CaseIterable, Identifiable {
    case standby
    case compiling
    case running
    case finished

    var id: String { rawValue }

    var title: String {
        switch self {
        case .standby:
            return "Standby"
        case .compiling:
            return "Compiling"
        case .running:
            return "Running"
        case .finished:
            return "Finished"
        }
    }
}

enum RuntimeParityStatus: String {
    case match
    case drift
    case unmatched

    var title: String {
        switch self {
        case .match:
            return "MATCH"
        case .drift:
            return "DRIFT"
        case .unmatched:
            return "UNMATCHED"
        }
    }
}

struct RuntimeParitySummary: Hashable {
    let status: RuntimeParityStatus
    let selectedRuntime: RuntimeEngineSelection
    let referenceRuntime: RuntimeEngineSelection
    let selectedBackendVersion: String
    let referenceBackendVersion: String
    let meanPhotonDelta: Double?
    let stateDeltaMax: Double?
    let measurementDelta: Int?
    let detail: String
}

enum StateHealthStatus: String {
    case healthy
    case review
    case invalid
    case unavailable

    var title: String {
        switch self {
        case .healthy:
            return "HEALTHY"
        case .review:
            return "REVIEW"
        case .invalid:
            return "INVALID"
        case .unavailable:
            return "UNAVAILABLE"
        }
    }
}

enum StateValidityStatus: String {
    case valid
    case partial
    case invalid
    case unavailable

    var title: String {
        switch self {
        case .valid:
            return "VALID"
        case .partial:
            return "PARTIAL"
        case .invalid:
            return "INVALID"
        case .unavailable:
            return "UNAVAILABLE"
        }
    }
}

enum StateConfidenceStatus: String {
    case match
    case drift
    case unmatched
    case unavailable

    var title: String {
        switch self {
        case .match:
            return "MATCH"
        case .drift:
            return "DRIFT"
        case .unmatched:
            return "UNMATCHED"
        case .unavailable:
            return "UNAVAILABLE"
        }
    }
}

enum StateRobustnessStatus: String {
    case robust
    case sensitive
    case fragile
    case unavailable

    var title: String {
        switch self {
        case .robust:
            return "ROBUST"
        case .sensitive:
            return "SENSITIVE"
        case .fragile:
            return "FRAGILE"
        case .unavailable:
            return "UNAVAILABLE"
        }
    }
}

struct ThresholdCheckResult: Hashable, Identifiable {
    let key: String
    let title: String
    let passed: Bool
    let value: Double?
    let threshold: Double?
    let comparator: String
    let note: String?

    var id: String { key }
}

struct KPIPolicyThresholds: Hashable, Decodable {
    let minSuccessRate: Double
    let maxMeanPhotonP95Delta: Double
    let maxStateP95Delta: Double
    let maxMeasurementMismatchRate: Double
    let minMeanPhotonNumber: Double?
    let maxMeanPhotonNumber: Double?
    let minSqueezingDB: Double?
    let minGaussianPurity: Double?
    let maxFockNormalizationError: Double?
    let maxLogicalErrorRate: Double?
    let minSuppressionFactor: Double?
    let minBreakEvenGain: Double?

    enum CodingKeys: String, CodingKey {
        case minSuccessRate = "min_success_rate"
        case maxMeanPhotonP95Delta = "max_mean_photon_p95_delta"
        case maxStateP95Delta = "max_state_p95_delta"
        case maxMeasurementMismatchRate = "max_measurement_mismatch_rate"
        case minMeanPhotonNumber = "min_mean_photon_number"
        case maxMeanPhotonNumber = "max_mean_photon_number"
        case minSqueezingDB = "min_squeezing_db"
        case minGaussianPurity = "min_gaussian_purity"
        case maxFockNormalizationError = "max_fock_normalization_error"
        case maxLogicalErrorRate = "max_logical_error_rate"
        case minSuppressionFactor = "min_suppression_factor"
        case minBreakEvenGain = "min_break_even_gain"
    }
}

struct KPIPolicyDefinition: Hashable, Decodable, Identifiable {
    let id: String
    let name: String
    let version: Int
    let targetRepresentation: String
    let summary: String
    let references: [String]
    let thresholds: KPIPolicyThresholds

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case version
        case targetRepresentation = "target_representation"
        case summary
        case references
        case thresholds
    }
}

enum KPIPolicyStatus: String {
    case pass
    case fail
    case unavailable

    var title: String {
        switch self {
        case .pass:
            return "PASS"
        case .fail:
            return "FAIL"
        case .unavailable:
            return "UNAVAILABLE"
        }
    }
}

struct KPIPolicyEvaluationSummary: Hashable {
    let policyID: String
    let policyName: String
    let policyVersion: Int
    let status: KPIPolicyStatus
    let checks: [ThresholdCheckResult]
    let recommendation: String
    let detail: String
}

struct StateRobustnessSummary: Hashable {
    let status: StateRobustnessStatus
    let score: Double?
    let sampleCount: Int
    let successRate: Double?
    let meanPhotonP95Delta: Double?
    let stateP95Delta: Double?
    let measurementMismatchRate: Double?
    let checks: [ThresholdCheckResult]
    let detail: String
}

struct StateHealthSummary: Hashable {
    let status: StateHealthStatus
    let validity: StateValidityStatus
    let confidence: StateConfidenceStatus
    let robustness: StateRobustnessSummary
    let kpi: KPIPolicyEvaluationSummary
    let checksCompleted: Int
    let issueCount: Int
    let errors: [String]
    let warnings: [String]
    let recommendation: String
    let successRationale: String?
    let detail: String
}

enum BosonicSignoffStatus: String {
    case pass
    case incomplete
    case unavailable

    var title: String {
        switch self {
        case .pass:
            return "PASS"
        case .incomplete:
            return "INCOMPLETE"
        case .unavailable:
            return "UNAVAILABLE"
        }
    }
}

struct BosonicSignoffCheck: Hashable, Identifiable {
    let key: String
    let title: String
    let passed: Bool
    let observed: String
    let expected: String
    let detail: String

    var id: String { key }
}

struct BosonicSignoffSummary: Hashable {
    let status: BosonicSignoffStatus
    let requiredChecks: Int
    let passedChecks: Int
    let checks: [BosonicSignoffCheck]
    let recommendation: String
    let detail: String
}

struct MonteCarloNoiseModel: Hashable, Codable {
    var sampleCount: Int
    var lossEtaSigma: Double
    var thermalNoiseSigma: Double
    var phaseSigmaRad: Double
    var displacementSigma: Double

    static let standard = MonteCarloNoiseModel(
        sampleCount: 24,
        lossEtaSigma: 0.015,
        thermalNoiseSigma: 0.06,
        phaseSigmaRad: 0.025,
        displacementSigma: 0.03
    )
}

struct DetectorCalibrationModel: Hashable, Codable {
    var homodyneSigma: Double
    var heterodyneSigma: Double
    var darkCountRate: Double

    static let standard = DetectorCalibrationModel(
        homodyneSigma: 0.010,
        heterodyneSigma: 0.015,
        darkCountRate: 0.0005
    )

    enum CodingKeys: String, CodingKey {
        case homodyneSigma = "homodyne_sigma"
        case heterodyneSigma = "heterodyne_sigma"
        case darkCountRate = "dark_count_rate"
    }
}

struct DriftCalibrationModel: Hashable, Codable {
    var lossEtaPerSample: Double
    var thermalPerSample: Double
    var phaseRadPerSample: Double
    var displacementPerSample: Double

    static let none = DriftCalibrationModel(
        lossEtaPerSample: 0.0,
        thermalPerSample: 0.0,
        phaseRadPerSample: 0.0,
        displacementPerSample: 0.0
    )

    enum CodingKeys: String, CodingKey {
        case lossEtaPerSample = "loss_eta_per_sample"
        case thermalPerSample = "thermal_per_sample"
        case phaseRadPerSample = "phase_rad_per_sample"
        case displacementPerSample = "displacement_per_sample"
    }
}

struct CalibratedNoiseCorrelationTensors: Hashable, Codable {
    var lossEta: [[Double]]?
    var thermal: [[Double]]?
    var phaseRad: [[Double]]?
    var displacement: [[Double]]?

    enum CodingKeys: String, CodingKey {
        case lossEta = "loss_eta"
        case thermal
        case phaseRad = "phase_rad"
        case displacement
    }
}

struct CalibratedNoiseTensorProfile: Hashable, Codable {
    var schemaVersion: Int
    var deviceID: String
    var deviceName: String
    var calibratedAt: String?
    var modeCount: Int?
    var correlations: CalibratedNoiseCorrelationTensors
    var detectorModel: DetectorCalibrationModel
    var driftModel: DriftCalibrationModel
    var notes: String?

    enum CodingKeys: String, CodingKey {
        case schemaVersion = "schema_version"
        case deviceID = "device_id"
        case deviceName = "device_name"
        case calibratedAt = "calibrated_at"
        case modeCount = "mode_count"
        case correlations
        case detectorModel = "detector_model"
        case driftModel = "drift_model"
        case notes
    }

    init(
        schemaVersion: Int,
        deviceID: String,
        deviceName: String,
        calibratedAt: String?,
        modeCount: Int?,
        correlations: CalibratedNoiseCorrelationTensors,
        detectorModel: DetectorCalibrationModel,
        driftModel: DriftCalibrationModel,
        notes: String?
    ) {
        self.schemaVersion = schemaVersion
        self.deviceID = deviceID
        self.deviceName = deviceName
        self.calibratedAt = calibratedAt
        self.modeCount = modeCount
        self.correlations = correlations
        self.detectorModel = detectorModel
        self.driftModel = driftModel
        self.notes = notes
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        schemaVersion = try container.decodeIfPresent(Int.self, forKey: .schemaVersion) ?? 1
        deviceID = try container.decodeIfPresent(String.self, forKey: .deviceID) ?? "unknown-device"
        deviceName = try container.decodeIfPresent(String.self, forKey: .deviceName) ?? deviceID
        calibratedAt = try container.decodeIfPresent(String.self, forKey: .calibratedAt)
        modeCount = try container.decodeIfPresent(Int.self, forKey: .modeCount)
        correlations = try container.decodeIfPresent(CalibratedNoiseCorrelationTensors.self, forKey: .correlations)
            ?? CalibratedNoiseCorrelationTensors(lossEta: nil, thermal: nil, phaseRad: nil, displacement: nil)
        detectorModel = try container.decodeIfPresent(DetectorCalibrationModel.self, forKey: .detectorModel)
            ?? .standard
        driftModel = try container.decodeIfPresent(DriftCalibrationModel.self, forKey: .driftModel)
            ?? .none
        notes = try container.decodeIfPresent(String.self, forKey: .notes)
    }
}

enum PaletteFilter: String, CaseIterable, Identifiable {
    case all = "All"
    case gaussian = "Gaussian"
    case nonGaussian = "Non-Gaussian"
    case channels = "Channels"
    case measurement = "Measurement"
    case control = "Control"

    var id: String { rawValue }
}

enum PaletteSection: String, CaseIterable, Identifiable {
    case sourceAndStatePrep = "SourceAndStatePrep"
    case gaussianOps = "GaussianOps"
    case nonGaussianOps = "NonGaussianOps"
    case channels = "Channels"
    case measurements = "Measurements"
    case classicalControl = "ClassicalControl"

    var id: String { rawValue }
}

enum GateKind: String, CaseIterable, Identifiable, Codable {
    case sourceVacuum = "source_vacuum"
    case sourceCoherent = "source_coherent"
    case sourceSqueezed = "source_squeezed"

    case phase = "phase"
    case squeeze = "squeeze"
    case beamSplitter = "beam_splitter"
    case displace = "displace"

    case injectFock = "inject_fock"
    case injectCat = "inject_cat"
    case injectGkp = "inject_gkp"

    case loss = "loss"
    case thermalLoss = "thermal_loss"

    case measureHomodyne = "measure_homodyne"
    case measureHeterodyne = "measure_heterodyne"

    case classicalControl = "if_then"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .sourceVacuum:
            return "Source Vacuum"
        case .sourceCoherent:
            return "Source Coherent"
        case .sourceSqueezed:
            return "Source Squeezed"
        case .phase:
            return "Rz"
        case .squeeze:
            return "Squeeze"
        case .beamSplitter:
            return "Beam Splitter"
        case .displace:
            return "Displace"
        case .injectFock:
            return "Inject Fock"
        case .injectCat:
            return "Inject Cat"
        case .injectGkp:
            return "Inject GKP"
        case .loss:
            return "Loss"
        case .thermalLoss:
            return "Thermal Loss"
        case .measureHomodyne:
            return "Measure Homodyne"
        case .measureHeterodyne:
            return "Measure Heterodyne"
        case .classicalControl:
            return "Classical Control"
        }
    }

    var hoverDisplayName: String {
        switch self {
        case .phase:
            return "Rz (Phase Rotation)"
        default:
            return displayName
        }
    }

    var systemIcon: String {
        switch self {
        case .sourceVacuum:
            return "circle"
        case .sourceCoherent:
            return "dot.scope"
        case .sourceSqueezed:
            return "line.3.horizontal.decrease.circle"
        case .phase:
            return "angle"
        case .squeeze:
            return "arrow.left.and.right.righttriangle.left.righttriangle.right"
        case .beamSplitter:
            return "arrow.triangle.branch"
        case .displace:
            return "move.3d"
        case .injectFock:
            return "square.stack.3d.up"
        case .injectCat:
            return "sparkles"
        case .injectGkp:
            return "hexagon"
        case .loss:
            return "drop"
        case .thermalLoss:
            return "flame"
        case .measureHomodyne:
            return "waveform.path.ecg"
        case .measureHeterodyne:
            return "scope"
        case .classicalControl:
            return "switch.2"
        }
    }

    var runtimeUnsupportedReason: String? {
        nil
    }

    var symbol: String {
        switch self {
        case .sourceVacuum:
            return "|0>"
        case .sourceCoherent:
            return "a"
        case .sourceSqueezed:
            return "r"
        case .phase:
            return "Rz"
        case .squeeze:
            return "S"
        case .beamSplitter:
            return "BS"
        case .displace:
            return "D"
        case .injectFock:
            return "|n>"
        case .injectCat:
            return "cat"
        case .injectGkp:
            return "gkp"
        case .loss:
            return "eta"
        case .thermalLoss:
            return "n_th"
        case .measureHomodyne:
            return "x"
        case .measureHeterodyne:
            return "x,p"
        case .classicalControl:
            return "if"
        }
    }

    var section: PaletteSection {
        switch self {
        case .sourceVacuum, .sourceCoherent, .sourceSqueezed:
            return .sourceAndStatePrep
        case .phase, .squeeze, .beamSplitter, .displace:
            return .gaussianOps
        case .injectFock, .injectCat, .injectGkp:
            return .nonGaussianOps
        case .loss, .thermalLoss:
            return .channels
        case .measureHomodyne, .measureHeterodyne:
            return .measurements
        case .classicalControl:
            return .classicalControl
        }
    }

    var primaryFilter: PaletteFilter {
        switch self {
        case .sourceVacuum, .sourceCoherent, .sourceSqueezed, .phase, .squeeze, .beamSplitter, .displace:
            return .gaussian
        case .injectFock, .injectCat, .injectGkp:
            return .nonGaussian
        case .loss, .thermalLoss:
            return .channels
        case .measureHomodyne, .measureHeterodyne:
            return .measurement
        case .classicalControl:
            return .control
        }
    }

    var defaultParamA: Double {
        switch self {
        case .sourceCoherent:
            return 0.30
        case .sourceSqueezed:
            return 0.60
        case .phase:
            return 0.0
        case .squeeze:
            return 0.8
        case .beamSplitter:
            return 0.25
        case .displace:
            return 0.35
        case .loss:
            return 0.9
        case .thermalLoss:
            return 0.85
        case .classicalControl:
            return 0.15
        default:
            return 0.0
        }
    }

    var defaultParamB: Double {
        switch self {
        case .sourceCoherent:
            return 0.00
        case .displace:
            return 0.2
        case .thermalLoss:
            return 0.1
        default:
            return 0.0
        }
    }

    var primaryParamLabel: String? {
        switch self {
        case .sourceCoherent:
            return "q (coherent)"
        case .sourceSqueezed:
            return "r (source squeeze)"
        case .phase:
            return "theta (Rz angle)"
        case .squeeze:
            return "r (squeeze factor)"
        case .beamSplitter:
            return "theta (mixing)"
        case .displace:
            return "alpha"
        case .loss:
            return "eta"
        case .thermalLoss:
            return "eta"
        case .classicalControl:
            return "theta (if-then phase)"
        default:
            return nil
        }
    }

    var secondaryParamLabel: String? {
        switch self {
        case .sourceCoherent:
            return "p (coherent)"
        case .displace:
            return "beta"
        case .thermalLoss:
            return "n_th"
        default:
            return nil
        }
    }

    var primaryParamRange: ClosedRange<Double>? {
        switch self {
        case .sourceCoherent:
            return -2.0...2.0
        case .sourceSqueezed, .squeeze:
            return 0.0...1.5
        case .phase:
            return -Double.pi...Double.pi
        case .beamSplitter:
            return 0.0...(Double.pi / 2.0)
        case .displace:
            return -2.0...2.0
        case .loss, .thermalLoss:
            return 0.0...1.0
        case .classicalControl:
            return -Double.pi...Double.pi
        default:
            return nil
        }
    }

    var secondaryParamRange: ClosedRange<Double>? {
        switch self {
        case .sourceCoherent, .displace:
            return -2.0...2.0
        case .thermalLoss:
            return 0.0...5.0
        default:
            return nil
        }
    }
}

struct CircuitNode: Identifiable, Codable, Hashable {
    let id: UUID
    var kind: GateKind
    var mode: Int
    var slot: Int
    var paramA: Double
    var paramB: Double

    init(id: UUID = UUID(), kind: GateKind, mode: Int, slot: Int, paramA: Double? = nil, paramB: Double? = nil) {
        self.id = id
        self.kind = kind
        self.mode = mode
        self.slot = slot
        self.paramA = paramA ?? kind.defaultParamA
        self.paramB = paramB ?? kind.defaultParamB
    }

    var subtitle: String {
        switch kind {
        case .sourceVacuum:
            return "vacuum"
        case .sourceCoherent:
            return "q=\(format(paramA)) p=\(format(paramB))"
        case .sourceSqueezed:
            return "r=\(format(paramA))"
        case .phase:
            return "theta=\(format(paramA))"
        case .squeeze:
            return "r=\(format(paramA))"
        case .beamSplitter:
            return "theta=\(format(paramA))"
        case .displace:
            return "alpha=\(format(paramA)) beta=\(format(paramB))"
        case .loss:
            return "eta=\(format(paramA))"
        case .thermalLoss:
            return "eta=\(format(paramA)) n_th=\(format(paramB))"
        case .classicalControl:
            return "if m then phase=\(format(paramA))"
        default:
            return "default"
        }
    }

    private func format(_ value: Double) -> String {
        String(format: "%.2f", value)
    }
}

struct ScientificCircuitPreset: Identifiable, Hashable {
    let id: String
    let title: String
    let citation: String
    let doiURL: String
    let sourceURL: String
    let mappingNote: String
    let recommendedBackend: BackendSelection
    let suggestedSeed: String
    let modeCount: Int
    let slotCount: Int
    let nodes: [CircuitNode]
}

enum ValidationSeverity: String, Codable {
    case info = "Info"
    case warning = "Warning"
    case error = "Error"
}

struct ValidationIssue: Identifiable, Codable, Hashable {
    let id: UUID
    let severity: ValidationSeverity
    let code: String
    let message: String
    let location: String

    init(
        id: UUID = UUID(),
        severity: ValidationSeverity,
        code: String,
        message: String,
        location: String
    ) {
        self.id = id
        self.severity = severity
        self.code = code
        self.message = message
        self.location = location
    }
}

struct RunProvenance: Decodable, Hashable {
    let foundryProfileHash: String?
    let gitSHA: String?
    let backendVersion: String?

    enum CodingKeys: String, CodingKey {
        case foundryProfileHash = "foundry_profile_hash"
        case gitSHA = "git_sha"
        case backendVersion = "backend_version"
    }
}

struct QuantumStateSnapshot: Decodable, Hashable {
    struct FockComponent: Decodable, Hashable, Identifiable {
        let n: Int
        let probability: Double
        let re: Double?
        let im: Double?

        var id: Int { n }
    }

    let backend: String?
    let representation: String?
    let modes: Int?
    let cutoff: Int?
    let mean: [Double]?
    let covariance: [[Double]]?
    let probabilities: [Double]?
    let topProbabilities: [FockComponent]?

    enum CodingKeys: String, CodingKey {
        case backend
        case representation
        case modes
        case cutoff
        case mean
        case covariance
        case probabilities
        case topProbabilities = "top_probabilities"
    }
}

struct QECReportRound: Decodable, Hashable, Identifiable {
    let round: Int?
    let gateIndex: Int?
    let measurementIndex: Int?
    let sourceValueIndex: Int?
    let mode: Int?
    let syndromeValue: Double?
    let decoder: String?
    let latticeSpacing: Double?
    let targetLatticeIndex: Int?
    let nearestLatticeIndex: Int?
    let nearestLatticeValue: Double?
    let residual: Double?
    let correctionValue: Double?
    let appliedQ: Double?
    let appliedP: Double?
    let logicalPass: Bool?

    var id: Int {
        round ?? gateIndex ?? measurementIndex ?? mode ?? 0
    }

    enum CodingKeys: String, CodingKey {
        case round
        case gateIndex = "gate_index"
        case measurementIndex = "measurement_index"
        case sourceValueIndex = "source_value_index"
        case mode
        case syndromeValue = "syndrome_value"
        case decoder
        case latticeSpacing = "lattice_spacing"
        case targetLatticeIndex = "target_lattice_index"
        case nearestLatticeIndex = "nearest_lattice_index"
        case nearestLatticeValue = "nearest_lattice_value"
        case residual
        case correctionValue = "correction_value"
        case appliedQ = "applied_q"
        case appliedP = "applied_p"
        case logicalPass = "logical_pass"
    }
}

struct QECReport: Decodable, Hashable {
    let decoder: String?
    let roundsExecuted: Int?
    let logicalPassCount: Int?
    let logicalFailCount: Int?
    let logicalPass: Bool?
    let logicalErrorRate: Double?
    let physicalErrorRateProxy: Double?
    let suppressionFactor: Double?
    let breakEvenGain: Double?
    let breakEvenPass: Bool?
    let rounds: [QECReportRound]?

    enum CodingKeys: String, CodingKey {
        case decoder
        case roundsExecuted = "rounds_executed"
        case logicalPassCount = "logical_pass_count"
        case logicalFailCount = "logical_fail_count"
        case logicalPass = "logical_pass"
        case logicalErrorRate = "logical_error_rate"
        case physicalErrorRateProxy = "physical_error_rate_proxy"
        case suppressionFactor = "suppression_factor"
        case breakEvenGain = "break_even_gain"
        case breakEvenPass = "break_even_pass"
        case rounds
    }
}

struct RunResponse: Decodable, Hashable {
    let status: String
    let backend: String?
    let meanPhotonNumber: Double?
    let measurementCount: Int?
    let finalState: QuantumStateSnapshot?
    let qec: QECReport?
    let provenance: RunProvenance?
    let error: String?

    enum CodingKeys: String, CodingKey {
        case status
        case backend
        case meanPhotonNumber = "mean_photon_number"
        case measurementCount = "measurement_count"
        case finalState = "final_state"
        case qec
        case provenance
        case error
    }
}

struct TraceResponse: Decodable, Hashable {
    struct Frame: Decodable, Hashable, Identifiable {
        let frameIndex: Int
        let gateIndex: Int?
        let gateType: String
        let meanPhotonNumber: Double
        let measurementCount: Int
        let frameLatencyMs: Double

        var id: Int { frameIndex }

        enum CodingKeys: String, CodingKey {
            case frameIndex = "frame_index"
            case gateIndex = "gate_index"
            case gateType = "gate_type"
            case meanPhotonNumber = "mean_photon_number"
            case measurementCount = "measurement_count"
            case frameLatencyMs = "frame_latency_ms"
        }
    }

    let status: String
    let backend: String?
    let traceFrameCount: Int?
    let traceOriginalFrameCount: Int?
    let traceDroppedFrameCount: Int?
    let traceDownsamplingApplied: Bool?
    let traceRingBufferApplied: Bool?
    let traceTotalMs: Double?
    let traceMaxFrameLatencyMs: Double?
    let playbackSuggestedFrameMS: Int?
    let finalState: QuantumStateSnapshot?
    let qec: QECReport?
    let frames: [Frame]?
    let error: String?

    enum CodingKeys: String, CodingKey {
        case status
        case backend
        case traceFrameCount = "trace_frame_count"
        case traceOriginalFrameCount = "trace_original_frame_count"
        case traceDroppedFrameCount = "trace_dropped_frame_count"
        case traceDownsamplingApplied = "trace_downsampling_applied"
        case traceRingBufferApplied = "trace_ring_buffer_applied"
        case traceTotalMs = "trace_total_ms"
        case traceMaxFrameLatencyMs = "trace_max_frame_latency_ms"
        case playbackSuggestedFrameMS = "playback_suggested_frame_ms"
        case finalState = "final_state"
        case qec
        case frames
        case error
    }
}
