import Foundation
import SwiftUI
import SchroSIM

@MainActor
final class StudioStore: ObservableObject {
    private struct WorkspaceProjectContext {
        let workspace: String
        let project: String
        let defaultBackend: BackendSelection
        let defaultSeed: String
        let defaultCircuitPath: String
        let devFoundryProfile: String
        let stageFoundryProfile: String
        let prodFoundryProfile: String
    }

    private struct FoundryProfileRef {
        let profileID: String
        let version: Int
    }

    private struct FoundryRegistryDocument: Decodable {
        let profiles: [FoundryRegistryProfile]
    }

    private struct FoundryRegistryProfile: Decodable {
        let profileID: String
        let version: Int
        let status: String
        let spec: FoundryRegistrySpec

        enum CodingKeys: String, CodingKey {
            case profileID = "profile_id"
            case version
            case status
            case spec
        }
    }

    private struct FoundryRegistrySpec: Decodable {
        let name: String

        enum CodingKeys: String, CodingKey {
            case name
        }
    }

    private struct FoundryRegistryCatalog {
        let allProfileNames: [String]
        let approvedProfileNames: Set<String>
        let profileRefsByName: [String: FoundryProfileRef]
    }

    private struct RobustnessContext {
        let nodes: [CircuitNode]
        let modeCount: Int
        let backend: BackendSelection
        let seed: String
        let cutoff: Int
        let schemaVersion: String
        let foundryProfile: String
        let environment: EnvironmentBadge
        let foundryProfileID: String?
        let foundryProfileVersion: Int?
        let runtimeEngine: RuntimeEngineSelection
        let noiseModel: MonteCarloNoiseModel
        let calibratedProfile: CalibratedNoiseTensorProfile?
        var photonic: PhotonicLayout = PhotonicLayout()
    }

    private struct KPIPolicyCatalogDocument: Decodable {
        let policies: [KPIPolicyDefinition]
    }

    private struct SeededGenerator: RandomNumberGenerator {
        private var state: UInt64

        init(seed: UInt64) {
            state = seed == 0 ? 0x9E37_79B9_7F4A_7C15 : seed
        }

        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }

    private static let fallbackFoundryProfiles = [
        "studio-default-v1",
        "studio-default-v2",
        "experimental-lab-v1",
    ]

    private static let cvGaussianProductionPolicyID = "cv_gaussian_production_v1"
    private static let cvQECGaussianPolicyID = "cv_qec_gaussian_v1"
    private static let cvFockValidationPolicyID = "cv_fock_validation_v1"

    private static let fallbackKPIPolicies: [KPIPolicyDefinition] = [
        KPIPolicyDefinition(
            id: StudioStore.cvGaussianProductionPolicyID,
            name: "CV Gaussian Production",
            version: 1,
            targetRepresentation: "gaussian_phase_space",
            summary: "Production readiness for Gaussian CV circuits using deterministic parity and calibrated-noise robustness bounds.",
            references: [
                "Open-source studio qualification standard: CV-GAUSS-PROD-v1"
            ],
            thresholds: KPIPolicyThresholds(
                minSuccessRate: 0.95,
                maxMeanPhotonP95Delta: 0.050,
                maxStateP95Delta: 0.020,
                maxMeasurementMismatchRate: 0.01,
                minMeanPhotonNumber: 0.0,
                maxMeanPhotonNumber: 250.0,
                minSqueezingDB: 1.0,
                minGaussianPurity: 0.50,
                maxFockNormalizationError: nil,
                maxLogicalErrorRate: nil,
                minSuppressionFactor: nil,
                minBreakEvenGain: nil
            )
        ),
        KPIPolicyDefinition(
            id: StudioStore.cvQECGaussianPolicyID,
            name: "CV QEC Gaussian",
            version: 1,
            targetRepresentation: "gaussian_phase_space",
            summary: "QEC policy for Gaussian/Hybrid backends focused on logical error rate, suppression against physical shift noise, and break-even gain.",
            references: [
                "Open-source studio qualification standard: CV-QEC-GAUSS-v1"
            ],
            thresholds: KPIPolicyThresholds(
                minSuccessRate: 0.90,
                maxMeanPhotonP95Delta: 0.120,
                maxStateP95Delta: 0.080,
                maxMeasurementMismatchRate: 0.05,
                minMeanPhotonNumber: 0.0,
                maxMeanPhotonNumber: 400.0,
                minSqueezingDB: nil,
                minGaussianPurity: nil,
                maxFockNormalizationError: nil,
                maxLogicalErrorRate: 0.34,
                minSuppressionFactor: 1.0,
                minBreakEvenGain: 0.0
            )
        ),
        KPIPolicyDefinition(
            id: StudioStore.cvFockValidationPolicyID,
            name: "CV Fock Validation",
            version: 1,
            targetRepresentation: "fock_number_basis",
            summary: "Validation policy for Fock-basis runs emphasizing normalization fidelity and robust runtime consistency.",
            references: [
                "Open-source studio qualification standard: CV-FOCK-VAL-v1"
            ],
            thresholds: KPIPolicyThresholds(
                minSuccessRate: 0.95,
                maxMeanPhotonP95Delta: 0.080,
                maxStateP95Delta: 0.030,
                maxMeasurementMismatchRate: 0.01,
                minMeanPhotonNumber: 0.0,
                maxMeanPhotonNumber: 200.0,
                minSqueezingDB: nil,
                minGaussianPurity: nil,
                maxFockNormalizationError: 1e-6,
                maxLogicalErrorRate: nil,
                minSuppressionFactor: nil,
                minBreakEvenGain: nil
            )
        ),
    ]

    private static let scientificCircuitPresetCatalog: [ScientificCircuitPreset] = [
        ScientificCircuitPreset(
            id: "crespi-2013-five-mode-boson-sampling",
            title: "Crespi et al. (2013) Five-Mode Boson Sampling Chip",
            citation: "A. Crespi et al., Integrated multimode interferometers with arbitrary designs for photonic boson sampling, Nat. Photonics 7, 545-549 (2013).",
            doiURL: "https://doi.org/10.1038/nphoton.2013.112",
            sourceURL: "https://www.nature.com/articles/nphoton.2013.112",
            mappingNote: "Mapped to SchroSIM primitives (squeeze, phase, beam_splitter, loss, measurement). This is a physically-motivated surrogate layout, not a mask-exact foundry replay.",
            recommendedBackend: .gaussian,
            suggestedSeed: "20130545",
            modeCount: 5,
            slotCount: 8,
            nodes: [
                CircuitNode(kind: .sourceSqueezed, mode: 0, slot: 0, paramA: 0.82),
                CircuitNode(kind: .sourceSqueezed, mode: 1, slot: 0, paramA: 0.76),
                CircuitNode(kind: .sourceSqueezed, mode: 2, slot: 0, paramA: 0.72),

                CircuitNode(kind: .beamSplitter, mode: 0, slot: 1, paramA: 0.61),
                CircuitNode(kind: .beamSplitter, mode: 1, slot: 1, paramA: 0.61),
                CircuitNode(kind: .beamSplitter, mode: 2, slot: 2, paramA: 0.55),
                CircuitNode(kind: .beamSplitter, mode: 3, slot: 2, paramA: 0.55),

                CircuitNode(kind: .phase, mode: 1, slot: 3, paramA: 0.21),
                CircuitNode(kind: .phase, mode: 4, slot: 3, paramA: -0.16),

                CircuitNode(kind: .beamSplitter, mode: 1, slot: 4, paramA: 0.42),
                CircuitNode(kind: .beamSplitter, mode: 2, slot: 4, paramA: 0.42),
                CircuitNode(kind: .beamSplitter, mode: 3, slot: 5, paramA: 0.37),
                CircuitNode(kind: .beamSplitter, mode: 4, slot: 5, paramA: 0.37),

                CircuitNode(kind: .loss, mode: 0, slot: 6, paramA: 0.93),
                CircuitNode(kind: .loss, mode: 2, slot: 6, paramA: 0.95),
                CircuitNode(kind: .thermalLoss, mode: 4, slot: 6, paramA: 0.91, paramB: 0.05),

                CircuitNode(kind: .measureHomodyne, mode: 0, slot: 7, paramA: 0.0),
                CircuitNode(kind: .measureHomodyne, mode: 1, slot: 7, paramA: 0.0),
                CircuitNode(kind: .measureHeterodyne, mode: 2, slot: 7),
            ]
        ),
        ScientificCircuitPreset(
            id: "spagnolo-2014-validation-chip",
            title: "Spagnolo et al. (2014) Boson Sampling Validation Circuit",
            citation: "N. Spagnolo et al., Experimental validation of photonic boson sampling, Nat. Photonics 8, 615-620 (2014).",
            doiURL: "https://doi.org/10.1038/nphoton.2014.135",
            sourceURL: "https://www.nature.com/articles/nphoton.2014.135",
            mappingNote: "Validation-oriented surrogate mapped to available SchroSIM gates for compile/run checks and reproducibility workflows.",
            recommendedBackend: .gaussian,
            suggestedSeed: "20140615",
            modeCount: 6,
            slotCount: 9,
            nodes: [
                CircuitNode(kind: .sourceSqueezed, mode: 0, slot: 0, paramA: 0.68),
                CircuitNode(kind: .sourceSqueezed, mode: 1, slot: 0, paramA: 0.66),
                CircuitNode(kind: .sourceSqueezed, mode: 2, slot: 0, paramA: 0.71),
                CircuitNode(kind: .sourceSqueezed, mode: 3, slot: 0, paramA: 0.63),

                CircuitNode(kind: .beamSplitter, mode: 0, slot: 1, paramA: 0.48),
                CircuitNode(kind: .beamSplitter, mode: 1, slot: 1, paramA: 0.48),
                CircuitNode(kind: .beamSplitter, mode: 2, slot: 2, paramA: 0.52),
                CircuitNode(kind: .beamSplitter, mode: 3, slot: 2, paramA: 0.52),

                CircuitNode(kind: .phase, mode: 1, slot: 3, paramA: 0.24),
                CircuitNode(kind: .phase, mode: 2, slot: 3, paramA: -0.31),

                CircuitNode(kind: .beamSplitter, mode: 1, slot: 4, paramA: 0.47),
                CircuitNode(kind: .beamSplitter, mode: 2, slot: 4, paramA: 0.47),
                CircuitNode(kind: .beamSplitter, mode: 3, slot: 5, paramA: 0.41),
                CircuitNode(kind: .beamSplitter, mode: 4, slot: 5, paramA: 0.41),

                CircuitNode(kind: .loss, mode: 0, slot: 6, paramA: 0.92),
                CircuitNode(kind: .loss, mode: 4, slot: 6, paramA: 0.90),
                CircuitNode(kind: .thermalLoss, mode: 5, slot: 6, paramA: 0.88, paramB: 0.08),

                CircuitNode(kind: .measureHomodyne, mode: 0, slot: 7, paramA: 0.0),
                CircuitNode(kind: .measureHeterodyne, mode: 2, slot: 7),
                CircuitNode(kind: .measureHomodyne, mode: 4, slot: 7, paramA: 0.0),
                CircuitNode(kind: .classicalControl, mode: 3, slot: 8, paramA: 0.20),
            ]
        ),
        ScientificCircuitPreset(
            id: "hoch-2022-reconfigurable-3d-chip",
            title: "Hoch et al. (2022) Reconfigurable 3D Photonic Circuit",
            citation: "F. Hoch et al., Reconfigurable continuously-coupled 3D photonic circuit for boson sampling experiments, npj Quantum Inf. 8, 55 (2022).",
            doiURL: "https://doi.org/10.1038/s41534-022-00568-6",
            sourceURL: "https://www.nature.com/articles/s41534-022-00568-6",
            mappingNote: "Topology-inspired 8-mode surrogate preserving staged coupling and phase blocks using SchroSIM's current runtime gate set.",
            recommendedBackend: .hybrid,
            suggestedSeed: "20220568",
            modeCount: 8,
            slotCount: 10,
            nodes: [
                CircuitNode(kind: .sourceSqueezed, mode: 0, slot: 0, paramA: 0.74),
                CircuitNode(kind: .sourceSqueezed, mode: 2, slot: 0, paramA: 0.70),
                CircuitNode(kind: .sourceSqueezed, mode: 4, slot: 0, paramA: 0.67),
                CircuitNode(kind: .sourceSqueezed, mode: 6, slot: 0, paramA: 0.73),

                CircuitNode(kind: .beamSplitter, mode: 0, slot: 1, paramA: 0.44),
                CircuitNode(kind: .beamSplitter, mode: 1, slot: 1, paramA: 0.44),
                CircuitNode(kind: .beamSplitter, mode: 2, slot: 1, paramA: 0.51),
                CircuitNode(kind: .beamSplitter, mode: 3, slot: 1, paramA: 0.51),
                CircuitNode(kind: .beamSplitter, mode: 4, slot: 1, paramA: 0.39),
                CircuitNode(kind: .beamSplitter, mode: 5, slot: 1, paramA: 0.39),
                CircuitNode(kind: .beamSplitter, mode: 6, slot: 1, paramA: 0.57),
                CircuitNode(kind: .beamSplitter, mode: 7, slot: 1, paramA: 0.57),

                CircuitNode(kind: .phase, mode: 1, slot: 2, paramA: 0.18),
                CircuitNode(kind: .phase, mode: 3, slot: 2, paramA: -0.22),
                CircuitNode(kind: .phase, mode: 5, slot: 2, paramA: 0.11),
                CircuitNode(kind: .phase, mode: 7, slot: 2, paramA: -0.15),

                CircuitNode(kind: .beamSplitter, mode: 1, slot: 3, paramA: 0.46),
                CircuitNode(kind: .beamSplitter, mode: 2, slot: 3, paramA: 0.46),
                CircuitNode(kind: .beamSplitter, mode: 3, slot: 3, paramA: 0.33),
                CircuitNode(kind: .beamSplitter, mode: 4, slot: 3, paramA: 0.33),
                CircuitNode(kind: .beamSplitter, mode: 5, slot: 3, paramA: 0.42),
                CircuitNode(kind: .beamSplitter, mode: 6, slot: 3, paramA: 0.42),

                CircuitNode(kind: .displace, mode: 0, slot: 4, paramA: 0.12, paramB: 0.04),
                CircuitNode(kind: .displace, mode: 7, slot: 4, paramA: -0.10, paramB: 0.02),

                CircuitNode(kind: .beamSplitter, mode: 0, slot: 5, paramA: 0.36),
                CircuitNode(kind: .beamSplitter, mode: 3, slot: 5, paramA: 0.36),
                CircuitNode(kind: .beamSplitter, mode: 4, slot: 6, paramA: 0.43),
                CircuitNode(kind: .beamSplitter, mode: 7, slot: 6, paramA: 0.43),

                CircuitNode(kind: .loss, mode: 1, slot: 7, paramA: 0.94),
                CircuitNode(kind: .loss, mode: 5, slot: 7, paramA: 0.93),
                CircuitNode(kind: .thermalLoss, mode: 7, slot: 7, paramA: 0.90, paramB: 0.07),

                CircuitNode(kind: .measureHomodyne, mode: 0, slot: 8, paramA: 0.0),
                CircuitNode(kind: .measureHeterodyne, mode: 3, slot: 8),
                CircuitNode(kind: .measureHomodyne, mode: 6, slot: 8, paramA: 0.0),
                CircuitNode(kind: .classicalControl, mode: 2, slot: 9, paramA: -0.19),
            ]
        ),
    ]

    private static let workspaceProjectContexts: [WorkspaceProjectContext] = [
        WorkspaceProjectContext(
            workspace: "Quantum Foundry",
            project: "Boson Sampling",
            defaultBackend: .hybrid,
            defaultSeed: "123456789",
            defaultCircuitPath: "docs/examples/foundry_loss_map.json",
            devFoundryProfile: "experimental-lab-v1",
            stageFoundryProfile: "studio-default-v2",
            prodFoundryProfile: "studio-default-v1"
        ),
        WorkspaceProjectContext(
            workspace: "Quantum Foundry",
            project: "Quantum Error Correction",
            defaultBackend: .hybrid,
            defaultSeed: "42424242",
            defaultCircuitPath: "docs/examples/cv/qec_single_logical_gkp_memory_mvp.json",
            devFoundryProfile: "experimental-lab-v1",
            stageFoundryProfile: "studio-default-v2",
            prodFoundryProfile: "studio-default-v1"
        ),
        WorkspaceProjectContext(
            workspace: "Device Lab",
            project: "Boson Sampling",
            defaultBackend: .gaussian,
            defaultSeed: "27182818",
            defaultCircuitPath: "docs/examples/foundry_loss_map.json",
            devFoundryProfile: "experimental-lab-v1",
            stageFoundryProfile: "studio-default-v2",
            prodFoundryProfile: "studio-default-v1"
        ),
        WorkspaceProjectContext(
            workspace: "Device Lab",
            project: "Quantum Error Correction",
            defaultBackend: .gaussian,
            defaultSeed: "31415926",
            defaultCircuitPath: "docs/examples/cv/qec_single_logical_gkp_memory_mvp.json",
            devFoundryProfile: "experimental-lab-v1",
            stageFoundryProfile: "studio-default-v2",
            prodFoundryProfile: "studio-default-v1"
        ),
    ]

