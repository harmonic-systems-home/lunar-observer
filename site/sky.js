// The Sun and Moon for planning, from Meeus, Astronomical Algorithms (2nd ed.): the Sun to about 0.01°
// (ch. 25), the Moon from the main terms of ch. 47 (about 0.01°), its optical libration and the Sun's
// position over the lunar surface (ch. 53, physical libration left out: up to about 0.04°).
// Good for altitudes, phases and the lighting on a feature; not a substitute for the exporter's
// coordinates. Times are milliseconds since 1970 (UTC). No dependencies; used by plan.js.
const RAD = Math.PI / 180;
const sin = (d) => Math.sin(d * RAD), cos = (d) => Math.cos(d * RAD);
const asin = (x) => Math.asin(Math.max(-1, Math.min(1, x))) / RAD, atan2 = (y, x) => Math.atan2(y, x) / RAD;
export const norm = (a) => ((a % 360) + 360) % 360;
export const wrap = (a) => norm(a + 180) - 180;          // -180..180
const DAY = 864e5, TT_UT = 69e3;
const jdUT = (ms) => ms / DAY + 2440587.5;
const cent = (ms) => (jdUT(ms + TT_UT) - 2451545) / 36525;

// Apparent geocentric ecliptic longitude of the Sun, and its distance (km).
export function sun(ms) {
  const T = cent(ms);
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T, M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
  const e = 0.016708634 - 0.000042037 * T;
  const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * sin(M) + (0.019993 - 0.000101 * T) * sin(2 * M) + 0.000289 * sin(3 * M);
  const nu = M + C, R = 1.000001018 * (1 - e * e) / (1 + e * cos(nu));
  const Om = 125.04 - 1934.136 * T;
  return { lon: norm(L0 + C - 0.00569 - 0.00478 * sin(Om)), lat: 0, dist: R * 149597870.7 };
}

// [D, M, M', F, Σl (1e-6 °), Σr (m)] and [D, M, M', F, Σb (1e-6 °)]: the larger terms of Meeus tables 47.A and 47.B.
const LR = [
  [0,0,1,0,6288774,-20905355],[2,0,-1,0,1274027,-3699111],[2,0,0,0,658314,-2955968],[0,0,2,0,213618,-569925],
  [0,1,0,0,-185116,48888],[0,0,0,2,-114332,-3149],[2,0,-2,0,58793,246158],[2,-1,-1,0,57066,-152138],
  [2,0,1,0,53322,-170733],[2,-1,0,0,45758,-204586],[0,1,-1,0,-40923,-129620],[1,0,0,0,-34720,108743],
  [0,1,1,0,-30383,104755],[2,0,0,-2,15327,10321],[0,0,1,2,-12528,0],[0,0,1,-2,10980,79661],
  [4,0,-1,0,10675,-34782],[0,0,3,0,10034,-23210],[4,0,-2,0,8548,-21636],[2,1,-1,0,-7888,24208],
  [2,1,0,0,-6766,30824],[1,0,-1,0,-5163,-8379],[1,1,0,0,4987,-16675],[2,-1,1,0,4036,-12831],
  [2,0,2,0,3994,-10445],[4,0,0,0,3861,-11650],[2,0,-3,0,3665,14403],[0,1,-2,0,-2689,-7003],
  [2,0,-1,2,-2602,0],[2,-1,-2,0,2390,10056],[1,0,1,0,-2348,6322],[2,-2,0,0,2236,-9884],
  [0,1,2,0,-2120,5751],[0,2,0,0,-2069,0],
];
const B = [
  [0,0,0,1,5128122],[0,0,1,1,280602],[0,0,1,-1,277693],[2,0,0,-1,173237],[2,0,-1,1,55413],[2,0,-1,-1,46271],
  [2,0,0,1,32573],[0,0,2,1,17198],[2,0,1,-1,9266],[0,0,2,-1,8822],[2,-1,0,-1,8216],[2,0,-2,-1,4324],
  [2,0,1,1,4200],[2,1,0,-1,-3359],[2,-1,-1,1,2463],[2,-1,0,1,2211],[2,-1,-1,-1,2065],[0,1,-1,-1,-1870],
  [4,0,-1,-1,1828],[0,1,0,1,-1794],[0,0,0,3,-1749],[0,1,-1,1,-1565],[1,0,0,1,-1491],[0,1,1,1,-1475],
  [0,1,1,-1,-1410],[0,1,0,-1,-1344],[1,0,0,-1,-1335],[0,0,3,1,1107],
];

