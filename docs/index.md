# SchroSIM

Continuous-variable (CV) photonic quantum simulation stack for designing, compiling, validating, and executing hardware-like photonic circuits.

## SchroSIM Studio

**[Open SchroSIM Studio in your browser](https://gottesman-software.github.io/studio/schrosim/)**: nothing to install. Design a photonic circuit, simulate it as you edit, see it as a chip layout and export GDS.

The [SchroSIM Studio](14-schrosim-studio.md) page describes the desktop and the web Studio.

## Install

For package usage:

```bash
pip install schrosim
```

For source usage:

```bash
swift run schrosim-cli --help
```

## Core Capabilities

- Backend-aware CV simulation workflows (Gaussian, hybrid, Fock-aware paths)
- Compiler and IR mapping from circuit design to runtime execution
- Validation, diagnostics, and reproducibility controls for technical studies

## Quick Checks

```bash
python3 --version
pip --version
swift --version
rustc --version
cargo --version
```
