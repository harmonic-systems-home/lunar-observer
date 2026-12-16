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
