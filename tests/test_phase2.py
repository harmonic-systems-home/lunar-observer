"""Phase 2: capture adapters, markers, observations and evidence review (synthetic data only)."""
import json

import pytest

from lunar_observer import evidence, export, importers
from lunar_observer.evidence import EvidenceError

# ---- Moon Mosaic per-tile stacking -----------------------------------------------------------


def test_mosaic_tiles_reads_last_plan_and_pss_share(tmp_path):
    cap = tmp_path / "captures"
    cap.mkdir()
    lines = [{"type": "plan"}, {"type": "tile", "id": 9, "state": "done", "captured": 50, "frames": 50},
             {"type": "plan"},  # a new plan supersedes earlier tiles
             {"type": "tile", "id": 2, "state": "done", "captured": 175, "frames": 70, "exposureUs": 1500, "gain": 195},
             {"type": "tile", "id": 3, "state": "failed", "captured": 175, "frames": 70},
             {"type": "tile", "id": 4, "state": "done", "captured": 200, "frames": 200}]
    (cap / "session.ndjson").write_text("\n".join(json.dumps(x) for x in lines))
    t = importers.mosaic_tiles(tmp_path)
    assert [x["id"] for x in t] == [2, 4]
    assert t[0]["pss_percent"] == 62 and t[0]["frames_stacked_setting"] == 43   # best quarter of 175 recorded
    assert t[1]["pss_percent"] == 25 and t[1]["frames_stacked_setting"] == 50


# ---- ASIStudio ------------------------------------------------------------------------------
SETTINGS = """[ZWO ASI482MC]
Exposure = 22ms
Gain = 299
Capture Area Size = 1920 * 1080
Flip = None
Colour Format = RAW8
StartCapture = 2030-01-01T19:53:23.893Z
TimeZone = -8
FrameCount = 1500
"""


def test_asi_settings_and_time_quirk(tmp_path):
    f = tmp_path / "x.txt"
    f.write_text(SETTINGS)
    s = importers.asi_settings(f)
    assert s["Camera"] == "ZWO ASI482MC" and s["FrameCount"] == "1500"
    assert importers._seconds("22ms") == pytest.approx(0.022) and importers._seconds("1s") == 1
    utc, how = importers.asi_capture_utc(s, "2030-01-02-0353_3")
    assert utc == "2030-01-02T03:53:23Z" and "TimeZone" in how
    utc, how = importers.asi_capture_utc({**s, "TimeZone": "+3"}, "2030-01-02-0353_3")  # disagrees: use the name
    assert utc == "2030-01-02T03:53:00Z" and "file name" in how


def test_asistudio_import(con, tmp_path, monkeypatch):
    monkeypatch.setattr(importers, "exif", lambda p: {"ImageWidth": 1920, "ImageHeight": 1080})
    (tmp_path / "2030-01-02-0353_3-CapObj.SER.txt").write_text(SETTINGS)
    out = tmp_path / "ASIVideoStack_Output"
    out.mkdir()
    img = out / "2030-01-02-0353_3-CapObj_Surface_25_Sharp20.jpg"
    img.write_bytes(b"jpeg")
    sid = importers.import_asistudio(con, img, telescope="EdgeHD")
    a = con.execute("SELECT * FROM assets WHERE session_id=?", (sid,)).fetchone()
    p = json.loads(a["processing"])
    assert (a["camera"], a["frames_captured"], a["telescope"]) == ("ZWO ASI482MC", 1500, "EdgeHD")
    assert p["stack_percent"] == 25 and p["frames_stacked_setting"] == 375 and a["frames_stacked"] is None
    with pytest.raises(importers.Skip):
        importers.import_asistudio(con, img)
    with pytest.raises(ValueError):
        importers.import_asistudio(con, out / "2030-01-02-0353_3-CapObj_Surface_25.fit")


# ---- markers, observations, evidence ----------------------------------------------------------
@pytest.fixture
def asset(con):
    with con:
        con.execute("INSERT INTO assets (id, sha256, session_id, kind, original_path, provenance, capture_utc)"
                    " VALUES (1,'h',1,'stack','/x.png','{}','2030-01-01T03:00:00Z')")
    return 1


def test_markers_validate(con, cat, asset):
    with pytest.raises(EvidenceError):
        evidence.annotate(con, cat, asset, 1.2, 0.5, "Copernicus")
    with pytest.raises(EvidenceError):
        evidence.annotate(con, cat, asset, 0.5, 0.5, "Not A Crater")
    assert evidence.annotate(con, cat, asset, 0.25, 0.75, "Copernicus")


