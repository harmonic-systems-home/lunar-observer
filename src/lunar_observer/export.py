"""Public export: versioned JSON for the static site, built from an explicit allowlist.

Only approved sessions and approved images appear in the journal. Private fields
(original paths, provenance, private site labels) are never read into the output.
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
import shutil
import sqlite3
import subprocess
import tempfile
from pathlib import Path

from . import estimate as est
from . import lunation
from .facing import facing
from .edits import EDITS_URL
from .catalog import Catalog
from .config import SITE
from .db import now
from .importers import HOME_TZ

SCHEMA_VERSION = 1
REQ_FIELDS = ("id", "program", "number", "name", "section", "level", "kind", "credit", "choose", "substitute",
              "lighting", "evidence", "together", "repeat_of", "repeats", "features", "summary", "bonus")
MAX_EDGE = 2000
# Credit and licence written into every published image (and shown on the site).
CREATOR = "Rick Wilson"
LICENSE_NAME = "CC BY 4.0"
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
SITE_URL = "https://harmonic-systems-home.github.io/lunar-observer/"
THUMB_EDGE = 360


def _local(utc: str | None) -> str | None:
    if not utc:
        return None
    return dt.datetime.fromisoformat(utc.replace("Z", "+00:00")).astimezone(HOME_TZ).isoformat()


def approx_label(approx: tuple[int, int] | None) -> str | None:
    """Whole-degree position as text, e.g. 38°N 122°W."""
    if not approx:
        return None
    lat, lon = approx
    return f"{abs(lat)}°{'N' if lat >= 0 else 'S'} {abs(lon)}°{'E' if lon >= 0 else 'W'}"


def catalog_json(cat: Catalog) -> dict:
    return {
        "schema": SCHEMA_VERSION,
        "programs": [{k: p[k] for k in ("id", "name", "rules_url", "prerequisites", "paths")} for p in cat.programs],
        "requirements": [{k: r[k] for k in REQ_FIELDS if k in r} for r in cat.requirements],
        "features": [{"name": f["name"], "program": f["program"], "approximate": bool(f.get("approximate")),
                      **({k: f["gazetteer"][k] for k in ("sel_lat", "sel_lon", "diameter_km", "type", "id")} if f.get("gazetteer") else {})}
                     for f in cat.features],
        "effort": {"methods": {k: {"label": m["label"], "family": m["family"], "basis": m["basis"]}
                               for k, m in cat.effort["methods"].items()},
                   "note": cat.effort["note"]},
        "estimates": {p: est.estimate(cat, p) for p in cat.paths},
    }


def _instrument(label: str, assets: list[dict]) -> str:
    """Method label with the session's actual ZWO camera (the Moon Mosaic label names the ASI482MC)."""
    cams = {a["camera"] for a in assets if (a["camera"] or "").startswith("ZWO ")}
    if len(cams) == 1 and "ASI482MC" in label:
        return label.replace("ASI482MC", cams.pop().removeprefix("ZWO "))
    return label


