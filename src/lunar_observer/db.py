"""SQLite store with numbered migrations (migrations/NNN_*.sql)."""
from __future__ import annotations

import datetime as dt
import shutil
import sqlite3
from pathlib import Path

MIGRATIONS = Path(__file__).parent / "migrations"


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def connect(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def migrate(path: Path) -> list[str]:
    """Apply pending migrations; back the database up first if it already exists."""
    path.parent.mkdir(parents=True, exist_ok=True)
    existed = path.exists() and path.stat().st_size > 0
    con = connect(path)
    con.execute("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_utc TEXT NOT NULL)")
    done = {r[0] for r in con.execute("SELECT version FROM schema_version")}
    pending = sorted(p for p in MIGRATIONS.glob("*.sql") if int(p.name[:3]) not in done)
    if pending and existed:
        backup = path.with_name(f"{path.stem}.before-{pending[0].name[:3]}.sqlite")
        con.close()
        shutil.copy2(path, backup)
        con = connect(path)
    applied = []
    for p in pending:
        with con:
            con.executescript(p.read_text())
            con.execute("INSERT INTO schema_version VALUES (?, ?)", (int(p.name[:3]), now()))
        applied.append(p.name)
    con.close()
    return applied
