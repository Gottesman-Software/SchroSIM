import XCTest
@testable import SchroSIM

final class FockBackendTests: XCTestCase {

    func testFockBackendPhaseKeepsNumberState() throws {
        let c = try Circuit(modes: 1)
        c.injectNonGaussian(.fock(n: 3, mode: 0))
        c.phase(theta: 0.7, on: 0)

        let r = try FockBackend.run(c, cutoff: 16)
        // Still |3> up to global phase -> photon number expectation ~3
        XCTAssert(abs(r.final.expectedPhotonNumber() - 3.0) < 1e-9)
    }

    func testFockBackendDisplacementRaisesPhotonNumber() throws {
        let c = try Circuit(modes: 1)
        c.displace(q: 1.0, p: 0.0, on: 0) // coherent-ish
        let r = try FockBackend.run(c, cutoff: 20)

        // For α=(q+i p)/sqrt(2), nbar ~ |α|^2 = q^2/2 = 0.5
        XCTAssert(r.final.expectedPhotonNumber() > 0.1)
    }

    /// The phase gate turns a coherent state the same way on the Fock path as on the Gaussian path.
    func testFockPhaseRotatesInTheSameSenseAsGaussianPath() throws {
        let c = try Circuit(modes: 1)
        c.displace(q: 0.9, p: -0.4, on: 0)
        c.phase(theta: 0.5, on: 0)

        let gaussian = try Simulator.run(c)
        let psi = try FockBackend.run(c, cutoff: 40).final.psi

        // <a> = sum_n sqrt(n + 1) conj(psi_n) psi_{n+1};  q = sqrt(2) Re<a>,  p = sqrt(2) Im<a>
        var re = 0.0
        var im = 0.0
        for n in 0..<(psi.count - 1) {
            let s = Double(n + 1).squareRoot()
            re += s * (psi[n].re * psi[n + 1].re + psi[n].im * psi[n + 1].im)
            im += s * (psi[n].re * psi[n + 1].im - psi[n].im * psi[n + 1].re)
        }
        XCTAssertEqual(2.0.squareRoot() * re, gaussian.mean[0], accuracy: 1e-10)
        XCTAssertEqual(2.0.squareRoot() * im, gaussian.mean[1], accuracy: 1e-10)
        // counter-clockwise: (0.9, -0.4) turned by +0.5 rad
        XCTAssertEqual(gaussian.mean[0], 0.9 * cos(0.5) + 0.4 * sin(0.5), accuracy: 1e-12)
        XCTAssertEqual(gaussian.mean[1], 0.9 * sin(0.5) - 0.4 * cos(0.5), accuracy: 1e-12)
    }
}