def journal_json(cat: Catalog, con: sqlite3.Connection, approx: tuple[int, int] | None = None,
                 site_dir: Path = SITE, place_of=None) -> dict:
    labels = {k: m["label"] for k, m in cat.effort["methods"].items()}
    sessions = []
    for s in con.execute(
            "SELECT s.*, t.public_label FROM sessions s LEFT JOIN sites t ON t.id = s.site_id"
            " WHERE s.public_approved_utc IS NOT NULL AND s.source != 'composite' ORDER BY s.start_utc DESC"):
        details = json.loads(s["details"]) if s["details"] else {}
        assets = [{
            "key": a["public_key"] or a["sha256"][:16], "image": a["public_path"], "thumb": thumb_rel(a["public_path"], site_dir), "kind": a["kind"],
            **full_info(a["public_path"], site_dir),
            "capture_utc": a["capture_utc"], "capture_local": _local(a["capture_utc"]),
            "camera": a["camera"], "telescope": a["telescope"], "exposure_s": a["exposure_s"], "gain": a["gain"],
            "iso": a["iso"], "frames_captured": a["frames_captured"], "frames_stacked": a["frames_stacked"],
            "width": a["width"], "height": a["height"],
            "capture": capture_details(a), "processing": _public_processing(a["processing"]), "geo": _geo(a["processing"], (lambda: place_of(s["site_id"])) if place_of else None),
            **report_info(a["public_path"], site_dir),
        } for a in con.execute("SELECT * FROM assets WHERE session_id=? AND public_approved_utc IS NOT NULL"
                               " ORDER BY capture_utc", (s["id"],))]
        obs = [{
            "id": o["id"], "modality": o["modality"], "method": o["method"], "time_local": _local(o["time_utc"]),
            "features": [r[0] for r in con.execute("SELECT feature FROM observation_features WHERE observation_id=?", (o["id"],))],
            "description": o["description"], "epoch_estimate": o["epoch_estimate"], "epoch_actual": o["epoch_actual"],
            "epoch_reasoning": o["epoch_reasoning"],
        } for o in con.execute("SELECT * FROM observations WHERE session_id=? ORDER BY time_utc", (s["id"],))]
        sessions.append({
            "id": s["id"], "key": s["external_id"] or f"local:{s['id']}", "start_utc": s["start_utc"], "start_local": _local(s["start_utc"]), "end_local": _local(s["end_utc"]),
            "site": s["public_label"], "approx_location": approx_label(approx),
            "instrument": _instrument(labels.get(s["instrument"], s["instrument"]), assets),
            "sky": s["sky"], "seeing": s["seeing"], "transparency": s["transparency"], "notes": s["notes"],
            "moon": details.get("moon_start"), "assets": assets, "observations": obs,
            "lunation": lunation.lunation(dt.datetime.fromisoformat(s["start_utc"].replace("Z", "+00:00")))})
    return {"schema": SCHEMA_VERSION, "sessions": sessions, "composites": composites_json(con, site_dir)}


def _centroid(ring: list) -> tuple[float, float]:
    """Area-weighted centroid of a ring (falls back to the mean of its points)."""
    a = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
        c = x0 * y1 - x1 * y0
        a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c
    if abs(a) < 1e-9:
        return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    return cx / (3 * a), cy / (3 * a)


def _ring_area(ring: list) -> float:
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]))) / 2


def composites_json(con: sqlite3.Connection, site_dir: Path = SITE) -> list[dict]:
    """The terminator composites: image, and each piece's outline (pixels of the original, which the public
    copies keep the proportions of) with its night, camera and journal key."""
    out = []
    for a in con.execute("SELECT a.*, s.external_id, s.public_removed_utc AS s_removed FROM assets a"
                         " JOIN sessions s ON s.id=a.session_id WHERE a.kind='composite' AND a.public_path IS NOT NULL"
                         " AND s.public_approved_utc IS NOT NULL ORDER BY s.external_id DESC"):
        c = (json.loads(a["processing"]) or {}).get("composite") or {}
        pieces = []
        for p in c.get("pieces", []):
            rings = [[[round(x, 1), round(y, 1)] for x, y in r] for r in (p.get("outline") or []) if len(r) >= 3]
            big = max(rings, key=_ring_area) if rings else None
            sun = p.get("sun_altitude_deg") or {}
            pieces.append({"id": p.get("id"), "role": p.get("role"), "kind": p.get("kind"), "camera": p.get("camera"),
                           "night": p.get("night"), "local_time": p.get("local_time"), "journal": p.get("journal"),
                           "lit_percent": p.get("lit_percent"), "colongitude_deg": p.get("colongitude_deg"),
                           "sub_solar_lat": p.get("sub_solar_lat"), "sub_solar_lon": p.get("sub_solar_lon"),
                           "sun_altitude_median_deg": sun.get("median"), "share_of_disc": p.get("share_of_disc"),
                           "label_at": [round(v, 1) for v in _centroid(big)] if big else None, "outline": rings})
        disc = c.get("disc") or {}
        geo = ({"cx": disc["cx"], "cy": disc["cy"], "r": disc["r"], "north_deg": 0.0, "sub_earth_lat": 0.0,
                "sub_earth_lon": 0.0, "mirrored": False, "source": "composite: orthographic at the mean libration"}
               if {"cx", "cy", "r"} <= set(disc) else None)
        out.append({"key": a["public_key"] or a["sha256"][:16], "session_key": a["external_id"], "geo": geo,
                    "lighting": c.get("lighting"), "made_local": c.get("made"),
                    "image": a["public_path"], "thumb": thumb_rel(a["public_path"], site_dir), **full_info(a["public_path"], site_dir),
                    "width": a["width"], "height": a["height"], "disc": c.get("disc"),
                    "projection": c.get("projection"), "pieces": pieces, **report_info(a["public_path"], site_dir)})
    return out


