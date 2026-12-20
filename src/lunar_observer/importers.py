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


def _uses_pss(st: dict) -> bool:
    """Whether Planetary System Stacker stacked a run (one with no stacker recorded is older, so yes)."""
    name = (st.get("stacker") or "PSS").lower()
    return "pss" in name or "planetary system stacker" in name


def mosaic_tiles(run: Path, pss: bool = True) -> list[dict]:
    """Per-tile capture and stacking settings from the app's session.ndjson (last plan, last line per tile).

    The app records `captured` frames per tile and saves only the sharpest `frames` of them (since
    2026-12-02); Celestron-Workbench's moon_process.py then stacks the share that equals the best
    quarter of the recorded frames: min(1, 0.25 * captured / frames). PSS takes it as a whole percent
    (-s) and does not report the count it actually stacked; the Rust stacker takes it to four decimals.
    Either way it's the setting that is recorded here, not a count read back.
    """
    nd = run / "captures" / "session.ndjson"
    if not nd.exists():
        return []
    latest: dict[int, dict] = {}
    for line in nd.read_text().splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        if r.get("type") == "plan":
            latest = {}
        elif r.get("type") == "tile":
            latest[r["id"]] = r
    out = []
    for tid, r in sorted(latest.items()):
        if r.get("state") != "done":
            continue
        saved = r.get("frames")
        recorded = r.get("captured") or saved
        share = min(1.0, 0.25 * (recorded or 1) / max(1, saved or 1))
        pct = max(1, min(100, round(share * 100))) if pss else round(share * 100, 2)
        out.append({"id": tid, "frames_recorded": recorded, "frames_saved": saved,
                    "pss_percent" if pss else "stack_percent": pct,
                    "frames_stacked_setting": round(pct / 100 * saved) if saved else None,
                    "exposure_us": r.get("exposureUs"), "gain": r.get("gain")})
    return out


def _uniform(values: list):
    """The common value when every tile agrees, else None."""
    v = {x for x in values if x is not None}
    return v.pop() if len(v) == 1 else None


def _selenographic(run: Path) -> dict | None:
    """The image's coordinate reference from moon_finish/moon_composite (processing/finish.json)."""
    f = run / "processing" / "finish.json"
    return (json.loads(f.read_text()).get("selenographic") or None) if f.exists() else None


def _aperture(log: dict) -> int | None:
    """The telescope's aperture, from the run log's equipment."""
    return ((log.get("equipment") or {}).get("telescope") or {}).get("aperture_mm")


def _with_counts(tiles: list[dict], st: dict) -> list[dict]:
    """The tiles, each with the stacker's own count of the frames it used, where it reported one."""
    used = {c["tile"]: c["used"] for c in st.get("frames_stacked") or []}
    return [{**t, "frames_stacked": used[t["id"]]} if t["id"] in used else t for t in tiles]


def _mosaic_processing(st: dict, tiles: list[dict], run: Path | None = None) -> dict:
    rec = sorted({t["frames_recorded"] for t in tiles if t["frames_recorded"]})
    stk = sorted({t["frames_stacked_setting"] for t in tiles if t["frames_stacked_setting"]})
    rule = ("PSS Surface mode, best 25% of each tile's recorded frames (setting from moon_process.py;"
            " PSS does not report the count it stacked)") if _uses_pss(st) else \
        "best 25% of each tile's recorded frames (setting from moon_process.py)"
    span = lambda v: None if not v else (str(v[0]) if v[0] == v[-1] else f"{v[0]}-{v[-1]}")
    return {"stacker": st.get("stacker"), "tiles_stacked": st.get("tiles_stacked"),
            "frames_captured_is": "per tile", "stitch": st.get("stitcher") or "Hugin", "orientation": st.get("orientation"),
            "quick_stacked_tiles": st.get("quick_stacked") or [],
            "stack_rule": rule if tiles else None,
            "frames_recorded_per_tile": span(rec), "frames_stacked_per_tile_setting": span(stk),
            "tiles": tiles or None, "selenographic": _selenographic(run) if run else None}


