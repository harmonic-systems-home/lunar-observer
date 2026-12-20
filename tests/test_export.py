import json
from lunar_observer import export


def test_private_fields_never_exported(cat, con):
    with con:
        con.execute("INSERT INTO assets (sha256, session_id, kind, original_path, provenance) VALUES"
                    " ('abc',1,'stack','/Users/someone/private/path.jpg','{\"secret\": 1}')")
        con.execute("UPDATE sessions SET public_approved_utc='2030-01-02T00:00:00Z'")
    text = json.dumps(export.build(cat, con))
    for bad in ("/Users/", "original_path", "provenance", "Synthetic home", "secret"):
        assert bad not in text


def test_unapproved_sessions_hidden(cat, con):
    files = export.build(cat, con)
    assert files["journal.json"]["sessions"] == []


def test_dry_run_writes_nothing(cat, con, tmp_path):
    changed = export.write(export.build(cat, con), dest=tmp_path / "data", dry_run=True)
    assert changed and not (tmp_path / "data").exists()


def test_location_only_whole_degrees(cat, con):
    assert export.approx_label((38, -122)) == "38°N 122°W"
    assert export.approx_label(None) is None
    args = export.gps_args((38, -122))
    assert "-GPSLatitude=38" in args and "-GPSLongitude=122" in args and "-GPSLongitudeRef=W" in args
    assert not any("Altitude" in a for a in args)
    with con:
        con.execute("UPDATE sessions SET public_approved_utc='2030-01-02T00:00:00Z'")
    files = export.build(cat, con, (38, -122))
    assert files["journal.json"]["sessions"][0]["approx_location"] == "38°N 122°W"
    assert files["meta.json"]["approx_location"] == "38°N 122°W"


def test_config_rounds_site(tmp_path):
    from lunar_observer.config import Config
    site = tmp_path / "site.toml"
    site.write_text("latitude = 37.6\nlongitude = -121.6\n")  # synthetic  privacy-check: allow
    assert Config(data_dir=tmp_path, site_file=site).approx_location() == (38, -122)
    assert Config(data_dir=tmp_path).approx_location() is None


def test_rights_metadata():
    args = export.rights_args(2026)
    assert "-EXIF:Artist=Rick Wilson" in args
    assert any(a.startswith("-XMP-cc:License=https://creativecommons.org/licenses/by/4.0/") for a in args)
    assert any("© 2026 Rick Wilson" in a for a in args)


def test_geo_published_only_when_complete():
    import json
    from lunar_observer import export
    full = {"cx": 10, "cy": 12, "r": 8, "north_deg": -3.5, "sub_earth_lat": -5.9, "sub_earth_lon": 2.1, "mirrored": False,
            "utc": "2030-01-01T03:00:00Z", "source": "private details"}
    raw = json.dumps({"stacker": "PSS", "selenographic": full})
    place = lambda: (10.0, 20.0)
    geo = export._geo(raw, place)
    assert geo["north_deg"] == -3.5 and "source" not in geo
    assert geo["sub_earth_lat"] != -5.9                      # calculated for the place, not copied
    assert export._geo(raw) is None                          # no place, no coordinates
    assert "selenographic" not in export._public_processing(raw)
    assert export._geo(json.dumps({"selenographic": {**full, "r": None}}), place) is None
    assert export._geo(None, place) is None
