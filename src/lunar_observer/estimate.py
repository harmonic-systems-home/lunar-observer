"""Effort estimates: which method suits each requirement, and roughly how long it takes.

Heuristic planning numbers from catalog/effort.json, not measurements. Requirements
are grouped into nights by approximate lunar age, so one setup or one whole-disk
capture is shared by every target lit that night. Phase 3 replaces the age
approximation with real geometry.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from .catalog import Catalog

SYNODIC = 29.53
VISUAL_BY_LEVEL = {"naked-eye": "eye", "eyes-only": "eye", "binocular": "binocular", "telescope": "telescope-visual"}
# Visual method for whole-Moon or event tasks that are not telescope work.
VISUAL_OVERRIDES = {"lunar2.001": "binocular", "lunar2.002": "binocular", "lunar2.003": "binocular",
                    "lunar2.083": "binocular", "lunar2.086": "eye", "lunar2.099": "binocular", "lunar2.100": "binocular"}
WHOLE_DISK_KINDS = {"activity", "pareidolia", "event"}


@dataclass
class Item:
    req: dict
    method: str
    age: float | None          # days after new; None = any night
    event: str | None = None
    minutes: float = 0          # at the instrument, this target's own share
    processing: float = 0
    reason: str = ""


@dataclass
class Night:
    method: str
    age_bin: int | None
    items: list[Item] = field(default_factory=list)
    setup: float = 0
    captures: float = 0
    processing: float = 0

    @property
    def at_scope(self) -> float:
        return self.setup + self.captures + sum(i.minutes for i in self.items)


def _min_size(cat: Catalog, req: dict, narrow: set[str]) -> tuple[float | None, str]:
    sizes, why = [], ""
    for name in req.get("features", []):
        f = cat.feature_by_name[name]
        g = f.get("gazetteer") or {}
        if f.get("approximate") or not g.get("diameter_km"):
            return None, f"{name}: size unknown"
        if any(g.get("type", "").startswith(t) for t in narrow):
            return None, f"{name}: {g['type'].lower()}, narrow relief"
        sizes.append(g["diameter_km"])
    return (min(sizes) if sizes else None), why


def imaging_method(cat: Catalog, req: dict) -> tuple[str, str]:
    rule = cat.effort["imaging_choice"]
    if req.get("kind") in WHOLE_DISK_KINDS or not req.get("features"):
        return "dwarf", "whole-disk or sky task"
    size, why = _min_size(cat, req, set(rule["narrow_types"]))
    if size is None:
        return "evolution-single", why or "size unknown"
    if size >= rule["dwarf_min_feature_km"]:
        return "dwarf", f"smallest feature {size:.0f} km (DWARF ~5 km/px)"
    return "evolution-single", f"smallest feature {size:.0f} km, below {rule['dwarf_min_feature_km']} km"


def visual_method(req: dict) -> str:
    if req["id"] in VISUAL_OVERRIDES:
        return VISUAL_OVERRIDES[req["id"]]
    if req["program"] == "lunar":
        return VISUAL_BY_LEVEL[req["level"]]
    return "telescope-visual"


def approx_age(cat: Catalog, req: dict) -> tuple[float | None, str | None]:
    """(age in days, event) for the first suitable window; None age means any night."""
    li = req["lighting"]
    c = li["class"]
    if c == "event":
        return None, li.get("event", "event")
    if li.get("age_days"):
        return float(li["age_days"][0]), None
    if c == "full":
        return 14.8, None
    if c == "gibbous":
        return 11.0, None
    if c == "near-new":
        return (1.5 if li.get("waxing", True) else SYNODIC - 1.5), None
    if c == "any":
        return None, None
    lons = [cat.feature_by_name[f]["gazetteer"]["sel_lon"] for f in req.get("features", [])
            if cat.feature_by_name[f].get("gazetteer")]
    if not lons:
        return None, None
    sunrise = (7.4 - (sum(lons) / len(lons)) / 12.19) % SYNODIC
    if c in ("sunset",):
        return (sunrise + 14.77) % SYNODIC, None
    if c == "midday":
        return (sunrise + 7.38) % SYNODIC, None
    return sunrise, None  # research / terminator / sunrise / sunrise-or-sunset


def is_imaging_path(cat: Catalog, path_id: str) -> bool:
    return cat.paths[path_id]["modalities"] == ["imaging"]


def method_for(cat: Catalog, path_id: str, req: dict) -> tuple[str, str]:
    """Suggested method for a requirement on a path, with the reason (empty for visual)."""
    if is_imaging_path(cat, path_id):
        return imaging_method(cat, req)
    return visual_method(req), ""


def chosen_requirements(cat: Catalog, path_id: str) -> list[dict]:
    """Baseline requirements for a path, taking the first N of each choose-N group."""
    seen, out = defaultdict(int), []
    for r in cat.path_requirements(path_id):
        if r.get("substitute"):
            continue
        ch = r.get("choose")
        if ch:
            if seen[ch["group"]] >= ch["count"]:
                continue
            seen[ch["group"]] += 1
        out.append(r)
    return out


def estimate(cat: Catalog, path_id: str) -> dict:
    methods = cat.effort["methods"]
    extra = cat.effort["evidence_extra_min"]
    imaging = is_imaging_path(cat, path_id)
    items = []
    for r in chosen_requirements(cat, path_id):
        m, why = method_for(cat, path_id, r)
        age, event = approx_age(cat, r)
        ev = [e for e in r.get("evidence", []) if not (imaging and e in ("sketch", "sketch-or-image"))]
        items.append(Item(r, m, age, event, reason=why,
                          minutes=methods[m]["per_target_min"] + sum(extra.get(e, 0) for e in ev),
                          processing=methods[m].get("processing_per_target_min", 0)))
    # Group into nights by (method, age bin); "any night" items join an existing night of their method.
    nights: dict[tuple, Night] = {}
    events = [i for i in items if i.event]
    dated = [i for i in items if not i.event and i.age is not None]
    anyday = [i for i in items if not i.event and i.age is None]
    for i in dated:
        b = round(i.age) % round(SYNODIC)
        nights.setdefault((i.method, b), Night(i.method, b)).items.append(i)
    for i in anyday:
        same = [n for (m, _), n in nights.items() if m == i.method]
        (same[0] if same else nights.setdefault((i.method, None), Night(i.method, None))).items.append(i)
    # A night with enough single EdgeHD targets becomes one Moon Mosaic run.
    threshold = cat.effort["imaging_choice"]["mosaic_when_single_targets_at_least"]
    for key, n in list(nights.items()):
        if n.method == "evolution-single" and len(n.items) >= threshold:
            n.method = "evolution-mosaic"
            for i in n.items:
                i.method, i.processing = "evolution-mosaic", 0
                i.minutes += methods["evolution-mosaic"]["per_target_min"] - methods["evolution-single"]["per_target_min"]
    for n in nights.values():
        m = methods[n.method]
        n.setup = m["setup_min"]
        n.captures = m.get("per_capture_min", 0)
        n.processing = m.get("processing_per_capture_min", 0) + sum(i.processing for i in n.items)
    by_method: dict[str, dict] = {}
    for n in nights.values():
        d = by_method.setdefault(n.method, {"label": methods[n.method]["label"], "targets": 0, "nights": 0,
                                            "at_scope_min": 0.0, "processing_min": 0.0})
        d["targets"] += len(n.items)
        d["nights"] += 1
        d["at_scope_min"] += n.at_scope
        d["processing_min"] += n.processing
    windows = sorted({n.age_bin for n in nights.values() if n.age_bin is not None})
    return {
        "path": path_id,
        "by_method": by_method,
        "total_at_scope_min": sum(d["at_scope_min"] for d in by_method.values()),
        "total_processing_min": sum(d["processing_min"] for d in by_method.values()),
        "lunar_age_windows": windows,
        "events": [{"id": i.req["id"], "name": i.req["name"], "event": i.event} for i in events],
        "methods": {r["id"]: dict(zip(("method", "reason"), method_for(cat, path_id, r)))
                    for r in cat.path_requirements(path_id)},
        "items": [{"id": i.req["id"], "method": i.method, "approx_age": None if i.age is None else round(i.age, 1),
                   "minutes": i.minutes, "processing_min": i.processing, "reason": i.reason} for i in items],
    }


def method_order(cat: Catalog) -> list[tuple[str, float]]:
    """Cost of one target on its own night, per method (setup + capture + target + processing)."""
    out = []
    for k, m in cat.effort["methods"].items():
        out.append((k, m["setup_min"] + m.get("per_capture_min", 0) + m["per_target_min"]
                    + m.get("processing_per_capture_min", 0) + m.get("processing_per_target_min", 0)))
    return out
