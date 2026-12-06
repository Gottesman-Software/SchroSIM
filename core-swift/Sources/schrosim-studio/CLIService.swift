import Foundation
import AppKit
import UniformTypeIdentifiers

enum CLIRunnerError: LocalizedError {
    case failedToDecodeJSON(String)
    case commandFailed(String)
    case malformedOutput(String)
    case invalidRuntimeCircuit(String)
    case invalidCircuitDocument(String)
    case invalidNoiseProfile(String)
    case unsupportedSaveFormat(String)

    var errorDescription: String? {
        switch self {
        case .failedToDecodeJSON(let message):
            return "Failed to decode CLI JSON: \(message)"
        case .commandFailed(let message):
            return "CLI command failed: \(message)"
        case .malformedOutput(let output):
            return "Malformed CLI output: \(output)"
        case .invalidRuntimeCircuit(let message):
            return "Runtime circuit is invalid: \(message)"
        case .invalidCircuitDocument(let message):
            return "Circuit document is invalid: \(message)"
        case .invalidNoiseProfile(let message):
            return "Noise profile is invalid: \(message)"
        case .unsupportedSaveFormat(let message):
            return "Unsupported save format: \(message)"
        }
    }
}

enum CLIService {
    enum CircuitSaveFormat: String, CaseIterable {
        case pdk
        case json
        case pdf

        var fileExtension: String { rawValue }

        var displayName: String {
            switch self {
            case .pdk:
                return "SchroSIM Package (.pdk)"
            case .json:
                return "JSON Snapshot (.json)"
            case .pdf:
                return "Circuit Report (.pdf)"
            }
        }

        var contentType: UTType {
            switch self {
            case .pdk:
                return UTType(filenameExtension: fileExtension, conformingTo: .data) ?? .data
            case .json:
                return .json
            case .pdf:
                return .pdf
            }
        }

        static func fromFileExtension(_ fileExtension: String) -> CircuitSaveFormat? {
            let normalized = fileExtension.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return allCases.first { $0.fileExtension == normalized }
        }
    }

    struct CircuitSaveDestination {
        let url: URL
        let format: CircuitSaveFormat
    }

    struct CircuitSnapshotDocument {
        let nodes: [CircuitNode]
        let modeCount: Int
        let slotCount: Int
        let schemaVersion: String
        let runtimeEngine: RuntimeEngineSelection?
        let backend: BackendSelection?
        let seed: String?
        let cutoff: Int?
        let foundryProfile: String?
        let workspace: String?
        let project: String?
        let environment: EnvironmentBadge?
        let userRole: UserRoleBadge?
        let kpiPolicyID: String?
        let kpiPolicyVersion: Int?
        var photonic: PhotonicLayout? = nil
        /// How the file was interpreted (netlist import, IR import), for the run log.
        var importNotes: [String] = []
    }

    static func runCircuit(
        jsonPath: String,
        backend: BackendSelection,
        environment: EnvironmentBadge,
        runtimeEngine: RuntimeEngineSelection
    ) throws -> RunResponse {
        var arguments: [String]
        switch runtimeEngine {
        case .swift:
            arguments = ["swift", "run", "schrosim-cli", "run", jsonPath, "--backend", backend.rawValue]
        case .rust:
            arguments = ["cargo", "run", "-q", "-p", "schrosim-core", "--", "run", jsonPath, "--backend", backend.rawValue]
        }
        if environment == .prod {
            let registryPath = try validateProdRuntimePrerequisites()
            arguments.append(contentsOf: ["--prod", "--foundry-registry", registryPath])
        }

        let (stdout, stderr, status) = try runCommand(
            arguments: arguments
        )

        let response: RunResponse = try decodeFromMixedOutput(stdout)

        if status != 0 || response.status != "success" {
            throw CLIRunnerError.commandFailed(response.error ?? stderr)
        }

        return response
    }

    static func loadTrace(
        jsonPath: String,
        backend: BackendSelection,
        role: UserRoleBadge,
        environment: EnvironmentBadge,
        runtimeEngine: RuntimeEngineSelection
    ) throws -> TraceResponse {
        var arguments: [String]
        switch runtimeEngine {
        case .swift:
            arguments = [
                "swift",
                "run",
                "schrosim-cli",
                "trace",
                jsonPath,
                "--backend",
                backend.rawValue,
                "--trace-role",
                role.rawValue,
            ]
        case .rust:
            arguments = [
                "cargo",
                "run",
                "-q",
                "-p",
                "schrosim-core",
                "--",
                "trace",
                jsonPath,
                "--backend",
                backend.rawValue,
                "--trace-role",
                role.rawValue,
            ]
        }

        if environment == .prod {
            let registryPath = try validateProdRuntimePrerequisites()
            arguments.append(contentsOf: ["--prod", "--foundry-registry", registryPath])
        }

        let (stdout, stderr, status) = try runCommand(
            arguments: arguments
        )

        let response: TraceResponse = try decodeFromMixedOutput(stdout)

        if status != 0 || response.status != "success" {
            throw CLIRunnerError.commandFailed(response.error ?? stderr)
        }

        return response
    }

