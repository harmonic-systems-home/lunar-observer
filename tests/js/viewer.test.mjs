// The shadow profile (site/viewer.js) on a synthetic image. Run: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { findShadow, findSVG, featureShown, matchNames, project, unproject } from "../../site/viewer.js";
import { foldName } from "../../site/rules.js";

// A bright peak left of x = 100, a shadow 6 px wide from x = 100 to 120 at y = 50, lit ground with a slope beyond.
const soft = (d) => 1 / (1 + Math.exp(-d / 0.6));
const at = (x, y) => {
  if (x < 0 || y < 0 || x > 200 || y > 100) return null;
  const ground = 110 + 0.3 * (x - 120), inShadow = soft(x - 100) * soft(120 - x) * soft(3 - Math.abs(y - 50));
  const peak = 180 * soft(x - 94) * soft(100 - x) * soft(4 - Math.abs(y - 50));
  return Math.max(peak, ground * (1 - inShadow));
};
const ends = (p) => [p.sum[0] + p.summit, p.sum[0] + p.half];

test("the shadow found doesn't depend on how long or how exactly the line was drawn", () => {
  for (const L of [15, 18, 20, 24, 28]) for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2]) {
    const p = findShadow(at, 1, [100 + dx, 50 + dy], [1, 0], L);
    assert.ok(p.ok, `found for L=${L} at ${dx},${dy}`);
    const [s, h] = ends(p);
    assert.ok(Math.abs(s - 100) <= 1 && Math.abs(h - 120) <= 1, `L=${L} ${dx},${dy}: ${s} to ${h}`);
  }
});

test("no shadow on plain ground", () => {
  assert.equal(findShadow(() => 100, 1, [100, 50], [1, 0], 20).ok, false);
});

const geo = { cx: 500, cy: 480, r: 400, north_deg: 12, sub_earth_lat: -4, sub_earth_lon: -7.5, mirrored: false };

test("coordinates go to the image and back, with and without perspective, mirrored or not", () => {
  for (const extra of [{}, { distance_radii: 221 }, { distance_radii: 221, mirrored: true }]) for (const [lat, lon] of [[0, 0], [-43.3, -11.2], [60, 40], [10, -80]]) {
    const g = { ...geo, ...extra }, q = project(g, lat, lon), b = unproject(g, q.x, q.y);
    assert.ok(Math.abs(b.lat - lat) < 1e-6 && Math.abs(b.lon - lon) < 1e-6, `${lat},${lon}: ${b.lat},${b.lon}`);
  }
});

test("perspective moves a place halfway to the limb outward by 0.23% of the radius, and leaves centre and limb", () => {
  const near = { ...geo, sub_earth_lat: 0, sub_earth_lon: 0, north_deg: 0 }, off = (lon) => project({ ...near, distance_radii: 221 }, 0, lon).x - project(near, 0, lon).x;
  assert.ok(Math.abs(off(0)) < 1e-9); assert.ok(Math.abs(off(45) / 400 - 0.00226) < 5e-5); assert.ok(Math.abs(off(89.74)) < 0.01);
});

test("the finder's filter: in view, in sunlight, near the terminator", () => {
  const f = (lon, km = 0) => ({ sel_lat: 0, sel_lon: lon, diameter_km: km }), sun = () => ({ lat: 0, lon: 60 });   // terminator at 30° W
  const s = (lon, km) => { const r = featureShown(geo, 1000, 1000, f(lon, km), sun); return [r.inView, r.lit, r.terminator]; };
  assert.deepEqual(s(0), [true, true, false]); assert.deepEqual(s(-25), [true, true, true]);
  assert.deepEqual(s(-32), [true, false, false]); assert.deepEqual(s(-32, 200), [true, true, true]);   // a big one, its rim lit
  assert.deepEqual(s(170), [false, false, false]);
  assert.equal(featureShown(geo, 300, 1000, f(0), sun).inView, false);                                     // outside the frame
});

test("the finder's ring is a circle on the surface: round at the centre, narrow toward the limb", () => {
  const g = { ...geo, sub_earth_lat: 0, sub_earth_lon: 0, north_deg: 0 };
  const box = (lon) => { const d = findSVG(g, 1000, { name: "X", sel_lat: 0, sel_lon: lon, diameter_km: 300 }).match(/<path class="ring" d="([^"]+)"/)[1];
    const p = d.match(/-?[\d.]+,-?[\d.]+/g).map((t) => t.split(",").map(Number)), span = (i) => Math.max(...p.map((v) => v[i])) - Math.min(...p.map((v) => v[i]));
    return span(0) / span(1); };
  assert.ok(Math.abs(box(0) - 1) < 0.01); assert.ok(Math.abs(box(60) - 0.5) < 0.02);
  assert.equal(findSVG(g, 1000, { name: "X", sel_lat: 0, sel_lon: 120, diameter_km: 300 }), "");
});

test("the finder's ring is the feature's true size, however small; with no size in the catalogue there is none", () => {
  const g = { ...geo, sub_earth_lat: 0, sub_earth_lon: 0, north_deg: 0 };
  const svg = (km) => findSVG(g, 1000, { name: "X", sel_lat: 0, sel_lon: 0, diameter_km: km });
  const wide = (km) => { const x = svg(km).match(/class="ring" d="([^"]+)"/)[1].match(/-?[\d.]+,/g).map(parseFloat); return Math.max(...x) - Math.min(...x); };
  for (const km of [20, 300]) assert.ok(Math.abs(wide(km) - g.r * km / 1737.4) < 0.015 * g.r * km / 1737.4 + 0.2, `${km} km: ${wide(km)}`);
  assert.doesNotMatch(svg(null), /class="ring"/);
});

test("the finder matches any part of a name, best matches first", () => {
  const all = ["Mare Crisium", "Römer", "Promontorium Laplace", "Copernicus", "Laplace A", "Le Monnier"].map((name) => ({ name }));
  const m = (t) => matchNames(all, t, foldName).map((f) => f.name);
  assert.deepEqual(m("perni"), ["Copernicus"]);
  assert.deepEqual(m("crisi"), ["Mare Crisium"]);
  assert.deepEqual(m("ROM"), ["Römer", "Promontorium Laplace"]);
  assert.deepEqual(m("lapl"), ["Laplace A", "Promontorium Laplace"]);
  assert.deepEqual(m("lap pro"), ["Promontorium Laplace"]);
  assert.deepEqual(m(" "), []); assert.deepEqual(m("xyz"), []);
});
