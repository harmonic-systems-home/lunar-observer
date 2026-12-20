// The week ahead: for each night, when the Moon is up in a dark enough sky, what the cloud forecast says
// for those hours, and which outstanding requirements its lighting suits. Pure functions (no DOM, no
// fetch), so the tests can run them; app.js fetches the forecast and draws the page.
//
// The lighting windows are planning guidance, not the programs' rules (docs/planning.md).
import * as S from "./sky.js?v=dev";

export const RULES = {
  minMoonAlt: 20,      // ° above the horizon: about the tree line from the observing spots
  darkSun: -6,         // ° Sun altitude: end of civil twilight
  twilightSun: -3,     // a thin crescent is looked for in brighter twilight
  crescentAlt: 3,      // and lower down
  fullHours: 48,       // "full Moon": within 2 days of the moment of full
  ageDays: 1,          // "about N days old": within a day
  lowSun: 15,          // terminator / sunrise / sunset lighting: the Sun 0-15° over the feature
  middayFromNoon: 25,  // "midday": within 25° (about 2 days) of local noon over the feature
  limb: 85,            // features more than 85° from the disk centre are too foreshortened or hidden
  clear: 30,           // cloud % for a clear hour (low and mid cloud; high cloud counts half)
  partly: 60,
};
const HOUR = 36e5, DAY = 864e5;
const UNSUITED = new Set(["event"]);

// Cloud that matters for the Moon: low and mid cloud in full, thin high cloud at half.
export const cloudOf = (c) => (c == null ? null : Math.max(c.low ?? c.total, c.mid ?? c.total, (c.high ?? 0) / 2));

// Local wall-clock parts of an instant in a time zone.
export function local(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric",
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}
// The instant of a local wall-clock time.
export function zoned(y, m, d, h, tz) {
  let t = Date.UTC(y, m - 1, d, h);
  for (let i = 0; i < 2; i++) { const p = local(t, tz); t += Date.UTC(y, m - 1, d, h) - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi); }
  return t;
}

// Which lighting a requirement asks for, and whether a moment gives it. `at` describes the moment:
// {age, toNew, full (hours from the nearest full Moon), lit, waxing, faces, crescentOK}.
export function lightingFits(req, at, features) {
  const L = req.lighting || {}, c = L.class;
  const where = () => {
    const fs = (req.features || []).map((n) => features.get(n)).filter((f) => f && f.sel_lat != null);
    return fs.length ? { lat: fs[0].sel_lat, lon: fs[0].sel_lon, name: fs[0].name } : null;
  };
  const byAge = (ages) => ages.some((a) => Math.abs(at.age - a) <= RULES.ageDays);
  if (c === "any") return { ok: true, why: "any night" };
  if (c === "full") return { ok: Math.abs(at.full) <= RULES.fullHours, why: "full Moon ± 2 days" };
  if (c === "gibbous") return { ok: at.lit >= 0.55 && at.lit < 0.99, why: "gibbous Moon" };
  if (c === "near-new") {
    const max = (L.max_hours_from_new ?? 120);
    const wax = L.waxing ?? null;
    const ok = at.crescentOK && ((wax !== false && at.age * 24 <= max) || (wax !== true && at.toNew * 24 <= max));
    return { ok, why: `within ${Math.round(max / 24)} days of new Moon` };
  }
  if (c === "age" && !L.age_days) return { ok: Math.abs(at.age - 22.1) <= 1.5, why: "around last quarter" };
  const f = where();
  if (!f) {
    if (L.age_days) return { ok: byAge(L.age_days), why: `Moon about ${L.age_days.join(" or ")} days old` };
    return { ok: c === "research", why: "any night (lighting of your choice)" };
  }
  if (S.fromCentre(f, at.faces.earth) > RULES.limb) return { ok: false, why: "too close to the limb" };
  const sun = S.sunOver(f, at.faces.sun), alt = Math.round(sun.alt);
  if (c === "age") return { ok: byAge(L.age_days) && sun.alt > 0, why: `Moon about ${L.age_days.join(" or ")} days old` };
  if (c === "midday") return { ok: sun.fromNoon <= RULES.middayFromNoon, why: `local midday (Sun ${alt}° up)` };
  const low = sun.alt > 0 && sun.alt <= RULES.lowSun, side = sun.morning ? "morning" : "evening";
  if (c === "sunrise") return { ok: low && sun.morning, why: `lunar sunrise (Sun ${alt}° up)` };
  if (c === "sunset") return { ok: low && !sun.morning, why: `lunar sunset (Sun ${alt}° up)` };
  return { ok: low, why: `near the terminator (Sun ${alt}° up, ${side})` };
}

