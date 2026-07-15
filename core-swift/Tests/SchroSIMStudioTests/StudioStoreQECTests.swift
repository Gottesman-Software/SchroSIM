import XCTest
@testable import schrosim_studio

@MainActor
final class StudioStoreQECTests: XCTestCase {
    func testQECProjectAutoBindsPolicyToBackend() {
        let store = StudioStore()

        store.workspace = "Quantum Foundry"
        store.project = "Quantum Error Correction"
        XCTAssertEqual(store.backend, .hybrid)
        XCTAssertEqual(store.selectedKPIPolicy?.id, "cv_qec_gaussian_v1")

        store.backend = .fock
        XCTAssertEqual(store.selectedKPIPolicy?.id, "cv_fock_validation_v1")

        store.backend = .gaussian
        XCTAssertEqual(store.selectedKPIPolicy?.id, "cv_qec_gaussian_v1")

        store.project = "Boson Sampling"
        XCTAssertEqual(store.selectedKPIPolicy?.id, "cv_gaussian_production_v1")
    }

    func testQECPolicyThresholdsLoadedFromCatalog() {
        let store = StudioStore()
        guard let policy = store.kpiPolicies.first(where: { $0.id == "cv_qec_gaussian_v1" }) else {
            XCTFail("Expected cv_qec_gaussian_v1 policy in KPI catalog")
            return
        }

        XCTAssertEqual(policy.thresholds.maxLogicalErrorRate ?? -1.0, 0.34, accuracy: 1e-12)
        XCTAssertEqual(policy.thresholds.minSuppressionFactor ?? -1.0, 1.0, accuracy: 1e-12)
        XCTAssertEqual(policy.thresholds.minBreakEvenGain ?? -1.0, 0.0, accuracy: 1e-12)
    }
}
