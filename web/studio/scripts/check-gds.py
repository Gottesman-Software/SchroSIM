"""Reads the GDSII fixture written by the web Studio with gdstk (an independent GDSII library)
and records what it finds, so the test can compare it with what the Studio meant to write.

    GDS_FIXTURE=1 npm test                      # writes tests/goldens/pair-source.gds
    python3 -m venv .venv && .venv/bin/pip install gdstk
    PYTHONPATH= .venv/bin/python scripts/check-gds.py   # writes tests/goldens/gds.json and gds-cornerstone.json
"""
import json
import pathlib

import gdstk
import numpy as np

root = pathlib.Path(__file__).resolve().parent.parent / "tests" / "goldens"

# fixture, the layer of the waveguide core, output
for fixture, ring_layer, output in [("pair-source.gds", 34, "gds.json"), ("pair-source-cornerstone.gds", 203, "gds-cornerstone.json")]:
    lib = gdstk.read_gds(str(root / fixture))
    cells = lib.top_level()
    assert len(cells) == 1, "expected one top-level cell"
    cell = cells[0]

    layers = {}


    def row(layer, datatype, layers=layers):
        return layers.setdefault(f"{layer}/{datatype}", {"layer": layer, "datatype": datatype, "paths": 0, "polygons": 0, "texts": 0, "pathLengthUm": 0.0})


    widths = {}
    for p in cell.paths:
        (layer,), (datatype,) = p.layers, p.datatypes
        r = row(layer, datatype)
        r["paths"] += 1
        spine = np.asarray(p.spine())
        r["pathLengthUm"] += float(np.sum(np.hypot(*np.diff(spine, axis=0).T)))
        widths.setdefault(f"{layer}/{datatype}", set()).add(round(float(np.asarray(p.widths() if callable(p.widths) else p.widths)[0][0]), 6))
    for p in cell.polygons:
        row(p.layer, p.datatype)["polygons"] += 1
    for t in cell.labels:
        row(t.layer, t.texttype)["texts"] += 1

    # Ring: the closed waveguide path. Its radius is recovered from the path length.
    ring = [p for p in cell.paths if p.layers[0] == ring_layer and np.allclose(p.spine()[0], p.spine()[-1])]
    assert len(ring) == 1
    spine = np.asarray(ring[0].spine())
    centre = spine[:-1].mean(axis=0)
    ring_radius = float(np.mean(np.hypot(*(spine[:-1] - centre).T)))

    (xmin, ymin), (xmax, ymax) = cell.bounding_box()
    out = {
        "reference": f"gdstk {gdstk.__version__}",
        "cell": cell.name,
        "unit_m": lib.unit,
        "precision_m": lib.precision,
        "bbox_um": [xmin, ymin, xmax, ymax],
        "layers": layers,
        "path_widths_um": {k: sorted(v) for k, v in widths.items()},
        "ring_radius_um": ring_radius,
        "labels": sorted(t.text for t in cell.labels),
    }
    (root / output).write_text(json.dumps(out, indent=1) + "\n")
    print(output, json.dumps(out["layers"]))
