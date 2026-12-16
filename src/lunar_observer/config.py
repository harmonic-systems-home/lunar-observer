"""Local configuration: config/lunar-observer.local.toml (git-ignored)."""
from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CATALOG = REPO / "catalog"
SITE = REPO / "site"


@dataclass
class Config:
    data_dir: Path
    moon_mosaic_dir: Path | None = None
    dwarf_dir: Path | None = None
    site_file: Path | None = None

    @property
    def db_path(self) -> Path:
        return self.data_dir / "lunar-observer.sqlite"


def load(path: Path | None = None) -> Config:
    """Read the local config. LUNAR_OBSERVER_CONFIG overrides the default path (tests use it)."""
    path = Path(os.environ.get("LUNAR_OBSERVER_CONFIG", path or REPO / "config" / "lunar-observer.local.toml"))
    if not path.exists():
        raise SystemExit(f"No config at {path}. Copy config/lunar-observer.example.toml there and fill it in.")
    raw = tomllib.loads(path.read_text())
    opt = lambda k: Path(raw[k]).expanduser() if raw.get(k) else None
    return Config(data_dir=Path(raw["data_dir"]).expanduser(), moon_mosaic_dir=opt("moon_mosaic_dir"),
                  dwarf_dir=opt("dwarf_dir"), site_file=opt("site_file"))
