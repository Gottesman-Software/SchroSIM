# SchroSIM Studio (web)

SchroSIM Studio in the browser. Drag photonic components (ring sources, couplers, MZIs, heaters, waveguides, Bragg filters, AMZI demuxes, SNSPDs) and Gaussian gates onto a circuit, edit their parameters, and the circuit re-simulates as you edit. Nothing is sent to a server: the simulation runs in the page.

Live: <https://gottesman-software.github.io/SchroSIM/studio/> (deployed from `master` by `.github/workflows/docs-pages.yml`).

## What it does

The layout follows the desktop Studio: a one-row top bar (the name, the example picker and circuit name, the run-phase indicator, Live, Run, Analysis, a moon button that switches between the white and black themes, and a menu button), a menu that also opens on right-click anywhere (File: new, open, import, save, exports, link; Edit: undo, redo, delete; Circuit: validate, compile, run, analysis), the component palette on the left, the WorkSpace canvas (timeline, lanes, grid/connector/photon-flow toggles, zoom, minimap), the inspector on the right (Selection Panel, Circuit Config, Status, State, plus a Provenance Inspector), and the Validation Console / Run Output / Audit Trail panel at the bottom. The WorkSpace has three views: **Icons** (compact tiles with the palette icons, the icon coloured per component; hover for the name and summary; the default), **Cards** (the desktop card layout with parameter summaries) and **Chip Layout**. Chip Layout opens as a **3D view drawn to scale**: the shapes of the GDS export (waveguides, rings, couplers, heaters, pads, detectors) extruded into a layer stack on the die, which you orbit with the mouse (drag to turn, right-drag to pan, scroll to zoom; **Top** gives the plan view with a scale bar). The bar on the view also has **−** and **+** zoom buttons with a zoom readout (down to 20% of the view that fits the die), **Move** (drag then moves the view), and **Details** (layer stack, every layout check, notes); the x, y and z axes of the chip are shown in the bottom corner. The schematic views zoom from 20% to 240% and move by dragging. In the plane every dimension is the GDS one, in micrometres. Heights are multiplied by a factor you set (1 is true height), and the stack itself (4 µm oxide, 0.8 µm nitride core, 3 µm oxide, metal on top) is an assumed illustration, because the process parameters do not define layer thicknesses. The light running along the waveguides is decoration, not a field simulation, and can be switched off. The view uses three.js, fetched only when it is opened; without WebGL the **Schematic** view remains. Schematic is the earlier 2D drawing of the photonic die with grating couplers, waveguides and delay spirals, rings, couplers, MZIs and phase shifters with heaters and pads, Bragg gratings, AMZI delay arms and SNSPD meanders. Click a device in the chip layout to inspect it. The drawing is schematic and not to scale. Analysis opens metric cards and the Monte Carlo study.

