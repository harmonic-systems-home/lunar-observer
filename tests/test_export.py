import json

import pytest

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
    assert (geo["observer_lat"], geo["observer_lon"]) == (10.0, 20.0)
    assert export._geo(raw) is None                          # no place, no coordinates
    assert "selenographic" not in export._public_processing(raw)
    assert export._geo(json.dumps({"selenographic": {**full, "r": None}}), place) is None
    assert export._geo(None, place) is None


def test_xmp_record_is_scaled_to_the_copy():
    import pytest
    from lunar_observer import export
    geo = {"format": 1, "width": 4000, "height": 3000, "cx": 2000.0, "cy": 1000.0, "r": 1600.0, "north_deg": 1.5, "mirrored": False,
           "utc": "2030-01-01T03:00:00Z", "method": "craters", "placed": {"craters": 3}, "source": "x"}
    x = export.xmp_record(geo, 2000, 1500)
    assert (x["width"], x["cx"], x["r"], x["north_deg"], x["mirrored"]) == ("2000", "1000.0", "800.0", "1.5", "False")
    assert "placed" not in x and "source" not in x
    with pytest.raises(ValueError):
        export.xmp_record(geo, 2000, 1000)


def test_coordinates_go_into_the_public_jpeg_once(tmp_path):
    import shutil
    import subprocess
    import pytest
    from lunar_observer import export
    if not shutil.which("exiftool"):
        pytest.skip("needs exiftool")
    import base64
    (tmp_path / "images").mkdir()
    f = tmp_path / "images" / "a.jpg"
    f.write_bytes(base64.b64decode(JPEG_1PX))
    geo = {"format": 1, "width": 1, "height": 1, "cx": 0.5, "cy": 0.5, "r": 0.4, "north_deg": 1.5, "mirrored": False,
           "sub_earth_lat": 1.0, "sub_earth_lon": 2.0, "distance_radii": 220.0, "sub_solar_lat": 1.0, "sub_solar_lon": 3.0,
           "utc": "2030-01-01T03:00:00Z", "method": "craters", "note": "a < b & c", "observer_lat": 10.0, "observer_lon": 20.0}
    j = {"sessions": [{"assets": [{"image": "images/a.jpg", "geo": geo}]}]}
    assert export.ensure_coordinates(j, tmp_path) == ["images/a.jpg"]
    assert export.ensure_coordinates(j, tmp_path) == []
    assert b"lunar-observer/ns/moon/1/" in f.read_bytes()
    del geo["method"]
    geo["r"] = 0.3
    assert export.ensure_coordinates(j, tmp_path) == []          # incomplete records stay out


JPEG_1PX = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z"


def test_full_copy_keeps_the_picture_data_and_drops_private_details(tmp_path):
    import shutil
    import subprocess
    if not shutil.which("exiftool"):
        pytest.skip("needs exiftool")
    src, dest = tmp_path / "src.jpg", tmp_path / "full" / "out.jpg"
    shutil.copy(next((export.SITE / "images" / "journal" / "thumbs").glob("*.jpg")), src)
    subprocess.run(["exiftool", "-q", "-q", "-overwrite_original", "-all=", "-GPSLatitude=12.34567", "-GPSLatitudeRef=N",
                    "-SerialNumber=SECRET1", "-Comment=SECRET2", "-XMP-dc:Description=SECRET3", "-EXIF:Model=Test cam", str(src)], check=True)  # privacy-check: allow (made up)
    src.write_bytes(src.read_bytes() + b"SECRET4")
    export.make_full_image(src, dest, (38, -122))
    out = dest.read_bytes()
    scan = lambda b: b[b.rindex(b"\xff\xda"):b.rindex(b"\xff\xd9")]      # the compressed picture itself
    assert scan(out) == scan(src.read_bytes()) and b"SECRET" not in out
    tags = subprocess.run(["exiftool", "-n", "-s3", "-GPSLatitude", "-EXIF:Model", "-XMP-dc:Creator", str(dest)],
                          capture_output=True, text=True).stdout.split("\n")
    assert tags[:3] == ["38", "Test cam", export.CREATOR] and [p.name for p in dest.parent.iterdir()] == ["out.jpg"]


def _asset(**kw):
    return {"kind": "mosaic", "camera": "Test cam", "telescope": "Test scope", "focal_length_mm": 2032.0, "exposure_s": 0.0015,
            "gain": 205.0, "frames_captured": 365, "frames_stacked": None, "processing": None, **kw}


def test_capture_details_give_ranges_and_only_real_stacked_counts():
    tile = {"exposure_us": 1500, "gain": 205, "frames_recorded": 910, "frames_saved": 364, "frames_stacked_setting": 227}
    p = {"stacker": "S", "stitch": "T", "tiles_stacked": 2, "aperture_mm": 203, "tiles": [tile, {**tile, "frames_recorded": 913, "frames_stacked": 228}]}
    c = export.capture_details(_asset(processing=json.dumps(p)))
    assert c["frames_recorded"] == [910, 913] and c["exposure_ms"] == [1.5, 1.5] and c["tiles"] == 2
    assert "frames_stacked" not in c                                  # one tile has no count of its own
    p["tiles"][0]["frames_stacked"] = 226
    c = export.capture_details(_asset(processing=json.dumps(p)))
    x = export.capture_xmp(c)
    assert (x["frames_stacked"], x["frames_saved"], x["exposure_ms"], x["focal_length_mm"]) == ("226-228", "364", "1.5", "2032")
    assert export.capture_exif(c) == {"Model": "Test cam", "ExposureTime": 0.0015, "FocalLength": 2032}
    old = export.capture_details(_asset(processing=json.dumps({"tiles": [{"frames_recorded": 175}]})))   # tiles without an exposure
    assert old["exposure_ms"] == [1.5, 1.5] and old["gain"] == [205, 205]
    one = export.capture_details(_asset(kind="stack", gain=0.0, frames_captured=400, frames_stacked=380))
    assert one["gain"] == [0, 0] and one["frames_stacked"] == [380, 380] and "stitcher" not in one and "tiles" not in one


def test_capture_details_go_into_the_public_jpeg_once_beside_the_coordinates(tmp_path):
    import base64
    import shutil
    if not shutil.which("exiftool"):
        pytest.skip("needs exiftool")
    (tmp_path / "images").mkdir()
    f = tmp_path / "images" / "a.jpg"
    f.write_bytes(base64.b64decode(JPEG_1PX))
    geo = {"format": 1, "width": 1, "height": 1, "cx": 0.5, "cy": 0.5, "r": 0.4, "north_deg": 1.5, "mirrored": False, "method": "craters"}
    j = {"sessions": [{"assets": [{"image": "images/a.jpg", "geo": geo, "iso": None, "capture": export.capture_details(_asset())}]}]}
    assert export.ensure_coordinates(j, tmp_path) and export.ensure_capture(j, tmp_path) == ["images/a.jpg"]
    assert export.ensure_coordinates(j, tmp_path) == export.ensure_capture(j, tmp_path) == []
    assert export._xmp(f, "capture")["camera"] == "Test cam" and export._xmp(f, "moon")["cx"] == "0.5"
