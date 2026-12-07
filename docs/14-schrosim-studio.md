# SchroSIM Studio

SchroSIM Studio is the open-source UI surface for building and inspecting photonic circuit studies before execution through the SchroSIM core runtime.

**[Open SchroSIM Studio in your browser](https://gottesman-software.github.io/studio/schrosim/)**: no install. Drag photonic components onto the workspace, edit their parameters, and the circuit simulates live in the page. It uses the same layout as the desktop app (palette, workspace, inspector, validation console) in White or Black theme. See [Web Studio](#web-studio) below for what it covers.

## What It Covers

- Project-scoped circuit layouts and reusable presets.
- Backend-aware execution policy selection.
- Foundry-profile and runtime validation evidence.
- QEC-oriented result views, diagnostics, and replay summaries.
- Export paths that keep circuit, runtime, and report artifacts inspectable.
- Photonic components (rings, couplers, MZIs, heaters, Bragg filters, AMZI demuxes, SNSPDs) with physical parameters, imported from and written back to qpp-netlist files.

## Run From Source

```bash
swift run schrosim-studio
```

Pass a file to open it at launch (a Studio snapshot, a SchroSIM IR circuit, or a qpp-netlist):

```bash
swift run schrosim-studio docs/examples/photonic/qpp8.netlist.json
```

The Studio target is defined in the root Swift package and uses the same public SchroSIM core library as the CLI.

## Photonic Components

The palette has a **Photonic Components** group next to the gate groups. Drag a component onto the canvas the same way as a gate. Two-lane components (ring source, directional coupler, MZI, AMZI demux, Bragg filter) cover the lane you drop on and the lane below. Drag a placed component or gate to move it. Click it to edit its parameters in the Selection panel.

| Component | Lanes | Parameters | Runtime gates |
| --- | --- | --- | --- |
| Ring source | signal, idler | pump share, SFWM gain (r per nJ), escape efficiency, radius | `squeeze(+r)`, `squeeze(-r)`, `beam_splitter(pi/4)`, escape loss |
| Directional coupler | 2 | gap, coupling length, insertion loss, arm length | `phase(-pi/2)`, `beam_splitter(theta)`, `phase(+pi/2)`, arm loss |
| MZI | 2 | internal theta, external phi, both coupler gaps/lengths, coupler and heater loss, arm routing | coupler, arms, theta heater, coupler, phi heater |
| Phase shifter | 1 | phase, insertion loss, length | `phase`, loss |
| Waveguide | 1-8 | length, extra loss | loss on every lane |
| Bragg filter | 1-8 | insertion loss, length, pump rejection | loss on every lane |
| AMZI demux | signal, idler | heater phase, arm imbalance, coupler gap/length, signal/idler frequency, loss | routing efficiency and loss per lane |
| SNSPD | 1 | efficiency, dark-count rate, gate window | efficiency as loss; threshold click statistics after the run |

The coupling angle is theta = kappa0 exp(-gap / g_decay) x L. Propagation loss, group index, heater P_pi, the MZI extinction spec, pump energy at the fibre and the squeezing limit are process settings in the **Circuit Config** tab. That tab also has a lossless reference toggle. The Selection panel shows derived values: squeezing and pair rate, cross-coupling, MZI extinction ratio, heater power, AMZI routing and crosstalk.

Validation flags overlaps, components outside the canvas, parameters outside their range, squeezing above the foundry limit, MZI extinction below spec, AMZI crosstalk above -20 dB, and anything placed after a detector.

After a run on the Gaussian path, the Quantum State tab shows the SNSPD click statistics: P(no click), the click-number distribution and the most likely patterns. They are computed from the final covariance by inclusion-exclusion over the detectors (up to 16), with dark counts.

### Netlists

**Import Netlist** (or opening a `qpp-netlist/0.x` file) turns a netlist into components:

- The pump network (edge coupler, MMI tree) is folded into each ring's pump share.
- `*_dc1 / *_ps_int / *_dc2 / *_ps_ext` quadruples become MZI components.
- Routing lengths become waveguide components.

`docs/examples/photonic/qpp8.netlist.json` (8 modes: 4 SFWM rings, Bragg filters, AMZI demuxes, a 28-MZI Clements mesh, 8 SNSPDs) imports as 128 components in 23 columns. The runtime gates match the netlist compiler of the QPP-8 bridge to machine precision on the CPU backend.

**Export Netlist** writes a copy of the source netlist that matches the canvas:

- Edited parameters and process values are written to their netlist instances.
- Components deleted in Studio are removed, along with their connections and the electrical pads of their heaters.
- Components added in Studio become new instances with names from their labels. Their port positions are estimated from neighbouring lanes and marked `"studio_placement": "auto"`, so the layout tool knows to re-place them.
- Connections are rebuilt by walking each lane in canvas order. Existing connections keep their waypoints; waveguide components set the route lengths.
- The SNSPD outputs map is rebuilt from the detector lanes.

The run output lists what was written and what needs attention: new rings without a pump feed, new heaters without pads, and values that have no netlist field (pump share, waveguide extra loss). Exporting an unedited import gives back the original netlist. Opening a netlist or IR file never makes Save overwrite it: Save asks for a new Studio document.

### Monte Carlo

Monte Carlo and robustness runs perturb photonic components as well as gates. Each sample draws per-lane phase and transmission noise from the noise model (with calibrated correlations and drift). The phase noise shifts heater phases and coupler angles. The transmission noise scales escape efficiency, AMZI routing, SNSPD efficiency, pump share and insertion losses. The perturbed layout is then expanded to gates for that sample.

Plain SchroSIM IR circuits (`schema_version` 1 with a `gates` list) also open directly. Each gate goes into the earliest free column.

## Web Studio

A browser version of Studio runs at <https://gottesman-software.github.io/studio/schrosim/>. It has the same photonic components, parameters, validation, click statistics and Monte Carlo, and simulates in the page with a TypeScript port of the Gaussian runtime. Its results match `schrosim-cli run --compute-backend cpu` and the desktop Studio to 1e-12 (checked in CI). It opens and saves desktop Studio snapshots, opens IR circuits and `qpp-netlist` files, and exports IR for the CLI. It also gives photon-number-resolving statistics at the detectors (distributions, g2, heralded g2 and heralding efficiency), and the joint photon-number patterns across all detectors (the Gaussian boson sampling output distribution), validated against The Walrus ([Photon Statistics Validation](validation/web-studio-pnr.md)). Selecting a ring source shows its joint spectral intensity, Schmidt weights and heralded-photon purity from the ring and pump linewidths and the pump pulse duration, and **Simulate spectral modes** in Circuit Config carries all Schmidt modes through to the detection statistics ([Spectral Purity Validation](validation/web-studio-spectral.md)). **Analysis** has a parameter sweep (any component, gate or process parameter against click, coincidence, g2 and heralding figures, with the best value one click away) and a wavelength sweep (transmission spectrum and detector statistics around the design wavelength, checked against SAX: [Wavelength Sweep Validation](validation/web-studio-sweep.md)), and **Export GDS Layout** in the right-click menu writes a GDSII layout draft of the photonic components. The gate tiles are drawn in phase space and labelled in standard notation (|α⟩, S(r), R(θ), BS(θ), D(α), η), and selecting a gate shows its exact definition under the convention ħ = 1, vacuum covariance I/2 (reference table in `web/studio/README.md`). Monte Carlo, the sweeps and large pattern tables run in a Web Worker with a progress bar and Cancel, so the page stays responsive. **Copy Link to This Circuit** puts the whole circuit and seed in a URL, and **Export Run Bundle** saves the circuit, IR, SHA-256 hash, seed, engine version and results in one file for supplementary material. Homodyne and heterodyne measurements run in the browser as seeded shots that match `schrosim-cli run --seed`, with the outcome, its exact distribution and the noise relative to vacuum shown in the State tab. Feed-forward (a displacement proportional to an outcome, or a phase applied on a condition) runs in the browser too, with a teleportation example. The State tab also gives the average over all shots (exact when the feed-forward is linear), including the teleportation fidelity. Fock and cat states run on a port of the runtime's Fock path (one lane, number basis up to a cutoff, phase and displacement gates), with the photon-number distribution and the Wigner function in the State tab; the GKP tile is the runtime's effective noise model (Gaussian noise of variance δ², not a grid state). Netlist export stays desktop-only for now. Source and details: `web/studio/README.md`.

## Source Layout

- `core-swift/Sources/schrosim-studio/` contains the SwiftUI app.
  - `PhotonicComponents.swift` holds the component models and device physics, netlist and IR import/export, and click statistics. It depends only on Foundation.
  - `PhotonicViews.swift` holds the palette group, canvas blocks and inspectors.
- `core-swift/Tests/SchroSIMStudioTests/` contains Studio-focused Swift tests.
- `docs/config/profiles/` contains public sample profiles used by the UI.
- `docs/examples/photonic/` contains the QPP-8 sample netlist.
- `web/studio/` contains the web Studio (React + TypeScript) and its parity tests.

Generated exports and local workflow state are intentionally not tracked.
