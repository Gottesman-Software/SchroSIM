<p align="center">
  <img src="docs/assets/schrosim-logo.png" alt="SchroSIM - Simulating Quantum Light" width="100%" />
</p>

<p align="center">
  <!-- Core Languages & Platform -->
  <img src="https://img.shields.io/badge/Rust-black?logo=rust&logoColor=white" />
  <img src="https://img.shields.io/badge/Python-black?logo=python&logoColor=white" />
  <img src="https://img.shields.io/badge/Swift-black?logo=swift&logoColor=white" />
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-black?logo=apple&logoColor=white" />
  <img src="https://img.shields.io/badge/Metal-GPU-black?logo=apple&logoColor=white" />
  <img src="https://img.shields.io/badge/License-MIT-black" />
  <!-- Project Signals -->
  <a href="https://github.com/Gottesman-Software/SchroSIM/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Gottesman-Software/SchroSIM/ci.yml?branch=master&label=CI&logo=githubactions&logoColor=white&labelColor=black&color=black" alt="CI" /></a>
  <a href="https://github.com/Gottesman-Software/SchroSIM/actions/workflows/docs-pages.yml"><img src="https://img.shields.io/github/actions/workflow/status/Gottesman-Software/SchroSIM/docs-pages.yml?branch=master&label=Docs&logo=readthedocs&logoColor=white&labelColor=black&color=black" alt="Docs" /></a>
  <a href="https://pypi.org/project/schrosim/"><img src="https://img.shields.io/pypi/v/schrosim?label=Release&logo=pypi&logoColor=white&labelColor=black&color=black" alt="Release" /></a>
</p>


SchroSIM is a continuous-variable (CV) photonic quantum simulation stack for designing, compiling, and simulating hardware-like photonic quantum circuits. The open-source core combines an SDK for developer integration and a CLI for terminal-based circuit execution.

Built for students, researchers, and quantum foundry engineers, SchroSIM provides an exact-solution simulation path for tractable circuits and scalable backend options for larger workflows.

