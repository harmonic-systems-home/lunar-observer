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
from .catalog import Catalog
from .config import SITE
from .db import now
from .importers import HOME_TZ
from .progress import path_progress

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


def progress_json(cat: Catalog, con: sqlite3.Connection) -> dict:
    out = {"schema": SCHEMA_VERSION, "paths": {}}
    for pid in cat.paths:
        p = path_progress(cat, con, pid)
        out["paths"][pid] = {k: p[k] for k in ("need", "credits", "substitute_credits", "total", "complete", "states",
                                               "prerequisites", "requirements")}
    # Evidence is listed publicly only when its session has been approved for the journal.
    out["evidence"] = [dict(r) for r in con.execute(
        "SELECT e.requirement_id, e.path_id, e.state, e.observation_id, o.session_id, a.public_path AS image"
        " FROM evidence e JOIN observations o ON o.id = e.observation_id JOIN sessions s ON s.id = o.session_id"
        " LEFT JOIN assets a ON a.id = e.asset_id AND a.public_approved_utc IS NOT NULL"
        " WHERE s.public_approved_utc IS NOT NULL ORDER BY e.requirement_id")]
    certs = {r["path_id"]: dict(r) for r in con.execute(
        "SELECT path_id, state, submitted_utc, awarded_utc, certificate_no FROM certifications")}
    out["certifications"] = certs
    return out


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
            " WHERE s.public_approved_utc IS NOT NULL ORDER BY s.start_utc DESC"):
        details = json.loads(s["details"]) if s["details"] else {}
        assets = [{
            "image": a["public_path"], "thumb": thumb_rel(a["public_path"], site_dir), "kind": a["kind"], "capture_local": _local(a["capture_utc"]),
            "camera": a["camera"], "telescope": a["telescope"], "exposure_s": a["exposure_s"], "gain": a["gain"],
            "iso": a["iso"], "frames_captured": a["frames_captured"], "frames_stacked": a["frames_stacked"],
            "width": a["width"], "height": a["height"],
            "annotations": public_annotations(con, a["id"]),
            "annotated": annotated_rel(a["public_path"], site_dir),
            "processing": json.loads(a["processing"]) if a["processing"] else None,
        } for a in con.execute("SELECT * FROM assets WHERE session_id=? AND public_approved_utc IS NOT NULL"
                               " ORDER BY capture_utc", (s["id"],))]
        obs = [{
            "id": o["id"], "modality": o["modality"], "method": o["method"], "time_local": _local(o["time_utc"]),
            "features": [r[0] for r in con.execute("SELECT feature FROM observation_features WHERE observation_id=?", (o["id"],))],
            "description": o["description"], "epoch_estimate": o["epoch_estimate"], "epoch_actual": o["epoch_actual"],
            "epoch_reasoning": o["epoch_reasoning"],
        } for o in con.execute("SELECT * FROM observations WHERE session_id=? ORDER BY time_utc", (s["id"],))]
        sessions.append({
            "id": s["id"], "start_local": _local(s["start_utc"]), "end_local": _local(s["end_utc"]),
            "site": s["public_label"], "approx_location": approx_label(approx),
            "instrument": _instrument(labels.get(s["instrument"], s["instrument"]), assets),
            "sky": s["sky"], "seeing": s["seeing"], "transparency": s["transparency"], "notes": s["notes"],
            "moon": details.get("moon_start"), "assets": assets, "observations": obs,
            "lunation": lunation.lunation(dt.datetime.fromisoformat(s["start_utc"].replace("Z", "+00:00")))})
    return {"schema": SCHEMA_VERSION, "sessions": sessions}


