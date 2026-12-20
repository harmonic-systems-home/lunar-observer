"""Where a published picture's Moon coordinates are calculated from.

The records kept on the Mac use the real observing place. On the way to the public site, a private place (Rick's
home, someone else's home) is replaced by its fixed reference point, up to a kilometre away; a public place is used
as it is. One fixed point, not rounding or a new offset each time: many rounded values, or many random offsets,
would average out to the real place.

`<data>/sites.toml` (private) has one table per site id:

    [home-backyard]            # private unless it says otherwise; no latitude: the home site file
    [home-balcony]
    same_as = "home-backyard"
    [some-park]
    public = true
    latitude = 0.0
    longitude = 0.0

`<data>/reference-points.json` holds the points, each made once and then kept. The point itself is published with the
pictures; the real place, and how far and which way the point is from it, never are.
"""
from __future__ import annotations

import json
import math
import random
import tomllib

KM_PER_DEG = 111.2
MAX_KM = 1.0
DECIMALS = 4      # of a published position: about 10 m, and the values are calculated from just these digits


def _home(cfg) -> tuple[float, float]:
    if not (cfg.site_file and cfg.site_file.exists()):
        raise SystemExit("No home site file: can't place the Moon's coordinates for publication.")
    raw = tomllib.loads(cfg.site_file.read_text())
    return float(raw["latitude"]), float(raw["longitude"])


def km_apart(a: tuple[float, float], b: tuple[float, float]) -> float:
    return KM_PER_DEG * math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0])))


def _random_near(place: tuple[float, float]) -> tuple[float, float]:
    rng = random.SystemRandom()
    km, turn = MAX_KM * math.sqrt(rng.random()) * 0.99, rng.random() * 2 * math.pi   # even over the disc
    return (place[0] + km * math.cos(turn) / KM_PER_DEG,
            place[1] + km * math.sin(turn) / KM_PER_DEG / math.cos(math.radians(place[0])))


def _published(place: tuple[float, float]) -> tuple[float, float]:
    return round(place[0], DECIMALS), round(place[1], DECIMALS)


def published_place(cfg, site_id: str | None) -> tuple[float, float]:
    """The place to calculate a site's published values from. An unlisted site stops the export: guessing could
    publish a home."""
    f = cfg.data_dir / "sites.toml"
    sites = tomllib.loads(f.read_text()) if f.exists() else {}
    if site_id not in sites:
        raise SystemExit(f"Site {site_id!r} isn't in {f.name} in the data folder: add it, and say if it's public.")
    site = sites[site_id]
    if "same_as" in site:
        site_id = site["same_as"]
        site = sites[site_id]
    real = (float(site["latitude"]), float(site["longitude"])) if "latitude" in site else None
    if site.get("public") is True:
        if not real:
            raise SystemExit(f"Public site {site_id!r} needs its latitude and longitude in {f.name}.")
        return _published(real)
    real = real or _home(cfg)
    store = cfg.data_dir / "reference-points.json"
    points = json.loads(store.read_text()) if store.exists() else {}
    if site_id not in points:
        points[site_id] = _random_near(real)
        store.write_text(json.dumps(points, indent=1) + "\n")
    point = tuple(points[site_id])
    if km_apart(real, point) > MAX_KM:
        raise SystemExit(f"The reference point of {site_id!r} is more than {MAX_KM:g} km from it: has the site moved?")
    return _published(point)
