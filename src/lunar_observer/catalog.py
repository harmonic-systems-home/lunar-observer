"""The requirements catalog: programs, certification paths, requirements, features.

The catalog is plain JSON under catalog/. It is the project's own summary of the
official documents; the documents themselves stay in the private reference folder.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path

from .config import CATALOG

PROGRAM_FILES = ("lunar", "lunar2", "evo")
LUNAR_PATH_LEVELS = {
    "lunar.eyes-only": {"naked-eye", "eyes-only"},
    "lunar.binocular": {"naked-eye", "binocular", "eyes-only"},
}


@dataclass
class Catalog:
    programs: list[dict]
    requirements: list[dict]
    features: list[dict]
    effort: dict
    aliases: dict = field(default_factory=dict)

    @classmethod
    def load(cls, root: Path = CATALOG) -> "Catalog":
        rd = lambda p: json.loads((root / p).read_text())
        reqs = []
        for p in PROGRAM_FILES:
            for r in rd(f"requirements/{p}.json"):
                r.setdefault("program", p)
                r.setdefault("credit", 1)
                reqs.append(r)
        return cls(programs=rd("programs.json")["programs"],
                   requirements=reqs, features=rd("features.json")["features"], effort=rd("effort.json"),
                   aliases=rd("feature-aliases.json") if (root / "feature-aliases.json").exists() else {})

    # ---- lookups ------------------------------------------------------------
    @cached_property
    def req(self) -> dict[str, dict]:
        return {r["id"]: r for r in self.requirements}

    @cached_property
    def feature_by_name(self) -> dict[str, dict]:
        return {f["name"]: f for f in self.features}

    @cached_property
    def paths(self) -> dict[str, dict]:
        return {p["id"]: dict(p, program=prog["id"]) for prog in self.programs for p in prog["paths"]}

    def path_requirements(self, path_id: str) -> list[dict]:
        """Requirements that can count toward a path (baseline and optional substitutes)."""
        prog = self.paths[path_id]["program"]
        levels = LUNAR_PATH_LEVELS.get(path_id)
        return [r for r in self.requirements if r["program"] == prog and (levels is None or r.get("level") in levels)]

    def baseline_credits(self, path_id: str) -> int:
        """Credits available from baseline (non-substitute) requirements, honouring choose-N groups."""
        total, groups = 0, {}
        for r in self.path_requirements(path_id):
            if r.get("substitute"):
                continue
            ch = r.get("choose")
            if ch:
                groups[ch["group"]] = ch["count"]
            else:
                total += r["credit"]
        return total + sum(groups.values())

    # ---- validation ---------------------------------------------------------
    def validate(self) -> list[str]:
        errs = []
        ids = [r["id"] for r in self.requirements]
        dup = {i for i in ids if ids.count(i) > 1}
        if dup:
            errs.append(f"duplicate requirement ids: {sorted(dup)}")
        for r in self.requirements:
            for f in r.get("features", []):
                if f not in self.feature_by_name:
                    errs.append(f"{r['id']}: feature {f!r} not in features.json")
            for k in ("together", "repeats"):
                for o in r.get(k, []):
                    if o not in self.req:
                        errs.append(f"{r['id']}: {k} refers to unknown {o}")
            if r.get("repeat_of") and r["repeat_of"] not in self.req and r["program"] != "lunar2":
                errs.append(f"{r['id']}: repeat_of refers to unknown {r['repeat_of']}")
            if "lighting" not in r:
                errs.append(f"{r['id']}: no lighting class")
        for pid, p in self.paths.items():
            have = self.baseline_credits(pid)
            if have != p["need"]["credits"]:
                errs.append(f"{pid}: baseline credits {have} != required {p['need']['credits']}")
        nums = {prog: sorted(r["number"] for r in self.requirements
                             if r["program"] == prog and isinstance(r.get("number"), int))
                for prog in ("lunar2", "evo")}
        if nums["lunar2"] != list(range(1, 101)):
            errs.append("lunar2: numbered tasks are not exactly 1-100")
        if nums["evo"] != list(range(1, 58)):
            errs.append("evo: numbered entries are not exactly 1-57")
        return errs

    def summary(self) -> list[str]:
        out = []
        for pid, p in self.paths.items():
            reqs = self.path_requirements(pid)
            subs = [r for r in reqs if r.get("substitute")]
            out.append(f"{pid:18} need {p['need']['credits']:3}  baseline {self.baseline_credits(pid):3}  "
                       f"requirements {len(reqs) - len(subs):3}  optional substitutes {len(subs)}")
        approx = sum(1 for f in self.features if f.get("approximate"))
        prog = sum(1 for f in self.features if f["program"])
        out.append(f"features: {prog} named by the programs ({approx} located only approximately, via a nearby named feature), "
                   f"{len(self.features) - prog} others on the near side and limb")
        return out