def build(cat: Catalog, con: sqlite3.Connection, approx: tuple[int, int] | None = None,
          edits_doc: dict | None = None, place_of=None) -> dict[str, dict]:
    files = {"catalog.json": catalog_json(cat), "journal.json": journal_json(cat, con, approx, place_of=place_of)}
    if edits_doc is not None:
        files["edits.json"] = edits_doc  # fallback copy for when the Worker can't be reached
    files["meta.json"] = {"schema": SCHEMA_VERSION, "generated_utc": now(), "mode": "live",
                          "sessions_published": len(files["journal.json"]["sessions"]),
                          "observer": "Rick Wilson", "region": "Pleasanton, CA",
                          "approx_location": approx_label(approx),
                          "edits_url": EDITS_URL,
                          "image_license": {"creator": CREATOR, "name": LICENSE_NAME, "url": LICENSE_URL},
                          "club": {"name": "Tri-Valley Stargazers", "url": "https://trivalleystargazers.org/"}}
    return files


def write(files: dict[str, dict], dest: Path = SITE / "data", dry_run: bool = False) -> list[str]:
    """Write all files atomically (temp dir, then rename each). Returns the names that changed."""
    changed = []
    for name, data in files.items():
        new = json.dumps(data, indent=1, ensure_ascii=False, sort_keys=False) + "\n"
        old = (dest / name).read_text() if (dest / name).exists() else None
        strip = lambda t: None if t is None else "\n".join(l for l in t.splitlines() if '"generated_utc"' not in l)
        if strip(new) != strip(old):
            changed.append(name)
    if dry_run or not changed:
        return changed
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        for name, data in files.items():
            (Path(tmp) / name).write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
        for name in files:
            (Path(tmp) / name).replace(dest / name)
    return changed


def gps_args(approx: tuple[int, int] | None) -> list[str]:
    """exiftool arguments that write a whole-degree position (and nothing finer)."""
    if not approx:
        return []
    lat, lon = approx
    return [f"-GPSLatitude={abs(lat)}", f"-GPSLatitudeRef={'N' if lat >= 0 else 'S'}",
            f"-GPSLongitude={abs(lon)}", f"-GPSLongitudeRef={'E' if lon >= 0 else 'W'}"]


def rights_args(year: int | str) -> list[str]:
    """exiftool arguments for creator, copyright and licence (EXIF and XMP)."""
    notice = f"© {year} {CREATOR}. Licensed under {LICENSE_NAME}: {LICENSE_URL}"
    return [f"-EXIF:Artist={CREATOR}", f"-EXIF:Copyright={notice}",
            f"-XMP-dc:Creator={CREATOR}", f"-XMP-dc:Rights={notice}",
            "-XMP-xmpRights:Marked=True", f"-XMP-xmpRights:WebStatement={LICENSE_URL}",
            f"-XMP-xmpRights:UsageTerms=This work is licensed under {LICENSE_NAME}. Credit: {CREATOR}.",
            f"-XMP-cc:License={LICENSE_URL}", f"-XMP-cc:AttributionName={CREATOR}", f"-XMP-cc:AttributionURL={SITE_URL}",
            f"-XMP-photoshop:Credit={CREATOR}"]


