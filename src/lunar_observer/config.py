"""Local configuration: config/lunar-observer.local.toml (git-ignored)."""
from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CATALOG = REPO / "catalog"
SITE = Path(os.environ.get("LUNAR_OBSERVER_SITE", REPO / "site"))  # tests point this elsewhere


@dataclass
class Config:
    data_dir: Path
    moon_mosaic_dir: Path | None = None
    dwarf_dir: Path | None = None
    site_file: Path | None = None

    @property
    def db_path(self) -> Path:
        return self.data_dir / "lunar-observer.sqlite"

    def approx_location(self) -> tuple[int, int] | None:
        """Home site rounded to whole degrees (about 100 km): the only precision that is ever published."""
        if not (self.site_file and self.site_file.exists()):
            return None
        raw = tomllib.loads(self.site_file.read_text())
        if "latitude" not in raw or "longitude" not in raw:
            return None
        return round(float(raw["latitude"])), round(float(raw["longitude"]))


def load(path: Path | None = None) -> Config:
    """Read the local config. LUNAR_OBSERVER_CONFIG overrides the default path (tests use it)."""
    path = Path(os.environ.get("LUNAR_OBSERVER_CONFIG", path or REPO / "config" / "lunar-observer.local.toml"))
    if not path.exists():
        raise SystemExit(f"No config at {path}. Copy config/lunar-observer.example.toml there and fill it in.")
    raw = tomllib.loads(path.read_text())
    opt = lambda k: Path(raw[k]).expanduser() if raw.get(k) else None
    return Config(data_dir=Path(raw["data_dir"]).expanduser(), moon_mosaic_dir=opt("moon_mosaic_dir"),
                  dwarf_dir=opt("dwarf_dir"), site_file=opt("site_file"))
