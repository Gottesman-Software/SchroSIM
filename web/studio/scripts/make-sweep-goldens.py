"""Reference transmission spectra for the web Studio's wavelength sweep, computed with SAX
(the S-parameter circuit simulator of the gdsfactory ecosystem).

    python3 -m venv .venv && .venv/bin/pip install sax
    PYTHONPATH= .venv/bin/python scripts/make-sweep-goldens.py

Writes tests/goldens/sweep.json. The Studio side builds the same circuits from its own components
(tests/sweep.test.ts); nothing here uses SchroSIM code.
"""
import json
import pathlib

import jax

jax.config.update("jax_enable_x64", True)
import jax.numpy as jnp  # noqa: E402
import numpy as np  # noqa: E402
import sax  # noqa: E402

C = 299792.458  # um GHz
# Process values; tests/sweep.test.ts sets the same ones.
NG = 2.1
LOSS_DB_CM = 0.02
KAPPA0 = 0.0785398163
G_DECAY = 0.2
CENTER_NM = 1550.0
WL_NM = np.linspace(CENTER_NM - 10, CENTER_NM + 10, 41)


def theta(gap, length, dispersion=0.0):
    return KAPPA0 * np.exp(-gap / G_DECAY) * length * (1 + dispersion * (WL_NM - CENTER_NM))


def heater(*, wl=1.55, phase=0.0):
    return sax.reciprocal({("in0", "out0"): jnp.exp(1j * phase) * jnp.ones_like(jnp.asarray(wl, dtype=complex))})


MODELS = {"coupler": sax.models.coupler_ideal, "straight": sax.models.straight, "heater": heater}


def wg(length, wl0=CENTER_NM * 1e-3):
    return {"component": "straight", "settings": {"length": float(length), "neff": NG, "ng": NG, "wl0": wl0, "loss_dB_cm": LOSS_DB_CM}}


def solve(instances, connections, ports, settings):
    circuit, _ = sax.circuit(netlist={"instances": instances, "connections": connections, "ports": ports}, models=MODELS)
    s = circuit(**settings)
    return lambda a, b: np.abs(np.asarray(s[(a, b)])) ** 2


def interferometer(name, gap1, len1, gap2, len2, upper, lower, phase_lower, dc_il_dB, dc_arm, dispersion=0.0, wl_um=None, extra=None):
    """coupler - (upper | lower + heater) - coupler; lane 0 = upper waveguide."""
    wl_um = WL_NM * 1e-3 if wl_um is None else wl_um
    instances = {
        "c1": "coupler", "c2": "coupler",
        "a1u": wg(dc_arm), "a1l": wg(dc_arm), "a2u": wg(dc_arm), "a2l": wg(dc_arm),
        "up": wg(upper), "lo": wg(lower), "h": "heater",
    }
    connections = {
        "c1,out0": "a1u,in0", "c1,out1": "a1l,in0", "a1u,out0": "up,in0", "a1l,out0": "lo,in0",
        "lo,out0": "h,in0", "up,out0": "c2,in0", "h,out0": "c2,in1", "c2,out0": "a2u,in0", "c2,out1": "a2l,in0",
    }
    ports = {"in0": "c1,in0", "in1": "c1,in1", "out0": "a2u,out0", "out1": "a2l,out0"}
    settings = {
        "wl": wl_um,
        "c1": {"coupling": np.sin(theta(gap1, len1, dispersion)) ** 2},
        "c2": {"coupling": np.sin(theta(gap2, len2, dispersion)) ** 2},
        # The Studio defines heater phases at the design wavelength, i.e. the arm difference there is the
        # programmed phase. SAX carries the absolute phase 2 pi n L / lambda, so its value at the design
        # wavelength is taken out here; the wavelength dependence is left to SAX.
        "h": {"phase": phase_lower - 2 * np.pi * NG * (lower - upper) / (CENTER_NM * 1e-3)},
    }
    power = solve(instances, connections, ports, settings)
    il = 10 ** (-2 * dc_il_dB / 10)  # two couplers, same loss on both arms
    out = {"name": name, "wavelength_nm": WL_NM.tolist()}
    for a in (0, 1):
        for b in (0, 1):
            out[f"T{b}{a}"] = (il * power(f"in{a}", f"out{b}")).tolist()  # T[out][in]
    if extra:
        out.update(extra)
    return out


cases = []
# 1. Two couplers and two waveguides of unequal length (FSR = c / (n_g dL) = 714 GHz).
cases.append(interferometer("unbalanced interferometer from couplers and waveguides", 0.5, 100, 0.5, 100, 1200, 1000, 0.0, 0.0005, 554.91))
# 2. The same with dispersive couplers.
cases.append(interferometer("unbalanced interferometer, dispersive couplers", 0.45, 110, 0.55, 95, 1200, 1000, 0.0, 0.0005, 554.91, dispersion=0.012,
                            extra={"dc_dispersion_per_nm": 0.012}))
# 3. The MZI component: arms 900 um / 50 um + 350 um heater, internal phase 1.1 rad.
cases.append(interferometer("MZI component with unequal arms", 0.5, 100, 0.5, 100, 900, 50 + 350, 1.1, 0.0005, 554.91))

# 4. AMZI demultiplexer: signal on lane 0 and idler on lane 1 share the input waveguide (port in1).
F_S, F_I, DL, HEATER, ARM, IL = 193404.977, 192204.977, 59.167, 3.67822, 1609.83, 0.001
df = C / (WL_NM * 1e-3) - C / (CENTER_NM * 1e-3)


def amzi(f):
    wl = C / f
    instances = {"c1": "coupler", "c2": "coupler", "h": "heater",
                 "d": {"component": "straight", "settings": {"length": DL, "neff": NG, "ng": NG, "wl0": 1.55, "loss_dB_cm": 0.0}}}
    connections = {"c1,out0": "h,in0", "c1,out1": "d,in0", "h,out0": "c2,in0", "d,out0": "c2,in1"}
    ports = {"in0": "c1,in0", "in1": "c1,in1", "out0": "c2,out0", "out1": "c2,out1"}
    c = np.sin(KAPPA0 * np.exp(-0.5 / G_DECAY) * 100) ** 2
    return solve(instances, connections, ports, {"wl": wl, "c1": {"coupling": c}, "c2": {"coupling": c}, "h": {"phase": HEATER}})


common = 10 ** (-(IL + LOSS_DB_CM * ARM * 1e-4) / 10)
cases.append({
    "name": "AMZI demultiplexer (signal and idler routing)",
    "wavelength_nm": WL_NM.tolist(),
    "signal": (common * amzi(F_S + df)("in1", "out0")).tolist(),
    "idler": (common * amzi(F_I + df)("in1", "out1")).tolist(),
})

out = {"reference": f"sax {sax.__version__}, jax {jax.__version__}", "center_nm": CENTER_NM, "cases": cases}
path = pathlib.Path(__file__).resolve().parent.parent / "tests" / "goldens" / "sweep.json"
path.write_text(json.dumps(out, indent=1) + "\n")
for c in cases:
    print(c["name"], {k: (round(min(v), 4), round(max(v), 4)) for k, v in c.items() if isinstance(v, list) and k != "wavelength_nm"})