def ensure_rights(site_dir: Path = SITE) -> list[str]:
    """Add creator/licence metadata to any published JPEG that lacks it (pixels untouched)."""
    done = []
    for f in sorted((site_dir / "images").rglob("*.jpg")):
        out = subprocess.run(["exiftool", "-s3", "-XMP-cc:License", "-DateTimeOriginal", "-FileModifyDate", str(f)],
                             capture_output=True, text=True).stdout.split("\n")
        if out and out[0].strip() == LICENSE_URL:
            continue
        year = next((l[:4] for l in out if l[:4].isdigit()), dt.date.today().year)
        subprocess.run(["exiftool", "-q", "-q", "-overwrite_original", *rights_args(year), str(f)], check=True)
        done.append(str(f))
    return done


def thumb_rel(public_path: str | None, site_dir: Path = SITE) -> str | None:
    """Thumbnail path (relative to site/) for a public image, if the thumbnail exists."""
    if not public_path:
        return None
    t = Path(public_path).parent / "thumbs" / Path(public_path).name
    return str(t) if (site_dir / t).exists() else public_path


GEO_FIELDS = ("cx", "cy", "r", "north_deg", "sub_earth_lat", "sub_earth_lon", "mirrored")


def _public_processing(raw: str | None) -> dict | None:
    p = json.loads(raw) if raw else None
    if p:
        p = {k: v for k, v in p.items() if k != "selenographic"}   # published separately as "geo"
    return p or None


# How a picture was captured (docs/capture-details.md): what is known, and nothing else.
CAPTURE_FIELDS = ("camera", "telescope", "aperture_mm", "focal_length_mm", "exposure_ms", "gain", "tiles", "frames_recorded",
                  "frames_saved", "frames_stacked", "stacker", "stitcher")


def capture_details(a) -> dict:
    """The details for journal.json and the public JPEGs. What can differ between a mosaic's tiles is
    [lowest, highest]. frames_stacked is only ever a stacker's own count, never worked out from a setting."""
    p = json.loads(a["processing"] or "null") or {}
    tiles = p.get("tiles") or []

    def span(key, one=None, scale=1):
        v = [t.get(key) for t in tiles] if tiles else [one]
        if any(x is None for x in v):
            v = [] if one is None or key.startswith("frames") else [one]
        return [round(min(v) * scale, 6), round(max(v) * scale, 6)] if v else None

    stitched = a["kind"] == "mosaic"
    known = {"camera": a["camera"], "telescope": a["telescope"], "aperture_mm": p.get("aperture_mm"),
             "focal_length_mm": a["focal_length_mm"],
             "exposure_ms": span("exposure_us", a["exposure_s"] and a["exposure_s"] * 1e6, 1e-3),
             "gain": span("gain", a["gain"]), "tiles": p.get("tiles_stacked") if stitched else None,
             "frames_recorded": span("frames_recorded", None if stitched else a["frames_captured"]),
             "frames_saved": span("frames_saved"),
             "frames_stacked": span("frames_stacked", None if stitched else a["frames_stacked"]),
             "stacker": p.get("stacker"), "stitcher": p.get("stitch") if stitched else None}
    whole = lambda v: [whole(x) for x in v] if isinstance(v, list) else int(v) if isinstance(v, float) and v == int(v) else v
    return {k: whole(v) for k, v in known.items() if v is not None}