    static func materializeRuntimeCircuitInput(
        nodes: [CircuitNode],
        modeCount: Int,
        backend: BackendSelection,
        seed: String,
        cutoff: Int,
        schemaVersion: String,
        foundryProfile: String,
        environment: EnvironmentBadge,
        foundryProfileID: String?,
        foundryProfileVersion: Int?,
        photonic: PhotonicLayout? = nil
    ) throws -> URL {
        let resolvedModeCount = max(modeCount, 1)
        let resolvedSchemaVersion = max(1, Int(schemaVersion.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 1)
        let resolvedCutoff = max(1, cutoff)
        let resolvedSeed = UInt64(seed.trimmingCharacters(in: .whitespacesAndNewlines))
        let gatePayload = try runtimeGatePayload(nodes: nodes, modeCount: resolvedModeCount, photonic: photonic)

        var payload: [String: Any] = [
            "schema_version": resolvedSchemaVersion,
            "modes": resolvedModeCount,
            "backend": backend.rawValue,
            "cutoff": resolvedCutoff,
            "gates": gatePayload,
        ]

        if environment == .prod {
            let trimmedID = foundryProfileID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !trimmedID.isEmpty, let foundryProfileVersion, foundryProfileVersion > 0 else {
                throw CLIRunnerError.invalidRuntimeCircuit(
                    "Prod environment requires a valid foundry profile reference (profile_id/version)."
                )
            }
            payload["foundry_profile"] = [
                "profile_id": trimmedID,
                "version": foundryProfileVersion,
            ]
        } else {
            payload["foundry"] = [
                "name": foundryProfile,
                "max_modes": max(4, resolvedModeCount),
                "max_squeezing_r": 1.5,
                "allow_non_gaussian": true,
                "allow_measurements": true,
                "inject_mode_loss": false,
                "mode_loss_eta": Array(repeating: 0.995, count: resolvedModeCount),
            ]
        }

        if let resolvedSeed {
            payload["seed"] = resolvedSeed
        }

        if nodes.contains(where: { $0.kind == .sourceVacuum }) {
            payload["initial_state"] = "vacuum"
        }

        let data = try JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])
        let exportDir = repoRootURL().appendingPathComponent("exports", isDirectory: true)
        try FileManager.default.createDirectory(at: exportDir, withIntermediateDirectories: true)
        let runtimeURL = exportDir.appendingPathComponent("swiftui_runtime_input.json")
        try data.write(to: runtimeURL, options: [.atomic])
        return runtimeURL
    }

    static func validateRuntimeCircuit(
        nodes: [CircuitNode],
        modeCount: Int,
        backend: BackendSelection,
        photonic: PhotonicLayout? = nil
    ) throws {
        let resolvedModeCount = max(modeCount, 1)
        _ = try runtimeGatePayload(nodes: nodes, modeCount: resolvedModeCount, photonic: photonic)

        if backend == .fock, let photonic, !photonic.isEmpty {
            throw CLIRunnerError.invalidRuntimeCircuit(
                "Photonic components expand to Gaussian gates; use the gaussian or hybrid backend."
            )
        }

        let requiresFockPath = nodes.contains { node in
            node.kind == .injectFock || node.kind == .injectCat
        }

        let requiresFockCompatibility = backend == .fock || (backend == .hybrid && requiresFockPath)
        guard requiresFockCompatibility else {
            return
        }

        var reasons: [String] = []
        if resolvedModeCount > 1 {
            reasons.append("Fock path supports only single-mode circuits (got \(resolvedModeCount) modes).")
        }

        let fockSupportedKinds: Set<GateKind> = [
            .sourceVacuum,
            .sourceCoherent,
            .phase,
            .displace,
            .injectFock,
            .injectCat,
        ]

        let unsupportedKinds = Set(nodes.map(\.kind)).subtracting(fockSupportedKinds)
        if !unsupportedKinds.isEmpty {
            let labels = unsupportedKinds
                .map { $0.rawValue }
                .sorted()
                .joined(separator: ", ")
            reasons.append(
                "Unsupported gates for Fock path: \(labels). " +
                    "Supported: source_vacuum, source_coherent, phase, displace, inject_fock, inject_cat."
            )
        }

        if !reasons.isEmpty {
            throw CLIRunnerError.invalidRuntimeCircuit(reasons.joined(separator: " "))
        }
    }

    @MainActor
    static func promptForCircuitSaveDestination(
        suggestedBaseName: String,
        existingURL: URL? = nil
    ) -> CircuitSaveDestination? {
        let defaultFormat = existingURL
            .flatMap { CircuitSaveFormat.fromFileExtension($0.pathExtension) } ?? .pdk
        let panel = NSSavePanel()
        panel.title = "Save Circuit As"
        panel.message = "Choose file name and format."
        panel.prompt = "Save"
        panel.nameFieldLabel = "Name:"
        panel.canCreateDirectories = true
        panel.allowsOtherFileTypes = false
        panel.isExtensionHidden = false
        panel.showsTagField = false
        panel.allowedContentTypes = CircuitSaveFormat.allCases.map(\.contentType)

        let accessoryContainer = NSStackView()
        accessoryContainer.orientation = .vertical
        accessoryContainer.alignment = .leading
        accessoryContainer.spacing = 6
        accessoryContainer.edgeInsets = NSEdgeInsets(top: 2, left: 0, bottom: 0, right: 0)

        let formatLabel = NSTextField(labelWithString: "Format")
        let formatPopup = NSPopUpButton()
        for format in CircuitSaveFormat.allCases {
            formatPopup.addItem(withTitle: format.displayName)
            formatPopup.lastItem?.representedObject = format.rawValue
        }
        if let defaultIndex = CircuitSaveFormat.allCases.firstIndex(of: defaultFormat) {
            formatPopup.selectItem(at: defaultIndex)
        }
        formatPopup.translatesAutoresizingMaskIntoConstraints = false
        formatPopup.widthAnchor.constraint(greaterThanOrEqualToConstant: 280).isActive = true

        accessoryContainer.addArrangedSubview(formatLabel)
        accessoryContainer.addArrangedSubview(formatPopup)
        panel.accessoryView = accessoryContainer

        if let existingURL {
            panel.directoryURL = existingURL.deletingLastPathComponent()
            panel.nameFieldStringValue = existingURL.lastPathComponent
        } else {
            panel.directoryURL = repoRootURL().appendingPathComponent("exports", isDirectory: true)
            panel.nameFieldStringValue = "\(suggestedBaseName).\(defaultFormat.fileExtension)"
        }

        guard panel.runModal() == .OK else {
            return nil
        }

        let selectedFormatRaw = formatPopup.selectedItem?.representedObject as? String
        let selectedFormat = selectedFormatRaw.flatMap(CircuitSaveFormat.init(rawValue:)) ?? defaultFormat
        let selectedURL = resolvedSavePanelURL(from: panel) ?? panel.url
        guard let selectedURL else { return nil }
        return CircuitSaveDestination(url: selectedURL, format: selectedFormat)
    }

    @MainActor
    static func promptForCircuitOpenURL(existingURL: URL? = nil) -> URL? {
        let panel = NSOpenPanel()
        panel.title = "Open Circuit"
        panel.message = "Open a .pdk or .json circuit snapshot, a SchroSIM IR circuit, or a qpp-netlist."
        panel.prompt = "Open"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = true
        panel.allowedContentTypes = [
            CircuitSaveFormat.pdk.contentType,
            CircuitSaveFormat.json.contentType,
        ]

        if let existingURL {
            panel.directoryURL = existingURL.deletingLastPathComponent()
        } else {
            panel.directoryURL = repoRootURL().appendingPathComponent("exports", isDirectory: true)
        }

        return panel.runModal() == .OK ? panel.url : nil
    }

    @MainActor
    static func promptForNoiseProfileOpenURL(existingURL: URL? = nil) -> URL? {
        let panel = NSOpenPanel()
        panel.title = "Import Calibrated Noise Profile"
        panel.message = "Open a calibrated device noise profile (.json)."
        panel.prompt = "Import"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = true
        panel.allowedContentTypes = [.json]

        if let existingURL {
            panel.directoryURL = existingURL.deletingLastPathComponent()
        } else {
            panel.directoryURL = repoRootURL().appendingPathComponent("config", isDirectory: true)
        }

        return panel.runModal() == .OK ? panel.url : nil
    }

    static func loadCalibratedNoiseProfile(from url: URL) throws -> CalibratedNoiseTensorProfile {
        let data = try Data(contentsOf: url)
        do {
            return try JSONDecoder().decode(CalibratedNoiseTensorProfile.self, from: data)
        } catch {
            if let wrapped = try? JSONDecoder().decode(CalibratedNoiseProfileEnvelope.self, from: data) {
                return wrapped.profile
            }
            throw CLIRunnerError.invalidNoiseProfile(error.localizedDescription)
        }
    }

    @MainActor
    static func saveCircuitDocument(
        nodes: [CircuitNode],
        modeCount: Int,
        slotCount: Int,
        metadata: [String: String],
        to requestedURL: URL,
        format selectedFormat: CircuitSaveFormat? = nil,
        photonic: PhotonicLayout? = nil
    ) throws -> URL {
        let explicitFormat = CircuitSaveFormat.fromFileExtension(requestedURL.pathExtension)
        let selectedContentType = UTType(filenameExtension: requestedURL.pathExtension, conformingTo: .data)
        let resolvedFormat = selectedFormat
            ?? explicitFormat
            ?? CircuitSaveFormat.allCases.first(where: { $0.contentType == selectedContentType })
            ?? .pdk

        let normalizedExtension = requestedURL.pathExtension.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let targetURL: URL
        if normalizedExtension == resolvedFormat.fileExtension {
            targetURL = requestedURL
        } else if normalizedExtension.isEmpty {
            targetURL = requestedURL.appendingPathExtension(resolvedFormat.fileExtension)
        } else {
            targetURL = requestedURL.deletingPathExtension().appendingPathExtension(resolvedFormat.fileExtension)
        }

        let exportDir = targetURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: exportDir, withIntermediateDirectories: true)

        switch resolvedFormat {
        case .pdk, .json:
            let payload = circuitSnapshotPayload(
                nodes: nodes,
                modeCount: modeCount,
                slotCount: slotCount,
                metadata: metadata,
                photonic: photonic
            )
            let data = try JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])
            try data.write(to: targetURL, options: [.atomic])
        case .pdf:
            try writeCircuitReportPDF(
                nodes: nodes,
                modeCount: modeCount,
                slotCount: slotCount,
                metadata: metadata,
                to: targetURL
            )
        }

        return targetURL
    }

    static func loadCircuitDocument(from url: URL) throws -> CircuitSnapshotDocument {
        let data = try Data(contentsOf: url)
        let object = try JSONSerialization.jsonObject(with: data, options: [])
        guard let payload = object as? [String: Any] else {
            throw CLIRunnerError.invalidCircuitDocument("Expected a JSON object at top-level.")
        }

        if PhotonicNetlist.isNetlist(payload) {
            let imported = try PhotonicNetlist.importNetlist(payload, path: url.path)
            return CircuitSnapshotDocument(
                nodes: [],
                modeCount: imported.modeCount,
                slotCount: imported.slotCount,
                schemaVersion: "1",
                runtimeEngine: nil,
                backend: .gaussian,
                seed: nil,
                cutoff: nil,
                foundryProfile: nil,
                workspace: nil,
                project: nil,
                environment: nil,
                userRole: nil,
                kpiPolicyID: nil,
                kpiPolicyVersion: nil,
                photonic: imported.layout,
                importNotes: ["Imported netlist \(imported.layout.netlistName ?? url.lastPathComponent): "
                    + "\(imported.layout.components.count) components on \(imported.modeCount) modes x \(imported.slotCount) columns."]
                    + imported.notes
            )
        }

        if PhotonicIRImport.isIRCircuit(payload) {
            let imported = try PhotonicIRImport.nodes(from: payload)
            return CircuitSnapshotDocument(
                nodes: imported.nodes,
                modeCount: imported.modeCount,
                slotCount: imported.slotCount,
                schemaVersion: stringValue(from: payload["schema_version"]) ?? "1",
                runtimeEngine: nil,
                backend: stringValue(from: payload["backend"]).flatMap(BackendSelection.init(rawValue:)),
                seed: stringValue(from: payload["seed"]),
                cutoff: intValue(from: payload["cutoff"]),
                foundryProfile: nil,
                workspace: nil,
                project: nil,
                environment: nil,
                userRole: nil,
                kpiPolicyID: nil,
                kpiPolicyVersion: nil,
                importNotes: ["Imported IR circuit: \(imported.nodes.count) canvas gates on "
                    + "\(imported.modeCount) modes x \(imported.slotCount) columns."]
            )
        }

        guard let nodeEntries = payload["nodes"] as? [Any] else {
            throw CLIRunnerError.invalidCircuitDocument("Missing required 'nodes' array.")
        }

        var nodes: [CircuitNode] = []
        nodes.reserveCapacity(nodeEntries.count)

        for (index, entry) in nodeEntries.enumerated() {
            guard let nodePayload = entry as? [String: Any] else {
                throw CLIRunnerError.invalidCircuitDocument("Node at index \(index) is not an object.")
            }

            guard
                let kindRaw = stringValue(from: nodePayload["kind"]),
                let kind = GateKind(rawValue: kindRaw)
            else {
                throw CLIRunnerError.invalidCircuitDocument("Node at index \(index) has unknown 'kind'.")
            }

            guard let mode = intValue(from: nodePayload["mode"]), mode >= 0 else {
                throw CLIRunnerError.invalidCircuitDocument("Node at index \(index) has invalid 'mode'.")
            }

            guard let slot = intValue(from: nodePayload["slot"]), slot >= 0 else {
                throw CLIRunnerError.invalidCircuitDocument("Node at index \(index) has invalid 'slot'.")
            }

            let paramA = doubleValue(from: nodePayload["param_a"]) ?? kind.defaultParamA
            let paramB = doubleValue(from: nodePayload["param_b"]) ?? kind.defaultParamB
            let id = stringValue(from: nodePayload["id"]).flatMap(UUID.init(uuidString:)) ?? UUID()

            nodes.append(
                CircuitNode(
                    id: id,
                    kind: kind,
                    mode: mode,
                    slot: slot,
                    paramA: paramA,
                    paramB: paramB
                )
            )
        }

        let derivedModeCount = max(1, (nodes.map(\.mode).max() ?? -1) + 1)
        let derivedSlotCount = max(1, (nodes.map(\.slot).max() ?? -1) + 1)
        let modeCount = max(intValue(from: payload["mode_count"]) ?? derivedModeCount, 1)
        let slotCount = max(intValue(from: payload["slot_count"]) ?? derivedSlotCount, 1)

        let context = payload["context"] as? [String: Any] ?? [:]
        let environmentRaw = stringValue(from: context["environment"])?.lowercased()
            ?? stringValue(from: payload["environment"])?.lowercased()
        let userRoleRaw = stringValue(from: context["role"])?.lowercased()
            ?? stringValue(from: payload["role"])?.lowercased()

        return CircuitSnapshotDocument(
            nodes: nodes,
            modeCount: modeCount,
            slotCount: slotCount,
            schemaVersion: stringValue(from: payload["schema_version"]) ?? "1",
            runtimeEngine: stringValue(from: payload["runtime_engine"]).flatMap(RuntimeEngineSelection.init(rawValue:)),
            backend: stringValue(from: payload["backend"]).flatMap(BackendSelection.init(rawValue:)),
            seed: stringValue(from: payload["seed"]),
            cutoff: intValue(from: payload["cutoff"]),
            foundryProfile: stringValue(from: payload["foundry_profile"]),
            workspace: stringValue(from: context["workspace"]) ?? stringValue(from: payload["workspace"]),
            project: stringValue(from: context["project"]) ?? stringValue(from: payload["project"]),
            environment: environmentRaw.flatMap(EnvironmentBadge.init(rawValue:)),
            userRole: userRoleRaw.flatMap(UserRoleBadge.init(rawValue:)),
            kpiPolicyID: stringValue(from: context["kpi_policy_id"]) ?? stringValue(from: payload["kpi_policy_id"]),
            kpiPolicyVersion: intValue(from: context["kpi_policy_version"]) ?? intValue(from: payload["kpi_policy_version"]),
            photonic: try photonicLayout(from: payload["photonic"])
        )
    }

    private static func photonicLayout(from raw: Any?) throws -> PhotonicLayout? {
        guard let raw, !(raw is NSNull) else { return nil }
        do {
            let data = try JSONSerialization.data(withJSONObject: raw)
            return try JSONDecoder().decode(PhotonicLayout.self, from: data)
        } catch {
            throw CLIRunnerError.invalidCircuitDocument("'photonic' block: \(error.localizedDescription)")
        }
    }

    /// Write edited component parameters back into the netlist the layout was imported from.
    static func exportNetlist(_ layout: PhotonicLayout, to url: URL) throws -> [String] {
        guard let sourcePath = layout.netlistPath else {
            throw CLIRunnerError.invalidCircuitDocument("This canvas was not imported from a netlist.")
        }
        let data = try Data(contentsOf: URL(fileURLWithPath: sourcePath))
        guard let original = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw CLIRunnerError.invalidCircuitDocument("Source netlist \(sourcePath) is not a JSON object.")
        }
        let (netlist, notes) = try PhotonicNetlist.exportNetlist(layout, into: original)
        let out = try JSONSerialization.data(withJSONObject: netlist, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        try out.write(to: url, options: [.atomic])
        return notes
    }

    @MainActor
    static func promptForNetlistOpenURL() -> URL? {
        let panel = NSOpenPanel()
        panel.title = "Import Photonic Netlist"
        panel.message = "Choose a qpp-netlist JSON file (for example qpp8.netlist.json)."
        panel.prompt = "Import"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.json]
        return panel.runModal() == .OK ? panel.url : nil
    }

    @MainActor
    static func promptForNetlistSaveURL(suggested: URL?) -> URL? {
        let panel = NSSavePanel()
        panel.title = "Export Photonic Netlist"
        panel.message = "Writes the edited parameters into a copy of the source netlist."
        panel.allowedContentTypes = [.json]
        if let suggested {
            panel.directoryURL = suggested.deletingLastPathComponent()
            let base = suggested.deletingPathExtension().deletingPathExtension().lastPathComponent
            panel.nameFieldStringValue = "\(base).edited.netlist.json"
        }
        return panel.runModal() == .OK ? panel.url : nil
    }

    private struct CalibratedNoiseProfileEnvelope: Decodable {
        let profile: CalibratedNoiseTensorProfile

        enum CodingKeys: String, CodingKey {
            case profile
            case calibratedNoiseProfile = "calibrated_noise_profile"
            case noiseProfile = "noise_profile"
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            if let direct = try container.decodeIfPresent(CalibratedNoiseTensorProfile.self, forKey: .profile) {
                profile = direct
                return
            }
            if let calibrated = try container.decodeIfPresent(CalibratedNoiseTensorProfile.self, forKey: .calibratedNoiseProfile) {
                profile = calibrated
                return
            }
            if let noise = try container.decodeIfPresent(CalibratedNoiseTensorProfile.self, forKey: .noiseProfile) {
                profile = noise
                return
            }
            throw CLIRunnerError.invalidNoiseProfile(
                "Expected `profile`, `calibrated_noise_profile`, or `noise_profile` object."
            )
        }
    }

    static func exportCircuitSnapshot(nodes: [CircuitNode], metadata: [String: String]) throws -> URL {
        var payload: [String: Any] = [
            "schema_version": metadata["schema_version"] ?? "1",
            "runtime_engine": metadata["runtime_engine"] ?? "swift",
            "backend": metadata["backend"] ?? "hybrid",
            "seed": metadata["seed"] ?? "123456789",
            "cutoff": Int(metadata["cutoff"] ?? "20") ?? 20,
            "foundry_profile": metadata["foundry_profile"] ?? "studio-default-v1",
            "nodes": nodes.map { node in
                [
                    "id": node.id.uuidString,
                    "kind": node.kind.rawValue,
                    "mode": node.mode,
                    "slot": node.slot,
                    "param_a": node.paramA,
                    "param_b": node.paramB,
                ]
            },
        ]

        var context: [String: Any] = [:]
        if let workspace = metadata["workspace"], !workspace.isEmpty {
            context["workspace"] = workspace
        }
        if let project = metadata["project"], !project.isEmpty {
            context["project"] = project
        }
        if let environment = metadata["environment"], !environment.isEmpty {
            context["environment"] = environment
        }
        if let role = metadata["role"], !role.isEmpty {
            context["role"] = role
        }
        if let foundryProfileID = metadata["foundry_profile_id"], !foundryProfileID.isEmpty {
            context["foundry_profile_id"] = foundryProfileID
        }
        if let foundryProfileVersion = metadata["foundry_profile_version"], !foundryProfileVersion.isEmpty {
            context["foundry_profile_version"] = foundryProfileVersion
        }
        if let kpiPolicyID = metadata["kpi_policy_id"], !kpiPolicyID.isEmpty {
            context["kpi_policy_id"] = kpiPolicyID
        }
        if let kpiPolicyVersion = metadata["kpi_policy_version"], !kpiPolicyVersion.isEmpty {
            context["kpi_policy_version"] = kpiPolicyVersion
        }
        if !context.isEmpty {
            payload["context"] = context
        }

        let data = try JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])
        let exportDir = repoRootURL().appendingPathComponent("exports", isDirectory: true)
        try FileManager.default.createDirectory(at: exportDir, withIntermediateDirectories: true)
        let exportURL = exportDir.appendingPathComponent("swiftui_circuit_snapshot.json")
        try data.write(to: exportURL, options: [.atomic])
        return exportURL
    }

    private static func runtimeGatePayload(
        nodes: [CircuitNode],
        modeCount: Int,
        photonic: PhotonicLayout? = nil
    ) throws -> [[String: Any]] {
        let sortedNodes = nodes.sorted {
            if $0.slot == $1.slot {
                return $0.mode < $1.mode
            }
            return $0.slot < $1.slot
        }

        var payload: [[String: Any]] = []

        // Photonic components expand in place, column by column, ahead of the gates in the same
        // column (a component and a gate never share a cell, so same-column operations commute).
        var pendingComponents = (photonic?.components ?? []).sorted {
            $0.slot == $1.slot ? $0.mode < $1.mode : $0.slot < $1.slot
        }
        for component in pendingComponents where component.mode < 0 || component.mode + component.span > modeCount {
            throw CLIRunnerError.invalidRuntimeCircuit(
                "\(component.label) (\(component.kind.displayName)) covers modes outside 0...\(max(0, modeCount - 1))."
            )
        }
        func flushComponents(through slot: Int) {
            guard let photonic else { return }
            while let next = pendingComponents.first, next.slot <= slot {
                payload.append(contentsOf: photonic.gates(for: next))
                pendingComponents.removeFirst()
            }
        }
        var consumedBeamSplitters = Set<UUID>()
        var emittedMeasurementCount = 0

        func validateMode(_ mode: Int, kind: GateKind) throws -> Int {
            guard mode >= 0, mode < modeCount else {
                throw CLIRunnerError.invalidRuntimeCircuit(
                    "Mode index \(mode) for '\(kind.displayName)' is out of bounds 0...\(max(0, modeCount - 1))."
                )
            }
            return mode
        }

        for node in sortedNodes {
            flushComponents(through: node.slot)
            if let reason = node.kind.runtimeUnsupportedReason {
                throw CLIRunnerError.invalidRuntimeCircuit("\(node.kind.displayName): \(reason)")
            }

            switch node.kind {
            case .sourceVacuum:
                continue
            case .sourceCoherent:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "displace", "q": node.paramA, "p": node.paramB, "mode": mode])
            case .sourceSqueezed:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "squeeze", "r": node.paramA, "mode": mode])
            case .phase:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "phase", "theta": node.paramA, "mode": mode])
            case .squeeze:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "squeeze", "r": node.paramA, "mode": mode])
            case .beamSplitter:
                if consumedBeamSplitters.contains(node.id) {
                    continue
                }

                let modeA = try validateMode(node.mode, kind: node.kind)
                let partner = sortedNodes.first {
                    $0.id != node.id &&
                    $0.kind == .beamSplitter &&
                    $0.slot == node.slot &&
                    !consumedBeamSplitters.contains($0.id)
                }

                let modeB: Int
                if let partner {
                    modeB = try validateMode(partner.mode, kind: partner.kind)
                    consumedBeamSplitters.insert(partner.id)
                } else {
                    guard modeCount > 1 else {
                        throw CLIRunnerError.invalidRuntimeCircuit(
                            "Beam splitter requires at least 2 modes."
                        )
                    }
                    modeB = modeA < (modeCount - 1) ? (modeA + 1) : (modeA - 1)
                }

                consumedBeamSplitters.insert(node.id)

                guard modeA != modeB else {
                    throw CLIRunnerError.invalidRuntimeCircuit(
                        "Beam splitter at mode \(modeA), slot \(node.slot) needs two different modes."
                    )
                }

                payload.append([
                    "type": "beam_splitter",
                    "theta": node.paramA,
                    "mode_a": min(modeA, modeB),
                    "mode_b": max(modeA, modeB),
                ])
            case .displace:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "displace", "q": node.paramA, "p": node.paramB, "mode": mode])
            case .loss:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "loss", "eta": node.paramA, "mode": mode])
            case .thermalLoss:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "thermal_loss", "eta": node.paramA, "n_th": node.paramB, "mode": mode])
            case .measureHomodyne:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "measure_homodyne", "theta": node.paramA, "mode": mode])
                emittedMeasurementCount += 1
            case .measureHeterodyne:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "measure_heterodyne", "mode": mode])
                emittedMeasurementCount += 1
            case .injectFock:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "inject_fock", "mode": mode, "n": max(1, Int(node.paramA.rounded()))])
            case .injectCat:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "inject_cat", "mode": mode, "alpha": node.paramA])
            case .injectGkp:
                let mode = try validateMode(node.mode, kind: node.kind)
                payload.append(["type": "inject_gkp", "mode": mode, "delta": max(0.001, abs(node.paramA))])
            case .classicalControl:
                let mode = try validateMode(node.mode, kind: node.kind)
                guard emittedMeasurementCount > 0 else {
                    throw CLIRunnerError.invalidRuntimeCircuit(
                        "Classical control requires at least one earlier measurement."
                    )
                }
                payload.append([
                    "type": "if_then",
                    "on": emittedMeasurementCount - 1,
                    "apply_type": "phase",
                    "apply_mode": mode,
                    "apply_theta": node.paramA,
                ])
            }
        }
        flushComponents(through: Int.max)

        return payload
    }

    private static func circuitSnapshotPayload(
        nodes: [CircuitNode],
        modeCount: Int,
        slotCount: Int,
        metadata: [String: String],
        photonic: PhotonicLayout? = nil
    ) -> [String: Any] {
        var payload: [String: Any] = [
            "document_type": "schrosim_circuit_snapshot_v1",
            "saved_at": ISO8601DateFormatter().string(from: Date()),
            "schema_version": metadata["schema_version"] ?? "1",
            "runtime_engine": metadata["runtime_engine"] ?? "swift",
            "backend": metadata["backend"] ?? "hybrid",
            "seed": metadata["seed"] ?? "123456789",
            "cutoff": Int(metadata["cutoff"] ?? "20") ?? 20,
            "foundry_profile": metadata["foundry_profile"] ?? "studio-default-v1",
            "mode_count": max(modeCount, 1),
            "slot_count": max(slotCount, 1),
            "nodes": nodes.map { node in
                [
                    "id": node.id.uuidString,
                    "kind": node.kind.rawValue,
                    "mode": node.mode,
                    "slot": node.slot,
                    "param_a": node.paramA,
                    "param_b": node.paramB,
                ]
            },
        ]

        var context: [String: Any] = [:]
        if let photonic, !photonic.isEmpty || photonic.netlistPath != nil,
           let data = try? JSONEncoder().encode(photonic),
           let object = try? JSONSerialization.jsonObject(with: data) {
            payload["photonic"] = object
        }
        if let workspace = metadata["workspace"], !workspace.isEmpty {
            context["workspace"] = workspace
        }
        if let project = metadata["project"], !project.isEmpty {
            context["project"] = project
        }
        if let environment = metadata["environment"], !environment.isEmpty {
            context["environment"] = environment
        }
        if let role = metadata["role"], !role.isEmpty {
            context["role"] = role
        }
        if let foundryProfileID = metadata["foundry_profile_id"], !foundryProfileID.isEmpty {
            context["foundry_profile_id"] = foundryProfileID
        }
        if let foundryProfileVersion = metadata["foundry_profile_version"], !foundryProfileVersion.isEmpty {
            context["foundry_profile_version"] = foundryProfileVersion
        }
        if let kpiPolicyID = metadata["kpi_policy_id"], !kpiPolicyID.isEmpty {
            context["kpi_policy_id"] = kpiPolicyID
        }
        if let kpiPolicyVersion = metadata["kpi_policy_version"], !kpiPolicyVersion.isEmpty {
            context["kpi_policy_version"] = kpiPolicyVersion
        }
        if !context.isEmpty {
            payload["context"] = context
        }

        return payload
    }

    @MainActor
    private static func writeCircuitReportPDF(
        nodes: [CircuitNode],
        modeCount: Int,
        slotCount: Int,
        metadata: [String: String],
        to targetURL: URL
    ) throws {
        let pdfData = CircuitReportPDFRenderer.render(
            nodes: nodes,
            modeCount: modeCount,
            slotCount: slotCount,
            metadata: metadata
        )
        try pdfData.write(to: targetURL, options: [.atomic])
    }

    private static func runCommand(arguments: [String]) throws -> (stdout: String, stderr: String, status: Int32) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = arguments
        process.currentDirectoryURL = repoRootURL()

        var environment = ProcessInfo.processInfo.environment
        environment["NO_COLOR"] = "1"
        process.environment = environment

        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        process.standardOutput = stdoutPipe
        process.standardError = stderrPipe

        try process.run()

        // Drain both pipes while the process runs: a child that writes more than the pipe buffer
        // (64 KB, e.g. the trace of a few hundred gates) would otherwise block forever.
        var stdoutData = Data()
        var stderrData = Data()
        let group = DispatchGroup()
        group.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            stdoutData = stdoutPipe.fileHandleForReading.readDataToEndOfFile()
            group.leave()
        }
        group.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            stderrData = stderrPipe.fileHandleForReading.readDataToEndOfFile()
            group.leave()
        }
        process.waitUntilExit()
        group.wait()
        let stdout = String(decoding: stdoutData, as: UTF8.self)
        let stderr = String(decoding: stderrData, as: UTF8.self)

        return (stdout, stderr, process.terminationStatus)
    }

    private static func decodeFromMixedOutput<T: Decodable>(_ output: String) throws -> T {
        guard
            let openIndex = output.firstIndex(of: "{"),
            let closeIndex = output.lastIndex(of: "}")
        else {
            throw CLIRunnerError.malformedOutput(output)
        }

        let jsonCandidate = String(output[openIndex...closeIndex])
        let data = Data(jsonCandidate.utf8)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw CLIRunnerError.failedToDecodeJSON("\(error)")
        }
    }

    private static func intValue(from rawValue: Any?) -> Int? {
        switch rawValue {
        case let value as Int:
            return value
        case let value as Int64:
            return Int(value)
        case let value as Double:
            return Int(value)
        case let value as NSNumber:
            return value.intValue
        case let value as String:
            return Int(value.trimmingCharacters(in: .whitespacesAndNewlines))
        default:
            return nil
        }
    }

    private static func doubleValue(from rawValue: Any?) -> Double? {
        switch rawValue {
        case let value as Double:
            return value
        case let value as Int:
            return Double(value)
        case let value as NSNumber:
            return value.doubleValue
        case let value as String:
            return Double(value.trimmingCharacters(in: .whitespacesAndNewlines))
        default:
            return nil
        }
    }

    private static func stringValue(from rawValue: Any?) -> String? {
        switch rawValue {
        case let value as String:
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        case let value as NSNumber:
            return value.stringValue
        default:
            return nil
        }
    }

    private static func resolvedSavePanelURL(from panel: NSSavePanel) -> URL? {
        let typedName = panel.nameFieldStringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typedName.isEmpty else { return panel.url }
        let sanitizedName = typedName.replacingOccurrences(of: "/", with: "_")

        if let directoryURL = panel.directoryURL {
            return directoryURL.appendingPathComponent(sanitizedName)
        }

        guard let fallbackURL = panel.url else { return nil }
        return fallbackURL.deletingLastPathComponent().appendingPathComponent(sanitizedName)
    }

    private static func repoRootURL() -> URL {
        let fileURL = URL(fileURLWithPath: #filePath)
        return fileURL
            .deletingLastPathComponent() // schrosim-studio
            .deletingLastPathComponent() // Sources
            .deletingLastPathComponent() // core-swift
            .deletingLastPathComponent() // repo root
    }

    private static func defaultFoundryRegistryPath() -> String {
        repoRootURL().appendingPathComponent("docs/config/foundry_registry.json").path
    }

    private static func validateProdRuntimePrerequisites() throws -> String {
        let foundrySigningKey = ProcessInfo.processInfo.environment["SCHROSIM_FOUNDRY_HMAC_KEY"]?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !foundrySigningKey.isEmpty else {
            throw CLIRunnerError.invalidRuntimeCircuit(
                "Prod mode requires SCHROSIM_FOUNDRY_HMAC_KEY for foundry signature verification."
            )
        }

        let registryPath = defaultFoundryRegistryPath()
        guard FileManager.default.fileExists(atPath: registryPath) else {
            throw CLIRunnerError.invalidRuntimeCircuit(
                "Prod mode requires foundry registry at \(registryPath)."
            )
        }
        return registryPath
    }
}