def test_observation_from_markers_is_explicit_and_idempotent(con, cat, asset):
    assert evidence.image_observation(con, asset) is None   # markers alone create nothing
    evidence.annotate(con, cat, asset, 0.2, 0.2, "Mons Rümker")
    oid = evidence.observation_from_annotations(con, asset)
    evidence.annotate(con, cat, asset, 0.3, 0.3, "Copernicus")
    assert evidence.observation_from_annotations(con, asset) == oid
    feats = {r[0] for r in con.execute("SELECT feature FROM observation_features WHERE observation_id=?", (oid,))}
    assert feats == {"Mons Rümker", "Copernicus"}
    assert con.execute("SELECT count(*) FROM evidence").fetchone()[0] == 0   # still no evidence


def test_candidates_only_where_imaging_counts(cat):
    c = evidence.candidates(cat, {"Copernicus"}, "imaging")
    paths = [x["path"] for x in c]
    assert paths and not {"lunar2.visual", "evo.visual", "lunar.binocular"} & set(paths)
    assert paths.index("lunar.visual") > max(i for i, p in enumerate(paths) if p.endswith(".imaging"))


def test_review_needs_what_the_requirement_asks_for(con, cat, asset):
    evidence.annotate(con, cat, asset, 0.2, 0.2, "Mons Rümker")
    oid = evidence.observation_from_annotations(con, asset)
    eid = evidence.link(con, cat, "lunar2.041", "lunar2.imaging", oid, asset)    # asks for a written description
    with pytest.raises(EvidenceError, match="description"):
        evidence.review(con, cat, eid, "verified")
    with pytest.raises(EvidenceError):
        evidence.review(con, cat, eid, "insufficient")                         # needs a reason
    evidence.update_observation(con, oid, description="Low hills west of Oceanus Procellarum.")
    evidence.review(con, cat, eid, "verified")
    with pytest.raises(EvidenceError):
        evidence.link(con, cat, "lunar2.041", "lunar2.imaging", oid, asset)    # no duplicate links
    with pytest.raises(EvidenceError):
        evidence.link(con, cat, "lunar2.041", "lunar2.visual", oid, asset)     # imaging can't count there
    evidence.review(con, cat, eid, "submitted")
    with pytest.raises(EvidenceError):
        evidence.unlink(con, eid)


def test_public_markers_confirmed_only(con, cat, asset):
    a = evidence.annotate(con, cat, asset, 0.5, 0.25, "Copernicus")
    evidence.annotate(con, cat, asset, 0.1, 0.1, None, label="unconfirmed hill")
    assert export.public_annotations(con, asset) == []
    evidence.set_annotation_verified(con, a, True)
    assert export.public_annotations(con, asset) == [{"x": 0.5, "y": 0.25, "label": "Copernicus"}]
    svg = export.annotated_svg("../m.jpg", 2000, 1000, [{"x": 0.5, "y": 0.25, "label": "A & <B>"}])
    assert 'cx="1000.0" cy="250.0"' in svg and "A &amp; &lt;B&gt;" in svg and 'href="../m.jpg"' in svg


def test_public_copy_refuses_exif_rotation(tmp_path, monkeypatch):
    """Markers are fractions of the stored pixels; a rotated-by-EXIF original would misplace them."""
    import subprocess as sp
    monkeypatch.setattr(export.shutil, "which", lambda n: "/usr/bin/" + n)
    monkeypatch.setattr(export.subprocess, "run", lambda *a, **k: sp.CompletedProcess(a, 0, stdout="6\n"))
    with pytest.raises(SystemExit, match="orientation"):
        export.make_public_image(tmp_path / "x.jpg", tmp_path / "out.jpg")


def test_typed_catalogue_name_becomes_the_feature(con, cat, asset):
    a = evidence.annotate(con, cat, asset, 0.5, 0.5, None, label="mare  crisium")
    r = con.execute("SELECT feature, label FROM annotations WHERE id=?", (a,)).fetchone()
    assert (r["feature"], r["label"]) == ("Mare Crisium", None)
    b = evidence.annotate(con, cat, asset, 0.4, 0.4, None, label="bright ray")
    assert con.execute("SELECT feature FROM annotations WHERE id=?", (b,)).fetchone()[0] is None
