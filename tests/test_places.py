"""Published Moon coordinates come from a private place's reference point, or from a public place itself.
Every place here is made up."""
import pytest
from lunar_observer import places
from lunar_observer.config import Config
from lunar_observer.facing import facing

HOME, PARK = (10.0, 20.0), (11.0, 21.0)


@pytest.fixture
def cfg(tmp_path):
    (tmp_path / "home.toml").write_text(f"latitude = {HOME[0]}\nlongitude = {HOME[1]}\n")
    (tmp_path / "sites.toml").write_text(
        f'[home]\n[balcony]\nsame_as = "home"\n[friend]\nlatitude = 12.0\nlongitude = 22.0\n'
        f"[park]\npublic = true\nlatitude = {PARK[0]}\nlongitude = {PARK[1]}\n")
    return Config(data_dir=tmp_path, site_file=tmp_path / "home.toml")


def test_private_place_uses_one_fixed_point(cfg):
    p = places.published_place(cfg, "home")
    assert p != HOME and places.km_apart(HOME, p) <= 1
    assert places.published_place(cfg, "home") == p == places.published_place(cfg, "balcony")
    friend = places.published_place(cfg, "friend")
    assert friend != (12.0, 22.0) and places.km_apart((12.0, 22.0), friend) <= 1


def test_public_place_is_used_as_it_is(cfg):
    assert places.published_place(cfg, "park") == PARK


def test_unlisted_place_or_moved_home_stops_the_export(cfg):
    for site in ("somewhere", None):
        with pytest.raises(SystemExit):
            places.published_place(cfg, site)
    places.published_place(cfg, "home")
    cfg.site_file.write_text("latitude = 10.1\nlongitude = 20.0\n")
    with pytest.raises(SystemExit):
        places.published_place(cfg, "home")


def test_facing_changes_little_over_a_kilometre():
    t = "2030-01-01T03:00:00Z"
    a, b = facing(t, *HOME), facing(t, HOME[0] + 0.009, HOME[1])
    assert abs(a["sub_earth_lat"]) < 8 and abs(a["sub_earth_lon"]) < 9 and 200 < a["distance_radii"] < 240
    assert abs(a["sub_earth_lat"] - b["sub_earth_lat"]) < 0.0003 and abs(a["zenith_up_north_deg"] - b["zenith_up_north_deg"]) < 0.02
