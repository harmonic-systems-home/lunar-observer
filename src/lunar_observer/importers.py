"""Importers: Moon Mosaic runs and DWARF stacks into sessions and assets.

Rules: deduplicate by content hash and external id; read metadata, never guess it
(missing values stay NULL); record where every value came from; a failed import
changes nothing (one transaction per item).
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import shutil
import sqlite3
import subprocess
from pathlib import Path
from zoneinfo import ZoneInfo

from .db import now

HOME_TZ = ZoneInfo("America/Los_Angeles")


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def utc_iso(t: dt.datetime) -> str:
    return t.astimezone(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def local_to_utc(s: str, fmt: str) -> str:
    return utc_iso(dt.datetime.strptime(s, fmt).replace(tzinfo=HOME_TZ))


def exif(path: Path) -> dict:
    """Metadata via exiftool (-n numeric). Empty if exiftool is missing."""
    if not shutil.which("exiftool"):
        return {}
    out = subprocess.run(["exiftool", "-j", "-n", str(path)], capture_output=True, text=True)
    return json.loads(out.stdout)[0] if out.returncode == 0 and out.stdout.strip() else {}


class Skip(Exception):
    """Already imported."""


def _existing(con: sqlite3.Connection, external_id: str, digest: str) -> bool:
    return bool(con.execute("SELECT 1 FROM sessions WHERE external_id=?", (external_id,)).fetchone()
                or con.execute("SELECT 1 FROM assets WHERE sha256=?", (digest,)).fetchone())


def import_moon_mosaic(con: sqlite3.Connection, run: Path, site_id: str | None = "home-backyard") -> int:
    """One Moon Mosaic run folder (after moon_finish.py) -> session + mosaic asset. Returns the session id."""
    run = run.resolve()
    name = run.name
    jpeg = run / f"Moon_{name}.jpg"
    if not jpeg.exists():
        raise ValueError(f"{run}: no {jpeg.name} (run moon-process.sh / moon_finish.py first)")
    log_path = run.parent / "Run log.json"
    entry = json.loads(log_path.read_text())["runs"].get(name) if log_path.exists() else None
    if not entry or entry.get("kind") != "capture":
        raise ValueError(f"{run}: no capture entry for {name} in {log_path}")
    rec_path = run / "captures" / "run-record.json"
    rec = json.loads(rec_path.read_text()) if rec_path.exists() else {}
    digest = sha256(jpeg)
    external = f"moon-mosaic:{name}"
    if _existing(con, external, digest):
        raise Skip(external)
    fmt = "%Y-%m-%d %H:%M"
    start, end = local_to_utc(entry["started"], fmt), local_to_utc(entry["ended"], fmt)
    st = entry.get("stitch") or {}
    details = {"moon_start": entry.get("moon_start"), "moon_end": entry.get("moon_end"),
               "tiles_planned": entry.get("tiles_planned"), "tiles_captured": entry.get("tiles_captured"),
               "app_version": entry.get("version"), "outcome": entry.get("outcome") or None}
    meta = exif(jpeg)
    with con:
        cur = con.execute(
            "INSERT INTO sessions (external_id, site_id, start_utc, end_utc, instrument, notes, details, source, created_utc)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            (external, site_id, start, end, "evolution-mosaic", entry.get("conditions") or None,
             json.dumps(details), "moon-mosaic", now()))
        sid = cur.lastrowid
        con.execute(
            "INSERT INTO assets (sha256, session_id, kind, original_path, capture_utc, width, height, camera, telescope,"
            " exposure_s, gain, frames_captured, frames_stacked, focal_length_mm, processing, provenance)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (digest, sid, "mosaic", str(jpeg), start, meta.get("ImageWidth"), meta.get("ImageHeight"),
             entry.get("camera"), "Celestron NexStar Evolution 8 EdgeHD",
             entry["exposure_ms"] / 1000 if entry.get("exposure_ms") is not None else None, entry.get("gain"),
             entry.get("frames_per_tile"), None, 2032,
             json.dumps({"stacker": st.get("stacker"), "tiles_stacked": st.get("tiles_stacked"),
                         "frames_captured_is": "per tile", "frames_stacked": "not recorded by PSS output",
                         "stitch": "Hugin", "orientation": st.get("orientation")}),
             json.dumps({"importer": "moon-mosaic", "run_log": str(log_path), "run_record": str(rec_path) if rec else None,
                         "tiff": str(run / st["image"]) if st.get("image") else None,
                         "times": "Run log local start/end, America/Los_Angeles"})))
    return sid


def import_dwarf(con: sqlite3.Connection, image: Path, site_id: str | None = None) -> int:
    """One DWARF 3 stacked JPEG -> session + stack asset. Capture time from EXIF, read as local time."""
    image = image.resolve()
    meta = exif(image)
    if meta.get("Make") != "DWARFLAB":
        raise ValueError(f"{image}: not a DWARF image (Make={meta.get('Make')!r})")
    taken = meta.get("DateTimeOriginal")
    if not taken:
        raise ValueError(f"{image}: no DateTimeOriginal")
    start = local_to_utc(taken, "%Y:%m:%d %H:%M:%S")
    digest = sha256(image)
    external = f"dwarf:{start}"
    if _existing(con, external, digest):
        raise Skip(external)
    with con:
        cur = con.execute(
            "INSERT INTO sessions (external_id, site_id, start_utc, instrument, source, created_utc) VALUES (?,?,?,?,?,?)",
            (external, site_id, start, "dwarf", "dwarf", now()))
        sid = cur.lastrowid
        con.execute(
            "INSERT INTO assets (sha256, session_id, kind, original_path, capture_utc, width, height, camera, telescope,"
            " exposure_s, iso, frames_captured, frames_stacked, focal_length_mm, processing, provenance)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (digest, sid, "stack", str(image), start, meta.get("ImageWidth"), meta.get("ImageHeight"),
             f"DWARF 3 {meta.get('LensModel', '')}".strip(), "DWARF 3",
             meta.get("ExposureTime"), meta.get("ISO"), None, None, meta.get("FocalLength"),
             json.dumps({"stacker": f"DWARF on-device (software {meta.get('Software')})"}),
             json.dumps({"importer": "dwarf", "exif_time": taken,
                         "times": "EXIF DateTimeOriginal has no offset; read as America/Los_Angeles",
                         "frames": "not in EXIF; add from the DWARF capture folder"})))
    return sid


def _png_size(path: Path) -> tuple[int, int]:
    with open(path, "rb") as f:
        head = f.read(24)
    return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")


def import_dwarf_folder(con: sqlite3.Connection, folder: Path, site_id: str | None = None) -> tuple[int, int | None]:
    """A DWARF 3 capture folder (copied from the device's Astronomy/ folder) -> session + stack asset.

    Uses the 16-bit `stacked-16_*.png` as the asset, `shotsInfo.json` for frame counts, gain and
    exposure, the folder name for the capture start, and `stacked.jpg`'s EXIF for the stack time.
    If a session for the same stack was already imported (e.g. from an Apple Photos JPEG), its
    asset is switched to the PNG. Returns (session id, asset id that was public before, or None).
    """
    folder = folder.resolve()
    pngs = sorted(folder.glob("stacked-16_*.png"))
    info_path, jpg = folder / "shotsInfo.json", folder / "stacked.jpg"
    if not (pngs and info_path.exists() and jpg.exists()):
        raise ValueError(f"{folder}: needs stacked-16_*.png, shotsInfo.json and stacked.jpg")
    png, info, meta = pngs[0], json.loads(info_path.read_text()), exif(jpg)
    if meta.get("Make") != "DWARFLAB":
        raise ValueError(f"{jpg}: not a DWARF image")
    stacked = local_to_utc(meta["DateTimeOriginal"], "%Y:%m:%d %H:%M:%S")
    start = local_to_utc("-".join(folder.name.split("_")[-1].split("-")[:6]), "%Y-%m-%d-%H-%M-%S")
    num, _, den = str(info.get("exp", "")).partition("/")
    exposure = float(num) / float(den) if den else (float(num) if num else None)
    digest = sha256(png)
    width, height = _png_size(png)
    values = dict(sha256=digest, original_path=str(png), width=width, height=height, exposure_s=exposure,
                  gain=info.get("gain"), frames_captured=info.get("shotsTaken"), frames_stacked=info.get("shotsStacked"),
                  processing=json.dumps({"stacker": f"DWARF on-device (software {meta.get('Software')})",
                                         "format": "16-bit PNG from the DWARF"}),
                  provenance=json.dumps({"importer": "dwarf-folder", "folder": folder.name, "shotsInfo": info,
                                         "stack_exif_time": meta["DateTimeOriginal"],
                                         "times": "local times read as America/Los_Angeles"}))
    external = f"dwarf:{stacked}"
    s = con.execute("SELECT id FROM sessions WHERE external_id=?", (external,)).fetchone()
    with con:
        if s:
            a = con.execute("SELECT id, sha256, public_approved_utc FROM assets WHERE session_id=? AND kind='stack'",
                            (s["id"],)).fetchone()
            if a and a["sha256"] == digest:
                raise Skip(external)
            con.execute("UPDATE sessions SET start_utc=?, end_utc=? WHERE id=?", (start, stacked, s["id"]))
            con.execute(f"UPDATE assets SET {', '.join(k + '=?' for k in values)} WHERE id=?", (*values.values(), a["id"]))
            return s["id"], (a["id"] if a["public_approved_utc"] else None)
        if con.execute("SELECT 1 FROM assets WHERE sha256=?", (digest,)).fetchone():
            raise Skip(external)
        sid = con.execute(
            "INSERT INTO sessions (external_id, site_id, start_utc, end_utc, instrument, source, created_utc)"
            " VALUES (?,?,?,?,?,?,?)", (external, site_id, start, stacked, "dwarf", "dwarf", now())).lastrowid
        con.execute(f"INSERT INTO assets (session_id, kind, capture_utc, camera, telescope, focal_length_mm, {', '.join(values)})"
                    f" VALUES (?,?,?,?,?,?,{','.join('?' * len(values))})",
                    (sid, "stack", stacked, f"DWARF 3 {meta.get('LensModel', '')}".strip(), "DWARF 3",
                     meta.get("FocalLength"), *values.values()))
    return sid, None