def capture_xmp(capture: dict) -> dict[str, str]:
    """The details as XMP text: "205" where all tiles are alike, "910-913" where they differ."""
    said = lambda v: str(v[0]) if isinstance(v, list) and v[0] == v[1] else f"{v[0]}-{v[1]}" if isinstance(v, list) else str(v)
    return {k: said(capture[k]) for k in CAPTURE_FIELDS if k in capture}


def capture_exif(capture: dict, iso=None) -> dict[str, float | str]:
    """The EXIF tags that fit: the exposure only if every tile had the same."""
    ms = capture.get("exposure_ms")
    tags = {"Model": capture.get("camera"), "ExposureTime": ms[0] / 1000 if ms and ms[0] == ms[1] else None,
            "FocalLength": capture.get("focal_length_mm"), "ISO": int(iso) if iso else None}
    return {k: v for k, v in tags.items() if v is not None}


def ensure_capture(journal: dict, site_dir: Path = SITE) -> list[str]:
    """Put each picture's capture details in its public JPEGs, where they hold something else. Pixels aren't touched."""
    done = []
    for a in (a for s in journal["sessions"] for a in s["assets"]):
        if not a.get("image") or not a.get("capture"):
            continue
        want, exif = capture_xmp(a["capture"]), capture_exif(a["capture"], a.get("iso"))
        for rel in (a["image"], full_path(a["image"])):
            f = site_dir / rel
            if not f.exists():
                continue
            now_exif = json.loads(subprocess.run([*EXIFTOOL_MOON, "-j", "-n", *(f"-EXIF:{k}" for k in exif), str(f)],
                                                 capture_output=True, text=True, check=True).stdout)[0]
            same = all(k in now_exif and (abs(now_exif[k] - v) <= 1e-4 * abs(v) if isinstance(v, (int, float)) else str(now_exif[k]) == v)
                       for k, v in exif.items())
            if not same or _xmp(f, "capture") != want:
                subprocess.run([*EXIFTOOL_MOON, "-q", "-q", "-n", "-overwrite_original", "-XMP-capture:all=",
                                *(f"-XMP-capture:{k}={v}" for k, v in want.items()),
                                *(f"-EXIF:{k}={v}" for k, v in exif.items()), str(f)], check=True)
                done.append(str(rel))
    return done


def _xmp(f: Path, group: str) -> dict[str, str]:
    """What a JPEG holds in one of our XMP groups, as text."""
    out = subprocess.run([*EXIFTOOL_MOON, "-X", f"-XMP-{group}:all", str(f)], capture_output=True, text=True, check=True).stdout
    return {k: html.unescape(v) for k, v in re.findall(rf"<XMP-{group}:(\w+)>([^<]*)<", out)}


# Copied when the record has them. Not "source": in words, it tells how far the picture was from zenith up.
GEO_OPTIONAL = ("format", "width", "height", "sub_solar_lat", "sub_solar_lon", "utc", "method", "note", "placed")
# Decimals of the values that depend on the place: what a kilometre changes, so finer digits would mean nothing.
PLACE_DECIMALS = {"sub_earth_lat": 4, "sub_earth_lon": 4, "distance_radii": 3, "zenith_up_north_deg": 2}


def _geo(raw: str | None, place=None) -> dict | None:
    """Where the Moon sits in the image, for the coordinate grid: disc centre and radius (pixels of the
    original), lunar north's angle from image-up (counterclockwise), the libration (sub-Earth point),
    and how far away we were in Moon radii (distance_radii, for the perspective). What depends on the
    observing place is calculated afresh for `place()` (places.published_place), never copied from the private
    record; without a place or a time there are no coordinates."""
    sel = (json.loads(raw) if raw else {}).get("selenographic") or {}
    if not all(sel.get(k) is not None for k in (*GEO_FIELDS[:6], "utc")) or place is None:
        return None
    here = place()
    seen = facing(sel["utc"], *here)
    return ({k: sel.get(k) for k in GEO_FIELDS} | {k: sel[k] for k in GEO_OPTIONAL
                                                   if sel.get(k) is not None}
            | {k: round(seen[k], n) for k, n in PLACE_DECIMALS.items()}
            | {"observer_lat": here[0], "observer_lon": here[1]})