> Documentation: 
Full project documentation is in [SchroSIM Docs](https://gottesman-software.github.io/SchroSIM/).

> "SchroSIM core, Studio UI, SDK/CLI, docs, and public examples are open source under MIT for research, education, and downstream studies.
The public boundary is reproducible scientific software: design photonic circuit studies, compile them into backend-aware runtime configuration, inspect validation evidence, and replay results from source-controlled artifacts."

![SchroSIM Studio UI Preview](docs/ui-mockups/schrosim-studio-preview.gif)

SchroSIM Studio is focused on:
1. project-scoped circuit workflows,
2. backend-aware execution policies,
3. analysis views for simulation and QEC outcomes,
4. photonic component design: drag ring sources, couplers, MZIs, filters, demuxes and SNSPDs onto the canvas, edit their device parameters, and get threshold click statistics after a run.

**Try it in the browser:** [SchroSIM Studio (web)](https://gottesman-software.github.io/SchroSIM/studio/). Drag components onto a circuit, edit them, and it simulates live in the page (results match the CLI to 1e-12).

Studio imports and exports `qpp-netlist` files. An imported netlist becomes components you can edit, add or delete, and **Export Netlist** writes the changes (parameters, instances, connections) back to a netlist. See [docs/14-schrosim-studio.md](docs/14-schrosim-studio.md).

Status: open-source studio active development.

### Published Circuits You Can Open

Each of these is an example in the Studio's circuit menu, built from a published paper out of photonic components: ring pair sources, couplers, MZIs, phase shifters and detectors. Load it, press **Run**, and the result the paper states is there to read; the test suite checks each one (`web/studio/tests/published.test.ts`). Because they are built from components, each has a physical layout: the second picture of each pair is **Chip Layout**, 3D view, the geometry that the GDS export writes, to scale in the plane. The glow on the waveguides is decoration, not a field simulation. The chips are ideal (no on-chip loss, perfect detectors) so that the papers' lossless results can be read directly; turn the loss back on in Circuit Config to see what a real chip would do.

**Gaussian boson sampling** — Hamilton et al., [Phys. Rev. Lett. 119, 170501 (2017)](https://doi.org/10.1103/PhysRevLett.119.170501)

![Gaussian boson sampling: two ring sources, six MZIs in a mesh over four lanes, four detectors](docs/assets/examples/gaussian-boson-sampling.png)

![The boson sampling chip in the 3D view: two rings, the MZI mesh with heaters and pads](docs/assets/examples/gaussian-boson-sampling-layout.png)

Two ring sources squeeze four lanes, a mesh of six MZIs mixes them, threshold detectors read them. Without loss, the chance that no detector clicks is 1/cosh(r) per lane whatever the mesh is set to: 0.3125 for r = 0.8. Die 10.00 × 1.15 mm.

**Universal multiport interferometer** — Clements et al., [Optica 3, 1460 (2016)](https://doi.org/10.1364/OPTICA.3.001460)

![Universal interferometer: six MZIs in a rectangular mesh over four lanes](docs/assets/examples/universal-interferometer.png)

![The interferometer chip in the 3D view: six MZIs with heaters and contact pads](docs/assets/examples/universal-interferometer-layout.png)

The rectangular mesh: six MZIs reach every 4 × 4 unitary. With lossless devices the 2 photons put into lane 0 are redistributed over the four lanes and none are lost. Die 8.44 × 0.71 mm.

**Squeezed-light interferometer** — Caves, [Phys. Rev. D 23, 1693 (1981)](https://doi.org/10.1103/PhysRevD.23.1693)

![Squeezed-light interferometer: a laser and squeezed vacuum enter one MZI, homodyne detection at the dark port](docs/assets/examples/squeezed-light-interferometer.png)

![The squeezed-light interferometer chip in the 3D view: one MZI with its heater](docs/assets/examples/squeezed-light-interferometer-layout.png)

One MZI on the chip; the laser, the squeezed vacuum for the unused port and the homodyne detector are off-chip and are gates in the circuit. The detector at the dark port reads the 0.1 rad arm phase with close to exp(−2r) of the vacuum noise: 6.7 dB below it for r = 0.8 at this offset, 6.9 dB exactly at the dark fringe. Die 2.36 × 0.45 mm.

**SU(1,1) interferometer** — Yurke, McCall and Klauder, [Phys. Rev. A 33, 4033 (1986)](https://doi.org/10.1103/PhysRevA.33.4033)

![SU(1,1) interferometer: two ring sources around phase shifters and a coupler, two detectors](docs/assets/examples/su11-interferometer.png)

![The SU(1,1) chip in the 3D view: two rings, four phase shifters, a coupler and contact pads](docs/assets/examples/su11-interferometer-layout.png)

Two ring pair sources take the place of the beam splitters; the phase shifters and the coupler between them set the second ring to undo the first. At phase 0 the output is dark; otherwise each lane carries sinh²(2r)(1 − cos φ)/2 photons. Die 2.79 × 0.68 mm.

**Programmable nanophotonic chip** — Arrazola et al., [Nature 591, 54 (2021)](https://doi.org/10.1038/s41586-021-03202-1)

![Programmable nanophotonic chip: four ring sources, six crossings, two meshes of six MZIs, eight detectors](docs/assets/examples/programmable-nanophotonic-chip.png)

![The eight-lane chip in the 3D view: four rings, the crossings, two MZI meshes and the pads](docs/assets/examples/programmable-nanophotonic-chip-layout.png)

The layout of that chip: four ring sources, six full-transfer couplers that sort the lanes into four signal and four idler lanes, then one mesh of six MZIs on the signal lanes and the same mesh on the idler lanes, and eight detectors. Photons come in pairs, so both halves carry the same number: 4 sinh²(r) each. The paper's chip counts photons; the detectors here report clicks, and the squeezing and mesh settings are this example's, not the paper's. Die 12.05 × 2.11 mm.

One point about the model: a ring source is drawn on two lanes, and the simulator treats them as two modes that a coupler can mix. In a real ring the signal and idler differ in wavelength and share a waveguide until a filter separates them; the layouts here do not draw that filter.

Two older examples carry their references too: **EPR correlations** (Ou et al., [Phys. Rev. Lett. 68, 3663 (1992)](https://doi.org/10.1103/PhysRevLett.68.3663)) and **CV teleportation** (Furusawa et al., [Science 282, 706 (1998)](https://doi.org/10.1126/science.282.5389.706)).

### Why SchroSIM

What sets SchroSIM apart is that the steps from an idea to a layout a foundry can check are in one place, and each claim below is covered by a test in this repository:

1. **Design, simulate and lay out in one tool.** A circuit drawn in the Studio is simulated as you edit it, and the same circuit is drawn as a chip layout and exported as GDS. No file passes through a second program in between.
2. **Runs in a browser tab, with nothing to install.** The web Studio simulates in the page; its results match the native CLI to 1e-12.
3. **Foundry rules checked before you export.** The CORNERSTONE SiN 300 nm pre-DRC rules and the SiEPIC openEBL silicon rules are checked in the app, and the check is compared with KLayout's engine in the tests.
4. **Fabrication in view.** Every circuit gets layout checks, a loss and power budget, and Monte Carlo over fabrication noise, started by **Run**. A calibration test chip for the foundry process is one click away.
5. **A report to decide with.** The Analysis report is a PDF whose first page says what blocks the design, what is in order and what is left to judge.
6. **Reproducible.** Seeds, a circuit hash and a link that holds the whole circuit make a result repeatable by someone else.
7. **Published circuits with their numbers.** The examples above cite their papers, and each stated result is a test.

The limits are stated where they apply: the layout is this tool's own geometry and not a foundry kit's cells, the rule checks are pre-checks and the foundry runs its own, and the Fock path for non-Gaussian states supports a limited set of gates. See [web/studio/README.md](web/studio/README.md).

#### Compared feature by feature

Maintained tools only, checked in December 2026 against each project's repository, documentation or paper (linked). "Not found" means we did not find it there, not that it cannot be done.

| | SchroSIM | [Piquasso](https://github.com/Budapest-Quantum-Computing-Group/piquasso) | [Perceval](https://github.com/Quandela/Perceval) | [gdsfactory](https://github.com/gdsfactory/gdsfactory) |
|---|---|---|---|---|
| Status | active | active (v8.1.0, Nov 2026) | active (v1.3.2, Dec 2026) | active |
| Continuous-variable (Gaussian) simulation | yes | yes | no: its [paper](https://arxiv.org/abs/2204.00602) says it does not aim at the CV model | not found |
| Discrete-variable / Fock simulation | limited set of gates | yes | yes (its focus) | not found |
| Graphical circuit editor | yes, in the browser and as a native app | yes, a web interface ([paper](https://quantum-journal.org/papers/q-2025-04-15-1708/)) | Python and notebooks | layout viewer, not a quantum circuit editor |
| Chip layout (GDS) from the circuit | yes | not found | not found | yes (its focus) |
| Foundry design-rule check | yes, in the app, for two processes | not found | not found | yes, through KLayout |
| Loss budget and fabrication-noise Monte Carlo on the circuit | yes | not found | not found | classical circuit simulation through SAX |
| Automatic differentiation | no | yes (TensorFlow or JAX) | not checked | not checked |
| Access to photonic hardware | no | no (simulator) | yes, Quandela's cloud processors | no |

What this shows:

- **Where SchroSIM stands alone here:** it is the only one of the four that takes a continuous-variable circuit from simulation to a GDS layout with a foundry rule check in the same tool. gdsfactory does layout and rule checks very well but has no quantum-state simulation of its own; [Simphony](https://github.com/BYUCamachoLab/simphony), a separate library, simulates Gaussian states on photonic circuits.
- **Where it does not:** a browser editor is not unique (Piquasso has one), and SchroSIM has no hardware access, no automatic differentiation and a smaller Fock-space simulator than Piquasso or Perceval.

The table at the end of this page describes the focus of more general frameworks.

### The Need
Photonic and CV workflows need fast iteration across modeling, backend selection, and error-correction validation. In practice, teams often lose time moving between disconnected tools for design, compilation, execution, and debugging.

SchroSIM is built to make those workflows practical in one platform, with reproducible runs and backend-aware execution policies that support both research and pre-hardware validation.

### Circuit and Runtime Failure Modes (Why They Matter)
The failure modes below are workflow-level circuit/runtime issues common in photonic and CV pipelines. They are not, by default, indicators of defects in SchroSIM itself.

Even promising photonic circuit designs can fail at compile time or simulation time. Common failure modes include:
1. non-physical parameter sets (invalid squeezing ranges, inconsistent phase settings, or state assumptions),
2. backend/model mismatch (idealized circuits mapped to noisy or hardware-constrained targets without adaptation),
3. numerical limits (insufficient cutoff dimensions, precision issues, or unstable optimization settings),
4. hardware-like constraints (unsupported operations, timing/order conflicts, and foundry policy limits).

SchroSIM helps surface these issues early with backend-aware checks, reproducible runtime configuration, and analysis views that explain where and why execution failed.

### Model-Exact Scope
SchroSIM provides model-exact simulation for tractable Gaussian CV workloads under the stated model assumptions. For larger, non-Gaussian-heavy, or more hardware-constrained cases, SchroSIM supports backend-aware execution paths that use controlled approximations for scalability and runtime practicality.

Use this rule of thumb:
1. use the model-exact Gaussian path for ground-truth studies, validation, and small-to-mid scale circuit analysis,
2. use scalable/hybrid/Fock policy-targeted paths as controlled approximations for larger experiments and pre-hardware iteration.

### Design-to-Result Workflow
1. define a circuit in project JSON or design it in SchroSIM Studio,
2. compile to backend-aware intermediate/runtime configuration,
3. run static checks for operation support and constraint compatibility,
4. execute simulation on selected path (model-exact Gaussian or controlled approximation backend path),
5. analyze observables, runtime metrics, and QEC outcomes,
6. iterate parameters, backend, and correction strategy with reproducible settings.

### Failure Diagnostics in SchroSIM
| Failure class | Typical symptom | Likely cause | Mitigation |
|---|---|---|---|
| Non-physical parameters | compile rejection or invalid state warning | squeezing/phase/state assumptions outside valid region | enforce parameter bounds and validate state configuration before execution |
| Backend mismatch | operator unsupported or policy violation | circuit authored for ideal model but run on constrained target | remap operations to backend-supported primitives and recompile |
| Numerical instability | divergent metrics or inconsistent repeated results | cutoff too small, unstable optimizer, precision loss | increase cutoff, tune solver/optimizer settings, fix deterministic seeds |
| Resource overrun | excessive runtime/memory | circuit scale exceeds selected method limits | switch backend mode, reduce circuit depth/modes, profile bottlenecks |
| Constraint conflict | schedule/order/timing failure | gate ordering violates foundry/runtime constraints | use compiler ordering hints and backend-specific scheduling policies |

### Hardware-Like and Foundry Constraints
SchroSIM is built for pre-hardware realism. Backend-aware compilation and runtime policy checks help teams identify unsupported operations, ordering constraints, and integration risks before tape-out or hardware queue submission.

### Numerical Reliability and Reproducibility
For technical studies, use fixed seeds, pinned runtime configuration, and explicit cutoff/precision settings. This makes experiments repeatable and simplifies regression checks across backend changes.

### Project Maturity
SchroSIM is under active development. Core workflows for circuit design, compilation, execution, and analysis are available, with ongoing expansion of backend coverage and diagnostics depth.

### Toolchain Prerequisites
SchroSIM source workflows require Python, Swift, and Rust toolchains.

Verify your environment:
```bash
python3 --version
pip --version
swift --version
rustc --version
cargo --version
```

### Quick Start
For the published Python package:
```bash
pip install schrosim
schrosim --help
```

The Python package provides the `schrosim` launcher and helper entry points.
On macOS, published wheels include a native `schrosim-cli` backend, so `pip install schrosim` is runnable directly.
On other platforms, install/build `schrosim-cli` yourself or run from source with Swift.

For this source repository:
```bash
swift run schrosim-cli --help
```

Python 3 is required for helper scripts and packaging workflows.

Run the open-source Studio UI:
```bash
swift run schrosim-studio
```

Open a netlist or IR circuit at launch (the sample is the 8-mode QPP-8 chip):
```bash
swift run schrosim-studio docs/examples/photonic/qpp8.netlist.json
```

### CLI: Run Demos
Run Boson Sampling:
```bash
schrosim run docs/examples/runtime_default_foundry.json --backend hybrid
```

Run Quantum Error Correction:
```bash
schrosim run docs/examples/cv/qec_single_logical_gkp_memory_mvp.json --backend hybrid
```

### Optional: Run from CLion
CLion is recommended for contributor workflows (debugging, stepping through code, and managing run configurations). Keep CLI commands as the primary execution path for reproducible runs and CI alignment.

### Ecosystem Comparison (High-Level)
| Framework | Primary focus | Photonic scope | Execution path | Typical fit |
|---|---|---|---|---|
| [SchroSIM](https://gottesman-software.github.io/SchroSIM/) | CV photonic circuit simulation with backend-aware compilation, runtime diagnostics, and QEC-oriented workflows | Gaussian + selected non-Gaussian workflows (JSON/CLI flow) | Local classical simulation (`gaussian`, `fock`, `hybrid`; CPU/Metal where available) | Reproducible research workflows, QEC scenario studies, validation pipelines, and hardware-like prechecks |
| [Perceval](https://perceval.quandela.net/docs/v1.1/) | Linear optics quantum framework | Discrete-variable / linear-optics photonic circuits | Local simulation + remote execution on simulator/QPU platforms | Linear-optics experiment design, sampling, and cloud QPU workflows |
| [PennyLane](https://docs.pennylane.ai/) | Differentiable quantum programming and quantum ML framework | Photonics via plugins (not photonic-only core) | Local simulators + hardware integrations via devices/plugins | Hybrid quantum-classical ML workflows, gradient-based circuit research, and QEC prototyping/education workflows |
| [Qibo](https://qibo.science/qibo/stable/) | General quantum middleware (simulation + hardware control ecosystem) | Not photonic-specific by default | Classical simulation backends + self-hosted hardware control stack | General quantum algorithm development and hardware-control integration |
| [QuTiP](https://qutip.readthedocs.io/en/latest/) | Open quantum-system dynamics and quantum optics simulation toolkit | Broad quantum optics modeling (not photonic-QPU specific) | Local numerical simulation toolkit | Physics-first quantum optics/open-system simulation and education |