def import_moon_mosaic(con: sqlite3.Connection, run: Path, site_id: str | None = "home-backyard",
                       refresh: bool = False) -> int:
    """One Moon Mosaic run folder (after moon_finish.py) -> session + mosaic asset. Returns the session id.

    With refresh=True an already-imported run has its asset's processing details re-read, and a re-finished
    JPEG replaces the old one (same public key, so online markers stay attached; the public copy is rebuilt
    by approvals.auto_publish).
    """
    run = run.resolve()
    name = run.name
    jpeg = run / f"Moon_{name}.jpg"
    if not jpeg.exists():
        raise ValueError(f"{run}: no {jpeg.name} (run moon-process.sh / moon_finish.py first)")
    log_path = run.parent / "Run log.json"
    log = json.loads(log_path.read_text()) if log_path.exists() else {"runs": {}}
    entry = log["runs"].get(name)
    if not entry or entry.get("kind") != "capture":
        raise ValueError(f"{run}: no capture entry for {name} in {log_path}")
    rec_path = run / "captures" / "run-record.json"
    rec = json.loads(rec_path.read_text()) if rec_path.exists() else {}
    digest = sha256(jpeg)
    external = f"moon-mosaic:{name}"
    st = entry.get("stitch") or {}
    stitch_path = run / "processing" / "stitch.json"
    if stitch_path.exists():
        st = {**json.loads(stitch_path.read_text()), **st}
    tiles = _with_counts(mosaic_tiles(run, _uses_pss(st)), st)
    processing = json.dumps({**_mosaic_processing(st, tiles, run), "aperture_mm": _aperture(log)})
    if _existing(con, external, digest):
        if refresh:
            row = con.execute("SELECT id FROM sessions WHERE external_id=?", (external,)).fetchone()
            if row:
                with con:
                    a = con.execute("SELECT id, sha256 FROM assets WHERE session_id=? AND kind='mosaic'", (row["id"],)).fetchone()
                    if a and a["sha256"] != digest:
                        meta = exif(jpeg)
                        con.execute("UPDATE assets SET public_key=COALESCE(public_key, substr(sha256, 1, 16)), sha256=?,"
                                    " original_path=?, width=?, height=? WHERE id=?",
                                    (digest, str(jpeg), meta.get("ImageWidth"), meta.get("ImageHeight"), a["id"]))
                    con.execute("UPDATE assets SET processing=?, frames_captured=COALESCE(?, frames_captured)"
                                " WHERE session_id=? AND kind='mosaic'",
                                (processing, _uniform([t["frames_recorded"] for t in tiles]),
                                 row["id"]))
                return row["id"]
        raise Skip(external)
    fmt = "%Y-%m-%d %H:%M"
    start, end = local_to_utc(entry["started"], fmt), local_to_utc(entry["ended"], fmt)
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
             _uniform([t["frames_recorded"] for t in tiles]) or entry.get("frames_per_tile"), None, 2032,
             processing,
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
            con.execute("UPDATE assets SET public_key=COALESCE(public_key, substr(sha256, 1, 16)) WHERE id=?", (a["id"],))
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


# ---- ASIStudio (ASICap capture + ASIVideoStack or other stacker output) ------------------------
_ASI_PREFIX = r"(\d{4}-\d{2}-\d{2}-\d{4}_\d)-CapObj"


def asi_settings(txt: Path) -> dict:
    """The `key = value` capture settings ASICap writes beside each video (camera in the [header])."""
    out: dict = {}
    for line in txt.read_text(errors="replace").splitlines():
        line = line.strip()
        if line.startswith("[") and line.endswith("]"):
            out["Camera"] = line[1:-1]
        elif "=" in line:
            k, _, v = line.partition("=")
            out[k.strip()] = v.strip()
    return out


def _seconds(v: str | None) -> float | None:
    """'1s', '22ms', '1500us' -> seconds."""
    import re
    m = re.fullmatch(r"([\d.]+)\s*(s|ms|us|µs)", (v or "").strip())
    if not m:
        return None
    return float(m.group(1)) * {"s": 1, "ms": 1e-3, "us": 1e-6, "µs": 1e-6}[m.group(2)]


def asi_capture_utc(settings: dict, prefix: str) -> tuple[str, str]:
    """UTC capture start, and how it was read. ASICap's StartCapture carries a 'Z' but is local
    time (TimeZone gives the offset in hours); the file name prefix is UTC to the minute."""
    import re
    name_utc = dt.datetime.strptime(prefix[:15], "%Y-%m-%d-%H%M").replace(tzinfo=dt.timezone.utc)
    raw, tz = settings.get("StartCapture"), settings.get("TimeZone")
    if raw and tz and re.fullmatch(r"-?\d+(\.\d+)?", tz):
        local = dt.datetime.fromisoformat(raw.rstrip("Z")[:19])
        utc = (local - dt.timedelta(hours=float(tz))).replace(tzinfo=dt.timezone.utc)
        if abs((utc - name_utc).total_seconds()) <= 120:
            return utc_iso(utc), "StartCapture (local, despite its 'Z') minus TimeZone; agrees with the UTC file name"
    return utc_iso(name_utc), "UTC file name prefix (to the minute)"