# ---- the coordinates inside the published JPEGs, as XMP (docs/moon-coordinates.md) -----------------------
XMP_FIELDS = ("format", "width", "height", "cx", "cy", "r", "north_deg", "mirrored", "sub_earth_lat", "sub_earth_lon",
              "distance_radii", "sub_solar_lat", "sub_solar_lon", "utc", "method", "note", "zenith_up_north_deg",
              "observer_lat", "observer_lon")
EXIFTOOL_MOON = ["exiftool", "-config", str(Path(__file__).parent / "exiftool-moon.config")]


def xmp_record(geo: dict, width: int, height: int) -> dict[str, str]:
    """A published record for a copy of the picture at this size, as XMP text."""
    k = width / geo["width"]
    if abs(height - geo["height"] * k) > 1.5:
        raise ValueError(f"{width}x{height} isn't the picture's shape ({geo['width']}x{geo['height']})")
    rec = {**geo, "width": width, "height": height, **{f: round(geo[f] * k, 2) for f in ("cx", "cy", "r")}}
    return {f: str(rec[f]) for f in XMP_FIELDS if rec.get(f) is not None}


def ensure_coordinates(journal: dict, site_dir: Path = SITE) -> list[str]:
    """Put each published record in its picture's public JPEGs. Only complete records (docs/moon-coordinates.md),
    and only where the JPEG holds something else. Pixels aren't touched."""
    done = []
    for a in (a for s in journal["sessions"] for a in s["assets"]):
        geo = a.get("geo") or {}
        if not a.get("image") or not all(geo.get(k) is not None for k in ("format", "width", "height", "method")):
            continue
        for rel in (a["image"], full_path(a["image"])):
            f = site_dir / rel
            if not f.exists():
                continue
            now_has = json.loads(subprocess.run([*EXIFTOOL_MOON, "-j", "-n", "-ImageWidth", "-ImageHeight", "-XMP-moon:all", str(f)],
                                                capture_output=True, text=True, check=True).stdout)[0]
            want = xmp_record(geo, now_has["ImageWidth"], now_has["ImageHeight"])
            if _xmp(f, "moon") != want:
                subprocess.run([*EXIFTOOL_MOON, "-q", "-overwrite_original", "-XMP-moon:all=",
                                *(f"-XMP-moon:{k}={v}" for k, v in want.items()), str(f)], check=True)
                done.append(str(rel))
    return done


# ---- session reports (Moon Mosaic report.pdf), published beside the image -----------------------------
PDF_BLOCK = [r"\(\s*-?\d{1,3}\.\d{2,}\s*,\s*-?\d{1,3}\.\d{2,}\s*\)", r"(?i)\b(lat|latitude|lon|longitude)\b\s*[:=]?\s*-?\d{1,3}\.\d{2,}",
             r"/Users/", r"/Volumes/", r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}"]


def report_path(public_path: str) -> Path:
    return Path(public_path).parent / "reports" / (Path(public_path).stem + ".pdf")


def report_info(public_path: str | None, site_dir: Path = SITE) -> dict:
    if not public_path or not (site_dir / report_path(public_path)).exists():
        return {}
    return {"report": str(report_path(public_path))}


def pdf_problems(pdf: Path) -> list[str]:
    """Private data in a PDF's text or metadata (coordinates, local paths, email addresses)."""
    if not shutil.which("pdftotext"):
        raise SystemExit("Needs pdftotext (brew install poppler) to check PDFs before publishing.")
    text = subprocess.run(["pdftotext", "-q", str(pdf), "-"], capture_output=True, text=True).stdout
    meta = subprocess.run(["exiftool", "-q", "-q", "-a", "-s", "-PDF:all", "-XMP:all", str(pdf)], capture_output=True, text=True).stdout
    return [f"{where}: {m.group(0)[:60]}" for where, t in (("text", text), ("metadata", meta))
            for pat in PDF_BLOCK for m in re.finditer(pat, t)]