// The nights from `startMs` (a local evening) on: hourly from 16:00 to 08:00 local.
// forecast: Map(ms on the hour -> {total, low, mid, high, precip}) or null.
export function planNights({ start, nights = 8, place, tz, forecast = null, requirements, features, now = Date.now() }) {
  const p0 = local(start, tz);
  const out = [];
  for (let n = 0; n < nights; n++) {
    const day = new Date(Date.UTC(p0.y, p0.m - 1, p0.d + n));
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    const t0 = zoned(y, m, d, 16, tz);
    const hours = [];
    for (let h = 0; h <= 16; h++) {
      const t = t0 + h * HOUR, sun = S.sunAltAz(t, place).alt, mo = S.moonAltAz(t, place).alt;
      const fc = forecast ? forecast.get(t) ?? null : null, cloud = cloudOf(fc);
      const dark = sun <= RULES.darkSun, up = mo >= RULES.minMoonAlt;
      const crescentOK = sun <= RULES.twilightSun && mo >= RULES.crescentAlt;
      hours.push({ t, sun, moon: mo, dark, up, usable: dark && up, crescentOK, fc, cloud, past: t + HOUR <= now,
                   sky: cloud == null ? null : cloud <= RULES.clear ? "clear" : cloud <= RULES.partly ? "partly" : "cloudy" });
    }
    const mid = zoned(y, m, d + 1, 0, tz);
    const nm = S.newMoonBefore(mid), nx = S.newMoonAfter(mid), fm = S.fullMoonNear(mid);
    const moonInfo = { age: (mid - nm) / DAY, lit: S.lit(mid), waxing: S.elongation(mid) < 180,
                       full: Math.abs(fm - mid) < DAY / 2 ? fm : null, newMoon: Math.abs(nx - mid) < DAY / 2 ? nx : null };
    const usable = hours.filter((h) => h.usable && !h.past), crescent = hours.filter((h) => h.crescentOK && !h.past && !h.usable);
    const known = usable.filter((h) => h.sky);
    const clear = known.filter((h) => h.sky === "clear").length, partly = known.filter((h) => h.sky === "partly").length;
    const rating = !usable.length ? "no-moon" : known.length < usable.length / 2 ? "unknown"
      : clear >= 2 ? "good" : clear + partly >= 2 ? "fair" : "poor";
    // Lighting is checked at each usable hour (and twilight hours for crescents); a task fits if any hour fits.
    const tasks = [];
    for (const req of requirements) {
      if (UNSUITED.has(req.lighting?.class)) continue;
      const near = req.lighting?.class === "near-new";
      const when = [], whys = new Set();
      for (const h of near ? crescent.concat(usable) : usable) {
        const r = lightingFits(req, momentAt(h.t, h.crescentOK), features);
        if (r.ok) { when.push(h); whys.add(r.why); }
      }
      if (when.length) tasks.push({ req, when, why: [...whys][0], clear: when.some((h) => h.sky === "clear") });
    }
    out.push({ date: { y, m, d }, t0, hours, moon: moonInfo, usable: usable.length, clear, partly, rating, tasks });
  }
  return out;
}

const memo = new Map();
function momentAt(t, crescentOK) {
  let m = memo.get(t);
  if (!m) {
    const nm = S.newMoonBefore(t);
    m = { age: (t - nm) / DAY, toNew: (S.newMoonAfter(t) - t) / DAY, full: (t - S.fullMoonNear(t)) / HOUR,
          lit: S.lit(t), faces: S.moonFaces(t) };
    if (memo.size > 2000) memo.clear();
    memo.set(t, m);
  }
  return { ...m, crescentOK };
}
