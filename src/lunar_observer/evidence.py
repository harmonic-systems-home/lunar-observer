"""Observations, annotations and evidence links: every step is a deliberate act, never inferred.

Shared by the CLI and the local review page. Nothing here marks anything sufficient on its own;
`review` refuses a counting state while the requirement's asked-for evidence is missing.
"""
from __future__ import annotations

import sqlite3

from .catalog import Catalog
from .db import now
from .progress import COUNTING, path_modalities

IMAGE_KINDS = {"stack", "mosaic", "image", "setting"}
EVIDENCE_LABELS = {"description": "written description", "epoch-estimate": "epoch estimate",
                   "epoch-actual": "actual epoch", "epoch-reasoning": "epoch reasoning",
                   "sketch": "sketch", "image": "image", "sketch-or-image": "sketch or image",
                   "site-rationale": "site rationale"}


class EvidenceError(ValueError):
    pass


# ---- annotations ------------------------------------------------------------
def annotate(con: sqlite3.Connection, cat: Catalog, asset_id: int, x: float, y: float, feature: str | None,
             label: str | None = None, note: str | None = None) -> int:
    """A marker at normalized (x, y) of the stored image: 0..1 from the left and top edges."""
    if not (0 <= x <= 1 and 0 <= y <= 1):
        raise EvidenceError("marker must be inside the image (0..1)")
    feature, label = (feature or "").strip(), (label or "").strip()
    if not feature and label:  # a catalogued name typed as a label still counts as that feature
        feature = match_feature(cat, label) or ""
        if feature:
            label = ""
    elif feature:
        feature = match_feature(cat, feature) or feature
    if feature and feature not in cat.feature_by_name:
        raise EvidenceError(f"unknown feature {feature!r}")
    if not feature and not label:
        raise EvidenceError("give a feature or a label")
    if not con.execute("SELECT 1 FROM assets WHERE id=?", (asset_id,)).fetchone():
        raise EvidenceError("no such asset")
    with con:
        return con.execute("INSERT INTO annotations (asset_id, feature, x, y, label, note, verified, created_utc)"
                           " VALUES (?,?,?,?,?,?,0,?)", (asset_id, feature or None, round(x, 5), round(y, 5),
                                                         label or None, note or None, now())).lastrowid


def match_feature(cat: Catalog, text: str) -> str | None:
    """The catalogue name for `text`, ignoring case and extra spaces."""
    key = " ".join(text.split()).casefold()
    return next((n for n in cat.feature_by_name if n.casefold() == key), None)


def set_annotation_verified(con, ann_id: int, verified: bool) -> None:
    with con:
        con.execute("UPDATE annotations SET verified=? WHERE id=?", (1 if verified else 0, ann_id))


def delete_annotation(con, ann_id: int) -> None:
    with con:
        con.execute("DELETE FROM annotations WHERE id=?", (ann_id,))


# ---- observations -----------------------------------------------------------
def image_observation(con: sqlite3.Connection, asset_id: int) -> int | None:
    r = con.execute("SELECT o.id FROM observations o JOIN observation_assets oa ON oa.observation_id=o.id"
                    " WHERE oa.asset_id=? AND o.modality='imaging' ORDER BY o.id LIMIT 1", (asset_id,)).fetchone()
    return r["id"] if r else None


def observation_from_annotations(con: sqlite3.Connection, asset_id: int) -> int:
    """Create (or bring up to date) the imaging observation for an image, with the features
    marked on it. Called only when Rick asks; features are added, never removed silently."""
    a = con.execute("SELECT * FROM assets WHERE id=?", (asset_id,)).fetchone()
    if not a:
        raise EvidenceError("no such asset")
    feats = [r["feature"] for r in con.execute(
        "SELECT DISTINCT feature FROM annotations WHERE asset_id=? AND feature IS NOT NULL ORDER BY feature", (asset_id,))]
    oid = image_observation(con, asset_id)
    with con:
        if oid is None:
            s = con.execute("SELECT instrument FROM sessions WHERE id=?", (a["session_id"],)).fetchone()
            oid = con.execute("INSERT INTO observations (session_id, time_utc, modality, method, created_utc)"
                              " VALUES (?,?,?,?,?)", (a["session_id"], a["capture_utc"], "imaging",
                                                      s["instrument"] if s else None, now())).lastrowid
            con.execute("INSERT INTO observation_assets VALUES (?,?)", (oid, asset_id))
        for f in feats:
            con.execute("INSERT OR IGNORE INTO observation_features VALUES (?,?)", (oid, f))
    return oid


def update_observation(con, oid: int, **fields) -> None:
    allowed = {"description", "epoch_estimate", "epoch_actual", "epoch_reasoning", "site_rationale", "notes"}
    fields = {k: (v or None) for k, v in fields.items() if k in allowed}
    if fields:
        with con:
            con.execute(f"UPDATE observations SET {', '.join(k + '=?' for k in fields)} WHERE id=?", (*fields.values(), oid))


