// The planner's Sun and Moon (site/sky.js) and lighting windows (site/plan.js). Run: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as S from "../../site/sky.js";
import { lightingFits, planNights, zoned, local, RULES } from "../../site/plan.js";

const journal = JSON.parse(fs.readFileSync(new URL("../../site/data/journal.json", import.meta.url)));

test("the Sun over the Moon agrees with the exporter's coordinates (astropy) to 0.1°", () => {
  let n = 0;
  for (const s of journal.sessions) for (const a of s.assets) {
    const g = a.geo; if (!g?.utc || g.sub_solar_lon == null) continue;
    const f = S.moonFaces(Date.parse(g.utc)).sun;
    assert.ok(Math.abs(S.wrap(f.lon - g.sub_solar_lon)) < 0.1 && Math.abs(f.lat - g.sub_solar_lat) < 0.1, `${g.utc}: ${f.lon}, ${f.lat}`);
    n++;
  }
  assert.ok(n > 5);
});

test("Moon altitude, illumination and lunation agree with the journal", () => {
  for (const s of journal.sessions) {
    const g = s.assets.find((a) => a.geo?.observer_lat != null)?.geo; if (!g || !s.moon) continue;
    const t = Date.parse(s.start_utc), h = S.moonAltAz(t, { lat: g.observer_lat, lon: g.observer_lon });
    assert.ok(Math.abs(h.alt - s.moon.altitude_deg) < 0.4, `${s.start_utc} altitude ${h.alt} vs ${s.moon.altitude_deg}`);
    assert.ok(Math.abs(S.lit(t) * 100 - s.moon.lit_percent) < 1.5);
    assert.ok(Math.abs(S.newMoonBefore(t) - Date.parse(s.lunation.new_moon_utc)) < 5 * 60e3);
  }
});

test("full Moon of December 2026", () => {
  const t = S.fullMoonNear(Date.parse("2026-12-22T00:00Z"));
  assert.ok(Math.abs(t - Date.parse("2026-12-24T01:28Z")) < 10 * 60e3, new Date(t).toISOString());
});

test("local times survive a daylight-saving change", () => {
  const tz = "America/Los_Angeles";
  for (const [m, d] of [[3, 7], [3, 8], [11, 1], [12, 20]]) {
    const t = zoned(2026, m, d, 16, tz), p = local(t, tz);
    assert.deepEqual([p.m, p.d, p.h], [m, d, 16]);
  }
});

const features = new Map([["Copernicus", { name: "Copernicus", sel_lat: 9.62, sel_lon: -20.08 }]]);
const at = (iso) => {
  const t = Date.parse(iso);
  return { age: (t - S.newMoonBefore(t)) / 864e5, toNew: (S.newMoonAfter(t) - t) / 864e5, full: (t - S.fullMoonNear(t)) / 36e5,
           lit: S.lit(t), faces: S.moonFaces(t), crescentOK: true };
};

test("full-Moon tasks fit within two days of full, not three", () => {
  const r = { lighting: { class: "full" } };
  assert.ok(lightingFits(r, at("2026-12-22T06:00Z"), features).ok);   // 43 h before
  assert.ok(lightingFits(r, at("2026-12-26T00:00Z"), features).ok);   // 46 h after
  assert.ok(!lightingFits(r, at("2026-12-21T00:00Z"), features).ok);  // 73 h before
});

test("terminator tasks follow the Sun over the feature, morning or evening as asked", () => {
  // Copernicus' sunrise is about 9.5 days after new Moon (2026-12-18), sunset about 24 days (2027-01-02).
  const sunrise = { lighting: { class: "sunrise" }, features: ["Copernicus"] };
  const sunset = { lighting: { class: "sunset" }, features: ["Copernicus"] };
  const term = { lighting: { class: "terminator" }, features: ["Copernicus"] };
  const morning = at("2026-12-18T12:00Z"), evening = at("2027-01-02T00:00Z"), noon = at("2026-12-24T12:00Z");
  assert.ok(lightingFits(sunrise, morning, features).ok && !lightingFits(sunset, morning, features).ok);
  assert.ok(lightingFits(sunset, evening, features).ok && !lightingFits(sunrise, evening, features).ok);
  assert.ok(lightingFits(term, morning, features).ok && lightingFits(term, evening, features).ok);
  assert.ok(!lightingFits(term, noon, features).ok);
  assert.ok(lightingFits({ lighting: { class: "midday" }, features: ["Copernicus"] }, noon, features).ok);
});

test("a night is rated by clear hours with the Moon up, and events are left out", () => {
  const place = { lat: 0, lon: 0 }, tz = "UTC", start = zoned(2026, 12, 22, 16, tz);
  const reqs = [{ id: "a", lighting: { class: "full" } }, { id: "b", lighting: { class: "event" } }];
  const clear = new Map(), cloudy = new Map();
  for (let h = 0; h < 48; h++) { clear.set(start + h * 36e5, { total: 0, low: 0, mid: 0, high: 0 }); cloudy.set(start + h * 36e5, { total: 100, low: 100, mid: 90, high: 0 }); }
  const [n] = planNights({ start, nights: 1, place, tz, forecast: clear, requirements: reqs, features, now: 0 });
  assert.equal(n.rating, "good");
  assert.deepEqual(n.tasks.map((t) => t.req.id), ["a"]);
  assert.ok(n.hours.filter((h) => h.usable).every((h) => h.sun <= RULES.darkSun && h.moon >= RULES.minMoonAlt));
  assert.equal(planNights({ start, nights: 1, place, tz, forecast: cloudy, requirements: reqs, features, now: 0 })[0].rating, "poor");
  assert.equal(planNights({ start, nights: 1, place, tz, requirements: reqs, features, now: 0 })[0].rating, "unknown");
});
