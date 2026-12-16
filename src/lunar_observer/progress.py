"""Deterministic progress per certification path, from hand-made evidence rows only."""
from __future__ import annotations

import sqlite3
from collections import defaultdict

from .catalog import Catalog

STATES = ["none", "insufficient", "captured", "verified", "submitted", "accepted"]
COUNTING = {"verified", "submitted", "accepted"}
PATH_MODALITIES = {  # stricter than the program's own list where the rules say so
    "lunar.eyes-only": {"eye"},
    "lunar.binocular": {"eye", "binocular"},
}


def path_modalities(cat: Catalog, path_id: str) -> set[str]:
    return PATH_MODALITIES.get(path_id, set(cat.paths[path_id]["modalities"]))


def requirement_states(cat: Catalog, con: sqlite3.Connection, path_id: str) -> dict[str, str]:
    """Best evidence state for each requirement on this path; evidence with a modality the path
    doesn't allow is ignored."""
    allowed = path_modalities(cat, path_id)
    best: dict[str, str] = defaultdict(lambda: "none")
    rows = con.execute(
        "SELECT e.requirement_id, e.state, o.modality FROM evidence e JOIN observations o ON o.id = e.observation_id"
        " WHERE e.path_id = ?", (path_id,))
    for req_id, state, modality in rows:
        if modality in allowed and STATES.index(state) > STATES.index(best[req_id]):
            best[req_id] = state
    return {r["id"]: best[r["id"]] for r in cat.path_requirements(path_id)}


def path_progress(cat: Catalog, con: sqlite3.Connection, path_id: str) -> dict:
    states = requirement_states(cat, con, path_id)
    need = cat.paths[path_id]["need"]["credits"]
    credits, group_used, substitutes = 0, defaultdict(int), 0
    counts = defaultdict(int)
    for r in cat.path_requirements(path_id):
        s = states[r["id"]]
        counts[s] += 0 if r.get("substitute") else 1
        if s not in COUNTING:
            continue
        if r.get("substitute"):
            substitutes += r["substitute"]["credit"]
        elif r.get("choose"):
            g = r["choose"]
            if group_used[g["group"]] < g["count"]:
                group_used[g["group"]] += 1
                credits += r["credit"]
        else:
            credits += r["credit"]
    total = credits + substitutes
    prereqs = cat.paths[path_id].get("prerequisites") or [
        p for prog in cat.programs if prog["id"] == cat.paths[path_id]["program"] for p in prog["prerequisites"]]
    return {"path": path_id, "need": need, "credits": credits, "substitute_credits": substitutes,
            "total": min(total, need), "complete": total >= need, "states": dict(counts),
            "prerequisites": prereqs, "requirements": states}
