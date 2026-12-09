from __future__ import annotations

import subprocess
import sys
import sysconfig
from pathlib import Path
from typing import Any

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

# Lowest macOS the native backend runs on; keep equal to `platforms` in Package.swift.
_MACOS_MINIMUM = "13_0"


class CustomBuildHook(BuildHookInterface):
    def initialize(self, version: str, build_data: dict[str, Any]) -> None:
        if self.target_name != "wheel":
            return

        backend = Path(self.root) / "src" / "schrosim" / "_bin" / "schrosim-cli"
        if not backend.is_file():
            return

        build_data["pure_python"] = False
        build_data["tag"] = f"py3-none-{_platform_tag(backend)}"


def _platform_tag(backend: Path) -> str:
    """Name the platform from what the packaged binary contains.

    The interpreter's own platform is not a reliable guide: a universal2 Python
    reports universal2 even when the binary holds a single architecture.
    """
    if sys.platform == "darwin":
        archs = _macos_archs(backend)
        if archs == {"arm64", "x86_64"}:
            return f"macosx_{_MACOS_MINIMUM}_universal2"
        if archs in ({"arm64"}, {"x86_64"}):
            return f"macosx_{_MACOS_MINIMUM}_{archs.pop()}"
    return sysconfig.get_platform().replace("-", "_").replace(".", "_")


def _macos_archs(backend: Path) -> set[str]:
    try:
        out = subprocess.run(
            ["lipo", "-archs", str(backend)],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        return set()
    return set(out.split())
