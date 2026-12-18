"""Public export: versioned JSON for the static site, built from an explicit allowlist.

Only approved sessions and approved images appear in the journal. Private fields
(original paths, provenance, private site labels) are never read into the output.
"""
from __future__ import annotations

import datetime as dt
import json
import shutil
import sqlite3
import subprocess
import tempfile
from pathlib import Path

from . import estimate as est
from . import lunation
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
        "features": [{"name": f["name"], "approximate": bool(f.get("approximate")),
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
                 site_dir: Path = SITE) -> dict:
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
            "processing": _public_processing(a["processing"]), "geo": _geo(a["processing"]),
            **report_info(a["public_path"], site_dir), **maps_info(a["public_path"], site_dir),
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
          edits_doc: dict | None = None) -> dict[str, dict]:
    files = {"catalog.json": catalog_json(cat), "journal.json": journal_json(cat, con, approx)}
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
        p = {k: v for k, v in p.items() if k not in ("selenographic", "companions")}   # geo and maps are published separately
    return p or None


def _geo(raw: str | None) -> dict | None:
    """Where the Moon sits in the image, for the coordinate grid: disc centre and radius (pixels of the
    original), lunar north's angle from image-up (counterclockwise), and the libration (sub-Earth point)."""
    sel = (json.loads(raw) if raw else {}).get("selenographic") or {}
    if not all(sel.get(k) is not None for k in GEO_FIELDS[:6]):
        return None
    return {k: sel.get(k) for k in GEO_FIELDS} | {k: sel[k] for k in ("sub_solar_lat", "sub_solar_lon", "utc", "source", "note")
                                                  if sel.get(k) is not None}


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
    import re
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


MAP_LAYERS = ("render", "elevation")


def map_path(public_path: str, layer: str) -> Path:
    """Where a published companion map (maptool's render or elevation view of the photo) lives (relative to site/)."""
    if layer == "info":
        return Path(public_path).parent / "maps" / (Path(public_path).stem + ".json")
    return Path(public_path).parent / layer / Path(public_path).name


def map_sources(asset) -> dict | None:
    """The companion files for an asset ({"render", "elevation", "info"} -> absolute Path), or None.

    Mosaics list them in the run's processing/finish.json (names relative to the run folder); DWARF images
    get them from the composite's selenographic.json, stored as absolute paths in processing["companions"].
    The key's absence means there are none (or the old ones are stale)."""
    comp, base = None, None
    if asset["kind"] == "mosaic" and asset["original_path"]:
        run = Path(asset["original_path"]).parent
        f = run / "processing" / "finish.json"
        if f.exists():
            comp, base = json.loads(f.read_text()).get("companions"), run
    else:
        comp = (json.loads(asset["processing"] or "{}")).get("companions")
    if not comp:
        return None
    out = {k: (base / v if base else Path(v)) for k, v in comp.items() if k in (*MAP_LAYERS, "info")}
    return out if all(k in out and out[k].exists() for k in (*MAP_LAYERS, "info")) else None


def ensure_maps(con: sqlite3.Connection, site_dir: Path = SITE) -> list[str]:
    """Publish (or update, or remove) the render and elevation companions of each public Moon image, at the
    public image's size, plus a small JSON with the elevation legend and the data credit."""
    done = []
    for a in con.execute("SELECT kind, public_path, original_path, processing FROM assets"
                         " WHERE public_approved_utc IS NOT NULL AND public_path IS NOT NULL AND kind IN ('mosaic', 'stack')"):
        src = map_sources(a)
        dests = {k: site_dir / map_path(a["public_path"], k) for k in (*MAP_LAYERS, "info")}
        if not src:
            for d in dests.values():
                if d.exists():
                    d.unlink()
                    done.append(f"removed {d}")
            continue
        info = json.loads(src["info"].read_text())
        public_info = {"elevation_stops_m": info.get("elevation_stops_m"), "credit": info.get("credit")}
        if not dests["info"].exists() or json.loads(dests["info"].read_text()) != public_info:
            dests["info"].parent.mkdir(parents=True, exist_ok=True)
            dests["info"].write_text(json.dumps(public_info) + "\n")
            done.append(str(dests["info"]))
        for layer in MAP_LAYERS:
            d, sha = dests[layer], _sha(src[layer])
            got = subprocess.run(["exiftool", "-q", "-q", "-s3", "-XMP-dc:Source", str(d)], capture_output=True,
                                 text=True).stdout.strip() if d.exists() else ""
            if got.endswith(sha):
                continue
            make_public_image(src[layer], d, None, quality=85)
            subprocess.run(["exiftool", "-q", "-overwrite_original", f"-XMP-dc:Source={layer} sha256 {sha}",
                            f"-XMP-dc:Description=maptool {layer} view matching the photo. {info.get('credit') or ''}".strip(),
                            str(d)], check=True)
            done.append(str(d))
    # Maps left behind by a withdrawn or replaced image.
    keep = {str(site_dir / map_path(pp, k)) for (pp,) in con.execute(
        "SELECT public_path FROM assets WHERE public_approved_utc IS NOT NULL AND public_path IS NOT NULL")
        for k in (*MAP_LAYERS, "info")}
    for sub in (*MAP_LAYERS, "maps"):
        for f in (site_dir / "images" / "journal" / sub).glob("*"):
            if f.is_file() and str(f) not in keep:
                f.unlink()
                done.append(f"removed {f}")
    return done


def maps_info(public_path: str | None, site_dir: Path = SITE) -> dict:
    if not public_path or not all((site_dir / map_path(public_path, k)).exists() for k in (*MAP_LAYERS, "info")):
        return {}
    info = json.loads((site_dir / map_path(public_path, "info")).read_text())
    return {"maps": {**{k: str(map_path(public_path, k)) for k in MAP_LAYERS}, "stops": info["elevation_stops_m"]}}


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
    """Make missing full-resolution copies (same sanitizing as the public image, no resize) for public
    images whose original is larger than MAX_EDGE, for people who want them as wallpaper."""
    made = []
    for a in con.execute("SELECT public_path, original_path, width, height FROM assets"
                         " WHERE public_approved_utc IS NOT NULL AND public_path IS NOT NULL"):
        if max(a["width"] or 0, a["height"] or 0) <= MAX_EDGE or not a["original_path"]:
            continue
        src, dest = Path(a["original_path"]), site_dir / full_path(a["public_path"])
        if src.exists() and not dest.exists():
            make_public_image(src, dest, approx, max_edge=None, quality=92)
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


def make_public_image(src: Path, dest: Path, approx: tuple[int, int] | None = None,
                      max_edge: int | None = MAX_EDGE, quality: int = 90) -> None:
    """A capped-size JPEG with maker notes and identifiers removed (macOS sips + exiftool).

    Any original location is removed; when `approx` is given, a whole-degree position is
    written back so viewers can tell roughly where (and so how oriented) the Moon was seen.
    """
    if not (shutil.which("sips") and shutil.which("exiftool")):
        raise SystemExit("Needs sips (macOS) and exiftool to make public images.")
    o = subprocess.run(["exiftool", "-n", "-s3", "-Orientation", str(src)], capture_output=True, text=True).stdout.strip()
    if o not in ("", "1"):
        raise SystemExit(f"{src}: EXIF orientation {o}; rotate it first so markers stay correct.")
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
