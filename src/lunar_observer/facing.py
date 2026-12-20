"""How the Moon faced a place on the Earth at a moment: the values in a published coordinate reference that
depend on where the picture was taken. Same formulas as Celestron-Workbench's scripts/moon_composite.py (the Moon
from astropy, its rotation from the IAU WGCCRE 2009 model, the observer at sea level)."""
from __future__ import annotations

import datetime as dt
import math

MOON_KM = 1737.4


def _pole_and_meridian(jd: float) -> tuple[float, float, float]:
    d = jd - 2451545.0
    t = d / 36525
    e = {i: math.radians(a + b * d) for i, (a, b) in {
        1: (125.045, -0.0529921), 2: (250.089, -0.1059842), 3: (260.008, 13.0120009), 4: (176.625, 13.3407154),
        5: (357.529, 0.9856003), 6: (311.589, 26.4057084), 7: (134.963, 13.0649930), 8: (276.617, 0.3287146),
        9: (34.226, 1.7484877), 10: (15.134, -0.1589763), 11: (119.743, 0.0036096), 12: (239.961, 0.1643573),
        13: (25.053, 12.9590088)}.items()}
    s, c = (lambda i: math.sin(e[i])), (lambda i: math.cos(e[i]))
    ra = (269.9949 + 0.0031 * t - 3.8787 * s(1) - 0.1204 * s(2) + 0.0700 * s(3) - 0.0172 * s(4)
          + 0.0072 * s(6) - 0.0052 * s(10) + 0.0043 * s(13))
    dec = (66.5392 + 0.0130 * t + 1.5419 * c(1) + 0.0239 * c(2) - 0.0278 * c(3) + 0.0068 * c(4)
           - 0.0029 * c(6) + 0.0009 * c(7) + 0.0008 * c(10) - 0.0009 * c(13))
    w = (38.3213 + 13.17635815 * d - 1.4e-12 * d * d + 3.5610 * s(1) + 0.1208 * s(2) - 0.0642 * s(3)
         + 0.0158 * s(4) + 0.0252 * s(5) - 0.0066 * s(6) - 0.0047 * s(7) - 0.0046 * s(8) + 0.0028 * s(9)
         + 0.0052 * s(10) + 0.0040 * s(11) + 0.0019 * s(12) - 0.0044 * s(13))
    return ra, dec, w


def facing(utc: str, latitude: float, longitude: float) -> dict:
    """The libration, the distance (Moon radii) and where lunar north points with the zenith up (degrees
    counterclockwise), seen from this place."""
    import warnings

    from astropy import units as u
    from astropy.coordinates import EarthLocation, get_body
    from astropy.time import Time
    from astropy.utils import iers

    iers.conf.auto_download = False        # the same values whenever it runs; a second of UT1 doesn't matter here
    iers.conf.auto_max_age = None
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        at = Time(dt.datetime.fromisoformat(utc.replace("Z", "+00:00")))
        loc = EarthLocation(lat=latitude * u.deg, lon=longitude * u.deg)
        moon = get_body("moon", at, loc)
        sidereal = at.sidereal_time("apparent", longitude=loc.lon).rad
        ra0, dec0, w = _pole_and_meridian(at.tdb.jd)
    radec = lambda a, d: (math.cos(d) * math.cos(a), math.cos(d) * math.sin(a), math.sin(d))
    dot = lambda p, q: sum(i * j for i, j in zip(p, q))
    cross = lambda p, q: (p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0])
    ra0, dec0, w = map(math.radians, (ra0, dec0, w))
    pole, node = radec(ra0, dec0), (-math.sin(ra0), math.cos(ra0), 0.0)
    xb = tuple(n * math.cos(w) + k * math.sin(w) for n, k in zip(node, cross(pole, node)))
    yb = cross(pole, xb)
    a, d = moon.ra.rad, moon.dec.rad
    to_us = tuple(-v for v in radec(a, d))
    north, east = (-math.sin(d) * math.cos(a), -math.sin(d) * math.sin(a), math.cos(d)), (-math.sin(a), math.cos(a), 0.0)
    h, lat = sidereal - a, math.radians(latitude)
    parallactic = math.atan2(math.sin(h), math.tan(lat) * math.cos(d) - math.sin(d) * math.cos(h))
    north_from_zenith = math.degrees(parallactic - math.atan2(dot(pole, east), dot(pole, north)))
    return {"sub_earth_lat": math.degrees(math.asin(dot(to_us, pole))),
            "sub_earth_lon": math.degrees(math.atan2(dot(to_us, yb), dot(to_us, xb))),
            "distance_radii": float(moon.distance.km) / MOON_KM,
            "zenith_up_north_deg": (-north_from_zenith + 180) % 360 - 180}