def build(cat: Catalog, con: sqlite3.Connection, approx: tuple[int, int] | None = None) -> dict[str, dict]:
    files = {"catalog.json": catalog_json(cat), "progress.json": progress_json(cat, con),
             "journal.json": journal_json(cat, con, approx)}
    files["meta.json"] = {"schema": SCHEMA_VERSION, "generated_utc": now(), "mode": "live",
                          "sessions_published": len(files["journal.json"]["sessions"]),
                          "observer": "Rick Wilson", "region": "Pleasanton, CA",
                          "approx_location": approx_label(approx),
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


def public_annotations(con: sqlite3.Connection, asset_id: int) -> list[dict]:
    """Confirmed markers only, as fractions of the image (valid for every scaled copy)."""
    return [{"x": r["x"], "y": r["y"], "label": r["feature"] or r["label"]} for r in con.execute(
        "SELECT x, y, feature, label FROM annotations WHERE asset_id=? AND verified=1 ORDER BY id", (asset_id,))]


def annotated_rel(public_path: str | None, site_dir: Path = SITE) -> str | None:
    if not public_path:
        return None
    t = Path(public_path).parent / "annotated" / (Path(public_path).stem + ".svg")
    return str(t) if (site_dir / t).exists() else None


def annotated_svg(image_href: str, width: int, height: int, marks: list[dict]) -> str:
    """A labelled derivative: the public JPEG by reference plus vector markers (original pixels untouched)."""
    from xml.sax.saxutils import escape, quoteattr
    r = max(width, height) / 160
    fs = max(width, height) / 70
    items = "".join(
        f'<g><circle cx="{m["x"] * width:.1f}" cy="{m["y"] * height:.1f}" r="{r:.1f}" fill="none" stroke="#ffcc33" '
        f'stroke-width="{r / 4:.1f}"/><text x="{m["x"] * width + r * 1.4:.1f}" y="{m["y"] * height - r * 0.6:.1f}" '
        f'font-size="{fs:.0f}" fill="#ffcc33" stroke="#000" stroke-width="{fs / 12:.1f}" paint-order="stroke">'
        f'{escape(m["label"])}</text></g>' for m in marks)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
            f'viewBox="0 0 {width} {height}" font-family="Helvetica, Arial, sans-serif">'
            f'<title>Labelled features: {escape(", ".join(m["label"] for m in marks))}</title>'
            f'<image href={quoteattr(image_href)} xlink:href={quoteattr(image_href)} width="{width}" height="{height}"/>'
            f'{items}<text x="{width - fs * 0.5:.0f}" y="{height - fs * 0.5:.0f}" font-size="{fs * 0.7:.0f}" fill="#bbb" '
            f'text-anchor="end">© {escape(CREATOR)} · {escape(LICENSE_NAME)}</text></svg>\n')


def ensure_annotated(con: sqlite3.Connection, site_dir: Path = SITE) -> list[str]:
    """Write (or remove) the labelled SVG next to each published image with confirmed markers."""
    changed = []
    for a in con.execute("SELECT id, public_path FROM assets WHERE public_approved_utc IS NOT NULL AND public_path IS NOT NULL"):
        pp = Path(a["public_path"])
        svg = site_dir / pp.parent / "annotated" / (pp.stem + ".svg")
        marks = public_annotations(con, a["id"])
        if not marks:
            if svg.exists():
                svg.unlink()
                changed.append(str(svg))
            continue
        src = site_dir / pp
        if not src.exists():
            continue
        dims = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(src)], capture_output=True, text=True).stdout
        w, h = (int(l.split()[-1]) for l in dims.splitlines() if l.strip().startswith("pixel"))
        text = annotated_svg(f"../{pp.name}", w, h, marks)
        if not svg.exists() or svg.read_text() != text:
            svg.parent.mkdir(parents=True, exist_ok=True)
            svg.write_text(text)
            changed.append(str(svg))
    return changed


def thumb_rel(public_path: str | None, site_dir: Path = SITE) -> str | None:
    """Thumbnail path (relative to site/) for a public image, if the thumbnail exists."""
    if not public_path:
        return None
    t = Path(public_path).parent / "thumbs" / Path(public_path).name
    return str(t) if (site_dir / t).exists() else public_path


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


def make_public_image(src: Path, dest: Path, approx: tuple[int, int] | None = None) -> None:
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
    resize = ["-Z", str(MAX_EDGE)] if longest > MAX_EDGE else []  # shrink only; never upscale
    subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "90", *resize, str(src),
                    "--out", str(dest)], check=True, capture_output=True)
    subprocess.run(["exiftool", "-q", "-overwrite_original", "-gps:all=", "-xmp:all=", "-iptc:all=", "-makernotes:all=",
                    "-SerialNumber=", "-LensSerialNumber=", "-ImageUniqueID=", "-OwnerName=", *gps_args(approx),
                    *rights_args(_year(src)),
                    str(dest)], check=True)
