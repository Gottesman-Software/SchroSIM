import XCTest
@testable import schrosim_studio

final class PhotonicComponentsTests: XCTestCase {
    private func fixtureNetlist() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // SchroSIMStudioTests
            .deletingLastPathComponent()   // Tests
            .deletingLastPathComponent()   // core-swift
            .deletingLastPathComponent()   // repo root
            .appendingPathComponent("docs/examples/photonic/qpp8.netlist.json")
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: url))
        return try XCTUnwrap(object as? [String: Any])
    }

    func testQPP8NetlistImportsAsComponents() throws {
        let imported = try PhotonicNetlist.importNetlist(try fixtureNetlist())
        let layout = imported.layout
        let count = { (kind: PhotonicComponentKind) in layout.components.filter { $0.kind == kind }.count }

        XCTAssertEqual(imported.modeCount, 8)
        XCTAssertEqual(imported.slotCount, 23)
        XCTAssertEqual(count(.ringSource), 4)
        XCTAssertEqual(count(.braggFilter), 4)
        XCTAssertEqual(count(.amziDemux), 4)
        XCTAssertEqual(count(.mzi), 28)
        XCTAssertEqual(count(.snspd), 8)
        XCTAssertEqual(layout.detectors.map(\.mode), Array(0..<8))
        XCTAssertTrue(layout.issues(modeCount: imported.modeCount) { _, _ in false }.isEmpty)

        let ring = try XCTUnwrap(layout.components.first { $0.label == "ring_0" })
        XCTAssertEqual(PhotonicPhysics.ringSqueezing(ring, process: layout.process), 1.0, accuracy: 1e-3)
        let mzi = try XCTUnwrap(layout.components.first { $0.label == "mzi_c0_k0" })
        XCTAssertEqual(PhotonicPhysics.mziExtinctionDB(mzi, process: layout.process), 70.2, accuracy: 0.1)
        let amzi = try XCTUnwrap(layout.components.first { $0.kind == .amziDemux })
        XCTAssertEqual(PhotonicPhysics.amziRouting(amzi, process: layout.process).crosstalkDB, -67.1, accuracy: 0.1)
    }

    func testComponentsNeverOverlapAndDetectorsAreLast() throws {
        let layout = try PhotonicNetlist.importNetlist(try fixtureNetlist()).layout
        var cells = Set<String>()
        for c in layout.components {
            for m in c.modes {
                XCTAssertTrue(cells.insert("\(m):\(c.slot)").inserted, "overlap at mode \(m) slot \(c.slot)")
            }
        }
        for det in layout.components where det.kind == .snspd {
            XCTAssertFalse(layout.components.contains { $0.kind != .snspd && $0.modes.contains(det.mode) && $0.slot > det.slot })
        }
    }

    func testCouplerExpansionMatchesCompilerConvention() {
        var layout = PhotonicLayout()
        layout.process.lossless = true
        let dc = PhotonicComponent(kind: .directionalCoupler, mode: 2, slot: 0)
        let gates = layout.gates(for: dc)
        XCTAssertEqual(gates.map { $0["type"] as? String }, ["phase", "beam_splitter", "phase"])
        XCTAssertEqual(gates[0]["theta"] as? Double ?? 0, -.pi / 2, accuracy: 1e-15)
        XCTAssertEqual(gates[0]["mode"] as? Int, 3)
        XCTAssertEqual(gates[1]["mode_a"] as? Int, 2)
        XCTAssertEqual(gates[1]["mode_b"] as? Int, 3)
        XCTAssertEqual(gates[1]["theta"] as? Double ?? 0, layout.process.dcTheta(gapUm: 0.5, lengthUm: 100), accuracy: 1e-15)

        layout.process.lossless = false
        let lossy = layout.gates(for: dc)
        XCTAssertEqual(lossy.filter { $0["type"] as? String == "loss" }.count, 2)
    }

    func testRingExpansionIsTwoModeSqueezer() {
        var process = PhotonicProcess()
        process.pumpEnergyAtFibreNJ = 0.5
        let layout = PhotonicLayout(process: process)
        let ring = PhotonicComponent(kind: .ringSource, mode: 0, slot: 0)
        let gates = layout.gates(for: ring)
        XCTAssertEqual(gates.map { $0["type"] as? String }, ["squeeze", "squeeze", "beam_splitter", "loss", "loss"])
        XCTAssertEqual(gates[0]["r"] as? Double ?? 0, 1.0, accuracy: 1e-12)
        XCTAssertEqual(gates[1]["r"] as? Double ?? 0, -1.0, accuracy: 1e-12)
        XCTAssertEqual(gates[3]["eta"] as? Double ?? 0, 0.75, accuracy: 1e-12)
    }

    func testNetlistExportRoundTripAndWriteBack() throws {
        let original = try fixtureNetlist()
        var layout = try PhotonicNetlist.importNetlist(original).layout

        let unchanged = try PhotonicNetlist.exportNetlist(layout, into: original).netlist
        XCTAssertEqual(
            try JSONSerialization.data(withJSONObject: unchanged, options: [.sortedKeys]),
            try JSONSerialization.data(withJSONObject: original, options: [.sortedKeys])
        )

        let index = try XCTUnwrap(layout.components.firstIndex { $0.label == "mzi_c0_k0" })
        layout.components[index].params["theta_rad"] = 1.25
        layout.components[index].params["dc2_gap_um"] = 0.55
        layout.process.pumpEnergyAtFibreNJ = 3.0
        let edited = try PhotonicNetlist.exportNetlist(layout, into: original).netlist
        let instances = try XCTUnwrap(edited["instances"] as? [String: Any])
        func param(_ name: String, _ key: String) -> Double? {
            ((instances[name] as? [String: Any])?["params"] as? [String: Any])?[key] as? Double
        }
        XCTAssertEqual(param("mzi_c0_k0_ps_int", "phase_rad"), 1.25)
        XCTAssertEqual(param("mzi_c0_k0_dc2", "gap_um"), 0.55)
        let pump = ((edited["globals"] as? [String: Any])?["pump"] as? [String: Any])?["pulse_energy_nJ_at_fibre"] as? Double
        XCTAssertEqual(pump, 3.0)
    }

    func testNetlistExportWritesTopologyChanges() throws {
        let original = try fixtureNetlist()
        var layout = try PhotonicNetlist.importNetlist(original).layout
        let victim = try XCTUnwrap(layout.components.first { $0.label == "mzi_c3_k3" })
        layout.components.removeAll { $0.id == victim.id }
        layout.components.append(PhotonicComponent(kind: .phaseShifter, mode: victim.mode, slot: victim.slot,
                                                   params: ["phase_rad": 0.7], label: "ps_new"))

        let edited = try PhotonicNetlist.exportNetlist(layout, into: original).netlist
        let instances = try XCTUnwrap(edited["instances"] as? [String: Any])
        XCTAssertNil(instances["mzi_c3_k3_dc1"])
        XCTAssertNil(instances["mzi_c3_k3_ps_ext"])
        let added = try XCTUnwrap(instances["ps_new"] as? [String: Any])
        XCTAssertEqual(added["component"] as? String, "phase_shifter")
        XCTAssertEqual(added["studio_placement"] as? String, "auto")

        let connections = (edited["connections"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
        XCTAssertFalse(connections.contains { ($0["from"] as? String ?? "").hasPrefix("mzi_c3_k3") || ($0["to"] as? String ?? "").hasPrefix("mzi_c3_k3") })
        XCTAssertTrue(connections.contains { $0["to"] as? String == "ps_new.o1" })
        XCTAssertTrue(connections.contains { $0["from"] as? String == "ps_new.o2" })
        let pads = ((edited["electrical"] as? [String: Any])?["pads"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
        XCTAssertFalse(pads.contains { ($0["net"] as? String ?? "").hasPrefix("mzi_c3_k3") })

        // The exported netlist imports back to the edited canvas.
        let reimported = try PhotonicNetlist.importNetlist(edited).layout
        XCTAssertEqual(reimported.components.filter { $0.kind == .mzi }.count, 27)
        XCTAssertEqual(reimported.components.first { $0.label == "ps_new" }?.value("phase_rad") ?? 0, 0.7, accuracy: 1e-12)
    }

    func testMonteCarloPerturbsComponents() throws {
        let layout = try PhotonicNetlist.importNetlist(try fixtureNetlist()).layout
        let noisy = layout.perturbed(by: PhotonicNoiseSample(phase: Array(repeating: 0.01, count: 8),
                                                            eta: Array(repeating: -0.02, count: 8)))
        let before = try XCTUnwrap(layout.components.first { $0.kind == .mzi })
        let after = try XCTUnwrap(noisy.components.first { $0.id == before.id })
        XCTAssertEqual(after.value("theta_rad") - before.value("theta_rad"), 0.01, accuracy: 1e-12)
        XCTAssertGreaterThan(after.value("dc_il_dB"), before.value("dc_il_dB"))
        let ring = try XCTUnwrap(noisy.components.first { $0.kind == .ringSource })
        XCTAssertEqual(ring.value("escape_efficiency"), 0.73, accuracy: 1e-12)
        let zero = layout.perturbed(by: PhotonicNoiseSample(phase: Array(repeating: 0, count: 8), eta: Array(repeating: 0, count: 8)))
        XCTAssertEqual(zero, layout)
    }

    func testIRImportPairsBeamSplittersAndFlipsReversedModes() throws {
        let payload: [String: Any] = [
            "schema_version": 1,
            "modes": 4,
            "gates": [
                ["type": "beam_splitter", "theta": 0.3, "mode_a": 0, "mode_b": 1],
                ["type": "beam_splitter", "theta": 0.4, "mode_a": 3, "mode_b": 2],
                ["type": "phase", "theta": 0.1, "mode": 1],
                ["type": "loss", "eta": 0.9, "mode": 3],
            ],
        ]
        let result = try PhotonicIRImport.nodes(from: payload)
        XCTAssertEqual(result.modeCount, 4)
        XCTAssertEqual(result.slotCount, 2)
        let reversed = result.nodes.filter { $0.kind == .beamSplitter && $0.slot == 0 && $0.mode >= 2 }
        XCTAssertEqual(reversed.count, 2)
        XCTAssertEqual(reversed.first?.paramA ?? 0, -0.4, accuracy: 1e-15)
        XCTAssertEqual(result.nodes.first { $0.kind == .phase }?.slot, 1)
    }

    func testClickStatisticsOnThermalStates() throws {
        // Thermal state with mean n per mode: sigma = (n + 1/2) I, P(no click) = 1 / (n + 1).
        let n = [0.5, 2.0]
        var cov = [[Double]](repeating: [0, 0, 0, 0], count: 4)
        for (k, nk) in n.enumerated() {
            cov[2 * k][2 * k] = nk + 0.5
            cov[2 * k + 1][2 * k + 1] = nk + 0.5
        }
        let id = UUID()
        let detectors = [
            PhotonicDetector(componentID: id, label: "d0", mode: 0, darkClickProbability: 0),
            PhotonicDetector(componentID: id, label: "d1", mode: 1, darkClickProbability: 0),
        ]
        let stats = try XCTUnwrap(PhotonicClicks.compute(covariance: cov, mean: nil, detectors: detectors))
        let p0 = 1 / (n[0] + 1), p1 = 1 / (n[1] + 1)
        XCTAssertEqual(stats.noClickProbability, p0 * p1, accuracy: 1e-12)
        XCTAssertEqual(stats.clickCountDistribution[2], (1 - p0) * (1 - p1), accuracy: 1e-12)
        XCTAssertEqual(stats.totalProbability, 1, accuracy: 1e-12)

        let dark = detectors.map { PhotonicDetector(componentID: id, label: $0.label, mode: $0.mode, darkClickProbability: 0.1) }
        let withDark = try XCTUnwrap(PhotonicClicks.compute(covariance: cov, mean: nil, detectors: dark))
        XCTAssertEqual(withDark.noClickProbability, p0 * p1 * 0.81, accuracy: 1e-12)
    }

    func testClickStatisticsOnCoherentState() throws {
        // Coherent state |alpha>: P(no click) = exp(-|alpha|^2); mean (x, p) = sqrt(2) (Re, Im) alpha for hbar = 1.
        let alpha = 0.8
        let cov = [[0.5, 0.0], [0.0, 0.5]]
        let mean = [sqrt(2.0) * alpha, 0.0]
        let detectors = [PhotonicDetector(componentID: UUID(), label: "d", mode: 0, darkClickProbability: 0)]
        let stats = try XCTUnwrap(PhotonicClicks.compute(covariance: cov, mean: mean, detectors: detectors))
        XCTAssertEqual(stats.noClickProbability, exp(-alpha * alpha), accuracy: 1e-12)
    }
}