def ensure_reports(con: sqlite3.Connection, site_dir: Path = SITE) -> list[str]:
    """Publish (or update) the session report beside each public Moon Mosaic image, after checking it."""
    done = []
    for a in con.execute("SELECT public_path, original_path FROM assets WHERE kind='mosaic' AND public_path IS NOT NULL"):
        src = Path(a["original_path"]).parent / "report.pdf"
        dest = site_dir / report_path(a["public_path"])
        if not src.exists() or (dest.exists() and _same_source(dest, src)):
            continue
        bad = pdf_problems(src)
        if bad:
            print(f"NOT publishing {src}: {'; '.join(bad[:3])}")
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dest)
        year = dt.date.today().year
        subprocess.run(["exiftool", "-q", "-q", "-overwrite_original", f"-PDF:Author={CREATOR}",
                        f"-PDF:Subject=© {year} {CREATOR}. Licensed under {LICENSE_NAME}: {LICENSE_URL}",
                        f"-XMP-dc:Creator={CREATOR}", f"-XMP-dc:Rights=© {year} {CREATOR}. Licensed under {LICENSE_NAME}",
                        f"-XMP-cc:License={LICENSE_URL}", f"-XMP-dc:Source=report.pdf sha256 {_sha(src)}", str(dest)],
                       check=True)
        done.append(str(dest))
    return done


def _sha(p: Path) -> str:
    import hashlib
    return hashlib.sha256(p.read_bytes()).hexdigest()


def _same_source(dest: Path, src: Path) -> bool:
    """The published report was made from this source (its hash is recorded in XMP dc:Source)."""
    got = subprocess.run(["exiftool", "-q", "-q", "-s3", "-XMP-dc:Source", str(dest)], capture_output=True, text=True).stdout
    return got.strip().endswith(_sha(src))


def full_path(public_path: str) -> Path:
    """Where the full-resolution copy of a public image lives (relative to site/)."""
    return Path(public_path).parent / "full" / Path(public_path).name


def full_info(public_path: str | None, site_dir: Path = SITE) -> dict:
    """The download link: the full-resolution copy when there is one, else the public image itself
    (already full size when the original is no bigger than MAX_EDGE)."""
    if not public_path:
        return {}
    f = full_path(public_path)
    p = f if (site_dir / f).exists() else Path(public_path)
    if not (site_dir / p).exists():
        return {}
    return {"full": str(p), "full_bytes": (site_dir / p).stat().st_size}


def ensure_full(con: sqlite3.Connection, approx: tuple[int, int] | None, site_dir: Path = SITE) -> list[str]:
    """Make missing full-resolution copies for public images whose original is larger than MAX_EDGE, to
    measure from or use as wallpaper."""
    made = []
    for a in con.execute("SELECT public_path, original_path, width, height FROM assets"
                         " WHERE public_approved_utc IS NOT NULL AND public_path IS NOT NULL"):
        if max(a["width"] or 0, a["height"] or 0) <= MAX_EDGE or not a["original_path"]:
            continue
        src, dest = Path(a["original_path"]), site_dir / full_path(a["public_path"])
        if src.exists() and not dest.exists():
            make_full_image(src, dest, approx)
            made.append(str(dest))
    return made


