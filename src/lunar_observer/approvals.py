"""Publishing: Moon images go public automatically; removing one keeps it off for good.

Policy (Rick, 2026-12-16): every celestial image (DWARF stacks, mosaics, ASIStudio stacks) and its
session are published without asking. Rick removes the odd duplicate or defective one. Photos of
the neighbourhood or the observing setting are different: they need his individual approval and
never go through here automatically.

Used by `lunar-observer approve` and by the local review page (`lunar-observer review-page`).
Every approval and withdrawal is appended to <data>/approvals/published.json.
"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from . import config as cfgmod
from . import export
from .db import now


def _log(cfg, entry: dict) -> None:
    log = cfg.data_dir / "approvals" / "published.json"
    log.parent.mkdir(parents=True, exist_ok=True)
    entries = json.loads(log.read_text()) if log.exists() else []
    entries.append({**entry, "on": now()})
    log.write_text(json.dumps(entries, indent=1) + "\n")


def public_rel(x: sqlite3.Row) -> Path:
    return Path("images") / "journal" / f"{x['kind']}_{x['capture_utc'][:16].replace(':', '-')}_{x['sha256'][:8]}.jpg"


def approve_session(cfg, con, sid: int, via: str) -> bool:
    with con:
        n = con.execute("UPDATE sessions SET public_approved_utc=? WHERE id=?", (now(), sid)).rowcount
    if n:
        _log(cfg, {"action": "approve-session", "session_id": sid, "via": via})
    return bool(n)


def withdraw_session(cfg, con, sid: int, via: str) -> bool:
    with con:
        n = con.execute("UPDATE sessions SET public_approved_utc=NULL WHERE id=?", (sid,)).rowcount
    if n:
        _log(cfg, {"action": "withdraw-session", "session_id": sid, "via": via})
    return bool(n)


def approve_asset(cfg, con, aid: int, via: str, site_dir: Path = cfgmod.SITE) -> str:
    x = con.execute("SELECT * FROM assets WHERE id=?", (aid,)).fetchone()
    if not x:
        raise SystemExit("no such asset")
    rel = public_rel(x)
    export.make_public_image(Path(x["original_path"]), site_dir / rel, cfg.approx_location())
    with con:
        con.execute("UPDATE assets SET public_approved_utc=?, public_path=? WHERE id=?", (now(), str(rel), aid))
    export.ensure_thumbs(con, site_dir)
    export.ensure_full(con, cfg.approx_location(), site_dir)
    _log(cfg, {"action": "approve-asset", "asset_id": aid, "published_path": f"site/{rel}",
               "source": x["original_path"], "via": via})
    return str(rel)


def withdraw_asset(cfg, con, aid: int, via: str, site_dir: Path = cfgmod.SITE) -> None:
    x = con.execute("SELECT * FROM assets WHERE id=?", (aid,)).fetchone()
    if not x:
        raise SystemExit("no such asset")
    if x["public_path"]:
        (site_dir / x["public_path"]).unlink(missing_ok=True)
        (site_dir / Path(x["public_path"]).parent / "thumbs" / Path(x["public_path"]).name).unlink(missing_ok=True)
        (site_dir / export.full_path(x["public_path"])).unlink(missing_ok=True)
        (site_dir / export.report_path(x["public_path"])).unlink(missing_ok=True)
        for k in (*export.MAP_LAYERS, "info"):
            (site_dir / export.map_path(x["public_path"], k)).unlink(missing_ok=True)
    with con:
        con.execute("UPDATE assets SET public_approved_utc=NULL, public_path=NULL WHERE id=?", (aid,))
    _log(cfg, {"action": "withdraw-asset", "asset_id": aid, "removed_path": x["public_path"], "via": via})


CELESTIAL_KINDS = ("stack", "mosaic", "composite")


def remove_session(cfg, con, sid: int, via: str, reason: str | None = None) -> bool:
    """Take a session and its images off the site and keep them off (auto-publish skips them)."""
    if not con.execute("SELECT 1 FROM sessions WHERE id=?", (sid,)).fetchone():
        return False
    withdraw_session(cfg, con, sid, via)
    for (aid,) in con.execute("SELECT id FROM assets WHERE session_id=?", (sid,)).fetchall():
        withdraw_asset(cfg, con, aid, via)
    with con:
        con.execute("UPDATE sessions SET public_removed_utc=?, public_removed_reason=? WHERE id=?", (now(), reason, sid))
        con.execute("UPDATE assets SET public_removed_utc=? WHERE session_id=?", (now(), sid))
    _log(cfg, {"action": "remove-session", "session_id": sid, "reason": reason, "via": via})
    return True


def restore_session(cfg, con, sid: int, via: str) -> None:
    with con:
        con.execute("UPDATE sessions SET public_removed_utc=NULL, public_removed_reason=NULL WHERE id=?", (sid,))
        con.execute("UPDATE assets SET public_removed_utc=NULL WHERE session_id=?", (sid,))
    _log(cfg, {"action": "restore-session", "session_id": sid, "via": via})
    auto_publish(cfg, con)


def apply_removals(cfg, con, removed_keys: set[str], site_dir: Path = cfgmod.SITE) -> list[int]:
    """Take sessions removed online off the site (files deleted); auto_publish skips them from then on."""
    out = []
    for r in con.execute("SELECT id, COALESCE(external_id, 'local:' || id) AS key FROM sessions"
                         " WHERE public_approved_utc IS NOT NULL").fetchall():
        if r["key"] in removed_keys:
            withdraw_session(cfg, con, r["id"], "removed online")
            for (aid,) in con.execute("SELECT id FROM assets WHERE session_id=? AND public_path IS NOT NULL", (r["id"],)).fetchall():
                withdraw_asset(cfg, con, aid, "removed online", site_dir)
            out.append(r["id"])
    return out


def auto_publish(cfg, con, site_dir: Path = cfgmod.SITE, removed_keys: set[str] = frozenset()) -> list[str]:
    """Publish every celestial image (and its session) not yet public and not removed
    (online, or `remove`d on the Mac)."""
    done = []
    rows = con.execute(
        f"SELECT a.id, a.session_id, COALESCE(s.external_id, 'local:' || s.id) AS key FROM assets a JOIN sessions s ON s.id=a.session_id"
        f" WHERE a.kind IN ({','.join('?' * len(CELESTIAL_KINDS))}) AND a.public_path IS NULL"
        f" AND a.public_removed_utc IS NULL AND s.public_removed_utc IS NULL ORDER BY a.capture_utc",
        CELESTIAL_KINDS).fetchall()
    # A public copy made from an image that has since been replaced (its name carries the old sha256[:8]).
    for x in con.execute("SELECT id, sha256, public_path FROM assets WHERE public_path IS NOT NULL").fetchall():
        if not Path(x["public_path"]).stem.endswith("_" + x["sha256"][:8]):
            withdraw_asset(cfg, con, x["id"], "auto (image replaced)", site_dir)
            done.append(approve_asset(cfg, con, x["id"], "auto (image replaced)", site_dir))
    for r in rows:
        if r["key"] in removed_keys:
            continue
        if not con.execute("SELECT public_approved_utc FROM sessions WHERE id=?", (r["session_id"],)).fetchone()[0]:
            approve_session(cfg, con, r["session_id"], "auto")
        done.append(approve_asset(cfg, con, r["id"], "auto", site_dir))
    return done