    @Published var workspace: String = "Quantum Foundry" {
        didSet {
            handleWorkspaceOrProjectChange(triggerReason: "Workspace changed to \(workspace)")
        }
    }
    @Published var project: String = "Boson Sampling" {
        didSet {
            handleWorkspaceOrProjectChange(triggerReason: "Project changed to \(project)")
        }
    }
    @Published var environment: EnvironmentBadge = .dev {
        didSet {
            handleEnvironmentChange()
        }
    }
    @Published var userRole: UserRoleBadge = .editor {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: userRole,
                reason: "Role changed to \(userRole.rawValue)",
                revalidate: true
            )
        }
    }
    @Published var theme: AppTheme = .black

    @Published var backend: BackendSelection = .hybrid {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: backend,
                reason: "Backend changed to \(backend.rawValue)",
                revalidate: true
            )
            if oldValue != backend {
                _ = enforceKPIPolicyForSelectedBackend()
            }
        }
    }
    @Published var runtimeEngine: RuntimeEngineSelection = .swift {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: runtimeEngine,
                reason: "Runtime engine changed to \(runtimeEngine.rawValue)",
                revalidate: true
            )
        }
    }
    @Published var seed: String = "123456789" {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: seed,
                reason: "Seed changed",
                revalidate: false
            )
        }
    }
    @Published var cutoff: Int = 20 {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: cutoff,
                reason: "Cutoff changed to \(cutoff)",
                revalidate: false
            )
        }
    }
    @Published var schemaVersion: String = "1" {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: schemaVersion,
                reason: "Schema version changed",
                revalidate: false
            )
        }
    }
    @Published var foundryProfile: String = "studio-default-v1" {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: foundryProfile,
                reason: "Foundry profile changed to \(foundryProfile)",
                revalidate: true
            )
        }
    }
    @Published var foundryProfiles: [String] = StudioStore.fallbackFoundryProfiles
    @Published var circuitJSONPath: String = "docs/examples/foundry_loss_map.json" {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: circuitJSONPath,
                reason: "Circuit path changed",
                revalidate: false
            )
        }
    }
    @Published var selectedScientificCircuitPresetID: String = StudioStore.scientificCircuitPresetCatalog.first?.id ?? ""
    @Published var kpiPolicies: [KPIPolicyDefinition] = StudioStore.fallbackKPIPolicies
    @Published var selectedKPIPolicyID: String = StudioStore.fallbackKPIPolicies.first?.id ?? "" {
        didSet {
            handleConfigurationChange(
                oldValue: oldValue,
                newValue: selectedKPIPolicyID,
                reason: "KPI policy changed",
                revalidate: false
            )
            if oldValue != selectedKPIPolicyID {
                stateHealthSummary = nil
                bosonicSignoffSummary = nil
                let switchedBackend = enforceBackendForSelectedKPIPolicy()
                if !switchedBackend {
                    validateAction()
                }
            }
        }
    }

    @Published var paletteSearch: String = ""
    @Published var paletteFilter: PaletteFilter = .all
    @Published var showGrid: Bool = true
    @Published var showConnectors: Bool = true
    @Published var showPhotonFlow: Bool = false
    @Published var showSelection: Bool = true
    @Published var showValidation: Bool = true

    @Published var modeCount: Int = 4
    @Published var slotCount: Int = 6 {
        didSet {
            handleSlotCountChange(oldValue: oldValue)
        }
    }
    @Published var nodes: [CircuitNode] = []
    @Published var photonic = PhotonicLayout()
    @Published var selectedComponentID: UUID?
    @Published var clickStatistics: PhotonicClickStatistics?
    @Published var selectedNodeID: UUID?
    @Published var selectedModeIndex: Int?

    @Published var rightInspectorTab: RightInspectorTab = .selectionInspector
    @Published var bottomTab: BottomTab = .validationConsole

    @Published var validationIssues: [ValidationIssue] = []
    @Published var runOutput: [String] = ["Run output panel is ready."]
    @Published var auditTrail: [String] = ["Session started"]
    @Published var statusText: String = "Ready"
    @Published var isDirty: Bool = false
    @Published var isRunning: Bool = false
    @Published var runtimePhase: RuntimePhase = .standby
    @Published var isAnalysisPopupPresented: Bool = false
    @Published var isRunBlockedAlertPresented: Bool = false
    @Published var runBlockedAlertMessage: String = "Validation failed. Check your gates."

    @Published var lastRunResponse: RunResponse?
    @Published var lastTraceResponse: TraceResponse?
    @Published var runtimeParitySummary: RuntimeParitySummary?
    @Published var stateHealthSummary: StateHealthSummary?
    @Published var bosonicSignoffSummary: BosonicSignoffSummary?
    @Published var lastExportPath: String?
    @Published var lastSavedDocumentPath: String?
    @Published var noiseModel: MonteCarloNoiseModel = .standard
    @Published var useCalibratedNoiseProfile: Bool = true
    @Published var calibratedNoiseProfile: CalibratedNoiseTensorProfile?
    @Published var calibratedNoiseProfilePath: String?
    @Published var showConfidenceBands: Bool = true
    @Published var isMonteCarloRunning: Bool = false
    @Published var monteCarloCompletedSamples: Int = 0
    @Published var monteCarloRunResponses: [RunResponse] = []
    @Published var monteCarloTraceResponses: [TraceResponse] = []
    @Published var monteCarloLastRunTimestamp: Date?

    private var isApplyingContext = false
    private var lastSavedDocumentURL: URL?
    private var didHandleLaunchArgument = false
    private var approvedProdFoundryProfiles: Set<String> = []
    private var foundryProfileRefsByName: [String: FoundryProfileRef] = [:]

    let compilerName = "foundry-aware-ir-v1"
    let contractionPolicy = "hybrid_auto"

    var workspaces: [String] {
        Self.uniqueOrdered(Self.workspaceProjectContexts.map(\.workspace))
    }

    var projects: [String] {
        availableProjects(for: workspace)
    }

    var scientificCircuitPresets: [ScientificCircuitPreset] {
        Self.scientificCircuitPresetCatalog
    }

    var selectedScientificCircuitPreset: ScientificCircuitPreset? {
        Self.scientificCircuitPresetCatalog.first { $0.id == selectedScientificCircuitPresetID }
    }

    var selectedKPIPolicy: KPIPolicyDefinition? {
        kpiPolicies.first { $0.id == selectedKPIPolicyID } ?? kpiPolicies.first
    }

    var isBosonicSignoffRequired: Bool {
        requiresBosonicSignoff
    }

    private let fockRuntimeSupportedKinds: Set<GateKind> = [
        .sourceVacuum,
        .sourceCoherent,
        .phase,
        .displace,
        .injectFock,
        .injectCat,
    ]

    init() {
        nodes = [
            CircuitNode(kind: .squeeze, mode: 0, slot: 1, paramA: 0.8, paramB: 0.0),
            CircuitNode(kind: .beamSplitter, mode: 0, slot: 3, paramA: 0.25, paramB: 0.0),
            CircuitNode(kind: .phase, mode: 1, slot: 0, paramA: 0.13, paramB: 0.0),
            CircuitNode(kind: .displace, mode: 1, slot: 3, paramA: 0.35, paramB: 0.20),
            CircuitNode(kind: .beamSplitter, mode: 2, slot: 1, paramA: 0.10, paramB: 0.0),
            CircuitNode(kind: .phase, mode: 3, slot: 1, paramA: -0.22, paramB: 0.0),
        ]
        let catalog = Self.loadFoundryRegistryCatalog()
        foundryProfiles = catalog.allProfileNames
        approvedProdFoundryProfiles = catalog.approvedProfileNames
        foundryProfileRefsByName = catalog.profileRefsByName
        kpiPolicies = Self.loadKPIPolicyCatalog()
        selectedKPIPolicyID = kpiPolicies.first?.id ?? ""

        applySelectionContext(
            triggerReason: "Initialization",
            markDirty: false,
            appendContextLog: false,
            revalidate: false
        )
        selectedNodeID = nodes.first?.id
        validateAction()
    }

    var globalStatusText: String {
        let dirtyText = isDirty ? "dirty" : "clean"
        let syncText = isDirty ? "local changes" : "synced"
        return "\(dirtyText) | autosave: on | sync: \(syncText) | \(workspace)/\(project) | \(environment.rawValue) | \(userRole.rawValue)"
    }

    var calibratedNoiseProfileDisplayName: String {
        guard let profile = calibratedNoiseProfile else { return "None" }
        return "\(profile.deviceName) (\(profile.deviceID))"
    }

    var calibratedNoiseModeCoverageText: String {
        guard let profile = calibratedNoiseProfile else { return "Coverage: n/a" }
        let declaredModes = max(profile.modeCount ?? modeCount, 1)
        let effectiveModes = max(modeCount, 1)
        return "Coverage: \(min(declaredModes, effectiveModes))/\(effectiveModes) modes"
    }

    var groupedPalette: [(PaletteSection, [GateKind])] {
        PaletteSection.allCases.compactMap { section in
            let components = GateKind.allCases.filter { kind in
                kind.section == section && matchesPaletteFilter(kind) && matchesSearch(kind)
            }
            return components.isEmpty ? nil : (section, components)
        }
    }

    var canDeleteSelection: Bool {
        selectedNodeID != nil || selectedComponentID != nil || validSelectedModeIndex != nil
    }

    private func handleWorkspaceOrProjectChange(triggerReason: String) {
        guard !isApplyingContext else { return }
        applySelectionContext(triggerReason: triggerReason, markDirty: true, appendContextLog: true)
    }

    private func handleEnvironmentChange() {
        guard !isApplyingContext else { return }
        applySelectionContext(
            triggerReason: "Environment changed to \(environment.rawValue.uppercased())",
            markDirty: true,
            appendContextLog: true
        )
    }

    private var validSelectedModeIndex: Int? {
        guard let selectedModeIndex else { return nil }
        guard selectedModeIndex >= 0, selectedModeIndex < modeCount else { return nil }
        return selectedModeIndex
    }

    private func handleConfigurationChange<T: Equatable>(
        oldValue: T,
        newValue: T,
        reason: String,
        revalidate: Bool
    ) {
        guard !isApplyingContext else { return }
        guard oldValue != newValue else { return }
        markDirty(reason)
        if revalidate {
            validateAction()
        }
    }

    private func handleSlotCountChange(oldValue: Int) {
        let clamped = max(1, min(slotCount, Self.maxSlotCount))
        if slotCount != clamped {
            slotCount = clamped
            return
        }

        guard !isApplyingContext else { return }
        guard oldValue != slotCount else { return }

        if slotCount < oldValue {
            nodes.removeAll { $0.slot >= slotCount }
            photonic.components.removeAll { $0.slot >= slotCount }
            if let selectedComponentID, !photonic.components.contains(where: { $0.id == selectedComponentID }) {
                self.selectedComponentID = nil
            }
            if let selectedNodeID, !nodes.contains(where: { $0.id == selectedNodeID }) {
                self.selectedNodeID = nodes.first?.id
                self.selectedModeIndex = nodes.first?.mode
            }
        }

        markDirty("Slot count changed to \(slotCount)")
        validateAction()
    }

    private func availableProjects(for workspace: String) -> [String] {
        let scopedProjects = Self.workspaceProjectContexts
            .filter { $0.workspace == workspace }
            .map(\.project)
        if !scopedProjects.isEmpty {
            return Self.uniqueOrdered(scopedProjects)
        }
        return Self.uniqueOrdered(Self.workspaceProjectContexts.map(\.project))
    }

    private func selectedContext() -> WorkspaceProjectContext {
        if let exact = Self.workspaceProjectContexts.first(where: { $0.workspace == workspace && $0.project == project }) {
            return exact
        }
        if let byWorkspace = Self.workspaceProjectContexts.first(where: { $0.workspace == workspace }) {
            return byWorkspace
        }
        return Self.workspaceProjectContexts.first!
    }

    private func preferredFoundryProfile(
        for context: WorkspaceProjectContext,
        environment: EnvironmentBadge
    ) -> String {
        switch environment {
        case .dev:
            return context.devFoundryProfile
        case .stage:
            return context.stageFoundryProfile
        case .prod:
            return context.prodFoundryProfile
        }
    }

    private func resolvedFoundryProfile(
        preferred: String,
        environment: EnvironmentBadge
    ) -> String {
        if foundryProfiles.contains(preferred) {
            return preferred
        }

        if environment == .prod,
           !approvedProdFoundryProfiles.isEmpty,
           let approved = foundryProfiles.first(where: { approvedProdFoundryProfiles.contains($0) }) {
            return approved
        }

        if let first = foundryProfiles.first {
            return first
        }

        return preferred
    }

    private func applySelectionContext(
        triggerReason: String,
        markDirty shouldMarkDirty: Bool,
        appendContextLog: Bool,
        revalidate: Bool = true
    ) {
        isApplyingContext = true
        defer { isApplyingContext = false }

        let available = availableProjects(for: workspace)
        if let firstProject = available.first, !available.contains(project) {
            project = firstProject
        }

        let context = selectedContext()
        if workspace != context.workspace {
            workspace = context.workspace
        }
        if project != context.project {
            project = context.project
        }

        let previousBackend = backend
        let previousSeed = seed
        let previousPath = circuitJSONPath
        let previousFoundry = foundryProfile

        backend = context.defaultBackend
        seed = context.defaultSeed
        circuitJSONPath = context.defaultCircuitPath
        foundryProfile = resolvedFoundryProfile(
            preferred: preferredFoundryProfile(for: context, environment: environment),
            environment: environment
        )
        let policyAutoSwitched = enforceKPIPolicyForSelectedBackend()

        if appendContextLog {
            appendAudit("Context changed: workspace=\(workspace) project=\(project) environment=\(environment.rawValue)")
            appendRunOutput(
                "Context: workspace=\(workspace) project=\(project) environment=\(environment.rawValue) role=\(userRole.rawValue)"
            )
        }

        let contextChanged = previousBackend != backend ||
            previousSeed != seed ||
            previousPath != circuitJSONPath ||
            previousFoundry != foundryProfile ||
            policyAutoSwitched

        if shouldMarkDirty, contextChanged {
            markDirty(triggerReason)
        }

        if revalidate {
            validateAction()
        }
    }

    func matchesPaletteFilter(_ kind: GateKind) -> Bool {
        paletteFilter == .all || kind.primaryFilter == paletteFilter
    }

    func matchesSearch(_ kind: GateKind) -> Bool {
        let query = paletteSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return true }
        return kind.rawValue.contains(query) || kind.symbol.lowercased().contains(query)
    }

    func disabledReason(for kind: GateKind) -> String? {
        if userRole == .viewer {
            return "disabled-by-policy: viewer role"
        }

        if let runtimeUnsupportedReason = kind.runtimeUnsupportedReason {
            return runtimeUnsupportedReason
        }

        switch backend {
        case .gaussian:
            if kind == .injectFock || kind == .injectCat {
                return "disabled-by-backend: gaussian path"
            }
        case .fock:
            if !fockRuntimeSupportedKinds.contains(kind) {
                return "disabled-by-backend: fock path"
            }
        case .hybrid:
            break
        }

        return nil
    }

    var runtimeEngineUnavailableReason: String? {
        nil
    }

    private func resolveRuntimeExecutionEngine(action: String) -> RuntimeEngineSelection {
        _ = action
        return runtimeEngine
    }

    func nodeAt(mode: Int, slot: Int) -> CircuitNode? {
        nodes.first { $0.mode == mode && $0.slot == slot }
    }

    func selectNode(_ node: CircuitNode?) {
        selectedNodeID = node?.id
        selectedComponentID = nil
        selectedModeIndex = node?.mode
    }

    func selectMode(_ mode: Int?) {
        guard let mode else {
            selectedModeIndex = nil
            return
        }
        guard mode >= 0, mode < modeCount else { return }
        selectedModeIndex = mode
        selectedNodeID = nil
        selectedComponentID = nil
    }

    func handleDrop(kindRawValue: String, mode: Int, slot: Int) {
        if kindRawValue.hasPrefix(PhotonicComponentKind.dragPrefix) {
            let raw = String(kindRawValue.dropFirst(PhotonicComponentKind.dragPrefix.count))
            if let kind = PhotonicComponentKind(rawValue: raw) {
                addComponent(kind, mode: mode, slot: slot)
            }
            return
        }
        if kindRawValue.hasPrefix(Self.moveDragPrefix),
           let id = UUID(uuidString: String(kindRawValue.dropFirst(Self.moveDragPrefix.count))) {
            moveItem(id, toMode: mode, slot: slot)
            return
        }
        guard let kind = GateKind(rawValue: kindRawValue) else { return }
        guard disabledReason(for: kind) == nil else { return }
        if let component = photonic.component(at: mode, slot: slot) {
            statusText = "Cell is part of \(component.label); move or delete the component first."
            return
        }

        if let index = nodes.firstIndex(where: { $0.mode == mode && $0.slot == slot }) {
            nodes[index].kind = kind
            nodes[index].paramA = kind.defaultParamA
            nodes[index].paramB = kind.defaultParamB
            selectedNodeID = nodes[index].id
        } else {
            let node = CircuitNode(kind: kind, mode: mode, slot: slot)
            nodes.append(node)
            selectedNodeID = node.id
        }

        markDirty("Updated canvas from drag/drop")
        validateAction()
    }

    func addModeLane() {
        modeCount += 1
        markDirty("Added mode lane")
        validateAction()
    }

    func addSlotColumn() {
        guard slotCount < Self.maxSlotCount else {
            statusText = "Slot count already at maximum (\(Self.maxSlotCount))."
            return
        }
        slotCount += 1
    }

    func removeSlotColumn() {
        guard slotCount > 1 else {
            statusText = "Slot count already at minimum (1)."
            return
        }
        slotCount -= 1
    }

    func deleteModeLane(_ mode: Int) {
        guard modeCount > 1 else { return }
        guard mode >= 0, mode < modeCount else { return }

        nodes.removeAll { $0.mode == mode }

        for index in nodes.indices {
            if nodes[index].mode > mode {
                nodes[index].mode -= 1
            }
        }

        photonic.components.removeAll { $0.modes.contains(mode) }
        for index in photonic.components.indices where photonic.components[index].mode > mode {
            photonic.components[index].mode -= 1
        }
        if let selectedComponentID, !photonic.components.contains(where: { $0.id == selectedComponentID }) {
            self.selectedComponentID = nil
        }

        modeCount -= 1

        if let selectedNodeID, !nodes.contains(where: { $0.id == selectedNodeID }) {
            self.selectedNodeID = nodes.first?.id
        }

        if let selectedModeIndex {
            if selectedModeIndex == mode {
                self.selectedModeIndex = max(0, min(mode, modeCount - 1))
            } else if selectedModeIndex > mode {
                self.selectedModeIndex = max(0, min(selectedModeIndex - 1, modeCount - 1))
            }
        }

        markDirty("Deleted mode lane \(mode)")
        validateAction()
    }

    func deleteSelection() {
        if let selectedComponentID, let index = photonic.components.firstIndex(where: { $0.id == selectedComponentID }) {
            let removed = photonic.components.remove(at: index)
            self.selectedComponentID = nil
            self.selectedModeIndex = removed.mode
            markDirty("Deleted \(removed.label) (\(removed.kind.displayName)) at mode \(removed.mode), slot \(removed.slot)")
            validateAction()
            return
        }

        if let selectedNodeID, let index = nodes.firstIndex(where: { $0.id == selectedNodeID }) {
            let removed = nodes.remove(at: index)
            self.selectedNodeID = nil
            self.selectedModeIndex = removed.mode
            markDirty("Deleted \(removed.kind.displayName) at mode \(removed.mode), slot \(removed.slot)")
            validateAction()
            return
        }

        if let selectedModeIndex = validSelectedModeIndex {
            deleteModeLane(selectedModeIndex)
            return
        }

        if selectedModeIndex != nil {
            self.selectedModeIndex = nil
        }

        statusText = "No selected component or mode to delete."
    }

    var selectedNode: CircuitNode? {
        guard let selectedNodeID else { return nil }
        return nodes.first(where: { $0.id == selectedNodeID })
    }

    func updateSelectedPrimaryParam(_ value: Double) {
        guard let selectedNodeID, let idx = nodes.firstIndex(where: { $0.id == selectedNodeID }) else { return }
        nodes[idx].paramA = value
        markDirty("Updated gate parameter")
        validateAction()
    }

    func updateSelectedSecondaryParam(_ value: Double) {
        guard let selectedNodeID, let idx = nodes.firstIndex(where: { $0.id == selectedNodeID }) else { return }
        nodes[idx].paramB = value
        markDirty("Updated gate parameter")
        validateAction()
    }

    func loadSelectedScientificCircuitPreset() {
        guard let preset = selectedScientificCircuitPreset else {
            statusText = "No scientific preset selected."
            appendRunOutput(statusText)
            return
        }

        isApplyingContext = true
        modeCount = max(1, preset.modeCount)
        slotCount = max(1, preset.slotCount)
        nodes = preset.nodes
        photonic = PhotonicLayout()
        selectedComponentID = nil
        clickStatistics = nil
        selectedNodeID = nodes.first?.id
        selectedModeIndex = nodes.first?.mode
        backend = preset.recommendedBackend
        seed = preset.suggestedSeed
        circuitJSONPath = "scientific://\(preset.id)"
        isApplyingContext = false

        clearMonteCarloResults()
        lastRunResponse = nil
        lastTraceResponse = nil
        runtimeParitySummary = nil
        stateHealthSummary = nil
        bosonicSignoffSummary = nil
        runtimePhase = .standby
        rightInspectorTab = .circuitConfigInspector
        bottomTab = .validationConsole

        markDirty("Loaded scientific preset \(preset.title)")
        statusText = "Scientific preset loaded: \(preset.title)"
        appendRunOutput("Scientific preset loaded: \(preset.title)")
        appendRunOutput("Citation: \(preset.citation)")
        appendRunOutput("DOI: \(preset.doiURL)")
        appendAudit("Loaded scientific preset \(preset.id)")
        validateAction()
    }

    func analyzeAction() {
        if (lastTraceResponse?.frames ?? []).isEmpty && lastRunResponse == nil {
            statusText = "No run data yet. Run the circuit to populate analysis graphs."
            appendRunOutput(statusText)
        } else if (lastTraceResponse?.frames ?? []).isEmpty {
            statusText = "Run data available; trace frames unavailable."
        } else {
            statusText = "Analysis ready"
        }
        isAnalysisPopupPresented = true
        appendAudit("Analysis action")
    }

    func clearMonteCarloResults() {
        monteCarloRunResponses.removeAll()
        monteCarloTraceResponses.removeAll()
        monteCarloCompletedSamples = 0
        monteCarloLastRunTimestamp = nil
        appendAudit("Cleared Monte Carlo analysis")
    }

    func importCalibratedNoiseProfile() {
        guard let sourceURL = CLIService.promptForNoiseProfileOpenURL(
            existingURL: calibratedNoiseProfilePath.map { URL(fileURLWithPath: $0) }
        ) else {
            statusText = "Calibrated profile import canceled"
            appendRunOutput("Calibrated profile import canceled.")
            return
        }

        do {
            let loadedProfile = try CLIService.loadCalibratedNoiseProfile(from: sourceURL)
            if let declaredModes = loadedProfile.modeCount, declaredModes < 1 {
                throw CLIRunnerError.invalidNoiseProfile("`mode_count` must be >= 1 when provided.")
            }
            calibratedNoiseProfile = loadedProfile
            calibratedNoiseProfilePath = sourceURL.path
            useCalibratedNoiseProfile = true
            clearMonteCarloResults()
            statusText = "Calibrated profile loaded: \(loadedProfile.deviceName)"
            appendRunOutput(
                "Calibrated profile loaded: \(loadedProfile.deviceName) [\(loadedProfile.deviceID)] from \(sourceURL.lastPathComponent)"
            )
            if let warning = calibratedTensorValidationWarning(loadedProfile, modeCount: modeCount) {
                appendRunOutput("Calibrated profile warning: \(warning)")
            }
            appendAudit("Imported calibrated noise profile")
        } catch {
            statusText = "Calibrated profile import failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            appendAudit("Calibrated profile import failed")
            bottomTab = .runOutputPanel
        }
    }

    func clearCalibratedNoiseProfile() {
        calibratedNoiseProfile = nil
        calibratedNoiseProfilePath = nil
        useCalibratedNoiseProfile = false
        clearMonteCarloResults()
        statusText = "Calibrated profile cleared"
        appendRunOutput("Calibrated profile cleared.")
        appendAudit("Cleared calibrated noise profile")
    }

    func runMonteCarloAnalysis() async {
        guard !isMonteCarloRunning else { return }

        validateAction()
        if validationIssues.contains(where: { $0.severity == .error }) {
            statusText = "Monte Carlo blocked: fix validation errors first."
            appendRunOutput(statusText)
            bottomTab = .validationConsole
            return
        }

        let runtimeEngineForExecution = resolveRuntimeExecutionEngine(action: "monte-carlo")

        let requestedSamples = noiseModel.sampleCount
        let sampleCount = max(4, min(requestedSamples, 128))
        let profileRef = currentFoundryProfileRef()
        let baseNodes = nodes
        let backendValue = backend
        let roleValue = userRole
        let environmentValue = environment
        let modeCountValue = modeCount
        let seedValue = seed
        let cutoffValue = cutoff
        let schemaVersionValue = schemaVersion
        let foundryProfileValue = foundryProfile
        let profileID = profileRef?.profileID
        let profileVersion = profileRef?.version
        let activeCalibration = useCalibratedNoiseProfile ? calibratedNoiseProfile : nil
        let photonicValue = photonic

        isMonteCarloRunning = true
        runtimePhase = .running
        monteCarloCompletedSamples = 0
        monteCarloRunResponses.removeAll(keepingCapacity: true)
        monteCarloTraceResponses.removeAll(keepingCapacity: true)
        appendAudit("Monte Carlo analysis started (\(sampleCount) samples)")
        appendRunOutput("Monte Carlo: started \(sampleCount) samples.")
        appendRunOutput("Monte Carlo runtime engine: \(runtimeEngineForExecution.rawValue)")
        if let activeCalibration {
            appendRunOutput(
                "Monte Carlo calibration: device=\(activeCalibration.deviceName) id=\(activeCalibration.deviceID)"
            )
        }

        var rng: any RandomNumberGenerator = SeededGenerator(seed: resolvedBaseSeed(seedValue))

        do {
            for sampleIndex in 0..<sampleCount {
                let perturbed = perturbNodesForMonteCarlo(
                    baseNodes,
                    noiseModel: noiseModel,
                    calibratedProfile: activeCalibration,
                    sampleIndex: sampleIndex,
                    modeCount: modeCountValue,
                    rng: &rng
                )
                let sampleSeed = monteCarloSeed(baseSeed: seedValue, sampleIndex: sampleIndex, rng: &rng)
                let perturbedPhotonic = perturbPhotonicForMonteCarlo(
                    photonicValue,
                    noiseModel: noiseModel,
                    calibratedProfile: activeCalibration,
                    sampleIndex: sampleIndex,
                    modeCount: modeCountValue,
                    rng: &rng
                )

                let runtimeURL = try CLIService.materializeRuntimeCircuitInput(
                    nodes: perturbed,
                    modeCount: modeCountValue,
                    backend: backendValue,
                    seed: sampleSeed,
                    cutoff: cutoffValue,
                    schemaVersion: schemaVersionValue,
                    foundryProfile: foundryProfileValue,
                    environment: environmentValue,
                    foundryProfileID: profileID,
                    foundryProfileVersion: profileVersion,
                    photonic: perturbedPhotonic
                )
                let jsonPath = runtimeURL.path

                let runResponse = try await Task.detached(priority: .userInitiated) {
                    try CLIService.runCircuit(
                        jsonPath: jsonPath,
                        backend: backendValue,
                        environment: environmentValue,
                        runtimeEngine: runtimeEngineForExecution
                    )
                }.value

                let traceResponse = try await Task.detached(priority: .userInitiated) {
                    try CLIService.loadTrace(
                        jsonPath: jsonPath,
                        backend: backendValue,
                        role: roleValue,
                        environment: environmentValue,
                        runtimeEngine: runtimeEngineForExecution
                    )
                }.value

                monteCarloRunResponses.append(runResponse)
                monteCarloTraceResponses.append(traceResponse)
                monteCarloCompletedSamples = sampleIndex + 1
            }

            if lastRunResponse == nil {
                lastRunResponse = monteCarloRunResponses.first
            }
            if lastTraceResponse == nil {
                lastTraceResponse = monteCarloTraceResponses.first
            }

            monteCarloLastRunTimestamp = Date()
            runtimePhase = .finished
            statusText = "Monte Carlo completed (\(sampleCount) samples)."
            appendRunOutput(statusText)
            appendAudit("Monte Carlo analysis completed")
        } catch {
            runtimePhase = .standby
            statusText = "Monte Carlo failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            appendAudit("Monte Carlo analysis failed")
        }

        isMonteCarloRunning = false
    }

    func issues(for node: CircuitNode) -> [ValidationIssue] {
        let prefix = issueLocationPrefix(for: node)
        return validationIssues.filter { $0.location.hasPrefix(prefix) }
    }

    func validationSeverity(for node: CircuitNode) -> ValidationSeverity? {
        let scoped = issues(for: node)
        if scoped.contains(where: { $0.severity == .error }) {
            return .error
        }
        if scoped.contains(where: { $0.severity == .warning }) {
            return .warning
        }
        if scoped.contains(where: { $0.severity == .info }) {
            return .info
        }
        return nil
    }

    func validateAction() {
        var issues: [ValidationIssue] = []

        for node in nodes {
            let location = issueLocation(for: node)

            if let reason = disabledReason(for: node.kind) {
                issues.append(
                    ValidationIssue(
                        severity: .error,
                        code: "POLICY_DISABLED_GATE",
                        message: reason,
                        location: location
                    )
                )
            }

            if (node.kind == .squeeze || node.kind == .sourceSqueezed) && node.paramA > 1.5 {
                issues.append(
                    ValidationIssue(
                        severity: .warning,
                        code: "GATE_SQUEEZE_RANGE",
                        message: "Squeeze factor r should be <= 1.50",
                        location: location
                    )
                )
            }

            if let irIssue = irValidationIssue(for: node) {
                issues.append(
                    irIssue
                )
            }
        }

        if backend == .fock, modeCount > 1 {
            issues.append(
                ValidationIssue(
                    severity: .error,
                    code: "BACKEND_MODE_LIMIT",
                    message: "Fock backend currently supports only single-mode circuits.",
                    location: "Circuit"
                )
            )
        }

        let trimmedSeed = seed.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedSeed.isEmpty, UInt64(trimmedSeed) == nil {
            issues.append(
                ValidationIssue(
                    severity: .error,
                    code: "SEED_INVALID",
                    message: "Seed must be an unsigned 64-bit integer (0...\(UInt64.max)).",
                    location: "Circuit Config Inspector"
                )
            )
        }

        if !projects.contains(project) {
            issues.append(
                ValidationIssue(
                    severity: .error,
                    code: "CONTEXT_PROJECT_INVALID",
                    message: "Project '\(project)' does not belong to workspace '\(workspace)'.",
                    location: "GlobalTopBar"
                )
            )
        }

        if environment == .prod {
            if selectedKPIPolicy == nil {
                issues.append(
                    ValidationIssue(
                        severity: .error,
                        code: "PROD_KPI_POLICY_REQUIRED",
                        message: "Prod environment requires an explicit KPI policy selection.",
                        location: "KPI Policy"
                    )
                )
            }

            if userRole != .approver && userRole != .admin {
                issues.append(
                    ValidationIssue(
                        severity: .error,
                        code: "PROD_ROLE_REQUIRED",
                        message: "Prod environment requires role approver or admin.",
                        location: "GlobalTopBar"
                    )
                )
            }

            if approvedProdFoundryProfiles.isEmpty {
                issues.append(
                    ValidationIssue(
                        severity: .warning,
                        code: "PROD_PROFILE_APPROVAL_UNAVAILABLE",
                        message: "Foundry registry approvals are unavailable; prod profile verification is degraded.",
                        location: "Foundry Profile"
                    )
                )
            } else if !approvedProdFoundryProfiles.contains(foundryProfile) {
                issues.append(
                    ValidationIssue(
                        severity: .error,
                        code: "PROD_PROFILE_NOT_APPROVED",
                        message: "Foundry profile '\(foundryProfile)' is not approved for prod.",
                        location: "Foundry Profile"
                    )
                )
            }

            if currentFoundryProfileRef() == nil {
                issues.append(
                    ValidationIssue(
                        severity: .error,
                        code: "PROD_PROFILE_REF_MISSING",
                        message: "Foundry profile '\(foundryProfile)' is missing registry profile_id/version mapping.",
                        location: "Foundry Profile"
                    )
                )
            }
        }

        if environment == .stage, foundryProfile == "experimental-lab-v1" {
            issues.append(
                ValidationIssue(
                    severity: .warning,
                    code: "STAGE_PROFILE_EXPERIMENTAL",
                    message: "Using experimental profile in stage environment.",
                    location: "Foundry Profile"
                )
            )
        }

        do {
            try CLIService.validateRuntimeCircuit(
                nodes: nodes,
                modeCount: modeCount,
                backend: backend,
                photonic: photonic
            )
        } catch {
            issues.append(
                ValidationIssue(
                    severity: .error,
                    code: "RUNTIME_PAYLOAD_INVALID",
                    message: error.localizedDescription,
                    location: "Runtime payload"
                )
            )
        }

        if environment == .prod, requiresBosonicSignoff, lastRunResponse != nil {
            if let summary = bosonicSignoffSummary, summary.status != .pass {
                let failedTitles = summary.checks
                    .filter { !$0.passed }
                    .map(\.title)
                    .joined(separator: ", ")
                let failedText = failedTitles.isEmpty ? "criteria pending" : failedTitles
                issues.append(
                    ValidationIssue(
                        severity: .warning,
                        code: "BOSONIC_SIGNOFF_INCOMPLETE",
                        message: "Bosonic signoff is incomplete (\(summary.passedChecks)/\(summary.requiredChecks)): \(failedText).",
                        location: "Provenance Inspector"
                    )
                )
            } else if bosonicSignoffSummary == nil {
                issues.append(
                    ValidationIssue(
                        severity: .warning,
                        code: "BOSONIC_SIGNOFF_PENDING",
                        message: "Bosonic signoff is pending. Run the circuit to generate objective signoff checks.",
                        location: "Provenance Inspector"
                    )
                )
            }
        }

        if issues.isEmpty {
            issues.append(
                ValidationIssue(
                    severity: .info,
                    code: "VALIDATION_OK",
                    message: "No validation issues detected.",
                    location: "Circuit"
                )
            )
        }

        issues.append(contentsOf: photonicValidationIssues())

        validationIssues = issues
        statusText = "Validation complete"
        appendAudit("Validate action")
        appendRunOutput("Validation completed (\(issues.count) issue(s)).")
        bottomTab = .validationConsole
    }

    func compileAction() {
        runtimePhase = .compiling
        do {
            let runtimeEngineForExecution = resolveRuntimeExecutionEngine(action: "compile")
            let inputPath = try resolveRuntimeInputPath()
            let profileRefText: String
            if let profileRef = currentFoundryProfileRef() {
                profileRefText = "\(profileRef.profileID):v\(profileRef.version)"
            } else {
                profileRefText = "n/a"
            }
            appendRunOutput(
                "Context: workspace=\(workspace) project=\(project) environment=\(environment.rawValue) role=\(userRole.rawValue)"
            )
            appendRunOutput("Compile runtime engine: \(runtimeEngineForExecution.rawValue)")
            appendRunOutput(
                "Compile: backend=\(backend.rawValue) gates=\(nodes.count) components=\(photonic.components.count) schema=\(schemaVersion) foundry_profile=\(foundryProfile) profile_ref=\(profileRefText)"
            )
            appendRunOutput("Compile input ready: \(inputPath)")
            statusText = "Compile completed"
            runtimePhase = .finished
            appendAudit("Compile action")
            bottomTab = .runOutputPanel
        } catch {
            statusText = "Compile failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            runtimePhase = .standby
            bottomTab = .runOutputPanel
        }
    }

    func runAction() async {
        validateAction()
        if validationIssues.contains(where: { $0.severity == .error }) {
            statusText = "Run blocked: fix validation errors first."
            appendRunOutput(statusText)
            presentRunBlockedAlert()
            runtimePhase = .standby
            bottomTab = .validationConsole
            return
        }

        isRunning = true
        runtimePhase = .running
        statusText = "Running..."
        runtimeParitySummary = nil
        stateHealthSummary = nil
        bosonicSignoffSummary = nil
        appendAudit("Run action")

        do {
            let runtimeEngineForExecution = resolveRuntimeExecutionEngine(action: "run")
            if environment == .prod, selectedKPIPolicy == nil {
                throw CLIRunnerError.commandFailed("Prod environment requires an explicit KPI policy selection before run.")
            }
            let profileRef = currentFoundryProfileRef()
            let nodesValue = nodes
            let backendValue = backend
            let roleValue = userRole
            let environmentValue = environment
            let modeCountValue = modeCount
            let seedValue = seed
            let cutoffValue = cutoff
            let schemaVersionValue = schemaVersion
            let foundryProfileValue = foundryProfile
            let noiseModelValue = noiseModel
            let activeCalibration = useCalibratedNoiseProfile ? calibratedNoiseProfile : nil
            let jsonPath = try resolveRuntimeInputPath()
            appendRunOutput(
                "Runtime context: workspace=\(workspace) project=\(project) environment=\(environment.rawValue) role=\(userRole.rawValue)"
            )
            appendRunOutput("Run runtime engine: \(runtimeEngineForExecution.rawValue)")
            appendRunOutput("Runtime input: \(jsonPath)")

            let alternateRuntime = pairedRuntimeEngine(for: runtimeEngineForExecution)
            let runResponse = try await Task.detached(priority: .userInitiated) {
                try CLIService.runCircuit(
                    jsonPath: jsonPath,
                    backend: backendValue,
                    environment: environmentValue,
                    runtimeEngine: runtimeEngineForExecution
                )
            }.value

            let traceResponse = try await Task.detached(priority: .userInitiated) {
                try CLIService.loadTrace(
                    jsonPath: jsonPath,
                    backend: backendValue,
                    role: roleValue,
                    environment: environmentValue,
                    runtimeEngine: runtimeEngineForExecution
                )
            }.value

            let alternateRunResult = await Task.detached(priority: .utility) { () -> Result<RunResponse, Error> in
                do {
                    let response = try CLIService.runCircuit(
                        jsonPath: jsonPath,
                        backend: backendValue,
                        environment: environmentValue,
                        runtimeEngine: alternateRuntime
                    )
                    return .success(response)
                } catch {
                    return .failure(error)
                }
            }.value

            lastRunResponse = runResponse
            lastTraceResponse = traceResponse
            statusText = "Run completed"
            runtimePhase = .finished

            let photonText: String
            if let value = runResponse.meanPhotonNumber {
                photonText = String(format: "%.4f", value)
            } else {
                photonText = "n/a"
            }

            appendRunOutput("Run: status=success backend=\(runResponse.backend ?? "n/a") mean_photon_number=\(photonText)")
            appendRunOutput("Trace: backend=\(traceResponse.backend ?? "n/a") frame_count=\(traceResponse.traceFrameCount ?? 0)")
            if let representation = runResponse.finalState?.representation {
                appendRunOutput("State: representation=\(representation)")
            }
            updateClickStatistics(from: runResponse)

            switch alternateRunResult {
            case .success(let alternateRunResponse):
                let summary = buildRuntimeParitySummary(
                    selectedRuntime: runtimeEngineForExecution,
                    selectedResponse: runResponse,
                    referenceRuntime: alternateRuntime,
                    referenceResponse: alternateRunResponse
                )
                runtimeParitySummary = summary
                appendRunOutput(
                    "Runtime parity: \(summary.status.title) selected=\(summary.selectedRuntime.rawValue) reference=\(summary.referenceRuntime.rawValue) \(summary.detail)"
                )
            case .failure(let error):
                runtimeParitySummary = RuntimeParitySummary(
                    status: .unmatched,
                    selectedRuntime: runtimeEngineForExecution,
                    referenceRuntime: alternateRuntime,
                    selectedBackendVersion: runResponse.provenance?.backendVersion ?? "n/a",
                    referenceBackendVersion: "unavailable",
                    meanPhotonDelta: nil,
                    stateDeltaMax: nil,
                    measurementDelta: nil,
                    detail: "Reference runtime unavailable: \(error.localizedDescription)"
                )
                appendRunOutput("Runtime parity: UNMATCHED reference runtime unavailable (\(alternateRuntime.rawValue)).")
            }
            let robustnessContext = RobustnessContext(
                nodes: nodesValue,
                modeCount: modeCountValue,
                backend: backendValue,
                seed: seedValue,
                cutoff: cutoffValue,
                schemaVersion: schemaVersionValue,
                foundryProfile: foundryProfileValue,
                environment: environmentValue,
                foundryProfileID: profileRef?.profileID,
                foundryProfileVersion: profileRef?.version,
                runtimeEngine: runtimeEngineForExecution,
                noiseModel: noiseModelValue,
                calibratedProfile: activeCalibration,
                photonic: photonic
            )
            let kpiPolicy = selectedKPIPolicy

            let healthSummary = await buildStateHealthSummary(
                runResponse: runResponse,
                paritySummary: runtimeParitySummary,
                robustnessContext: robustnessContext,
                kpiPolicy: kpiPolicy
            )
            stateHealthSummary = healthSummary
            let signoffSummary = buildBosonicSignoffSummary(
                healthSummary: healthSummary,
                paritySummary: runtimeParitySummary
            )
            bosonicSignoffSummary = signoffSummary
            appendRunOutput(
                "State health: \(healthSummary.status.title) validity=\(healthSummary.validity.title) confidence=\(healthSummary.confidence.title) robustness=\(healthSummary.robustness.status.title) kpi=\(healthSummary.kpi.status.title) checks=\(healthSummary.checksCompleted) issues=\(healthSummary.issueCount)"
            )
            if let signoffSummary {
                appendRunOutput(
                    "Bosonic signoff: \(signoffSummary.status.title) checks=\(signoffSummary.passedChecks)/\(signoffSummary.requiredChecks) \(signoffSummary.detail)"
                )
            }
            bottomTab = .runOutputPanel
        } catch {
            statusText = "Run failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            runtimePhase = .standby
            bottomTab = .runOutputPanel
        }

        isRunning = false
    }

    func exportAction() {
        do {
            let url = try CLIService.exportCircuitSnapshot(
                nodes: nodes,
                metadata: snapshotMetadata()
            )
            lastExportPath = url.path
            appendRunOutput("Export: \(url.path)")
            markClean("Export completed")
            appendAudit("Export action")
            bottomTab = .runOutputPanel
        } catch {
            statusText = "Export failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
        }
    }

    func saveAction() {
        if let lastSavedDocumentURL {
            persistCircuitDocument(to: lastSavedDocumentURL, format: nil, actionName: "Save")
            return
        }
        saveAsAction()
    }

    func newAction() {
        isApplyingContext = true
        modeCount = 4
        slotCount = 6
        nodes = []
        photonic = PhotonicLayout()
        selectedComponentID = nil
        clickStatistics = nil
        selectedNodeID = nil
        selectedModeIndex = nil
        isApplyingContext = false

        lastSavedDocumentURL = nil
        lastSavedDocumentPath = nil
        clearMonteCarloResults()
        runtimeParitySummary = nil
        stateHealthSummary = nil
        bosonicSignoffSummary = nil
        appendRunOutput("New circuit initialized.")
        appendAudit("New action")
        markClean("New circuit ready")
        runtimePhase = .standby
        validateAction()
        bottomTab = .validationConsole
    }

    func openAction() {
        guard let sourceURL = CLIService.promptForCircuitOpenURL(existingURL: lastSavedDocumentURL) else {
            statusText = "Open canceled"
            appendRunOutput("Open canceled.")
            runtimePhase = .standby
            return
        }
        openDocument(at: sourceURL)
    }

    /// Open the file named on the command line (`schrosim-studio <file>`), if any.
    func openLaunchArgumentIfPresent() {
        guard !didHandleLaunchArgument else { return }
        didHandleLaunchArgument = true
        let candidates = CommandLine.arguments.dropFirst().filter { !$0.hasPrefix("-") }
        guard let path = candidates.last else { return }
        let url = URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
        guard FileManager.default.fileExists(atPath: url.path) else {
            appendRunOutput("Launch file not found: \(url.path)")
            return
        }
        openDocument(at: url)
    }

    func openDocument(at sourceURL: URL) {
        do {
            let document = try CLIService.loadCircuitDocument(from: sourceURL)
            if document.slotCount > Self.maxSlotCount || (document.photonic?.maxSlot ?? -1) >= Self.maxSlotCount {
                throw CLIRunnerError.invalidCircuitDocument(
                    "Circuit needs \(max(document.slotCount, (document.photonic?.maxSlot ?? 0) + 1)) columns; Studio shows at most \(Self.maxSlotCount)."
                )
            }
            applyLoadedCircuit(document)
            for note in document.importNotes {
                appendRunOutput(note)
            }
            clearMonteCarloResults()
            runtimeParitySummary = nil
            stateHealthSummary = nil
            bosonicSignoffSummary = nil
            validateAction()
            if document.importNotes.isEmpty {
                lastSavedDocumentURL = sourceURL
                lastSavedDocumentPath = sourceURL.path
            } else {
                // Imported netlists and IR files are sources, not Studio documents: Save asks for a new file.
                lastSavedDocumentURL = nil
                lastSavedDocumentPath = nil
            }
            appendRunOutput("Open: \(sourceURL.path)")
            appendAudit("Open action")
            markClean("Opened circuit")
            runtimePhase = .standby
            bottomTab = .validationConsole
        } catch {
            statusText = "Open failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            runtimePhase = .standby
            bottomTab = .runOutputPanel
        }
    }

    func saveAsAction() {
        let suggestedBaseName = suggestedCircuitDocumentBaseName()
        guard let destination = CLIService.promptForCircuitSaveDestination(
            suggestedBaseName: suggestedBaseName,
            existingURL: lastSavedDocumentURL
        ) else {
            statusText = "Save canceled"
            appendRunOutput("Save canceled.")
            return
        }
        persistCircuitDocument(to: destination.url, format: destination.format, actionName: "Save As")
    }

    private func persistCircuitDocument(to url: URL, format: CLIService.CircuitSaveFormat?, actionName: String) {
        do {
            let savedURL = try CLIService.saveCircuitDocument(
                nodes: nodes,
                modeCount: modeCount,
                slotCount: slotCount,
                metadata: snapshotMetadata(),
                to: url,
                format: format,
                photonic: photonic
            )
            lastSavedDocumentURL = savedURL
            lastSavedDocumentPath = savedURL.path
            appendRunOutput("\(actionName): \(savedURL.path)")
            markClean("\(actionName) completed")
            appendAudit("\(actionName) action")
            bottomTab = .runOutputPanel
        } catch {
            statusText = "\(actionName) failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            bottomTab = .runOutputPanel
        }
    }

    private func applyLoadedCircuit(_ document: CLIService.CircuitSnapshotDocument) {
        isApplyingContext = true
        defer { isApplyingContext = false }

        if let workspace = document.workspace, workspaces.contains(workspace) {
            self.workspace = workspace
        }

        if let project = document.project {
            let available = availableProjects(for: self.workspace)
            if available.contains(project) {
                self.project = project
            }
        }

        if let environment = document.environment {
            self.environment = environment
        }

        if let userRole = document.userRole {
            self.userRole = userRole
        }

        if let backend = document.backend {
            self.backend = backend
        }

        if let runtimeEngine = document.runtimeEngine {
            self.runtimeEngine = runtimeEngine
        }

        if let seed = document.seed, !seed.isEmpty {
            self.seed = seed
        }

        if let cutoff = document.cutoff {
            self.cutoff = max(1, cutoff)
        }

        if !document.schemaVersion.isEmpty {
            self.schemaVersion = document.schemaVersion
        }

        if let foundryProfile = document.foundryProfile, !foundryProfile.isEmpty {
            if !foundryProfiles.contains(foundryProfile) {
                foundryProfiles.append(foundryProfile)
            }
            self.foundryProfile = foundryProfile
        }

        if let policyID = document.kpiPolicyID, kpiPolicies.contains(where: { $0.id == policyID }) {
            selectedKPIPolicyID = policyID
        }

        let nodes = document.nodes
        let derivedModeCount = max(1, (nodes.map(\.mode).max() ?? -1) + 1)
        let derivedSlotCount = max(1, (nodes.map(\.slot).max() ?? -1) + 1)

        self.modeCount = max(document.modeCount, derivedModeCount)
        self.slotCount = max(document.slotCount, derivedSlotCount)
        self.photonic = document.photonic ?? PhotonicLayout()
        self.modeCount = max(self.modeCount, self.photonic.maxMode + 1)
        self.slotCount = min(max(self.slotCount, self.photonic.maxSlot + 1), Self.maxSlotCount)
        self.nodes = nodes
        self.selectedNodeID = nodes.first?.id
        self.selectedComponentID = nil
        self.selectedModeIndex = nodes.first?.mode
        self.clickStatistics = nil
    }

    private func resolveRuntimeInputPath() throws -> String {
        if !nodes.isEmpty || !photonic.isEmpty {
            let profileRef = currentFoundryProfileRef()
            let runtimeURL = try CLIService.materializeRuntimeCircuitInput(
                nodes: nodes,
                modeCount: modeCount,
                backend: backend,
                seed: seed,
                cutoff: cutoff,
                schemaVersion: schemaVersion,
                foundryProfile: foundryProfile,
                environment: environment,
                foundryProfileID: profileRef?.profileID,
                foundryProfileVersion: profileRef?.version,
                photonic: photonic
            )
            return runtimeURL.path
        }

        let trimmed = circuitJSONPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw CLIRunnerError.invalidRuntimeCircuit(
                "Canvas is empty and no JSON path is set. Provide Circuit JSON Path or add gates to the canvas."
            )
        }
        return trimmed
    }

    func clearRunOutput() {
        runOutput.removeAll()
        appendAudit("Cleared run output")
    }

    private func snapshotMetadata() -> [String: String] {
        let profileRef = currentFoundryProfileRef()
        let kpiPolicy = selectedKPIPolicy
        return [
            "schema_version": schemaVersion,
            "runtime_engine": runtimeEngine.rawValue,
            "backend": backend.rawValue,
            "seed": seed,
            "cutoff": String(cutoff),
            "foundry_profile": foundryProfile,
            "workspace": workspace,
            "project": project,
            "environment": environment.rawValue,
            "role": userRole.rawValue,
            "foundry_profile_id": profileRef?.profileID ?? "",
            "foundry_profile_version": profileRef.map { String($0.version) } ?? "",
            "kpi_policy_id": kpiPolicy?.id ?? "",
            "kpi_policy_version": kpiPolicy.map { String($0.version) } ?? "",
        ]
    }

    private func suggestedCircuitDocumentBaseName() -> String {
        let workspaceToken = workspace.lowercased().replacingOccurrences(of: " ", with: "_")
        let projectToken = project.lowercased().replacingOccurrences(of: " ", with: "_")
        return "\(workspaceToken)_\(projectToken)_circuit"
    }

    private func currentFoundryProfileRef() -> FoundryProfileRef? {
        foundryProfileRefsByName[foundryProfile]
    }

    private static func loadFoundryRegistryCatalog() -> FoundryRegistryCatalog {
        let fallbackCatalog = FoundryRegistryCatalog(
            allProfileNames: fallbackFoundryProfiles,
            approvedProfileNames: ["studio-default-v1"],
            profileRefsByName: [:]
        )

        let registryURL = repoRootURL().appendingPathComponent("docs/config/foundry_registry.json")
        guard let data = try? Data(contentsOf: registryURL) else {
            return fallbackCatalog
        }

        guard let document = try? JSONDecoder().decode(FoundryRegistryDocument.self, from: data) else {
            return fallbackCatalog
        }

        var profileNames: [String] = []
        var approved = Set<String>()
        var refs: [String: FoundryProfileRef] = [:]

        for profile in document.profiles {
            let name = profile.spec.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { continue }

            profileNames.append(name)
            refs[name] = FoundryProfileRef(profileID: profile.profileID, version: profile.version)

            if profile.status.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "approved" {
                approved.insert(name)
            }
        }

        let names = uniqueOrdered(profileNames + fallbackFoundryProfiles)
        if approved.isEmpty {
            approved.insert("studio-default-v1")
        }

        return FoundryRegistryCatalog(
            allProfileNames: names,
            approvedProfileNames: approved,
            profileRefsByName: refs
        )
    }

    private static func loadKPIPolicyCatalog() -> [KPIPolicyDefinition] {
        let fallback = fallbackKPIPolicies
        let policyURL = repoRootURL().appendingPathComponent("docs/config/kpi_policies.json")
        guard let data = try? Data(contentsOf: policyURL) else {
            return fallback
        }

        guard let document = try? JSONDecoder().decode(KPIPolicyCatalogDocument.self, from: data) else {
            return fallback
        }

        let normalized = document.policies.filter { !$0.id.isEmpty && !$0.name.isEmpty }
        return normalized.isEmpty ? fallback : normalized
    }

    private static func uniqueOrdered(_ values: [String]) -> [String] {
        var seen = Set<String>()
        var ordered: [String] = []
        ordered.reserveCapacity(values.count)
        for value in values where seen.insert(value).inserted {
            ordered.append(value)
        }
        return ordered
    }

    private static func repoRootURL() -> URL {
        let fileURL = URL(fileURLWithPath: #filePath)
        return fileURL
            .deletingLastPathComponent() // schrosim-studio
            .deletingLastPathComponent() // Sources
            .deletingLastPathComponent() // core-swift
            .deletingLastPathComponent() // repo root
    }

    private func markDirty(_ reason: String) {
        // Invalidate run-derived diagnostics whenever the working configuration mutates.
        runtimeParitySummary = nil
        stateHealthSummary = nil
        bosonicSignoffSummary = nil
        isDirty = true
        statusText = "dirty: \(reason)"
    }

    private func markClean(_ reason: String) {
        isDirty = false
        statusText = reason
    }

    private func appendRunOutput(_ message: String) {
        runOutput.append(message)
        if runOutput.count > 300 {
            runOutput.removeFirst(runOutput.count - 300)
        }
    }

    private func appendAudit(_ message: String) {
        auditTrail.append(message)
        if auditTrail.count > 300 {
            auditTrail.removeFirst(auditTrail.count - 300)
        }
    }

    private func issueLocationPrefix(for node: CircuitNode) -> String {
        "Mode \(node.mode), Slot \(node.slot)"
    }

    private func issueLocation(for node: CircuitNode) -> String {
        "\(issueLocationPrefix(for: node)) > \(node.kind.rawValue)"
    }

    private func enforceBackendForSelectedKPIPolicy() -> Bool {
        guard let policy = selectedKPIPolicy else { return false }
        guard let enforcedBackend = backendRequired(for: policy, currentBackend: backend) else { return false }

        showValidation = true
        bottomTab = .validationConsole

        guard backend != enforcedBackend else { return false }

        backend = enforcedBackend
        statusText = "Backend auto-switched to \(enforcedBackend.title) for KPI policy '\(policy.name)'."
        appendRunOutput(statusText)
        appendAudit("Backend auto-switched to \(enforcedBackend.rawValue) for policy \(policy.id)")
        return true
    }

    private func enforceKPIPolicyForSelectedBackend() -> Bool {
        guard let policy = preferredKPIPolicy(for: backend) else { return false }
        guard selectedKPIPolicyID != policy.id else { return false }

        showValidation = true
        bottomTab = .validationConsole

        selectedKPIPolicyID = policy.id
        statusText = "KPI policy auto-switched to '\(policy.name)' for \(backend.title) backend."
        appendRunOutput(statusText)
        appendAudit("KPI policy auto-switched to \(policy.id) for backend \(backend.rawValue)")
        return true
    }

    private func backendRequired(
        for policy: KPIPolicyDefinition,
        currentBackend: BackendSelection
    ) -> BackendSelection? {
        switch policy.targetRepresentation {
        case "fock_number_basis":
            return .fock
        case "gaussian_phase_space":
            return currentBackend == .fock ? .hybrid : nil
        default:
            return nil
        }
    }

    private func preferredKPIPolicy(for backend: BackendSelection) -> KPIPolicyDefinition? {
        switch backend {
        case .fock:
            return findPreferredKPIPolicy(
                preferredID: Self.cvFockValidationPolicyID,
                targetRepresentation: "fock_number_basis"
            )
        case .gaussian, .hybrid:
            if isQECPrototypeProject {
                return findPreferredKPIPolicy(
                    preferredID: Self.cvQECGaussianPolicyID,
                    targetRepresentation: "gaussian_phase_space"
                )
            }
            return findPreferredKPIPolicy(
                preferredID: Self.cvGaussianProductionPolicyID,
                targetRepresentation: "gaussian_phase_space"
            )
        }
    }

    private var isQECPrototypeProject: Bool {
        project.trimmingCharacters(in: .whitespacesAndNewlines).localizedCaseInsensitiveCompare("Quantum Error Correction") == .orderedSame
    }

    private func findPreferredKPIPolicy(
        preferredID: String,
        targetRepresentation: String
    ) -> KPIPolicyDefinition? {
        if let exactMatch = kpiPolicies.first(where: { $0.id == preferredID }) {
            return exactMatch
        }
        return kpiPolicies.first { $0.targetRepresentation == targetRepresentation }
    }

    private func presentRunBlockedAlert() {
        let errorIssues = validationIssues.filter { $0.severity == .error }
        if errorIssues.isEmpty {
            runBlockedAlertMessage = "Validation failed. Check your gates."
        } else {
            let preview = errorIssues.prefix(4).map { "[\($0.code)] \($0.message)" }.joined(separator: "\n")
            runBlockedAlertMessage = "Error, check your gates.\n\n\(preview)"
        }
        isRunBlockedAlertPresented = true
    }

    private func irValidationIssue(for node: CircuitNode) -> ValidationIssue? {
        guard node.kind == .loss || node.kind == .thermalLoss else {
            return nil
        }

        do {
            let circuit = try Circuit(modes: max(1, modeCount))
            switch node.kind {
            case .loss:
                try circuit.append(.loss(eta: node.paramA, mode: node.mode))
            case .thermalLoss:
                try circuit.append(.thermalLoss(eta: node.paramA, nTh: node.paramB, mode: node.mode))
            default:
                return nil
            }
            return nil
        } catch let error as IRValidationError {
            return ValidationIssue(
                severity: .error,
                code: "IR_VALIDATION",
                message: error.description,
                location: issueLocation(for: node)
            )
        } catch {
            return ValidationIssue(
                severity: .error,
                code: "IR_VALIDATION",
                message: String(describing: error),
                location: issueLocation(for: node)
            )
        }
    }

    private func perturbNodesForMonteCarlo(
        _ source: [CircuitNode],
        noiseModel: MonteCarloNoiseModel,
        calibratedProfile: CalibratedNoiseTensorProfile?,
        sampleIndex: Int,
        modeCount: Int,
        rng: inout any RandomNumberGenerator
    ) -> [CircuitNode] {
        var perturbed = source
        let resolvedModeCount = max(modeCount, 1)
        let driftModel = calibratedProfile?.driftModel ?? .none
        let driftScale = Double(max(sampleIndex, 0))

        let lossNoise = sampleCorrelatedModeNoise(
            modeCount: resolvedModeCount,
            fallbackSigma: noiseModel.lossEtaSigma,
            covariance: calibratedProfile?.correlations.lossEta,
            rng: &rng
        )
        let thermalNoise = sampleCorrelatedModeNoise(
            modeCount: resolvedModeCount,
            fallbackSigma: noiseModel.thermalNoiseSigma,
            covariance: calibratedProfile?.correlations.thermal,
            rng: &rng
        )
        let phaseNoise = sampleCorrelatedModeNoise(
            modeCount: resolvedModeCount,
            fallbackSigma: noiseModel.phaseSigmaRad,
            covariance: calibratedProfile?.correlations.phaseRad,
            rng: &rng
        )
        let displacementNoiseA = sampleCorrelatedModeNoise(
            modeCount: resolvedModeCount,
            fallbackSigma: noiseModel.displacementSigma,
            covariance: calibratedProfile?.correlations.displacement,
            rng: &rng
        )
        let displacementNoiseB = sampleCorrelatedModeNoise(
            modeCount: resolvedModeCount,
            fallbackSigma: noiseModel.displacementSigma,
            covariance: calibratedProfile?.correlations.displacement,
            rng: &rng
        )
        let etaDrift = driftModel.lossEtaPerSample * driftScale
        let thermalDrift = driftModel.thermalPerSample * driftScale
        let phaseDrift = driftModel.phaseRadPerSample * driftScale
        let displacementDrift = driftModel.displacementPerSample * driftScale
        let detectorHomodyneSigma = calibratedProfile?.detectorModel.homodyneSigma ?? 0.0
        let detectorHeterodyneSigma = calibratedProfile?.detectorModel.heterodyneSigma ?? 0.0

        for index in perturbed.indices {
            let mode = clamp(perturbed[index].mode, to: 0...(resolvedModeCount - 1))
            switch perturbed[index].kind {
            case .loss:
                perturbed[index].paramA = clamp(
                    perturbed[index].paramA + lossNoise[mode] + etaDrift,
                    to: 0.0...1.0
                )
            case .thermalLoss:
                perturbed[index].paramA = clamp(
                    perturbed[index].paramA + lossNoise[mode] + etaDrift,
                    to: 0.0...1.0
                )
                perturbed[index].paramB = max(
                    0.0,
                    perturbed[index].paramB + thermalNoise[mode] + thermalDrift
                )
            case .phase, .beamSplitter:
                perturbed[index].paramA += phaseNoise[mode] + phaseDrift
            case .displace, .sourceCoherent:
                perturbed[index].paramA += displacementNoiseA[mode] + displacementDrift
                perturbed[index].paramB += displacementNoiseB[mode] + displacementDrift
            case .measureHomodyne:
                perturbed[index].paramA += sampleGaussian(sigma: detectorHomodyneSigma, rng: &rng)
            case .measureHeterodyne:
                // Proxy detector noise by a small phase-equivalent jitter near readout.
                perturbed[index].paramA += sampleGaussian(sigma: detectorHeterodyneSigma, rng: &rng)
            default:
                continue
            }
        }

        return perturbed
    }

    /// Perturb photonic components with the same per-mode phase and loss noise (and drift) as gates.
    /// Draws nothing when there are no components, so gate-only Monte Carlo runs keep their seeds.
    private func perturbPhotonicForMonteCarlo(
        _ layout: PhotonicLayout,
        noiseModel: MonteCarloNoiseModel,
        calibratedProfile: CalibratedNoiseTensorProfile?,
        sampleIndex: Int,
        modeCount: Int,
        rng: inout any RandomNumberGenerator
    ) -> PhotonicLayout {
        guard !layout.isEmpty else { return layout }
        let resolvedModeCount = max(modeCount, 1)
        let driftModel = calibratedProfile?.driftModel ?? .none
        let driftScale = Double(max(sampleIndex, 0))
        let phase = sampleCorrelatedModeNoise(
            modeCount: resolvedModeCount,
            fallbackSigma: noiseModel.phaseSigmaRad,
            covariance: calibratedProfile?.correlations.phaseRad,
            rng: &rng
        )
        let eta = sampleCorrelatedModeNoise(
            modeCount: resolvedModeCount,
            fallbackSigma: noiseModel.lossEtaSigma,
            covariance: calibratedProfile?.correlations.lossEta,
            rng: &rng
        )
        return layout.perturbed(by: PhotonicNoiseSample(
            phase: phase,
            eta: eta,
            phaseDrift: driftModel.phaseRadPerSample * driftScale,
            etaDrift: driftModel.lossEtaPerSample * driftScale
        ))
    }

    private func sampleCorrelatedModeNoise(
        modeCount: Int,
        fallbackSigma: Double,
        covariance: [[Double]]?,
        rng: inout any RandomNumberGenerator
    ) -> [Double] {
        let resolvedModeCount = max(modeCount, 1)
        var result = Array(repeating: 0.0, count: resolvedModeCount)

        guard fallbackSigma > 0 || covariance != nil else {
            return result
        }

        if fallbackSigma > 0 {
            for index in result.indices {
                result[index] = sampleGaussian(sigma: fallbackSigma, rng: &rng)
            }
        }

        guard
            let covariance,
            let normalized = normalizedCovarianceMatrix(covariance, modeCount: resolvedModeCount),
            let factor = choleskyLowerTriangular(normalized)
        else {
            return result
        }

        let n = factor.count
        var z = Array(repeating: 0.0, count: n)
        for index in 0..<n {
            z[index] = sampleGaussian(sigma: 1.0, rng: &rng)
        }

        for row in 0..<n {
            var sample = 0.0
            for col in 0...row {
                sample += factor[row][col] * z[col]
            }
            result[row] = sample
        }

        return result
    }

    private func calibratedTensorValidationWarning(
        _ profile: CalibratedNoiseTensorProfile,
        modeCount: Int
    ) -> String? {
        let effectiveModes = max(modeCount, 1)
        var warnings: [String] = []
        let tensors: [(String, [[Double]]?)] = [
            ("loss_eta", profile.correlations.lossEta),
            ("thermal", profile.correlations.thermal),
            ("phase_rad", profile.correlations.phaseRad),
            ("displacement", profile.correlations.displacement),
        ]

        for (name, matrix) in tensors {
            guard let matrix else { continue }
            guard !matrix.isEmpty else {
                warnings.append("\(name) tensor is empty")
                continue
            }
            let rows = matrix.count
            let cols = matrix.map(\.count).max() ?? 0
            if rows != cols {
                warnings.append("\(name) tensor is not square (\(rows)x\(cols))")
                continue
            }
            if rows < effectiveModes {
                warnings.append("\(name) tensor coverage \(rows) < current modes \(effectiveModes)")
            }
        }

        if warnings.isEmpty {
            return nil
        }
        return warnings.joined(separator: "; ")
    }

    private func normalizedCovarianceMatrix(
        _ covariance: [[Double]],
        modeCount: Int
    ) -> [[Double]]? {
        guard !covariance.isEmpty else { return nil }
        let rowCount = covariance.count
        guard rowCount > 0 else { return nil }
        let matrixSize = min(modeCount, rowCount)
        guard matrixSize > 0 else { return nil }

        for rowIndex in 0..<matrixSize {
            guard covariance[rowIndex].count >= matrixSize else {
                return nil
            }
        }

        var matrix = Array(repeating: Array(repeating: 0.0, count: matrixSize), count: matrixSize)
        for i in 0..<matrixSize {
            for j in 0..<matrixSize {
                let symmetric = 0.5 * (covariance[i][j] + covariance[j][i])
                matrix[i][j] = symmetric
            }
            if matrix[i][i] < 1e-12 {
                matrix[i][i] = 1e-12
            }
        }
        return matrix
    }

    private func choleskyLowerTriangular(_ matrix: [[Double]]) -> [[Double]]? {
        let n = matrix.count
        guard n > 0 else { return nil }

        var lower = Array(repeating: Array(repeating: 0.0, count: n), count: n)
        for i in 0..<n {
            for j in 0...i {
                var sum = matrix[i][j]
                if j > 0 {
                    for k in 0..<j {
                        sum -= lower[i][k] * lower[j][k]
                    }
                }

                if i == j {
                    if sum <= 1e-12 {
                        return nil
                    }
                    lower[i][j] = sqrt(sum)
                } else {
                    lower[i][j] = sum / lower[j][j]
                }
            }
        }
        return lower
    }

    private func monteCarloSeed(
        baseSeed: String,
        sampleIndex: Int,
        rng: inout any RandomNumberGenerator
    ) -> String {
        let base = UInt64(baseSeed.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        let jitter = UInt64.random(in: 0...999_999, using: &rng)
        let sampleOffset = UInt64(sampleIndex + 1)
        let resolved = base &+ sampleOffset &+ jitter
        return String(resolved)
    }

    private func resolvedBaseSeed(_ seed: String) -> UInt64 {
        let trimmed = seed.trimmingCharacters(in: .whitespacesAndNewlines)
        return UInt64(trimmed) ?? 1
    }

    private func sampleGaussian(
        sigma: Double,
        rng: inout any RandomNumberGenerator
    ) -> Double {
        guard sigma > 0 else { return 0.0 }
        var u1 = Double.random(in: 0..<1, using: &rng)
        if u1 < 1e-12 {
            u1 = 1e-12
        }
        let u2 = Double.random(in: 0..<1, using: &rng)
        let z = sqrt(-2.0 * log(u1)) * cos(2.0 * Double.pi * u2)
        return z * sigma
    }

    private func clamp(_ value: Double, to range: ClosedRange<Double>) -> Double {
        min(max(value, range.lowerBound), range.upperBound)
    }

    private func clamp(_ value: Int, to range: ClosedRange<Int>) -> Int {
        min(max(value, range.lowerBound), range.upperBound)
    }

    private func pairedRuntimeEngine(for engine: RuntimeEngineSelection) -> RuntimeEngineSelection {
        switch engine {
        case .swift:
            return .rust
        case .rust:
            return .swift
        }
    }

    private var requiresBosonicSignoff: Bool {
        if project.localizedCaseInsensitiveContains("boson") {
            return true
        }
        if circuitJSONPath.localizedCaseInsensitiveContains("boson") {
            return true
        }
        if let preset = selectedScientificCircuitPreset {
            if preset.id.localizedCaseInsensitiveContains("boson") {
                return true
            }
            if preset.title.localizedCaseInsensitiveContains("boson") {
                return true
            }
        }
        return false
    }

    private func buildBosonicSignoffSummary(
        healthSummary: StateHealthSummary?,
        paritySummary: RuntimeParitySummary?
    ) -> BosonicSignoffSummary? {
        guard requiresBosonicSignoff else {
            return nil
        }

        let checks: [BosonicSignoffCheck] = [
            BosonicSignoffCheck(
                key: "physical_validity",
                title: "Physical validity",
                passed: healthSummary?.validity == .valid,
                observed: healthSummary?.validity.title ?? "UNAVAILABLE",
                expected: StateValidityStatus.valid.title,
                detail: "Quantum state invariants and representation checks."
            ),
            BosonicSignoffCheck(
                key: "numerical_confidence",
                title: "Numerical confidence",
                passed: healthSummary?.confidence == .match,
                observed: healthSummary?.confidence.title ?? "UNAVAILABLE",
                expected: StateConfidenceStatus.match.title,
                detail: "Cross-runtime confidence from parity-equivalent outputs."
            ),
            BosonicSignoffCheck(
                key: "runtime_parity",
                title: "Runtime parity",
                passed: paritySummary?.status == .match,
                observed: paritySummary?.status.title ?? "UNAVAILABLE",
                expected: RuntimeParityStatus.match.title,
                detail: "Selected and reference runtimes must agree at strict tolerance."
            ),
            BosonicSignoffCheck(
                key: "noise_robustness",
                title: "Noise robustness",
                passed: healthSummary?.robustness.status == .robust,
                observed: healthSummary?.robustness.status.title ?? "UNAVAILABLE",
                expected: StateRobustnessStatus.robust.title,
                detail: "Calibrated Monte Carlo robustness must satisfy policy thresholds."
            ),
            BosonicSignoffCheck(
                key: "kpi_policy",
                title: "KPI policy",
                passed: healthSummary?.kpi.status == .pass,
                observed: healthSummary?.kpi.status.title ?? "UNAVAILABLE",
                expected: KPIPolicyStatus.pass.title,
                detail: "Explicit KPI contract gate for production-grade qualification."
            ),
        ]

        let requiredChecks = checks.count
        let passedChecks = checks.filter(\.passed).count

        let status: BosonicSignoffStatus
        if healthSummary == nil {
            status = .unavailable
        } else if passedChecks == requiredChecks {
            status = .pass
        } else {
            status = .incomplete
        }

        let failedChecks = checks.filter { !$0.passed }
        let detailParts = [
            "checks=\(passedChecks)/\(requiredChecks)",
            "failed=\(failedChecks.map(\.key).joined(separator: ","))"
        ]

        let recommendation: String
        if status == .pass {
            recommendation = "Bosonic signoff completed. Circuit meets objective production criteria."
        } else if status == .unavailable {
            recommendation = "Run required to generate state health and parity evidence for bosonic signoff."
        } else {
            recommendation = "Resolve failed signoff checks before production qualification."
        }

        return BosonicSignoffSummary(
            status: status,
            requiredChecks: requiredChecks,
            passedChecks: passedChecks,
            checks: checks,
            recommendation: recommendation,
            detail: detailParts.joined(separator: "  ")
        )
    }

    private func buildRuntimeParitySummary(
        selectedRuntime: RuntimeEngineSelection,
        selectedResponse: RunResponse,
        referenceRuntime: RuntimeEngineSelection,
        referenceResponse: RunResponse
    ) -> RuntimeParitySummary {
        let selectedVersion = selectedResponse.provenance?.backendVersion ?? "n/a"
        let referenceVersion = referenceResponse.provenance?.backendVersion ?? "n/a"
        let meanPhotonDelta = absoluteDelta(selectedResponse.meanPhotonNumber, referenceResponse.meanPhotonNumber)
        let measurementDelta = delta(selectedResponse.measurementCount, referenceResponse.measurementCount)
        let stateDeltaMax = maxStateDelta(selectedResponse.finalState, referenceResponse.finalState)

        let matchTolerance = 1e-9
        let driftTolerance = 1e-5

        let status: RuntimeParityStatus
        if let measurementDelta, measurementDelta != 0 {
            status = .unmatched
        } else {
            let effectiveDelta = max(meanPhotonDelta ?? 0.0, stateDeltaMax ?? 0.0)
            if effectiveDelta <= matchTolerance {
                status = .match
            } else if effectiveDelta <= driftTolerance {
                status = .drift
            } else {
                status = .unmatched
            }
        }

        var detailParts: [String] = []
        if let meanPhotonDelta {
            detailParts.append(String(format: "d_mean=%.8e", meanPhotonDelta))
        }
        if let stateDeltaMax {
            detailParts.append(String(format: "d_state=%.8e", stateDeltaMax))
        }
        if let measurementDelta {
            detailParts.append("d_meas=\(measurementDelta)")
        }
        if detailParts.isEmpty {
            detailParts.append("No comparable metrics available")
        }

        return RuntimeParitySummary(
            status: status,
            selectedRuntime: selectedRuntime,
            referenceRuntime: referenceRuntime,
            selectedBackendVersion: selectedVersion,
            referenceBackendVersion: referenceVersion,
            meanPhotonDelta: meanPhotonDelta,
            stateDeltaMax: stateDeltaMax,
            measurementDelta: measurementDelta,
            detail: detailParts.joined(separator: "  ")
        )
    }

    private func buildStateHealthSummary(
        runResponse: RunResponse,
        paritySummary: RuntimeParitySummary?,
        robustnessContext: RobustnessContext,
        kpiPolicy: KPIPolicyDefinition?
    ) async -> StateHealthSummary {
        var checksCompleted = 0
        var errors: [String] = []
        var warnings: [String] = []

        checksCompleted += 1
        if runResponse.status.lowercased() != "success" {
            errors.append("Runtime returned status=\(runResponse.status)")
        }

        checksCompleted += 1
        if let meanPhotonNumber = runResponse.meanPhotonNumber {
            if !meanPhotonNumber.isFinite || meanPhotonNumber < -1e-9 {
                errors.append("mean_photon_number is invalid")
            }
        } else {
            warnings.append("mean_photon_number unavailable")
        }

        checksCompleted += 1
        if let measurementCount = runResponse.measurementCount {
            if measurementCount < 0 {
                errors.append("measurement_count is negative")
            }
        } else {
            warnings.append("measurement_count unavailable")
        }

        if let state = runResponse.finalState {
            checksCompleted += 1
            if state.representation?.isEmpty ?? true {
                warnings.append("State representation unavailable")
            }

            switch state.representation {
            case "gaussian_phase_space":
                evaluateGaussianStateHealth(state, checksCompleted: &checksCompleted, errors: &errors, warnings: &warnings)
            case "fock_number_basis":
                evaluateFockStateHealth(state, checksCompleted: &checksCompleted, errors: &errors, warnings: &warnings)
            case .some:
                warnings.append("Representation unsupported for deep validation")
            case .none:
                break
            }
        } else {
            warnings.append("Final state snapshot unavailable")
        }

        let validity: StateValidityStatus
        if !errors.isEmpty {
            validity = .invalid
        } else if runResponse.finalState == nil {
            validity = .unavailable
        } else if !warnings.isEmpty {
            validity = .partial
        } else {
            validity = .valid
        }

        let confidence: StateConfidenceStatus
        if let paritySummary {
            switch paritySummary.status {
            case .match:
                confidence = .match
            case .drift:
                confidence = .drift
            case .unmatched:
                confidence = .unmatched
            }
        } else {
            confidence = .unavailable
        }

        let robustness = await buildStateRobustnessSummary(
            baselineResponse: runResponse,
            context: robustnessContext,
            policy: kpiPolicy
        )

        let kpi = buildKPIPolicyEvaluationSummary(
            runResponse: runResponse,
            policy: kpiPolicy
        )

        let status: StateHealthStatus
        switch validity {
        case .invalid:
            status = .invalid
        case .unavailable:
            status = .unavailable
        case .partial, .valid:
            if kpi.status == .fail || confidence == .unmatched || robustness.status == .fragile {
                status = .review
            } else if validity == .valid,
                      confidence == .match,
                      robustness.status == .robust,
                      kpi.status == .pass {
                status = .healthy
            } else {
                status = .review
            }
        }

        let issueCount = errors.count + warnings.count
        var detailParts: [String] = []
        detailParts.append("checks=\(checksCompleted)")
        detailParts.append("errors=\(errors.count)")
        detailParts.append("warnings=\(warnings.count)")
        detailParts.append("robustness=\(robustness.status.title)")
        detailParts.append("kpi=\(kpi.status.title)")
        if let score = robustness.score {
            detailParts.append(String(format: "robust_checks=%.1f%%", score))
        }
        let issuePreview = (errors + warnings).prefix(2).joined(separator: "; ")
        if !issuePreview.isEmpty {
            detailParts.append(issuePreview)
        }

        let recommendation = healthRecommendation(
            validity: validity,
            confidence: confidence,
            robustness: robustness.status,
            kpiStatus: kpi.status,
            errors: errors,
            warnings: warnings
        )

        let successRationale: String?
        if status == .healthy {
            successRationale = "State passed physical checks, runtime parity matched, KPI policy passed, and robustness checks stayed within policy thresholds."
        } else if status == .review, validity == .valid, (confidence == .drift || confidence == .match) {
            successRationale = "Core state is physically valid, but policy or robustness criteria indicate additional calibration work before production deployment."
        } else {
            successRationale = nil
        }

        return StateHealthSummary(
            status: status,
            validity: validity,
            confidence: confidence,
            robustness: robustness,
            kpi: kpi,
            checksCompleted: checksCompleted,
            issueCount: issueCount,
            errors: errors,
            warnings: warnings,
            recommendation: recommendation,
            successRationale: successRationale,
            detail: detailParts.joined(separator: "  ")
        )
    }

    private func buildStateRobustnessSummary(
        baselineResponse: RunResponse,
        context: RobustnessContext,
        policy: KPIPolicyDefinition?
    ) async -> StateRobustnessSummary {
        guard let policy else {
            return StateRobustnessSummary(
                status: .unavailable,
                score: nil,
                sampleCount: 0,
                successRate: nil,
                meanPhotonP95Delta: nil,
                stateP95Delta: nil,
                measurementMismatchRate: nil,
                checks: [],
                detail: "Robustness probe unavailable: no KPI policy selected."
            )
        }

        let hasConfiguredNoise = context.calibratedProfile != nil
            || context.noiseModel.lossEtaSigma > 0
            || context.noiseModel.thermalNoiseSigma > 0
            || context.noiseModel.phaseSigmaRad > 0
            || context.noiseModel.displacementSigma > 0

        guard hasConfiguredNoise else {
            return StateRobustnessSummary(
                status: .unavailable,
                score: nil,
                sampleCount: 0,
                successRate: nil,
                meanPhotonP95Delta: nil,
                stateP95Delta: nil,
                measurementMismatchRate: nil,
                checks: [],
                detail: "Robustness probe unavailable: configure calibrated/noise model first."
            )
        }

        guard !context.nodes.isEmpty || !context.photonic.isEmpty else {
            return StateRobustnessSummary(
                status: .unavailable,
                score: nil,
                sampleCount: 0,
                successRate: nil,
                meanPhotonP95Delta: nil,
                stateP95Delta: nil,
                measurementMismatchRate: nil,
                checks: [],
                detail: "Robustness probe unavailable: canvas nodes required for perturbation."
            )
        }

        let sampleCount = max(6, min(context.noiseModel.sampleCount, 24))
        let baseSeed = resolvedBaseSeed(context.seed)
        var rng: any RandomNumberGenerator = SeededGenerator(seed: baseSeed)
        var successfulRuns = 0
        var failedRuns = 0
        var meanDeltas: [Double] = []
        var stateDeltas: [Double] = []
        var measurementMismatchCount = 0

        meanDeltas.reserveCapacity(sampleCount)
        stateDeltas.reserveCapacity(sampleCount)

        for sampleIndex in 0..<sampleCount {
            let perturbedNodes = perturbNodesForMonteCarlo(
                context.nodes,
                noiseModel: context.noiseModel,
                calibratedProfile: context.calibratedProfile,
                sampleIndex: sampleIndex,
                modeCount: context.modeCount,
                rng: &rng
            )
            let sampleSeed = monteCarloSeed(baseSeed: context.seed, sampleIndex: sampleIndex, rng: &rng)
            let perturbedPhotonic = perturbPhotonicForMonteCarlo(
                context.photonic,
                noiseModel: context.noiseModel,
                calibratedProfile: context.calibratedProfile,
                sampleIndex: sampleIndex,
                modeCount: context.modeCount,
                rng: &rng
            )

            let sampleResult = await Task.detached(priority: .utility) { () -> Result<RunResponse, Error> in
                do {
                    let runtimeURL = try CLIService.materializeRuntimeCircuitInput(
                        nodes: perturbedNodes,
                        modeCount: context.modeCount,
                        backend: context.backend,
                        seed: sampleSeed,
                        cutoff: context.cutoff,
                        schemaVersion: context.schemaVersion,
                        foundryProfile: context.foundryProfile,
                        environment: context.environment,
                        foundryProfileID: context.foundryProfileID,
                        foundryProfileVersion: context.foundryProfileVersion,
                        photonic: perturbedPhotonic
                    )
                    let response = try CLIService.runCircuit(
                        jsonPath: runtimeURL.path,
                        backend: context.backend,
                        environment: context.environment,
                        runtimeEngine: context.runtimeEngine
                    )
                    return .success(response)
                } catch {
                    return .failure(error)
                }
            }.value

            switch sampleResult {
            case .success(let response):
                guard response.status.lowercased() == "success" else {
                    failedRuns += 1
                    continue
                }
                successfulRuns += 1

                if let delta = absoluteDelta(response.meanPhotonNumber, baselineResponse.meanPhotonNumber),
                   delta.isFinite {
                    meanDeltas.append(delta)
                }
                if let delta = maxStateDelta(response.finalState, baselineResponse.finalState),
                   delta.isFinite {
                    stateDeltas.append(delta)
                }
                if let lhs = response.measurementCount, let rhs = baselineResponse.measurementCount, lhs != rhs {
                    measurementMismatchCount += 1
                }
            case .failure:
                failedRuns += 1
            }
        }

        let successRate = sampleCount > 0 ? Double(successfulRuns) / Double(sampleCount) : nil
        let mismatchRate = successfulRuns > 0 ? Double(measurementMismatchCount) / Double(successfulRuns) : nil
        let meanP95 = percentile(meanDeltas, fraction: 0.95)
        let stateP95 = percentile(stateDeltas, fraction: 0.95)

        var checks: [ThresholdCheckResult] = []
        checks.append(
            lowerBoundCheck(
                key: "robust_success_rate",
                title: "Monte Carlo success rate",
                value: successRate,
                minAllowed: policy.thresholds.minSuccessRate,
                noteIfMissing: "No successful robustness samples were produced."
            )
        )
        checks.append(
            upperBoundCheck(
                key: "robust_mean_p95",
                title: "P95 mean photon delta",
                value: meanP95,
                maxAllowed: policy.thresholds.maxMeanPhotonP95Delta,
                noteIfMissing: "mean_photon_number deltas unavailable."
            )
        )
        checks.append(
            upperBoundCheck(
                key: "robust_state_p95",
                title: "P95 state delta",
                value: stateP95,
                maxAllowed: policy.thresholds.maxStateP95Delta,
                noteIfMissing: "state delta unavailable."
            )
        )
        checks.append(
            upperBoundCheck(
                key: "robust_meas_mismatch",
                title: "Measurement mismatch rate",
                value: mismatchRate,
                maxAllowed: policy.thresholds.maxMeasurementMismatchRate,
                noteIfMissing: "measurement mismatch rate unavailable."
            )
        )

        let missingRequiredMetric = checks.contains { $0.value == nil }
        let passedCount = checks.filter(\.passed).count
        let score = checks.isEmpty ? nil : (100.0 * Double(passedCount) / Double(checks.count))

        let status: StateRobustnessStatus
        if missingRequiredMetric {
            status = .unavailable
        } else if passedCount == checks.count {
            status = .robust
        } else if passedCount > 0 {
            status = .sensitive
        } else {
            status = .fragile
        }

        var detailParts: [String] = []
        detailParts.append(context.calibratedProfile == nil ? "model=noise" : "model=calibrated")
        detailParts.append("policy=\(policy.id):v\(policy.version)")
        detailParts.append("samples=\(sampleCount)")
        detailParts.append("success=\(successfulRuns)")
        detailParts.append("failed=\(failedRuns)")
        if let successRate {
            detailParts.append(String(format: "success_rate=%.3f", successRate))
        }
        if let meanP95 {
            detailParts.append(String(format: "p95_d_mean=%.4e", meanP95))
        }
        if let stateP95 {
            detailParts.append(String(format: "p95_d_state=%.4e", stateP95))
        }
        if let mismatchRate {
            detailParts.append(String(format: "meas_mismatch=%.3f", mismatchRate))
        }
        if let score {
            detailParts.append(String(format: "pass_rate=%.1f%%", score))
        }

        return StateRobustnessSummary(
            status: status,
            score: score,
            sampleCount: sampleCount,
            successRate: successRate,
            meanPhotonP95Delta: meanP95,
            stateP95Delta: stateP95,
            measurementMismatchRate: mismatchRate,
            checks: checks,
            detail: detailParts.joined(separator: "  ")
        )
    }

    private func buildKPIPolicyEvaluationSummary(
        runResponse: RunResponse,
        policy: KPIPolicyDefinition?
    ) -> KPIPolicyEvaluationSummary {
        guard let policy else {
            return KPIPolicyEvaluationSummary(
                policyID: "none",
                policyName: "No policy selected",
                policyVersion: 0,
                status: .unavailable,
                checks: [],
                recommendation: "Select a KPI policy to evaluate production readiness.",
                detail: "KPI evaluation unavailable: no policy selected."
            )
        }

        let representation = runResponse.finalState?.representation ?? "unavailable"
        if policy.targetRepresentation != "any", policy.targetRepresentation != representation {
            return KPIPolicyEvaluationSummary(
                policyID: policy.id,
                policyName: policy.name,
                policyVersion: policy.version,
                status: .unavailable,
                checks: [],
                recommendation: "Selected policy targets \(policy.targetRepresentation), but this run produced \(representation).",
                detail: "KPI unavailable: representation mismatch."
            )
        }

        let qecMetrics = qecMetricSnapshot(from: runResponse.qec)
        var checks: [ThresholdCheckResult] = []
        if let minPhoton = policy.thresholds.minMeanPhotonNumber {
            checks.append(
                lowerBoundCheck(
                    key: "kpi_min_photon",
                    title: "Mean photon number minimum",
                    value: runResponse.meanPhotonNumber,
                    minAllowed: minPhoton,
                    noteIfMissing: "mean_photon_number unavailable."
                )
            )
        }
        if let maxPhoton = policy.thresholds.maxMeanPhotonNumber {
            checks.append(
                upperBoundCheck(
                    key: "kpi_max_photon",
                    title: "Mean photon number maximum",
                    value: runResponse.meanPhotonNumber,
                    maxAllowed: maxPhoton,
                    noteIfMissing: "mean_photon_number unavailable."
                )
            )
        }

        if let minSqueezingDB = policy.thresholds.minSqueezingDB {
            checks.append(
                lowerBoundCheck(
                    key: "kpi_min_squeezing_db",
                    title: "Minimum mode squeezing (dB)",
                    value: runResponse.finalState.flatMap(gaussianMinModeSqueezingDB),
                    minAllowed: minSqueezingDB,
                    noteIfMissing: "Gaussian squeezing metric unavailable."
                )
            )
        }

        if let minPurity = policy.thresholds.minGaussianPurity {
            checks.append(
                lowerBoundCheck(
                    key: "kpi_min_gaussian_purity",
                    title: "Gaussian purity minimum",
                    value: runResponse.finalState.flatMap(gaussianPurity),
                    minAllowed: minPurity,
                    noteIfMissing: "Gaussian purity unavailable."
                )
            )
        }

        if let maxNormalizationError = policy.thresholds.maxFockNormalizationError {
            checks.append(
                upperBoundCheck(
                    key: "kpi_max_fock_norm_error",
                    title: "Fock normalization error",
                    value: runResponse.finalState.flatMap(fockNormalizationError),
                    maxAllowed: maxNormalizationError,
                    noteIfMissing: "Fock normalization metric unavailable."
                )
            )
        }

        if let maxLogicalErrorRate = policy.thresholds.maxLogicalErrorRate {
            checks.append(
                upperBoundCheck(
                    key: "kpi_qec_logical_error_rate",
                    title: "QEC logical error rate",
                    value: qecMetrics?.logicalErrorRate,
                    maxAllowed: maxLogicalErrorRate,
                    noteIfMissing: "QEC logical error rate unavailable."
                )
            )
        }

        if let minSuppressionFactor = policy.thresholds.minSuppressionFactor {
            checks.append(
                lowerBoundCheck(
                    key: "kpi_qec_suppression_factor",
                    title: "QEC suppression factor vs physical noise",
                    value: qecMetrics?.suppressionFactor,
                    minAllowed: minSuppressionFactor,
                    noteIfMissing: "QEC suppression factor unavailable."
                )
            )
        }

        if let minBreakEvenGain = policy.thresholds.minBreakEvenGain {
            checks.append(
                lowerBoundCheck(
                    key: "kpi_qec_break_even_gain",
                    title: "QEC break-even gain",
                    value: qecMetrics?.breakEvenGain,
                    minAllowed: minBreakEvenGain,
                    noteIfMissing: "QEC break-even gain unavailable."
                )
            )
        }

        let hasMissingMetric = checks.contains { $0.value == nil }
        let passedCount = checks.filter(\.passed).count
        let status: KPIPolicyStatus
        if checks.isEmpty || hasMissingMetric {
            status = .unavailable
        } else if passedCount == checks.count {
            status = .pass
        } else {
            status = .fail
        }

        let recommendation: String
        switch status {
        case .pass:
            recommendation = "Circuit meets all selected KPI policy thresholds."
        case .fail:
            recommendation = "Adjust circuit parameters or calibration to satisfy failed KPI thresholds before production use."
        case .unavailable:
            recommendation = "Required KPI metrics are unavailable for this run/policy combination."
        }

        var detailParts: [String] = []
        detailParts.append("policy=\(policy.id):v\(policy.version)")
        detailParts.append("checks=\(checks.count)")
        detailParts.append("passed=\(passedCount)")
        detailParts.append("status=\(status.title)")
        if let rounds = qecMetrics?.roundsExecuted {
            detailParts.append("qec_rounds=\(rounds)")
        }
        if let logicalErrorRate = qecMetrics?.logicalErrorRate {
            detailParts.append(String(format: "qec_ler=%.4f", logicalErrorRate))
        }
        if let suppressionFactor = qecMetrics?.suppressionFactor {
            detailParts.append(String(format: "qec_suppr=%.3f", suppressionFactor))
        }
        if let breakEvenGain = qecMetrics?.breakEvenGain {
            detailParts.append(String(format: "qec_break_even=%.4f", breakEvenGain))
        }

        return KPIPolicyEvaluationSummary(
            policyID: policy.id,
            policyName: policy.name,
            policyVersion: policy.version,
            status: status,
            checks: checks,
            recommendation: recommendation,
            detail: detailParts.joined(separator: "  ")
        )
    }

    private struct QECMetricSnapshot {
        let roundsExecuted: Int?
        let logicalErrorRate: Double?
        let physicalErrorRateProxy: Double?
        let suppressionFactor: Double?
        let breakEvenGain: Double?
    }

    private func qecMetricSnapshot(from report: QECReport?) -> QECMetricSnapshot? {
        guard let report else { return nil }

        let roundsExecuted = report.roundsExecuted ?? report.rounds?.count

        let logicalErrorRate: Double? = {
            if let value = finiteOrNil(report.logicalErrorRate) {
                return value
            }
            guard let rounds = roundsExecuted, rounds > 0 else { return nil }
            guard let logicalFailCount = report.logicalFailCount else { return nil }
            return finiteOrNil(Double(logicalFailCount) / Double(rounds))
        }()

        let physicalErrorRateProxy: Double? = {
            if let value = finiteOrNil(report.physicalErrorRateProxy) {
                return value
            }
            guard let rounds = report.rounds, !rounds.isEmpty else { return nil }

            var valid = 0
            var flagged = 0
            for round in rounds {
                guard let syndrome = round.syndromeValue,
                      let latticeSpacing = round.latticeSpacing,
                      latticeSpacing > 0,
                      let targetIndex = round.targetLatticeIndex
                else {
                    continue
                }

                valid += 1
                let target = Double(targetIndex) * latticeSpacing
                let threshold = 0.25 * latticeSpacing
                if abs(syndrome - target) >= threshold {
                    flagged += 1
                }
            }

            guard valid > 0 else { return nil }
            return finiteOrNil(Double(flagged) / Double(valid))
        }()

        let suppressionFactor: Double? = {
            if let value = finiteOrNil(report.suppressionFactor) {
                return value
            }
            guard let physicalErrorRateProxy, physicalErrorRateProxy >= 0 else { return nil }
            guard let logicalErrorRate, logicalErrorRate >= 0 else { return nil }
            if logicalErrorRate == 0 {
                return physicalErrorRateProxy > 0 ? 1_000_000.0 : nil
            }
            return finiteOrNil(physicalErrorRateProxy / logicalErrorRate)
        }()

        let breakEvenGain: Double? = {
            if let value = finiteOrNil(report.breakEvenGain) {
                return value
            }
            guard let physicalErrorRateProxy, let logicalErrorRate else { return nil }
            return finiteOrNil(physicalErrorRateProxy - logicalErrorRate)
        }()

        return QECMetricSnapshot(
            roundsExecuted: roundsExecuted,
            logicalErrorRate: logicalErrorRate,
            physicalErrorRateProxy: physicalErrorRateProxy,
            suppressionFactor: suppressionFactor,
            breakEvenGain: breakEvenGain
        )
    }

    private func finiteOrNil(_ value: Double?) -> Double? {
        guard let value, value.isFinite else { return nil }
        return value
    }

    private func healthRecommendation(
        validity: StateValidityStatus,
        confidence: StateConfidenceStatus,
        robustness: StateRobustnessStatus,
        kpiStatus: KPIPolicyStatus,
        errors: [String],
        warnings: [String]
    ) -> String {
        if !errors.isEmpty {
            return "Fix state validity errors first, then rerun parity and KPI/robustness checks."
        }
        if kpiStatus == .fail {
            return "KPI policy failed. Tune circuit parameters and recalibrate hardware until every KPI threshold passes."
        }
        if confidence == .unmatched {
            return "Runtime outputs diverge beyond tolerance; align backend support, seed/cutoff settings, and gate compatibility."
        }
        if robustness == .fragile {
            return "Robustness thresholds failed under calibrated loss/noise; improve noise margin before production rollout."
        }
        if robustness == .sensitive {
            return "Robustness is partially compliant; investigate failed robustness thresholds and rerun calibrated Monte Carlo."
        }
        if validity == .partial || !warnings.isEmpty {
            return "Resolve remaining warnings for stronger production confidence."
        }
        if confidence == .drift {
            return "Minor runtime drift detected; acceptable for R&D, but recheck precision before production promotion."
        }
        if kpiStatus == .unavailable {
            return "KPI metrics are incomplete for the selected policy; ensure representation and outputs provide required observables."
        }
        return "State is physically valid, policy-compliant, and robust under configured calibrated noise."
    }

    private func lowerBoundCheck(
        key: String,
        title: String,
        value: Double?,
        minAllowed: Double,
        noteIfMissing: String
    ) -> ThresholdCheckResult {
        guard let value, value.isFinite else {
            return ThresholdCheckResult(
                key: key,
                title: title,
                passed: false,
                value: nil,
                threshold: minAllowed,
                comparator: ">=",
                note: noteIfMissing
            )
        }

        return ThresholdCheckResult(
            key: key,
            title: title,
            passed: value >= minAllowed,
            value: value,
            threshold: minAllowed,
            comparator: ">=",
            note: nil
        )
    }

    private func upperBoundCheck(
        key: String,
        title: String,
        value: Double?,
        maxAllowed: Double,
        noteIfMissing: String
    ) -> ThresholdCheckResult {
        guard let value, value.isFinite else {
            return ThresholdCheckResult(
                key: key,
                title: title,
                passed: false,
                value: nil,
                threshold: maxAllowed,
                comparator: "<=",
                note: noteIfMissing
            )
        }

        return ThresholdCheckResult(
            key: key,
            title: title,
            passed: value <= maxAllowed,
            value: value,
            threshold: maxAllowed,
            comparator: "<=",
            note: nil
        )
    }

    private func gaussianMinModeSqueezingDB(_ state: QuantumStateSnapshot) -> Double? {
        guard state.representation == "gaussian_phase_space", let covariance = state.covariance else { return nil }
        guard !covariance.isEmpty, isSquareMatrix(covariance) else { return nil }

        let modeCount = covariance.count / 2
        guard modeCount > 0 else { return nil }
        var minSqueezingDB: Double?

        for mode in 0..<modeCount {
            let i = 2 * mode
            let a = covariance[i][i]
            let b = covariance[i][i + 1]
            let c = covariance[i + 1][i + 1]
            if !a.isFinite || !b.isFinite || !c.isFinite {
                return nil
            }
            let discriminant = max((a - c) * (a - c) + 4.0 * b * b, 0.0)
            let lambdaMin = 0.5 * (a + c - sqrt(discriminant))
            let clamped = max(lambdaMin, 1e-12)
            let squeezingDB = -10.0 * log10(clamped / 0.5)
            minSqueezingDB = min(minSqueezingDB ?? squeezingDB, squeezingDB)
        }

        return minSqueezingDB
    }

    private func gaussianPurity(_ state: QuantumStateSnapshot) -> Double? {
        guard state.representation == "gaussian_phase_space", let covariance = state.covariance else { return nil }
        guard !covariance.isEmpty, isSquareMatrix(covariance) else { return nil }
        let dimension = covariance.count
        var twoV = covariance
        for row in 0..<dimension {
            for col in 0..<dimension {
                twoV[row][col] *= 2.0
            }
        }
        guard let det = determinant(twoV), det > 0, det.isFinite else { return nil }
        let purity = 1.0 / sqrt(det)
        return purity.isFinite ? purity : nil
    }

    private func fockNormalizationError(_ state: QuantumStateSnapshot) -> Double? {
        guard state.representation == "fock_number_basis", let probabilities = state.probabilities else { return nil }
        guard !probabilities.isEmpty else { return nil }
        let total = probabilities.reduce(0.0, +)
        return abs(total - 1.0)
    }

    private func determinant(_ matrix: [[Double]]) -> Double? {
        guard !matrix.isEmpty, isSquareMatrix(matrix) else { return nil }
        let n = matrix.count
        var a = matrix
        var sign = 1.0

        for pivot in 0..<n {
            var maxRow = pivot
            var maxAbs = abs(a[pivot][pivot])
            for row in (pivot + 1)..<n {
                let value = abs(a[row][pivot])
                if value > maxAbs {
                    maxAbs = value
                    maxRow = row
                }
            }
            if maxAbs < 1e-18 {
                return 0.0
            }
            if maxRow != pivot {
                a.swapAt(maxRow, pivot)
                sign *= -1.0
            }

            let pivotValue = a[pivot][pivot]
            for row in (pivot + 1)..<n {
                let factor = a[row][pivot] / pivotValue
                a[row][pivot] = 0.0
                for col in (pivot + 1)..<n {
                    a[row][col] -= factor * a[pivot][col]
                }
            }
        }

        var det = sign
        for i in 0..<n {
            det *= a[i][i]
        }
        return det
    }

    private func percentile(_ values: [Double], fraction: Double) -> Double? {
        guard !values.isEmpty else { return nil }
        let sorted = values.sorted()
        let clamped = min(max(fraction, 0.0), 1.0)
        let position = clamped * Double(sorted.count - 1)
        let lowerIndex = Int(floor(position))
        let upperIndex = Int(ceil(position))
        if lowerIndex == upperIndex {
            return sorted[lowerIndex]
        }
        let weight = position - Double(lowerIndex)
        return sorted[lowerIndex] * (1.0 - weight) + sorted[upperIndex] * weight
    }

    private func evaluateGaussianStateHealth(
        _ state: QuantumStateSnapshot,
        checksCompleted: inout Int,
        errors: inout [String],
        warnings: inout [String]
    ) {
        checksCompleted += 1
        guard let mean = state.mean, !mean.isEmpty else {
            errors.append("Gaussian mean vector unavailable")
            return
        }
        if !allFinite(mean) {
            errors.append("Gaussian mean has NaN/Inf")
        }

        checksCompleted += 1
        guard let covariance = state.covariance, !covariance.isEmpty else {
            errors.append("Gaussian covariance unavailable")
            return
        }
        if !isSquareMatrix(covariance) {
            errors.append("Gaussian covariance is not square")
            return
        }
        if !allFinite(covariance.flatMap { $0 }) {
            errors.append("Gaussian covariance has NaN/Inf")
            return
        }

        checksCompleted += 1
        if let modes = state.modes, modes > 0 {
            let expectedDim = modes * 2
            if mean.count != expectedDim {
                warnings.append("Gaussian mean dimension mismatch")
            }
            if covariance.count != expectedDim {
                warnings.append("Gaussian covariance dimension mismatch")
            }
        }

        checksCompleted += 1
        if covariance.indices.contains(where: { covariance[$0][$0] < -1e-9 }) {
            errors.append("Gaussian covariance has negative diagonal entries")
        }

        checksCompleted += 1
        let asymmetry = matrixAsymmetryMax(covariance)
        if asymmetry > 1e-3 {
            errors.append("Gaussian covariance asymmetry too large")
        } else if asymmetry > 1e-6 {
            warnings.append("Gaussian covariance asymmetry above nominal tolerance")
        }
    }

    private func evaluateFockStateHealth(
        _ state: QuantumStateSnapshot,
        checksCompleted: inout Int,
        errors: inout [String],
        warnings: inout [String]
    ) {
        checksCompleted += 1
        guard let probabilities = state.probabilities, !probabilities.isEmpty else {
            errors.append("Fock probabilities unavailable")
            return
        }
        if !allFinite(probabilities) {
            errors.append("Fock probabilities contain NaN/Inf")
            return
        }

        checksCompleted += 1
        if probabilities.contains(where: { $0 < -1e-9 || $0 > 1.0 + 1e-9 }) {
            errors.append("Fock probabilities outside [0, 1]")
        }

        checksCompleted += 1
        let total = probabilities.reduce(0.0, +)
        if abs(total - 1.0) > 1e-3 {
            errors.append(String(format: "Fock normalization drift is %.3e", abs(total - 1.0)))
        } else if abs(total - 1.0) > 1e-6 {
            warnings.append(String(format: "Fock normalization near tolerance (%.3e)", abs(total - 1.0)))
        }
    }

    private func allFinite(_ values: [Double]) -> Bool {
        values.allSatisfy { $0.isFinite }
    }

    private func isSquareMatrix(_ matrix: [[Double]]) -> Bool {
        guard !matrix.isEmpty else { return false }
        let dimension = matrix.count
        return matrix.allSatisfy { $0.count == dimension }
    }

    private func matrixAsymmetryMax(_ matrix: [[Double]]) -> Double {
        guard isSquareMatrix(matrix) else { return .infinity }
        let dimension = matrix.count
        var maxAsymmetry = 0.0
        for row in 0..<dimension {
            for column in row..<dimension {
                let delta = abs(matrix[row][column] - matrix[column][row])
                maxAsymmetry = max(maxAsymmetry, delta)
            }
        }
        return maxAsymmetry
    }

    private func absoluteDelta(_ lhs: Double?, _ rhs: Double?) -> Double? {
        guard let lhs, let rhs else { return nil }
        return abs(lhs - rhs)
    }

    private func delta(_ lhs: Int?, _ rhs: Int?) -> Int? {
        guard let lhs, let rhs else { return nil }
        return lhs - rhs
    }

    private func maxStateDelta(_ lhs: QuantumStateSnapshot?, _ rhs: QuantumStateSnapshot?) -> Double? {
        guard let lhs, let rhs else { return nil }
        guard lhs.representation == rhs.representation else { return nil }

        switch lhs.representation {
        case "gaussian_phase_space":
            guard let lhsMean = lhs.mean, let rhsMean = rhs.mean,
                  let lhsCov = lhs.covariance, let rhsCov = rhs.covariance
            else {
                return nil
            }
            let meanDelta = maxAbsDelta(lhsMean, rhsMean)
            let covDelta = maxAbsDelta(lhsCov.flatMap { $0 }, rhsCov.flatMap { $0 })
            return max(meanDelta ?? 0.0, covDelta ?? 0.0)
        case "fock_number_basis":
            guard let lhsProb = lhs.probabilities, let rhsProb = rhs.probabilities else { return nil }
            return maxAbsDelta(lhsProb, rhsProb)
        default:
            return nil
        }
    }

    private func maxAbsDelta(_ lhs: [Double], _ rhs: [Double]) -> Double? {
        guard lhs.count == rhs.count, !lhs.isEmpty else { return nil }
        var maxDelta = 0.0
        for index in lhs.indices {
            maxDelta = max(maxDelta, abs(lhs[index] - rhs[index]))
        }
        return maxDelta
    }
}

// MARK: - Photonic components

extension StudioStore {
    static let maxSlotCount = 128
    static let moveDragPrefix = "move:"

    var selectedComponent: PhotonicComponent? {
        guard let selectedComponentID else { return nil }
        return photonic.components.first { $0.id == selectedComponentID }
    }

    func componentAt(mode: Int, slot: Int) -> PhotonicComponent? {
        photonic.component(at: mode, slot: slot)
    }

    var photonicPalette: [PhotonicComponentKind] {
        let query = paletteSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard paletteFilter == .all || paletteFilter == .gaussian else { return [] }
        return PhotonicComponentKind.allCases.filter { kind in
            query.isEmpty || kind.rawValue.contains(query) || kind.displayName.lowercased().contains(query)
                || kind.symbol.lowercased().contains(query)
        }
    }

    func photonicDisabledReason(for kind: PhotonicComponentKind) -> String? {
        if userRole == .viewer {
            return "disabled-by-policy: viewer role"
        }
        if backend == .fock {
            return "disabled-by-backend: photonic components expand to Gaussian gates"
        }
        return nil
    }

    func selectComponent(_ component: PhotonicComponent?) {
        selectedComponentID = component?.id
        selectedNodeID = nil
        selectedModeIndex = component?.mode
        if component != nil {
            rightInspectorTab = .selectionInspector
        }
    }

    /// True when every cell the component would cover is inside the canvas and free.
    private func cellsAreFree(mode: Int, span: Int, slot: Int, ignoring id: UUID?) -> Bool {
        guard mode >= 0, mode + span <= modeCount, slot >= 0, slot < slotCount else { return false }
        for m in mode..<(mode + span) {
            if let node = nodeAt(mode: m, slot: slot), node.id != id { return false }
            if let other = componentAt(mode: m, slot: slot), other.id != id { return false }
        }
        return true
    }

    func addComponent(_ kind: PhotonicComponentKind, mode: Int, slot: Int) {
        if let reason = photonicDisabledReason(for: kind) {
            statusText = reason
            return
        }
        let span = kind.defaultSpan
        guard span <= modeCount else {
            statusText = "\(kind.displayName) needs \(span) modes; add a mode lane first."
            return
        }
        // Dropping on the bottom lane of a two-lane component anchors it one lane up.
        let anchored = min(mode, modeCount - span)
        guard cellsAreFree(mode: anchored, span: span, slot: slot, ignoring: nil) else {
            statusText = "No room for \(kind.displayName) at mode \(anchored), slot \(slot): the cells are taken."
            return
        }
        let index = photonic.components.filter { $0.kind == kind }.count
        let component = PhotonicComponent(kind: kind, mode: anchored, slot: slot, span: span,
                                          label: "\(kind.symbol.lowercased())_\(index)")
        photonic.components.append(component)
        selectComponent(component)
        clickStatistics = nil
        markDirty("Added \(kind.displayName) at mode \(anchored), slot \(slot)")
        validateAction()
    }

    func moveItem(_ id: UUID, toMode mode: Int, slot: Int) {
        if let index = photonic.components.firstIndex(where: { $0.id == id }) {
            let component = photonic.components[index]
            let anchored = min(mode, modeCount - component.span)
            guard anchored != component.mode || slot != component.slot else { return }
            guard cellsAreFree(mode: anchored, span: component.span, slot: slot, ignoring: id) else {
                statusText = "Cannot move \(component.label): target cells are taken."
                return
            }
            photonic.components[index].mode = anchored
            photonic.components[index].slot = slot
            selectComponent(photonic.components[index])
            clickStatistics = nil
            markDirty("Moved \(component.label) to mode \(anchored), slot \(slot)")
            validateAction()
            return
        }
        if let index = nodes.firstIndex(where: { $0.id == id }) {
            let node = nodes[index]
            guard node.mode != mode || node.slot != slot else { return }
            guard cellsAreFree(mode: mode, span: 1, slot: slot, ignoring: id) else {
                statusText = "Cannot move \(node.kind.displayName): target cell is taken."
                return
            }
            nodes[index].mode = mode
            nodes[index].slot = slot
            selectNode(nodes[index])
            markDirty("Moved \(node.kind.displayName) to mode \(mode), slot \(slot)")
            validateAction()
        }
    }

    func updateComponentParam(_ id: UUID, key: String, value: Double) {
        guard let index = photonic.components.firstIndex(where: { $0.id == id }), value.isFinite else { return }
        guard photonic.components[index].params[key] != value else { return }
        photonic.components[index].params[key] = value
        clickStatistics = nil
        markDirty("Updated \(photonic.components[index].label).\(key)")
        validateAction()
    }

    func updateComponentLabel(_ id: UUID, label: String) {
        guard let index = photonic.components.firstIndex(where: { $0.id == id }) else { return }
        let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != photonic.components[index].label else { return }
        photonic.components[index].label = trimmed
        markDirty("Renamed component to \(trimmed)")
    }

    func updateComponentSpan(_ id: UUID, span: Int) {
        guard let index = photonic.components.firstIndex(where: { $0.id == id }) else { return }
        let component = photonic.components[index]
        guard component.kind.allowedSpans.contains(span), span != component.span else { return }
        guard cellsAreFree(mode: component.mode, span: span, slot: component.slot, ignoring: id) else {
            statusText = "Cannot widen \(component.label): lanes below are taken or out of range."
            return
        }
        photonic.components[index].span = span
        clickStatistics = nil
        markDirty("\(component.label) now covers \(span) lane(s)")
        validateAction()
    }

    func updatePhotonicProcess(_ update: (inout PhotonicProcess) -> Void) {
        var process = photonic.process
        update(&process)
        guard process != photonic.process else { return }
        photonic.process = process
        clickStatistics = nil
        markDirty("Updated photonic process")
        validateAction()
    }

    func componentIssueLocation(_ component: PhotonicComponent) -> String {
        "Mode \(component.mode), Slot \(component.slot) > \(component.kind.rawValue) \(component.label)"
    }

    func issues(for component: PhotonicComponent) -> [ValidationIssue] {
        let location = componentIssueLocation(component)
        return validationIssues.filter { $0.location == location }
    }

    func validationSeverity(for component: PhotonicComponent) -> ValidationSeverity? {
        let scoped = issues(for: component)
        if scoped.contains(where: { $0.severity == .error }) { return .error }
        if scoped.contains(where: { $0.severity == .warning }) { return .warning }
        return nil
    }

    fileprivate func photonicValidationIssues() -> [ValidationIssue] {
        guard !photonic.isEmpty else { return [] }
        let byID = Dictionary(uniqueKeysWithValues: photonic.components.map { ($0.id, $0) })
        var issues = photonic.issues(modeCount: modeCount) { [nodes] mode, slot in
            nodes.contains { $0.mode == mode && $0.slot == slot }
        }.map { issue -> ValidationIssue in
            let severity: ValidationSeverity
            switch issue.severity {
            case .info: severity = .info
            case .warning: severity = .warning
            case .error: severity = .error
            }
            let location = issue.componentID.flatMap { byID[$0] }.map(componentIssueLocation) ?? "Photonic layout"
            return ValidationIssue(severity: severity, code: issue.code, message: issue.message, location: location)
        }
        if photonic.detectors.count > PhotonicClicks.maxDetectors {
            issues.append(ValidationIssue(
                severity: .warning,
                code: "PHOTONIC_TOO_MANY_DETECTORS",
                message: "Click statistics support up to \(PhotonicClicks.maxDetectors) detectors.",
                location: "Photonic layout"
            ))
        }
        return issues
    }

    func updateClickStatistics(from response: RunResponse) {
        let detectors = photonic.detectors
        guard !detectors.isEmpty else {
            clickStatistics = nil
            return
        }
        guard let state = response.finalState, let covariance = state.covariance else {
            clickStatistics = nil
            appendRunOutput("Detector clicks: unavailable (no Gaussian covariance in the run result).")
            return
        }
        clickStatistics = PhotonicClicks.compute(covariance: covariance, mean: state.mean, detectors: detectors)
        if let stats = clickStatistics {
            appendRunOutput(
                String(
                    format: "Detector clicks: %d SNSPDs, P(no click)=%.5f, mean clicks=%.4f, sum P=%.6f",
                    detectors.count, stats.noClickProbability, stats.meanClicks, stats.totalProbability
                )
            )
        } else {
            appendRunOutput("Detector clicks: could not evaluate (covariance not positive definite or modes out of range).")
        }
    }

    func importNetlistAction() {
        guard let url = CLIService.promptForNetlistOpenURL() else {
            statusText = "Import canceled"
            return
        }
        do {
            let document = try CLIService.loadCircuitDocument(from: url)
            guard document.photonic != nil else {
                throw CLIRunnerError.invalidCircuitDocument("\(url.lastPathComponent) is not a qpp-netlist.")
            }
            applyLoadedCircuit(document)
            clearMonteCarloResults()
            runtimeParitySummary = nil
            stateHealthSummary = nil
            bosonicSignoffSummary = nil
            lastSavedDocumentURL = nil
            lastSavedDocumentPath = nil
            for note in document.importNotes {
                appendRunOutput(note)
            }
            validateAction()
            appendAudit("Import netlist \(url.lastPathComponent)")
            markDirty("Imported netlist \(url.lastPathComponent)")
            statusText = "Netlist imported: \(photonic.components.count) components"
            runtimePhase = .standby
            bottomTab = .runOutputPanel
        } catch {
            statusText = "Import failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            bottomTab = .runOutputPanel
        }
    }

    var canExportNetlist: Bool { photonic.netlistPath != nil }

    func exportNetlistAction() {
        guard let source = photonic.netlistPath else {
            statusText = "Export netlist needs a canvas imported from a netlist."
            return
        }
        guard let url = CLIService.promptForNetlistSaveURL(suggested: URL(fileURLWithPath: source)) else {
            statusText = "Export canceled"
            return
        }
        do {
            let notes = try CLIService.exportNetlist(photonic, to: url)
            appendRunOutput("Netlist exported: \(url.path)")
            for note in notes {
                appendRunOutput("  \(note)")
            }
            appendAudit("Export netlist \(url.lastPathComponent)")
            statusText = "Netlist exported"
            bottomTab = .runOutputPanel
        } catch {
            statusText = "Netlist export failed: \(error.localizedDescription)"
            appendRunOutput(statusText)
            bottomTab = .runOutputPanel
        }
    }
}