def ensure_thumbs(con: sqlite3.Connection, site_dir: Path = SITE) -> list[str]:
    """Make missing thumbnails for approved images, from the already-sanitized public copy."""
    made = []
    for (pp,) in con.execute("SELECT public_path FROM assets WHERE public_approved_utc IS NOT NULL AND public_path IS NOT NULL"):
        src, t = site_dir / pp, site_dir / Path(pp).parent / "thumbs" / Path(pp).name
        if src.exists() and not t.exists():
            t.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", str(THUMB_EDGE), str(src),
                            "--out", str(t)], check=True, capture_output=True)
            subprocess.run(["exiftool", "-q", "-overwrite_original", "-all=", "--ICC_Profile:all",
                            *rights_args(_year(src)), str(t)], check=True)
            made.append(str(t))
    return made


def _year(src: Path) -> str:
    y = subprocess.run(["exiftool", "-s3", "-d", "%Y", "-DateTimeOriginal", str(src)], capture_output=True, text=True).stdout.strip()
    return y if y.isdigit() else str(dt.date.today().year)


# What a full-resolution copy keeps of its original's details; everything else is dropped.
KEEP_EXIF = ["Make", "Model", "DateTimeOriginal", "ExposureTime", "FNumber", "ISO", "FocalLength"]


def make_full_image(src: Path, dest: Path, approx: tuple[int, int] | None = None) -> None:
    """The full-resolution public copy. A JPEG keeps its exact picture data: it isn't compressed again, only
    its embedded details are replaced (all removed but the colour profile and KEEP_EXIF; then the rounded
    position, credit and licence). Anything else is made into a JPEG."""
    with src.open("rb") as f:
        is_jpeg = f.read(3) == b"\xff\xd8\xff"
    if not is_jpeg:
        make_public_image(src, dest, approx, max_edge=None, quality=92)
        return
    if not shutil.which("exiftool"):
        raise SystemExit("Needs exiftool to make public images.")
    _check_upright(src)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.stem}.tmp.jpg")           # nothing unsanitized is ever at the public path
    try:
        shutil.copyfile(src, tmp)
        subprocess.run(["exiftool", "-q", "-q", "-overwrite_original", "-all=", "-trailer:all=", "--ICC_Profile:all",
                        "-tagsFromFile", "@", *(f"-EXIF:{t}" for t in KEEP_EXIF),
                        *gps_args(approx), *rights_args(_year(src)), str(tmp)], check=True)
        tmp.replace(dest)
    finally:
        tmp.unlink(missing_ok=True)


def _check_upright(src: Path) -> None:
    o = subprocess.run(["exiftool", "-n", "-s3", "-Orientation", str(src)], capture_output=True, text=True).stdout.strip()
    if o not in ("", "1"):
        raise SystemExit(f"{src}: EXIF orientation {o}; rotate it first so markers stay correct.")


def make_public_image(src: Path, dest: Path, approx: tuple[int, int] | None = None,
                      max_edge: int | None = MAX_EDGE, quality: int = 90) -> None:
    """A capped-size JPEG with maker notes and identifiers removed (macOS sips + exiftool).

    Any original location is removed; when `approx` is given, a whole-degree position is
    written back so viewers can tell roughly where (and so how oriented) the Moon was seen.
    """
    if not (shutil.which("sips") and shutil.which("exiftool")):
        raise SystemExit("Needs sips (macOS) and exiftool to make public images.")
    _check_upright(src)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dims = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(src)], capture_output=True, text=True).stdout
    longest = max((int(l.split()[-1]) for l in dims.splitlines() if l.strip().startswith("pixel")), default=0)
    resize = ["-Z", str(max_edge)] if max_edge and longest > max_edge else []  # shrink only; never upscale
    subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", str(quality), *resize, str(src),
                    "--out", str(dest)], check=True, capture_output=True)
    subprocess.run(["exiftool", "-q", "-overwrite_original", "-gps:all=", "-xmp:all=", "-iptc:all=", "-makernotes:all=",
                    "-SerialNumber=", "-LensSerialNumber=", "-ImageUniqueID=", "-OwnerName=", *gps_args(approx),
                    *rights_args(_year(src)),
                    str(dest)], check=True)
