"""Checks the CORNERSTONE SiN 300 nm fixtures (a circuit and the calibration chip) against the foundry's pre-DRC rules, with KLayout's
geometry engine, and records the result for the tests.

The rules are those of the foundry's KLayout pre-DRC macro for silicon nitride (version 2.1,
from its MPW page; not redistributed here) and of table 2 of its design guidelines, one for one:
width and space with a 1 degree angle limit on merged polygons, the long-thin-feature filter
(under 350 nm and over 20.01 um x 250 nm in area), the 1 nm grid and the design area. The macro
needs the KLayout application; this uses the same engine through KLayout's Python module. It is
a pre-check: the foundry runs its full DRC on submitted designs.

    GDS_FIXTURE=1 npm test                                 # writes the .gds files in tests/goldens
    python3 -m venv .venv && .venv/bin/pip install klayout
    PYTHONPATH= .venv/bin/python scripts/check-drc-cornerstone.py [more.gds ...]
"""
import json
import pathlib
import sys

import klayout.db as kdb

ANGLE_LIMIT = 1  # degrees: only edges that face each other are compared


def check(layout: kdb.Layout) -> dict[str, int]:
    assert abs(layout.dbu - 0.001) < 1e-12, "expected a 1 nm database unit"
    top = layout.top_cell()
    um = lambda v: int(round(v / layout.dbu))

    def layer(number: int) -> kdb.Region:
        index = layout.find_layer(number, 0)
        return kdb.Region(top.begin_shapes_rec(index)) if index is not None else kdb.Region()

    light, dark, heater, pad, label, outline, opening = (layer(n) for n in (203, 204, 39, 41, 100, 99, 22))
    width = lambda region, d: region.width_check(um(d), False, kdb.Metrics.Euclidian, ANGLE_LIMIT)
    space = lambda region, d: region.space_check(um(d), False, kdb.Metrics.Euclidian, ANGLE_LIMIT)
    max_area = int(round(20.01 * 0.25 / layout.dbu**2))
    long_only = lambda pairs: pairs.with_area(0, max_area, True)
    design_area = int(round(15450.0 * 11470.0 / layout.dbu**2))
    return {
        "grid (1 nm)": sum(kdb.Region(top.begin_shapes_rec(i)).grid_check(1, 1).count() for i in layout.layer_indexes()),
        "design area (99/0 is 15450 x 11470 um)": sum(1 for p in outline.each() if p.area() != design_area),
        "203 width < 350 nm, long": long_only(width(light, 0.35)).count(),
        "203 width < 250 nm": width(light, 0.25).count(),
        "204 width < 250 nm": width(dark, 0.25).count(),
        "204 gap < 350 nm, long": long_only(space(dark, 0.35)).count(),
        "204 gap < 250 nm": space(dark, 0.25).count(),
        "203 gap < 250 nm": space(light, 0.25).count(),
        "39 width < 600 nm": width(heater, 0.6).count(),
        "39 gap < 10 um": space(heater, 10.0).count(),
        "41 width < 2 um": width(pad, 2.0).count(),
        "41 gap < 10 um": space(pad, 10.0).count(),
        "100 width < 250 nm": width(label, 0.25).count(),
        "100 gap < 250 nm": space(label, 0.25).count(),
        "22 width < 20 um": width(opening, 20.0).count(),
        "22 gap < 20 um": space(opening, 20.0).count(),
    }


def read(path) -> kdb.Layout:
    layout = kdb.Layout()
    layout.read(str(path))  # KLayout is strict about GDSII record types; this fails on a malformed file
    return layout


def self_test() -> bool:
    """Two waveguides 200 nm apart must be flagged by the 250 nm gap rule."""
    layout = kdb.Layout()
    layout.dbu = 0.001
    top = layout.create_cell("T")
    nitride = layout.layer(203, 0)
    top.shapes(nitride).insert(kdb.Box(0, 0, 50000, 1200))
    top.shapes(nitride).insert(kdb.Box(0, 1400, 50000, 2600))
    return check(layout)["203 gap < 250 nm"] == 1


def tiles(layout: kdb.Layout, count: int, size_um: float) -> list[dict[str, int]]:
    """Checks each square of a sheet of independent test layouts on its own."""
    top, results = layout.top_cell(), []
    for k in range(count):
        box = kdb.Box(int(round(k * size_um / layout.dbu)), 0, int(round((k + 1) * size_um / layout.dbu)), int(round(size_um / layout.dbu)))
        one = kdb.Layout()
        one.dbu = layout.dbu
        cell = one.create_cell("T")
        for index in layout.layer_indexes():
            info = layout.get_info(index)
            target = one.layer(info.layer, info.datatype)
            for shape in top.shapes(index).each_touching(box):
                assert box.contains(shape.bbox().p1) and box.contains(shape.bbox().p2), "a shape leaves its square"
                cell.shapes(target).insert(shape)
        results.append(check(one))
    return results


if __name__ == "__main__":
    goldens = pathlib.Path(__file__).resolve().parent.parent / "tests" / "goldens"
    fixture, chip, broken, fuzz = "pair-source-cornerstone.gds", "calibration-chip.gds", "drc-violations.gds", "drc-fuzz.gds"
    rules, chip_rules = check(read(goldens / fixture)), check(read(goldens / chip))
    out = {
        "reference": f"klayout {kdb.__version__}", "fixture": fixture, "rules": rules, "calibration_chip": {"fixture": chip, "rules": chip_rules},
        # layouts that break the rules, to compare the in-browser checker (src/engine/drc.ts) with:
        # one made by hand with every rule broken, and a sheet of 40 random layouts, 100 um square each
        "violations": {"fixture": broken, "rules": check(read(goldens / broken))},
        "fuzz": {"fixture": fuzz, "tile_um": 100, "tiles": tiles(read(goldens / fuzz), 40, 100.0)},
        "self_test": {"gap_200nm_flagged": self_test()},
    }
    (goldens / "drc-cornerstone.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps({k: v for k, v in out.items() if k != "fuzz"}, indent=1))
    print("fuzz: violations per square", [sum(t.values()) for t in out["fuzz"]["tiles"]])
    failed = sum(rules.values()) + sum(chip_rules.values())
    for extra in sys.argv[1:]:
        result = check(read(extra))
        bad = {k: v for k, v in result.items() if v}
        failed += sum(result.values())
        print(extra, "passes" if not bad else bad)
    sys.exit(1 if failed else 0)