# ---- candidate requirements and links ---------------------------------------
def candidates(cat: Catalog, features: set[str], modality: str) -> list[dict]:
    """Requirements naming any of these features, on paths that accept this modality.
    A list to choose from by hand: nothing here links anything."""
    out = []
    for pid in cat.paths:
        if modality not in path_modalities(cat, pid):
            continue
        for r in cat.path_requirements(pid):
            hit = sorted(set(r.get("features", [])) & features)
            if hit:
                out.append({"path": pid, "requirement": r["id"], "name": r["name"], "features": hit,
                            "all_features": r.get("features", []), "lighting": r.get("lighting", {}),
                            "evidence": r.get("evidence", [])})
    # Imaging-only paths first; a visual path that accepts some imaging comes after.
    out.sort(key=lambda c: (cat.paths[c["path"]]["modalities"] != [modality], c["path"], c["requirement"]))
    return out


def link(con: sqlite3.Connection, cat: Catalog, requirement: str, path: str, observation_id: int,
         asset_id: int | None = None) -> int:
    if requirement not in cat.req:
        raise EvidenceError(f"unknown requirement {requirement}")
    if path not in cat.paths or cat.req[requirement] not in cat.path_requirements(path):
        raise EvidenceError(f"{requirement} does not belong to path {path}")
    o = con.execute("SELECT modality FROM observations WHERE id=?", (observation_id,)).fetchone()
    if not o:
        raise EvidenceError("no such observation")
    if o["modality"] not in path_modalities(cat, path):
        raise EvidenceError(f"a {o['modality']} observation cannot count toward {path}")
    if con.execute("SELECT 1 FROM evidence WHERE requirement_id=? AND path_id=? AND observation_id=?",
                   (requirement, path, observation_id)).fetchone():
        raise EvidenceError("already linked")
    with con:
        return con.execute("INSERT INTO evidence (requirement_id, path_id, observation_id, asset_id, created_utc)"
                           " VALUES (?,?,?,?,?)", (requirement, path, observation_id, asset_id, now())).lastrowid


def unlink(con, evidence_id: int) -> None:
    e = con.execute("SELECT state FROM evidence WHERE id=?", (evidence_id,)).fetchone()
    if e and e["state"] in ("submitted", "accepted"):
        raise EvidenceError("submitted evidence stays; record the outcome instead")
    with con:
        con.execute("DELETE FROM evidence WHERE id=?", (evidence_id,))


def missing(con: sqlite3.Connection, cat: Catalog, evidence_id: int) -> list[str]:
    """What the requirement asks for that this evidence doesn't have yet."""
    e = con.execute("SELECT * FROM evidence WHERE id=?", (evidence_id,)).fetchone()
    o = con.execute("SELECT * FROM observations WHERE id=?", (e["observation_id"],)).fetchone()
    r = cat.req[e["requirement_id"]]
    kinds = {x["kind"] for x in con.execute(
        "SELECT a.kind FROM assets a JOIN observation_assets oa ON oa.asset_id=a.id WHERE oa.observation_id=?", (o["id"],))}
    if e["asset_id"]:
        kinds |= {x["kind"] for x in con.execute("SELECT kind FROM assets WHERE id=?", (e["asset_id"],))}
    has_image, has_sketch = bool(kinds & IMAGE_KINDS), "sketch" in kinds
    imaging_path = cat.paths[e["path_id"]]["modalities"] == ["imaging"]
    out = []
    for need in r.get("evidence", []):
        ok = {"description": bool(o["description"]), "epoch-estimate": bool(o["epoch_estimate"]),
              "epoch-actual": bool(o["epoch_actual"]), "epoch-reasoning": bool(o["epoch_reasoning"]),
              "site-rationale": bool(o["site_rationale"]),
              "sketch": has_sketch or (imaging_path and has_image), "image": has_image,
              "sketch-or-image": has_sketch or has_image}.get(need, True)
        if not ok:
            out.append(EVIDENCE_LABELS.get(need, need))
    if imaging_path and not has_image:
        out.append("an image")
    return out


def review(con: sqlite3.Connection, cat: Catalog, evidence_id: int, state: str, note: str | None = None) -> None:
    if not con.execute("SELECT 1 FROM evidence WHERE id=?", (evidence_id,)).fetchone():
        raise EvidenceError("no such evidence")
    if state == "insufficient" and not note:
        raise EvidenceError("say why it is insufficient")
    if state in COUNTING:
        gaps = missing(con, cat, evidence_id)
        if gaps:
            raise EvidenceError("can't count yet; missing: " + ", ".join(gaps))
    with con:
        con.execute("UPDATE evidence SET state=?, review_note=?, reviewed_utc=? WHERE id=?",
                    (state, note or None, now(), evidence_id))
