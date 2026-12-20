"""Phase 2: capture adapters, markers, observations and evidence review (synthetic data only)."""
import json

import pytest

from lunar_observer import export, importers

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
    r = importers.mosaic_tiles(tmp_path, pss=False)                             # the Rust stacker's share isn't rounded
    assert r[0]["stack_percent"] == 62.5 and r[0]["frames_stacked_setting"] == 44 and "pss_percent" not in r[0]


def test_mosaic_processing_names_the_tools_that_were_used():
    tiles = [{"frames_recorded": 175, "frames_stacked_setting": 43}]
    old = importers._mosaic_processing({"stacker": "Planetary System Stacker"}, tiles)
    assert old["stitch"] == "Hugin" and old["stack_rule"].startswith("PSS")
    new = importers._mosaic_processing({"stacker": "the Rust stacker", "stitcher": "the Rust stitcher"}, tiles)
    assert new["stitch"] == "the Rust stitcher" and "PSS" not in new["stack_rule"]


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


def test_public_copy_refuses_exif_rotation(tmp_path, monkeypatch):
    """Markers are fractions of the stored pixels; a rotated-by-EXIF original would misplace them."""
    import subprocess as sp
    monkeypatch.setattr(export.shutil, "which", lambda n: "/usr/bin/" + n)
    monkeypatch.setattr(export.subprocess, "run", lambda *a, **k: sp.CompletedProcess(a, 0, stdout="6\n"))
    with pytest.raises(SystemExit, match="orientation"):
        export.make_public_image(tmp_path / "x.jpg", tmp_path / "out.jpg")
