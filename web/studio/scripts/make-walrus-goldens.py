#!/usr/bin/env python3
"""Independent reference values for the photon-number (PNR) statistics, computed with The Walrus.

The Walrus (https://github.com/XanaduAI/thewalrus) computes Fock probabilities of Gaussian states
from hafnians and loop hafnians. The web Studio uses a different method (power series of the
generating function, src/engine/pnr.ts), so agreement is an independent check.

Input:  tests/goldens/{gates,chain,qpp8}.state.json  (final states from `schrosim-cli run`)
Output: tests/goldens/walrus.json

    python3 -m venv .venv && .venv/bin/pip install thewalrus numpy
    .venv/bin/python scripts/make-walrus-goldens.py
"""
import itertools
import json
import pathlib

import numpy as np
import thewalrus
from thewalrus import quantum as twq

HBAR = 1.0  # SchroSIM runtime convention: vacuum covariance I/2
GOLDENS = pathlib.Path(__file__).resolve().parent.parent / "tests" / "goldens"


def load(name):
    d = json.loads((GOLDENS / f"{name}.state.json").read_text())
    cov, mu = np.array(d["covariance"]), np.array(d["mean"])
    n = len(mu) // 2
    # SchroSIM orders quadratures (q0, p0, q1, p1, ...); The Walrus uses (q0, q1, ..., p0, p1, ...).
    perm = [2 * i for i in range(n)] + [2 * i + 1 for i in range(n)]
    return mu[perm], cov[np.ix_(perm, perm)], n


def joint(mu, cov, modes, cutoff):
    m, c = twq.reduced_gaussian(mu, cov, list(modes))
    return np.real(twq.probabilities(m, c, cutoff, hbar=HBAR))


def total_by_enumeration(mu, cov, modes, nmax):
    """P(N) for N = 0 ... nmax, summing exact pattern probabilities."""
    m, c = twq.reduced_gaussian(mu, cov, list(modes))
    out = [0.0] * (nmax + 1)
    for pattern in itertools.product(range(nmax + 1), repeat=len(modes)):
        total = sum(pattern)
        if total <= nmax:
            out[total] += float(np.real(twq.density_matrix_element(m, c, list(pattern), list(pattern), hbar=HBAR)))
    return out


def patterns(mu, cov, modes, nmax):
    """Every joint pattern on `modes` with at most nmax photons in total: [n_1, ..., n_k, probability]."""
    m, c = twq.reduced_gaussian(mu, cov, list(modes))
    out = []
    for pattern in itertools.product(range(nmax + 1), repeat=len(modes)):
        if sum(pattern) <= nmax:
            out.append([*pattern, float(np.real(twq.density_matrix_element(m, c, list(pattern), list(pattern), hbar=HBAR)))])
    return out


def case(name, marginals, conditionals, totals, joints=(), cutoff=14):
    mu, cov, n = load(name)
    out = {"modes": n, "marginals": [], "conditionals": [], "totals": []}
    for mode in marginals:
        out["marginals"].append({"mode": mode, "probabilities": joint(mu, cov, [mode], cutoff + 1).tolist()})
    for signal, vacuum in conditionals:
        modes = [signal, *vacuum]
        order = sorted(modes)  # reduced_gaussian keeps mode order
        p = joint(mu, cov, order, cutoff + 1 if len(modes) == 2 else 9)
        index = [0] * len(order)
        probs = []
        for k in range(p.shape[0]):
            index[order.index(signal)] = k
            probs.append(float(p[tuple(index)]))
        out["conditionals"].append({"signal": signal, "vacuum": vacuum, "probabilities": probs})
    for modes, nmax in totals:
        out["totals"].append({"modes": modes, "probabilities": total_by_enumeration(mu, cov, modes, nmax)})
    out["joint"] = [{"modes": modes, "max_photons": nmax, "patterns": patterns(mu, cov, modes, nmax)} for modes, nmax in joints]
    means = twq.photon_number_mean_vector(mu, cov, hbar=HBAR)
    covmat = twq.photon_number_covmat(mu, cov, hbar=HBAR)
    out["photon_number_mean"] = np.real(means).tolist()
    out["photon_number_covariance"] = np.real(covmat).tolist()
    return out


result = {
    "reference": f"thewalrus {thewalrus.__version__}",
    "hbar": HBAR,
    # 4 modes, every Gaussian gate type, displaced and mixed
    "gates": case("gates", marginals=[0, 1, 2, 3], conditionals=[(0, [1]), (2, [3]), (3, [0]), (1, [0, 2])],
                  totals=[([0, 1], 8), ([0, 1, 2, 3], 6)], joints=[([0, 1, 2, 3], 6), ([1, 3], 9), ([2], 10)]),
    # heralded pair source: ring, Bragg filter, AMZI demux, two SNSPDs
    "chain": case("chain", marginals=[0, 1], conditionals=[(0, [1]), (1, [0])], totals=[([0, 1], 10)], joints=[([0, 1], 10)]),
    # QPP-8 chip: 4 rings into a 28-MZI mesh, 8 SNSPDs
    "qpp8": case("qpp8", marginals=[0, 3, 7], conditionals=[(0, [1]), (5, [2]), (4, [0, 7])],
                 totals=[([0, 1, 2], 8), (list(range(8)), 5)], joints=[(list(range(8)), 4), ([1, 4, 6], 6)]),
}
(GOLDENS / "walrus.json").write_text(json.dumps(result, indent=1) + "\n")
print(f"wrote {GOLDENS / 'walrus.json'} with {result['reference']}")
