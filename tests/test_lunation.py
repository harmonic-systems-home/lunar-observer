import datetime as dt
from lunar_observer.lunation import lunation, new_moon

UTC = dt.timezone.utc


def test_ln0_is_2000_january_6():
    t = new_moon(0)
    assert (t.year, t.month, t.day, t.hour) == (2000, 1, 6, 18) and abs(t.minute - 14) <= 2


def test_meeus_example_49a_within_two_minutes():
    # Meeus 49.a: new Moon k = -283 at 1977 Feb 18 03:37:42 TD (about 48 s ahead of UT then).
    want = dt.datetime(1977, 2, 18, 3, 36, 54, tzinfo=UTC)
    assert abs((new_moon(-283) - want).total_seconds()) < 120


def test_lunation_boundaries():
    nm = new_moon(333)
    assert lunation(nm + dt.timedelta(minutes=1))["ln"] == 333
    assert lunation(nm - dt.timedelta(minutes=1))["ln"] == 332
    assert lunation(nm + dt.timedelta(days=7.1))["age_days"] == 7.1
