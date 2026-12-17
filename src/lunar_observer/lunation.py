"""Meeus Lunation Number (LN): lunation 0 began with the new Moon of 2000 January 6.

True new Moon times follow Meeus, Astronomical Algorithms (2nd ed.), chapter 49, with the
main periodic terms (accurate to a minute or two; the small planetary terms are left out).
Brown Lunation Number = LN + 953.
"""
from __future__ import annotations

import datetime as dt
import math

SYNODIC = 29.530588861
_J2000 = dt.datetime(2000, 1, 1, 12, tzinfo=dt.timezone.utc)
DELTA_T_DAYS = 69.0 / 86400  # TT - UT, close enough for 2000-2050


def _jd(t: dt.datetime) -> float:
    return 2451545.0 + (t - _J2000).total_seconds() / 86400


def _from_jd(jd: float) -> dt.datetime:
    return _J2000 + dt.timedelta(days=jd - 2451545.0)


def new_moon(k: int) -> dt.datetime:
    """UTC time of the true new Moon that starts lunation k."""
    T = k / 1236.85
    jde = 2451550.09766 + SYNODIC * k + 0.00015437 * T**2 - 0.000000150 * T**3 + 0.00000000073 * T**4
    E = 1 - 0.002516 * T - 0.0000074 * T**2
    r = math.radians
    M = r(2.5534 + 29.10535670 * k - 0.0000014 * T**2 - 0.00000011 * T**3)
    Mp = r(201.5643 + 385.81693528 * k + 0.0107582 * T**2 + 0.00001238 * T**3 - 0.000000058 * T**4)
    F = r(160.7108 + 390.67050284 * k - 0.0016118 * T**2 - 0.00000227 * T**3 + 0.000000011 * T**4)
    Om = r(124.7746 - 1.56375588 * k + 0.0020672 * T**2 + 0.00000215 * T**3)
    s = math.sin
    jde += (-0.40720 * s(Mp) + 0.17241 * E * s(M) + 0.01608 * s(2 * Mp) + 0.01039 * s(2 * F)
            + 0.00739 * E * s(Mp - M) - 0.00514 * E * s(Mp + M) + 0.00208 * E * E * s(2 * M)
            - 0.00111 * s(Mp - 2 * F) - 0.00057 * s(Mp + 2 * F) + 0.00056 * E * s(2 * Mp + M)
            - 0.00042 * s(3 * Mp) + 0.00042 * E * s(M + 2 * F) + 0.00038 * E * s(M - 2 * F)
            - 0.00024 * E * s(2 * Mp - M) - 0.00017 * s(Om) - 0.00007 * s(Mp + 2 * M)
            + 0.00004 * s(2 * Mp - 2 * F) + 0.00004 * s(3 * M) + 0.00003 * s(Mp + M - 2 * F)
            + 0.00003 * s(2 * Mp + 2 * F) - 0.00003 * s(Mp + M + 2 * F) + 0.00003 * s(Mp - M + 2 * F)
            - 0.00002 * s(Mp - M - 2 * F) - 0.00002 * s(3 * Mp + M) + 0.00002 * s(4 * Mp))
    return _from_jd(jde - DELTA_T_DAYS)


def lunation(t: dt.datetime) -> dict:
    """{'ln', 'new_moon_utc', 'next_new_moon_utc', 'age_days'} for a moment (aware datetime)."""
    k = math.floor((_jd(t) - 2451550.09766) / SYNODIC)
    while new_moon(k) > t:
        k -= 1
    while new_moon(k + 1) <= t:
        k += 1
    start = new_moon(k)
    iso = lambda d: d.strftime("%Y-%m-%dT%H:%MZ")
    return {"ln": k, "new_moon_utc": iso(start), "next_new_moon_utc": iso(new_moon(k + 1)),
            "age_days": round((t - start).total_seconds() / 86400, 1)}
