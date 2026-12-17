"""The online edits document (markers, observations, evidence, session notes, removals).

The store of record is edits.json in the private repo lunar-observer-data, written only by the
Worker after site/rules.js has checked each edit. The Mac reads it to keep removed sessions off the
site and to snapshot it for the site's fallback copy. Python never changes it.
"""
from __future__ import annotations

import json
import subprocess
import urllib.request
from pathlib import Path

from .config import SITE

EDITS_URL = "https://lunar-observer-edits.popperbiz.workers.dev/edits"


def empty() -> dict:
    return {"schema": 1, "next": 1, "markers": [], "observations": [], "evidence": [], "sessions": {}}


def load(cfg=None, url: str = EDITS_URL, timeout: float = 10) -> tuple[dict, str]:
    """(document, where it came from): the Worker, else the local clone of the data repo, else the
    site's snapshot, else an empty document."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "lunar-observer"}), timeout=timeout) as r:
            return json.loads(r.read())["doc"], "worker"
    except Exception:
        pass
    repo = Path(cfg.data_dir) / "lunar-observer-data" if cfg else None
    if repo and (repo / ".git").exists():
        subprocess.run(["git", "-C", str(repo), "pull", "-q", "--ff-only"], capture_output=True)
        if (repo / "edits.json").exists():
            return json.loads((repo / "edits.json").read_text()), "data repo clone"
    snap = SITE / "data" / "edits.json"
    if snap.exists():
        return json.loads(snap.read_text()), "site snapshot"
    return empty(), "none"


def removed_sessions(doc: dict) -> set[str]:
    return {k for k, v in (doc.get("sessions") or {}).items() if v.get("removed")}
