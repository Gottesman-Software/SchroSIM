#!/usr/bin/env python3
"""Independent reference values for the ring-source spectral model (src/engine/spectral.ts).

Three layers, each computed differently from the TypeScript code:
  1. Faddeeva function w(z): scipy.special.wofz.
  2. Pump function F(s): direct numerical integration of its definition
     F(s) = int du A(s/2 + u) A(s/2 - u), A = Gaussian pulse spectrum x pump-resonance response
     (the TypeScript code uses a closed form with w(z)).
  3. Schmidt decomposition: numpy SVD of the joint spectral amplitude on a sinh-mapped grid with
     trapezoid weights (the TypeScript code uses a tan-mapped grid and subspace iteration).

Output: tests/goldens/spectral.json

    python3 -m venv .venv && .venv/bin/pip install numpy scipy
    .venv/bin/python scripts/make-spectral-goldens.py
"""
import json
import pathlib

import numpy as np
import scipy
from scipy import special

GOLDENS = pathlib.Path(__file__).resolve().parent.parent / "tests" / "goldens"

CASES = [
    {"name": "broadband pump, equal linewidths", "linewidthGHz": 1.0, "pumpLinewidthGHz": 1.0, "pulseFwhmPs": 0.0},
    {"name": "200 ps pump, equal linewidths", "linewidthGHz": 1.0, "pumpLinewidthGHz": 1.0, "pulseFwhmPs": 200.0},
    {"name": "2 ns pump (narrowband)", "linewidthGHz": 1.0, "pumpLinewidthGHz": 1.0, "pulseFwhmPs": 2000.0},
    {"name": "broad pump resonance", "linewidthGHz": 0.5, "pumpLinewidthGHz": 5.0, "pulseFwhmPs": 100.0},
    {"name": "narrow pump resonance", "linewidthGHz": 2.0, "pumpLinewidthGHz": 0.7, "pulseFwhmPs": 350.0},
]


def pulse_c(tau_ps):
    return np.pi**2 * (tau_ps * 1e-3) ** 2 / (2 * np.log(2))


def pump_closed(case, s):
    c, d = pulse_c(case["pulseFwhmPs"]), case["pumpLinewidthGHz"]
    return np.exp(-c * s**2 / 2) * special.wofz(np.sqrt(c / 2) * (s + 1j * d)) / (1 - 1j * s / d)


def pump_direct(case, s):
    """F(s) / (pi dnu_p / 2) by quadrature of the defining integral."""
    c, d = pulse_c(case["pulseFwhmPs"]), case["pumpLinewidthGHz"]

    def a(x):
        return np.exp(-c * x * x) / (1 - 2j * x / d)

    # Trapezoid rule in t with u = d sinh(t): resolves the resonances near u = 0 and +-s/2 and reaches
    # far enough for the 1/u^2 tail when there is no Gaussian cut-off.
    t = np.linspace(-22.0, 22.0, 2_000_001)
    u = d * np.sinh(t)
    values = a(s / 2 + u) * a(s / 2 - u) * d * np.cosh(t)
    return np.trapezoid(values, t) / (np.pi * d / 2)


def schmidt(case, n=1400, t_max=14.0):
    dnu = case["linewidthGHz"]
    t = np.linspace(-t_max, t_max, n)
    x = (dnu / 2) * np.sinh(t)
    w = (dnu / 2) * np.cosh(t) * (t[1] - t[0])
    lor = 1 / (1 - 2j * x / dnu)
    jsa = pump_closed(case, x[:, None] + x[None, :]) * lor[:, None] * lor[None, :]
    m = jsa * np.sqrt(w)[:, None] * np.sqrt(w)[None, :]
    sv = np.linalg.svd(m, compute_uv=False)
    lam = sv**2 / np.sum(sv**2)
    return float(np.sum(lam**2)), lam[:8].tolist()


out = {"reference": f"numpy {np.__version__}, scipy {scipy.__version__}", "faddeeva": [], "cases": []}
for z in [0j, 1j, 1 + 0j, 0.3 + 0.2j, 2.5 + 0.01j, 6 + 1e-3j, -3 + 0.5j, 0.01 + 4j, 12 + 3j, 40 + 0.2j, -0.7 + 1e-6j]:
    v = special.wofz(z)
    out["faddeeva"].append({"re": z.real, "im": z.imag, "w_re": float(v.real), "w_im": float(v.imag)})
for case in CASES:
    purity, weights = schmidt(case)
    pump = []
    for s in [0.0, 0.3, -0.8, 1.7, 4.0, -9.0]:
        direct, closed = pump_direct(case, s), pump_closed(case, s)
        pump.append({"s": s, "re": float(direct.real), "im": float(direct.imag), "closed_minus_direct": float(abs(direct - closed))})
    out["cases"].append({**case, "purity": purity, "schmidt_number": 1 / purity, "weights": weights, "pump": pump})
    print(f"{case['name']:36s} purity {purity:.6f}  K {1 / purity:.4f}  max |F closed - direct| {max(p['closed_minus_direct'] for p in pump):.1e}")
(GOLDENS / "spectral.json").write_text(json.dumps(out, indent=1) + "\n")
