import json
import pytest
from lunar_observer import importers


def _run(tmp_path):
    root = tmp_path / "Moon Mosaic"
    run = root / "2030-01-01_20-00"
    (run / "captures").mkdir(parents=True)
    (run / "Moon_2030-01-01_20-00.jpg").write_bytes(b"synthetic jpeg bytes")
    (root / "Run log.json").write_text(json.dumps({"runs": {"2030-01-01_20-00": {
        "kind": "capture", "started": "2030-01-01 20:00", "ended": "2030-01-01 20:05", "camera": "Test cam",
        "exposure_ms": 1.5, "gain": 100, "frames_per_tile": 70, "stitch": {"stacker": "PSS"}, "conditions": ""}}}))
    return run


def test_moon_mosaic_import_is_idempotent(con, tmp_path):
    run = _run(tmp_path)
    sid = importers.import_moon_mosaic(con, run)
    s = con.execute("SELECT * FROM sessions WHERE id=?", (sid,)).fetchone()
    assert s["start_utc"] == "2030-01-02T04:00:00Z"        # 20:00 PST
    assert s["notes"] is None                               # empty stays missing, not ""
    a = con.execute("SELECT * FROM assets WHERE session_id=?", (sid,)).fetchone()
    assert a["frames_stacked"] is None and a["exposure_s"] == 0.0015
    with pytest.raises(importers.Skip):
        importers.import_moon_mosaic(con, run)
    assert con.execute("SELECT count(*) FROM sessions").fetchone()[0] == 2  # fixture session + this one


def test_failed_import_changes_nothing(con, tmp_path):
    run = _run(tmp_path)
    (run.parent / "Run log.json").write_text(json.dumps({"runs": {}}))
    before = con.execute("SELECT count(*) FROM sessions").fetchone()[0]
    with pytest.raises(ValueError):
        importers.import_moon_mosaic(con, run)
    assert con.execute("SELECT count(*) FROM sessions").fetchone()[0] == before


def _dwarf_folder(tmp_path, name="DWARF_RAW_TELE_Moon_EXP_0.01_GAIN_10_2030-01-01-17-18-04-390", png=b"A"):
    import struct
    d = tmp_path / name
    d.mkdir()
    (d / "stacked-16_x.png").write_bytes(b"\x89PNG\r\n\x1a\n" + b"\0\0\0\rIHDR" + struct.pack(">II", 1920, 1080) + png)
    (d / "stacked.jpg").write_bytes(b"jpg")
    (d / "shotsInfo.json").write_text('{"exp": "1/100", "gain": 10, "shotsTaken": 400, "shotsStacked": 380}')
    return d


def test_dwarf_folder_import_and_replace(con, tmp_path, monkeypatch):
    from lunar_observer import importers
    monkeypatch.setattr(importers, "exif", lambda p: {"Make": "DWARFLAB", "DateTimeOriginal": "2030:01:01 17:32:32"})
    d = _dwarf_folder(tmp_path)
    sid, was_public = importers.import_dwarf_folder(con, d, "home-backyard")
    a = con.execute("SELECT * FROM assets WHERE session_id=?", (sid,)).fetchone()
    s = con.execute("SELECT * FROM sessions WHERE id=?", (sid,)).fetchone()
    assert (a["width"], a["height"], a["frames_captured"], a["frames_stacked"], a["exposure_s"]) == (1920, 1080, 400, 380, 0.01)
    assert s["start_utc"] == "2030-01-02T01:18:04Z" and s["end_utc"] == "2030-01-02T01:32:32Z" and was_public is None
    with pytest.raises(importers.Skip):
        importers.import_dwarf_folder(con, d)
    # A new PNG for the same stack replaces the asset and reports that it had been public.
    with con:
        con.execute("UPDATE assets SET public_approved_utc='x' WHERE id=?", (a["id"],))
    (d / "stacked-16_x.png").write_bytes((d / "stacked-16_x.png").read_bytes() + b"B")
    sid2, was_public = importers.import_dwarf_folder(con, d)
    assert sid2 == sid and was_public == a["id"]


def test_moon_mosaic_refresh_replaces_changed_jpeg_keeping_key(con, tmp_path, monkeypatch):
    run = _run(tmp_path)
    monkeypatch.setattr(importers, "exif", lambda p: {"ImageWidth": 3408, "ImageHeight": 3408})
    sid = importers.import_moon_mosaic(con, run)
    old = con.execute("SELECT * FROM assets WHERE session_id=?", (sid,)).fetchone()
    assert importers.import_moon_mosaic(con, run, refresh=True) == sid       # unchanged: nothing replaced
    assert con.execute("SELECT public_key FROM assets WHERE id=?", (old["id"],)).fetchone()[0] is None
    (run / "Moon_2030-01-01_20-00.jpg").write_bytes(b"re-finished jpeg")
    monkeypatch.setattr(importers, "exif", lambda p: {"ImageWidth": 3458, "ImageHeight": 3458})
    importers.import_moon_mosaic(con, run, refresh=True)
    new = con.execute("SELECT * FROM assets WHERE id=?", (old["id"],)).fetchone()
    assert new["sha256"] != old["sha256"] and new["public_key"] == old["sha256"][:16]
    assert (new["width"], new["height"]) == (3458, 3458)
    (run / "Moon_2030-01-01_20-00.jpg").write_bytes(b"finished again")
    importers.import_moon_mosaic(con, run, refresh=True)                     # the key stays the first one
    assert con.execute("SELECT public_key FROM assets WHERE id=?", (old["id"],)).fetchone()[0] == old["sha256"][:16]


def test_composite_import_updates_in_place(con, tmp_path):
    d = tmp_path / "Composite"
    d.mkdir()
    piece = {"id": "p", "role": "terminator", "kind": "dwarf", "camera": "DWARF 3", "night": "2030-01-01",
             "utc": "2030-01-02T03:00:00Z", "journal": None, "source": "private-name.png", "outline": [[[0, 0], [9, 0], [9, 9]]]}
    meta = {"lighting": "waxing", "made": "2030-01-03 07:00", "width": 10, "height": 10, "pieces": [piece]}
    (d / "Moon composite waxing.jpg").write_bytes(b"one")
    (d / "Moon composite waxing.json").write_text(json.dumps(meta))
    [(lighting, sid, state)] = importers.import_composite(con, d)            # waning is missing: skipped
    assert (lighting, state) == ("waxing", "new")
    a = con.execute("SELECT * FROM assets WHERE session_id=?", (sid,)).fetchone()
    assert a["kind"] == "composite" and "private-name" not in a["processing"]
    assert importers.import_composite(con, d) == [("waxing", sid, "unchanged")]
    (d / "Moon composite waxing.jpg").write_bytes(b"two")
    assert importers.import_composite(con, d) == [("waxing", sid, "replaced")]
    b = con.execute("SELECT * FROM assets WHERE id=?", (a["id"],)).fetchone()
    assert b["public_key"] == a["sha256"][:16] and b["sha256"] != a["sha256"]