def import_asistudio(con: sqlite3.Connection, image: Path, site_id: str | None = "home-backyard",
                     telescope: str | None = None) -> int:
    """A processed ASIStudio image (e.g. ASIVideoStack_Output/<prefix>-CapObj_Surface_50_....jpg) -> session + asset.

    Capture settings come from the matching <prefix>-CapObj.<ext>.txt; the stack percent from the
    output name or the stacker's FITS header. Nothing about the target is assumed: identify features
    on the review page. The telescope isn't recorded by ASIStudio, so it stays empty unless given.
    """
    import re
    image = image.resolve()
    if image.suffix.lower() not in (".jpg", ".jpeg", ".png", ".tif", ".tiff"):
        raise ValueError(f"{image}: use a JPEG, PNG or TIFF output (browsers can't show {image.suffix})")
    m = re.search(_ASI_PREFIX, image.name)
    if not m:
        raise ValueError(f"{image}: name doesn't start with an ASICap capture prefix (YYYY-MM-DD-HHMM_N-CapObj)")
    prefix = m.group(1)
    txts = [t for d in (image.parent, image.parent.parent) for t in sorted(d.glob(f"{prefix}-CapObj.*.txt"))]
    if not txts:
        raise ValueError(f"{image}: no {prefix}-CapObj.*.txt capture settings next to it or one folder up")
    settings = asi_settings(txts[0])
    start, how = asi_capture_utc(settings, prefix)
    pm = re.search(r"_(Planet|Surface)_(\d{1,3})", image.name)
    stack = {"stacker": None, "stack_percent": None}
    fits = image.parent / f"{prefix}-CapObj_{pm.group(1)}_{pm.group(2)}.fit" if pm else None
    if pm:
        stack = {"stacker": "ASIVideoStack", "mode": pm.group(1), "stack_percent": int(pm.group(2))}
    if fits and fits.exists():
        hdr = fits.read_bytes()[:2880 * 4].decode("ascii", "replace")
        cards = {hdr[i:i + 8].strip(): hdr[i + 10:i + 80].split("/")[0].strip().strip("'").strip()
                 for i in range(0, len(hdr), 80)}
        if cards.get("PERCENT"):
            stack["stack_percent"] = int(float(cards["PERCENT"]))
        if cards.get("SWCREATE"):
            stack["stacker"] = cards["SWCREATE"]
    frames = int(settings["FrameCount"]) if settings.get("FrameCount", "").isdigit() else None
    w, h = (int(x) for x in re.findall(r"\d+", settings.get("Capture Area Size", ""))[:2]) if settings.get("Capture Area Size") else (None, None)
    meta = exif(image)
    digest = sha256(image)
    external = f"asistudio:{prefix}"
    if _existing(con, external, digest):
        raise Skip(external)
    with con:
        sid = con.execute(
            "INSERT INTO sessions (external_id, site_id, start_utc, instrument, source, created_utc) VALUES (?,?,?,?,?,?)",
            (external, site_id, start, "evolution-single", "asistudio", now())).lastrowid
        con.execute(
            "INSERT INTO assets (sha256, session_id, kind, original_path, capture_utc, width, height, camera, telescope,"
            " exposure_s, gain, frames_captured, frames_stacked, processing, provenance)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (digest, sid, "stack", str(image), start, meta.get("ImageWidth") or w, meta.get("ImageHeight") or h,
             settings.get("Camera"), telescope, _seconds(settings.get("Exposure")),
             float(settings["Gain"]) if settings.get("Gain", "").replace(".", "").isdigit() else None, frames, None,
             json.dumps({**stack, "frames_stacked_setting": round(frames * stack["stack_percent"] / 100)
                         if frames and stack.get("stack_percent") else None,
                         "colour_format": settings.get("Colour Format"), "flip": settings.get("Flip"),
                         "orientation": f"camera flip: {settings.get('Flip') or 'not recorded'}"}),
             json.dumps({"importer": "asistudio", "settings_file": str(txts[0]), "settings": settings,
                         "time": how, "telescope": "given" if telescope else "not recorded by ASIStudio"})))
    return sid


# ---- terminator composite (Celestron-Workbench scripts/moon_composite.py) ---------------------------
COMPOSITE_PIECE_FIELDS = ("id", "role", "kind", "camera", "night", "local_time", "utc", "journal", "run", "lit_percent",
                          "waxing", "colongitude_deg", "sub_solar_lat", "sub_solar_lon", "libration_deg", "sun_altitude_deg",
                          "share_of_disc", "outline")