- **Drag and drop:** drag from the palette onto a lane, or click a palette entry and then a cell. Drag placed items to move them. Click a mode label to select that lane. Delete removes the selection (gate, component or lane); Cmd/Ctrl+Z undoes, Cmd/Ctrl+S saves.
- **Parameters:** the inspector edits every device parameter (number box and slider), shows derived values (squeezing, pair rate, MZI extinction, heater power, AMZI routing) and validation.
- **Live simulation:** a Gaussian phase-space engine gives ⟨n⟩ per lane, lane purity, the covariance matrix and SNSPD click statistics (P(no click), click-number distribution, most likely patterns, with dark counts). Live updates run for up to 12 detectors; above that, press Run (the limit for click statistics is 16).
- **Photon numbers (PNR):** photon-number distributions per detector and in total, exact means, variances and g2 correlations, and heralded statistics (herald probability, heralded g2(0), single-photon probability, heralding efficiency). They are exact for the Gaussian state (generating-function power series, no Fock truncation) and checked against The Walrus to 1e-11 in CI: see `docs/validation/web-studio-pnr.md`.
- **Joint patterns (GBS):** the exact probability of every photon-number pattern across the detectors (up to 16) with at most N photons in total, most probable first, with the share of probability they carry and CSV export (State tab). N is limited by table size: 12 photons on 2 detectors, 10 on 4, 4 on 8. Spectral modes and dark counts are included. Checked pattern by pattern against The Walrus (921 patterns, errors below 1e-15) and against the generating-function engine: `docs/validation/web-studio-pnr.md`. Drawing samples is not included.
- **Spectral purity:** for ring sources, the joint spectral intensity, Schmidt weights, Schmidt number and heralded-photon purity from three Circuit Config inputs (ring linewidth, pump resonance linewidth, pump pulse duration). Select a ring to see the plot. **Simulate spectral modes** (off by default) runs the circuit once per Schmidt mode and combines the detectors' click, photon-number and heralded statistics, so g2 and heralded purity reflect the spectral correlations. Model, scope and checks against SciPy/NumPy: `docs/validation/web-studio-spectral.md`.
- **Parameter sweep (Analysis):** runs the circuit over a range of any one numeric parameter (a component parameter, a gate parameter or a process value such as pump energy or pump pulse duration) and plots the detector figures of merit: click and coincidence probabilities, mean photons, g2(0), and for a detector pair the heralding efficiency, P(1 photon | herald), herald probability and heralded g2(0). Every point is a full run, so there is no approximation beyond the run itself; values that fail validation are left blank. The card reports where a chosen series is highest and lowest, **Set to this value** writes that value into the circuit (undoable), and Export CSV saves all metrics. Tests compare each point with an independent run and with closed forms (thermal-state click probabilities of a pair source, the MZI fringe).
- **Wavelength sweep (Analysis):** the circuit evaluated around its design wavelength. Plots the power transmission from one input lane to every lane (sources off) or the detectors' click, coincidence and mean-photon numbers, with a crosshair readout and CSV export. Path-length differences, the AMZI fringe and coupler dispersion (process parameter, 0 by default) depend on wavelength; losses and heater settings do not. Checked against SAX to 1e-10: `docs/validation/web-studio-sweep.md`.
- **GDS export (right-click > Export GDS Layout):** a GDSII layout draft of the photonic components, drawn to the conventions of the gdsfactory generic PDK where it defines them (checked against its source).
  - **Layers:** WGN 34/0 (nitride core), HEATER 47/0, VIA1 44/0, M2 45/0, VIA2 43/0, MTOP 49/0, PADOPEN 46/0, TEXT 66/0, FLOORPLAN 64/0, DEVREC 68/0, PORT 1/10. The PDK has no layer for a superconducting nanowire, so NBN 300/0 is this tool's extension.
  - **To scale:** ring radius, coupler gap and coupling length, heater length, Bragg grating length, the AMZI arm imbalance (as path length), waveguide width, 100 µm pads and the lane pitch (at least the 127 µm fibre pitch).
  - **Devices:** every used lane starts at an edge coupler on the left facet (inverse taper) and ends at its detector or at an edge coupler on the right facet, each with a pin on PORT. S-bends are sine bends lengthened until their smallest radius is the minimum bend radius. The AMZI delay is an S-bend detour between the arms, with the same radius limit. Heaters have leads, an 11 µm via stack (HEATER, VIA1, M2, VIA2, MTOP) and pads with openings. The Bragg filter is drawn as side-wall corrugation. The detector is a hairpin nanowire along the end of the waveguide with leads to two pads.
  - **Assumed, because the circuit has no parameter for it:** minimum bend radius 100 µm, taper 100 µm long to a 0.2 µm tip (the PDK's silicon edge-coupler values), Bragg period 0.5 µm with 0.1 µm corrugation, nanowire 0.1 µm wide and 40 µm long. Change them in `defaultGdsOptions`.
  - **Checks:** the export reports its own checks (smallest bend radius, gap and feature width, pad clearance and overlap, AMZI detour room) in the 3D view and the export message. They are not a foundry design-rule check; a real tape-out needs the foundry's PDK and DRC.
  - **Not drawn:** routing waveguides to their length (kept as a text label), metal routing from the pads, and cell hierarchy (one flat cell).
  - **Foundry target:** the Process picker in Chip Layout switches the 3D view and the export to **CORNERSTONE SiN 300 nm** (University of Southampton MPW), after the foundry's design guide (Silicon Nitride 300 nm MPW #11, July 2025) and its open gdsfactory kit (`cspdk.sin300`).
    - Layers: NITRIDE 203/0, NITRIDE_ETCH 204/0, HEATER 39/0, PAD 41/0, FLOORPLAN 99/0, LBL 100/0. Pads sit straight on the heater leads; there are no vias.
    - Waveguide 1.2 µm, bend radius at least 30 µm, feature and gap at least 250 nm, pads at least 10 µm apart.
    - Light enters and leaves through grating couplers (1.32 µm period, 22 periods, 200 µm taper, 11 µm wide, as in the kit's cell). The process has no detector layer, so a detector lane ends at a grating coupler and the detector is off the chip.
    - The outline is the 15.45 × 11.47 mm design area when the layout fits it; a check fails when it does not.
    - **Folding:** a circuit longer than the design area is cut between slots into 3, 5, 7 or 9 rows. Each row is the previous one turned by 180°, so nothing inside a row changes, and the lanes go round on concentric half circles. The turns alternate sides and the number of rows is odd, so every lane that passes all the turns has the same length. The QPP-8 example (18.9 mm in one row) becomes 10.15 × 6.81 mm in 3 rows.
    - The Bragg corrugation is the coarsest the 250 nm rule allows, not a designed filter. The oxide under the core is assumed 3 µm in the 3D view.
    - The checks are still this tool's own. The foundry runs its DRC on submitted designs, and the top cell must be renamed `Cell_<institution>` before submission.
  - The exported files for both processes are read back with gdstk in the tests (units, layers, element counts, path lengths, ring radius, bounding box).
- **Reproducibility:** right-click, then **Copy Link to This Circuit** makes a URL that holds the whole circuit and seed (compressed in the fragment; nothing is uploaded). **Export Run Bundle** writes the snapshot, IR, SHA-256, seed, engine version and all results to one JSON file.
- **Measurements:** homodyne (any quadrature angle) and heterodyne. Each run is one shot: the outcome is drawn with the seed in Circuit Config, and the lanes that were not measured are left in the state conditioned on it. The State tab lists the outcome, the exact mean and σ it was drawn from, and the noise relative to vacuum in dB, and the parameter sweep can plot that noise. The same seed gives the same shot as `schrosim-cli run --seed` (the engine uses the runtime's generator), and the exported IR carries the seed. The engine keeps on a measured lane exactly what the runtime keeps, so every reported number (per-lane photon numbers, purities, the total) is the same as in the desktop Studio and the CLI. Those lanes are tagged "measured" because the values describe the record of the outcome rather than light that is still there, and anything placed after the measurement on that lane gets a warning (it still runs). With **Simulate spectral modes** on, measurements and feed-forward displacements act on the first spectral mode, the one the local oscillator is matched to; the other modes are orthogonal to it and pass unmeasured, and a conditional phase is applied to all of them when the shot applies it. Monte Carlo draws a new shot for every sample.
- **Feed-forward:** two control tiles read the outcome of an earlier measurement. **Feed-forward Displacement** shifts a lane by g_q·y in q and g_p·y in p; **Conditional Phase** applies R(θ) when the outcome meets a condition (y > t, y ≥ t, y < t, y ≤ t, or always). Each reads the latest measurement in an earlier slot unless you pick one, and for a heterodyne measurement you choose the q or the p outcome. The State tab shows what each one did in the shot. They export as `feedback_displace` and `if_then` IR gates and match `schrosim-cli run --seed`. The desktop Studio has no feed-forward displacement tile, so a snapshot that uses one opens only in the web Studio (the exported IR still runs in the CLI), and the desktop applies its if-then phase in every shot, which is the "always" setting here.
- **Fock, cat and GKP states:** the Non-Gaussian tiles follow the runtime, which has two different models for them.
  - A **Fock state |n⟩** or an **even cat state |α⟩ + |−α⟩** (α real) sends the circuit to the runtime's Fock path, and the web Studio does the same: one lane, held as a state vector in the number basis up to a cutoff (Circuit Config → Fock Cutoff, default 20), with phase rotation and displacement as the only gates. Anything else is a validation error, as the runtime's router refuses it too. The State tab then shows the photon-number distribution P(n), parity, the Wigner function (blue positive, orange negative; hover for values) and the quadrature moments. Amplitudes and probabilities match `schrosim-cli` to 1e-12 (`tests/fock.test.ts`, goldens in `tests/goldens/nongaussian.json`), and the Wigner function is checked against the closed forms for |0⟩, |1⟩ and a coherent state.
  - The runtime renormalises the truncated state after every gate, so a cutoff that is too small does not show in the norm. The web Studio therefore tracks the population in the top two levels during the run and warns when it exceeds 1e-6.
  - The phase gate is exp(iθ n) on the Fock path, which takes a → e^(iθ) a: the same counter-clockwise rotation as on the Gaussian path.
  - The **GKP** tile is the runtime's effective model, not a grid state: its Gaussian simulator adds noise of variance δ² to q and p (V → V + δ² I). It stays on the Gaussian engine, works with any number of lanes, and simulates no grid of peaks and no Wigner negativity. The tile is named "GKP Noise Model" for that reason.
  - Monte Carlo and the wavelength sweep run on the Gaussian engine and are not offered for a Fock or cat circuit; the parameter sweep works. The IR export sets `backend: "fock"`, `cutoff` and `allow_non_gaussian`, so the file runs unchanged in `schrosim-cli`.
- **Average over shots:** below the single shot, the State tab gives the circuit averaged over all outcomes: mean, variances, photon number and purity of every lane that was not measured, the distribution of each outcome, and the fidelity of a chosen lane with a coherent state (by default the lane the feed-forward acts on against the first coherent source, which for the teleportation example is the teleportation fidelity). When the feed-forward is linear this is exact, not sampled: each outcome is carried as an extra Gaussian variable next to the quadratures. When a gate is applied on a condition the average is a mixture of Gaussians, and 2000 shots are sampled in the background instead (fidelity with its standard error). The parameter sweep can plot the exact fidelity. Not available while **Simulate spectral modes** is on.
- **Monte Carlo:** per-lane phase and transmission errors on every component and phase/loss gate, with mean ± std of ⟨n⟩, P(no click) and mean clicks.
- **Files:** opens desktop Studio snapshots, SchroSIM IR circuits and `qpp-netlist/0.x` netlists (button or drop a file on the page). **Save** writes a desktop-compatible snapshot; **Export IR** writes a circuit for `schrosim-cli run`. The work in progress is kept in the browser's local storage.
- **Examples:** a heralded pair source, two rings into an MZI mesh, a two-mode squeezer built from gates, EPR correlations measured by homodyne, continuous-variable teleportation, and the 8-mode QPP-8 chip netlist.
- **Background computation:** Monte Carlo, both sweeps and large joint-pattern tables run in a Web Worker, so the page stays responsive; each shows a progress bar and a Cancel button. The live run after every edit stays on the main thread. If a worker cannot be started the same code runs in the page instead.

## Gate reference

The palette tiles show what each gate does: states and single-mode operations are drawn in phase space (q to the right, p up), the beam splitter and the loss channels as optics symbols, and the photonic components as the device. Selecting a gate shows its definition and the numbers that follow from its parameters. Every line below is checked against the engine in `tests/gates.test.ts`.

Convention: ħ = 1, q = (a + a†)/√2, p = (a − a†)/(i√2), vacuum covariance I/2, so a coherent state has α = (q + i p)/√2.

| Tile | Gate | Action |
|---|---|---|
| \|0⟩ | Vacuum | Marks the input; every lane starts with mean 0 and covariance I/2 |
| \|α⟩ | Coherent state | Adds (q, p) to the mean; on vacuum ⟨n⟩ = \|α\|² |
| S\|0⟩ | Squeezed vacuum | q → e^(−r) q, p → e^(r) p; on vacuum Var(q) = e^(−2r)/2, Var(p) = e^(2r)/2, ⟨n⟩ = sinh² r |
| R(θ) | Phase rotation | a → e^(iθ) a; (q, p) → (q cos θ − p sin θ, q sin θ + p cos θ) |
| S(r) | Squeezer | q → e^(−r) q, p → e^(r) p; a → a cosh r − a† sinh r |
| BS(θ) | Beam splitter | a → a cos θ − b sin θ, b → a sin θ + b cos θ (a is the lower lane); transmission cos² θ |
| D(α) | Displacement | (q, p) → (q + q₀, p + p₀), α = (q₀ + i p₀)/√2 |
| η | Loss | a → √η a + √(1 − η) v with v in vacuum; V → η V + (1 − η) I/2 |
| η, n̄ | Thermal loss | As loss, with the environment in a thermal state of n̄ photons; V → η V + (1 − η)(n̄ + ½) I |
| x(φ) | Homodyne | Samples x = q cos φ + p sin φ from N(⟨x⟩, Var x); other lanes: mean → mean + C (y − ⟨x⟩)/Var x, V → V − C Cᵀ/Var x |
| q,p | Heterodyne | Samples (q, p) from N(mean, V + I/2); other lanes: mean → mean + C (V + I/2)⁻¹ (y − mean), V → V − C (V + I/2)⁻¹ Cᵀ |
| D(gy) | Feed-forward displacement | With y an earlier outcome: q → q + g_q y, p → p + g_p y; covariance unchanged |
| if R(θ) | Conditional phase | R(θ) on this lane if y meets the condition, otherwise nothing |
| \|n⟩ | Fock state | Fock path. Sets the lane to \|n⟩: P(n) = 1, Var(q) = Var(p) = n + ½, W(0, 0) = (−1)ⁿ/π |
| \|cat⟩ | Even cat state | Fock path. Sets the lane to (\|α⟩ + \|−α⟩)/N, α real: even photon numbers only, ⟨n⟩ = α² tanh α² |
| GKP δ | GKP noise model | Gaussian path. V → V + δ² I on the lane, ⟨n⟩ → ⟨n⟩ + δ²; not a grid state |

The source tiles are applied as gates at their slot (coherent = displacement, squeezed = squeezer), so they prepare the named state when the lane is still in vacuum. On the Fock path R(θ) and D(α) act on the state vector with the same meaning; the other gates are not available there.

The measurements are checked in `tests/measurement.test.ts`: four seeded runs against `schrosim-cli` (final state to 1e-12, goldens from `scripts/make-measurement-goldens.sh`), the closed forms for a two-mode squeezed state (homodyne on one arm leaves the other with variance 1/(2 cosh 2r), heterodyne leaves a coherent state), an independent Schur complement on a three-mode state, and the statistics of 40 000 shots. Feed-forward is checked in `tests/feedforward.test.ts` and by two more seeded runs against `schrosim-cli`: the right gain cancels the outcome-dependent mean in every shot, unity-gain teleportation of a coherent state returns the input mean with e^(−2r) of added noise in each quadrature (20 000 shots), and conditional gates fire exactly when their condition holds. The averages are checked in `tests/shots.test.ts`: teleportation gives the input mean, e^(−2r) of added noise and F = 1/(1 + e^(−2r)) to 1e-12 (1/2 without entanglement); without feed-forward the average equals the state with the measurements left out; a three-mode circuit with heterodyne, loss and gains agrees with 60 000 sampled shots; and a conditional flip matches its closed form.

## Physics and parity

`src/engine/` is a TypeScript port of the runtime and the desktop Studio's photonic layer:

| File | Port of |
| --- | --- |
| `fock.ts` | `core-swift/Sources/SchroSIM` Fock backend: single-mode state vector, Fock and cat injection, phase, displacement; plus the Wigner function (web only) |
| `gaussian.ts` | `core-swift/Sources/SchroSIM` Gaussian gates and channels (hbar = 1, vacuum I/2, xp-interleaved) |
| `photonic.ts` | `schrosim-studio/PhotonicComponents.swift`: components, device physics, gate expansion, validation, Monte Carlo perturbation |
| `jobs.ts`, `worker.ts` | Web only: the long computations as jobs (`execute`), the Web Worker entry, progress and cancellation |
| `netlist.ts` | the desktop netlist import |
| `clicks.ts` | the desktop threshold-detector click statistics |
| `circuit.ts` | the desktop materialization order and snapshot format |

`tests/parity.test.ts` checks the port against goldens from the Swift code to 1e-12: final states from `schrosim-cli run --compute-backend cpu` (every gate type; the QPP-8 chip; a chain with every component kind), gate lists from the desktop photonic layer, and click statistics from the desktop code. Regenerate the goldens on macOS after changing the Swift physics:

```bash
swift build --product schrosim-cli
bash web/studio/scripts/make-goldens.sh
```

Not supported yet in the web Studio: netlist export, and feed-forward that uses a decoder (use the desktop Studio for those). Files that contain gates the web Studio does not have open with those gates skipped and a note.

## Develop

```bash
cd web/studio
npm install
npm run dev        # http://127.0.0.1:5180
npm test           # parity tests
npm run build      # STUDIO_BASE=/SchroSIM/studio/ for the Pages path
```
