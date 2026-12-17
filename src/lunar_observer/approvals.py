"""Publishing approvals: the only path by which a session or image becomes public.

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
        (site_dir / Path(x["public_path"]).parent / "annotated" / (Path(x["public_path"]).stem + ".svg")).unlink(missing_ok=True)
    with con:
        con.execute("UPDATE assets SET public_approved_utc=NULL, public_path=NULL WHERE id=?", (aid,))
    _log(cfg, {"action": "withdraw-asset", "asset_id": aid, "removed_path": x["public_path"], "via": via})