def import_composite(con: sqlite3.Connection, folder: Path, site_id: str | None = "home-backyard") -> list[tuple[str, int, str]]:
    """The waxing and waning terminator composites in `folder` ("Moon composite <lighting>.jpg" + ".json").

    One session per lighting (external id composite:<lighting>, source 'composite'); its single 'composite'
    asset is updated in place when the script re-runs (new sha256, same public key). A lighting whose files
    are missing is skipped. Returns [(lighting, session id, 'new' | 'replaced' | 'details' | 'unchanged')].
    """
    out = []
    for lighting in ("waxing", "waning"):
        jpeg, meta_path = folder / f"Moon composite {lighting}.jpg", folder / f"Moon composite {lighting}.json"
        if not (jpeg.exists() and meta_path.exists()):
            continue
        m = json.loads(meta_path.read_text())
        if m.get("lighting") != lighting or not m.get("pieces"):
            raise ValueError(f"{meta_path}: not a {lighting} composite description")
        pieces = [{k: p.get(k) for k in COMPOSITE_PIECE_FIELDS} for p in m["pieces"]]   # no source file names
        processing = {"composite": {"lighting": lighting, "made": m.get("made"), "width": m["width"], "height": m["height"],
                                    "disc": m.get("disc"), "projection": m.get("projection"), "how": m.get("how"),
                                    "pieces": pieces}}
        digest = sha256(jpeg)
        made = dt.datetime.strptime(m["made"], "%Y-%m-%d %H:%M").replace(tzinfo=HOME_TZ) if m.get("made") else dt.datetime.now(HOME_TZ)
        times = sorted(p["utc"] for p in pieces if p.get("utc"))
        start = times[0] if times else utc_iso(made)
        external = f"composite:{lighting}"
        with con:
            s = con.execute("SELECT id FROM sessions WHERE external_id=?", (external,)).fetchone()
            if s:
                a = con.execute("SELECT id, sha256, processing FROM assets WHERE session_id=? AND kind='composite'",
                                (s["id"],)).fetchone()
                state = "unchanged"
                if a["sha256"] != digest:
                    con.execute("UPDATE assets SET public_key=COALESCE(public_key, substr(sha256, 1, 16)), sha256=?,"
                                " original_path=?, width=?, height=? WHERE id=?",
                                (digest, str(jpeg), m["width"], m["height"], a["id"]))
                    state = "replaced"
                if json.loads(a["processing"] or "{}") != processing:
                    con.execute("UPDATE assets SET processing=?, capture_utc=? WHERE id=?",
                                (json.dumps(processing), utc_iso(made), a["id"]))
                    state = state if state == "replaced" else "details"
                con.execute("UPDATE sessions SET start_utc=?, end_utc=? WHERE id=?", (start, utc_iso(made), s["id"]))
                out.append((lighting, s["id"], state))
                continue
            sid = con.execute(
                "INSERT INTO sessions (external_id, site_id, start_utc, end_utc, instrument, details, source, created_utc)"
                " VALUES (?,?,?,?,?,?,?,?)",
                (external, site_id, start, utc_iso(made), "composite", json.dumps({"lighting": lighting}), "composite", now())).lastrowid
            con.execute(
                "INSERT INTO assets (sha256, session_id, kind, original_path, capture_utc, width, height, camera, telescope,"
                " processing, provenance) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (digest, sid, "composite", str(jpeg), utc_iso(made), m["width"], m["height"], None, None,
                 json.dumps(processing), json.dumps({"importer": "composite", "description": str(meta_path)})))
            out.append((lighting, sid, "new"))
    if not out:
        raise ValueError(f"{folder}: no 'Moon composite waxing/waning' .jpg + .json pairs")
    _attach_selenographic(con, folder / "selenographic.json")
    return out


def _attach_selenographic(con: sqlite3.Connection, path: Path) -> int:
    """Coordinate references for images other than the mosaics (DWARF stacks), keyed by journal key, from
    moon_composite.py's selenographic.json. Stored in each asset's processing; returns how many changed."""
    if not path.exists():
        return 0
    n = 0
    with con:
        for key, ref in (json.loads(path.read_text()).get("images") or {}).items():
            a = con.execute("SELECT a.id, a.processing FROM assets a JOIN sessions s ON s.id=a.session_id"
                            " WHERE s.external_id=? AND a.kind IN ('stack', 'mosaic')", (key,)).fetchone()
            if not a:
                continue
            p = json.loads(a["processing"] or "{}")
            ref = {k: v for k, v in ref.items() if k not in ("image", "companions")}  # private file names stay here
            if p.get("selenographic") != ref:
                p["selenographic"] = ref
                con.execute("UPDATE assets SET processing=? WHERE id=?", (json.dumps(p), a["id"]))
                n += 1
    return n