// Geocentric ecliptic longitude and latitude of the Moon (°, nutation in longitude included), distance (km),
// and the arguments the libration needs.
export function moon(ms) {
  const T = cent(ms), T2 = T * T, T3 = T2 * T, T4 = T3 * T;
  const Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T2 + T3 / 538841 - T4 / 65194000;
  const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868 - T4 / 113065000;
  const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T2 + T3 / 24490000;
  const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699 - T4 / 14712000;
  const F = 93.2720950 + 483202.0175233 * T - 0.0036539 * T2 - T3 / 3526000 + T4 / 863310000;
  const A1 = 119.75 + 131.849 * T, A2 = 53.09 + 479264.290 * T, A3 = 313.45 + 481266.484 * T;
  const E = 1 - 0.002516 * T - 0.0000074 * T2, Ef = (m) => (m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E);
  let l = 0, r = 0, b = 0;
  for (const [d, m, mp, f, cl, cr] of LR) {
    const a = d * D + m * M + mp * Mp + f * F;
    l += cl * Ef(m) * sin(a); r += cr * Ef(m) * cos(a);
  }
  for (const [d, m, mp, f, cb] of B) b += cb * Ef(m) * sin(d * D + m * M + mp * Mp + f * F);
  l += 3958 * sin(A1) + 1962 * sin(Lp - F) + 318 * sin(A2);
  b += -2235 * sin(Lp) + 382 * sin(A3) + 175 * sin(A1 - F) + 175 * sin(A1 + F) + 127 * sin(Lp - Mp) - 115 * sin(Lp + Mp);
  const Om = 125.0445479 - 1934.1362891 * T + 0.0020754 * T2;
  const dpsi = -0.004778 * sin(Om) - 0.000367 * sin(2 * (280.4665 + 36000.7698 * T));
  return { lon: norm(Lp + l / 1e6 + dpsi), lat: b / 1e6, dist: 385000.56 + r / 1000, F: norm(F), Om: norm(Om), T };
}

// Altitude and azimuth (°, azimuth from north through east) of an ecliptic direction from a place.
// With dist (km) the altitude is topocentric (parallax); no refraction.
export function altaz(ms, lon, lat, place, dist) {
  const T = cent(ms), eps = 23.4392911 - 0.0130042 * T;
  const ra = atan2(sin(lon) * cos(eps) - Math.tan(lat * RAD) * sin(eps), cos(lon));
  const dec = asin(sin(lat) * cos(eps) + cos(lat) * sin(eps) * sin(lon));
  const gmst = 280.46061837 + 360.98564736629 * (jdUT(ms) - 2451545);
  const H = gmst + place.lon - ra, phi = place.lat;
  let alt = asin(sin(phi) * sin(dec) + cos(phi) * cos(dec) * cos(H));
  const az = norm(atan2(sin(H), cos(H) * sin(phi) - Math.tan(dec * RAD) * cos(phi)) + 180);
  if (dist) alt -= asin(6378.14 / dist * cos(alt));
  return { alt, az };
}
export const sunAltAz = (ms, place) => { const s = sun(ms); return altaz(ms, s.lon, 0, place); };
export const moonAltAz = (ms, place) => { const m = moon(ms); return altaz(ms, m.lon, m.lat, place, m.dist); };

// Selenographic longitude and latitude of the point facing an ecliptic direction (Meeus 53.1).
function seleno(lam, bet, m) {
  const I = 1.54242, W = lam - m.Om;
  const A = atan2(sin(W) * cos(bet) * cos(I) - sin(bet) * sin(I), cos(W) * cos(bet));
  return { lon: wrap(A - m.F), lat: asin(-sin(W) * cos(bet) * sin(I) - sin(bet) * cos(I)) };
}
export function moonFaces(ms) {
  const m = moon(ms), s = sun(ms), k = m.dist / s.dist;
  const lamH = s.lon + 180 + k / RAD * cos(m.lat) * sin(s.lon - m.lon), betH = k * m.lat;
  return { earth: seleno(m.lon, m.lat, m), sun: seleno(lamH, betH, m) };   // sub-Earth and sub-solar points
}

// Height of the Sun (°) over a lunar feature, and whether it is morning there (Sun rising).
export function sunOver(feature, subSolar) {
  const d = wrap(feature.lon - subSolar.lon);
  const h = asin(sin(subSolar.lat) * sin(feature.lat) + cos(subSolar.lat) * cos(feature.lat) * cos(d));
  return { alt: h, morning: d < 0, fromNoon: Math.abs(d) };
}
// Angle (°) of a feature from the centre of the disk as seen from Earth: past 90° it is behind the limb.
export function fromCentre(feature, subEarth) {
  return Math.acos(Math.max(-1, Math.min(1, sin(subEarth.lat) * sin(feature.lat)
    + cos(subEarth.lat) * cos(feature.lat) * cos(feature.lon - subEarth.lon)))) / RAD;
}

// Elongation in longitude, 0 at new Moon, 180 at full; illuminated fraction (Meeus 48).
export const elongation = (ms) => norm(moon(ms).lon - sun(ms).lon);
export function lit(ms) {
  const m = moon(ms), s = sun(ms);
  const psi = Math.acos(cos(m.lat) * cos(m.lon - s.lon)) / RAD;
  const i = atan2(s.dist * sin(psi), m.dist - s.dist * cos(psi));
  return (1 + cos(i)) / 2;
}
// The time the elongation reaches `target` nearest to ms (Newton steps; the Moon gains ~12.19° a day).
export function phaseNear(ms, target) {
  let t = ms;
  for (let i = 0; i < 8; i++) t -= wrap(elongation(t) - target) / 12.19 * DAY;
  return t;
}
export function newMoonBefore(ms) {
  let t = phaseNear(ms - elongation(ms) / 12.19 * DAY, 0);
  if (t > ms) t = phaseNear(t - 29.5 * DAY, 0);
  return t;
}
export const newMoonAfter = (ms) => phaseNear(newMoonBefore(ms) + 29.53 * DAY, 0);
export const fullMoonNear = (ms) => phaseNear(ms, 180);
