// Rules shared by the site and the Worker (site/rules.js). Synthetic data only.
// Run: node --test tests/js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as R from "../../site/rules.js";

const catalog = JSON.parse(readFileSync(new URL("../../site/data/catalog.json", import.meta.url)));
const journal = { sessions: [
  { key: "dwarf:2030-01-01T03:00:00Z", assets: [{ key: "a1", kind: "stack", capture_utc: "2030-01-01T03:00:00Z" }] },
  { key: "moon-mosaic:2030", assets: [] },
] };
const ctx = { catalog, journal, now: "2030-01-02T00:00:00Z", by: "test" };
const apply = (doc, op, args) => R.applyEdit(doc, { op, args }, ctx);
const throws = (fn, re) => assert.throws(fn, (e) => e instanceof R.RuleError && (!re || re.test(e.message)));

// A doc with one observation of a given modality and one evidence row in a given state.
function withEvidence(req, path, modality, state) {
  let doc = R.emptyDoc();
  doc = apply(doc, "observation.add", { session: "moon-mosaic:2030", modality, features: [] }).doc;
  const oid = doc.observations[0].id;
  doc.evidence.push({ id: "e0", requirement: req, path, observation: oid, state });
  return doc;
}
const total = (doc, pid) => R.pathProgress(catalog, doc, pid).total;

test("empty progress", () => {
  const p = R.pathProgress(catalog, R.emptyDoc(), "lunar.visual");
  assert.equal(p.total, 0); assert.equal(p.complete, false); assert.equal(p.need, 100);
});

test("only verified/submitted/accepted counts", () => {
  assert.equal(total(withEvidence("lunar.ne.mare-crisium", "lunar.visual", "eye", "captured"), "lunar.visual"), 0);
  assert.equal(total(withEvidence("lunar.ne.mare-crisium", "lunar.visual", "eye", "verified"), "lunar.visual"), 1);
  assert.equal(total(withEvidence("lunar2.091", "lunar2.imaging", "imaging", "insufficient"), "lunar2.imaging"), 0);
});

test("modality rules per path", () => {
  assert.equal(total(withEvidence("lunar.bn.atlas", "lunar.binocular", "telescope", "verified"), "lunar.binocular"), 0);
  assert.equal(total(withEvidence("lunar.ne.mare-crisium", "lunar.imaging", "eye", "verified"), "lunar.imaging"), 0);
});

test("figures capped at four, substitutes count double", () => {
  let doc = R.emptyDoc();
  doc = apply(doc, "observation.add", { session: "moon-mosaic:2030", modality: "eye" }).doc;
  const oid = doc.observations[0].id;
  catalog.requirements.filter((r) => r.choose).forEach((r, i) =>
    doc.evidence.push({ id: `f${i}`, requirement: r.id, path: "lunar.eyes-only", observation: oid, state: "verified" }));
  assert.equal(R.pathProgress(catalog, doc, "lunar.eyes-only").credits, 4);
  const sub = R.pathProgress(catalog, withEvidence("lunar.opt.full-moon", "lunar.visual", "eye", "verified"), "lunar.visual");
  assert.equal(sub.substitute_credits, 2); assert.equal(sub.total, 2);
});

test("markers: inside the image, catalogue names matched, nothing inferred", () => {
  throws(() => apply(R.emptyDoc(), "marker.add", { asset: "a1", x: 1.2, y: 0.5, name: "Copernicus" }), /inside/);
  throws(() => apply(R.emptyDoc(), "marker.add", { asset: "nope", x: 0.5, y: 0.5, name: "Copernicus" }), /image/);
  let { doc, result } = apply(R.emptyDoc(), "marker.add", { asset: "a1", x: 0.5, y: 0.5, name: "  mare   crisium " });
  assert.equal(result.feature, "Mare Crisium"); assert.equal(result.label, null); assert.equal(result.confirmed, false);
  ({ doc, result } = apply(doc, "marker.add", { asset: "a1", x: 0.4, y: 0.4, name: "bright ray" }));
  assert.equal(result.feature, null); assert.equal(result.label, "bright ray");
  assert.equal(doc.observations.length, 0); assert.equal(doc.evidence.length, 0);
});

test("feature names match without their accents", () => {
  for (const [typed, name] of [["Romer", "Römer"], ["RÖMER", "Römer"], ["la perouse", "La Pérouse"], ["Vallis Schroteri", "Vallis Schröteri"], ["D\u2019Arrest", "D'Arrest"]])
    assert.equal(R.matchFeature(catalog, typed), name);
  assert.equal(R.matchFeature(catalog, "Rome"), null); assert.equal(R.matchFeature(catalog, ""), null);
  assert.equal(new Set(catalog.features.map((f) => R.foldName(f.name))).size, catalog.features.length);
  const { result } = apply(R.emptyDoc(), "marker.add", { asset: "a1", x: 0.5, y: 0.5, name: "Madler" });
  assert.equal(result.feature, "Mädler");
});

test("observation from markers is explicit, idempotent, needs a catalogued marker", () => {
  let doc = apply(R.emptyDoc(), "marker.add", { asset: "a1", x: 0.4, y: 0.4, name: "bright ray" }).doc;
  throws(() => apply(doc, "observation.fromMarkers", { asset: "a1" }), /catalogued/);
  doc = apply(doc, "marker.add", { asset: "a1", x: 0.2, y: 0.2, name: "Mons Rümker" }).doc;
  doc = apply(doc, "observation.fromMarkers", { asset: "a1" }).doc;
  doc = apply(doc, "marker.add", { asset: "a1", x: 0.3, y: 0.3, name: "Copernicus" }).doc;
  doc = apply(doc, "observation.fromMarkers", { asset: "a1" }).doc;
  assert.equal(doc.observations.length, 1);
  assert.deepEqual(doc.observations[0].features, ["Copernicus", "Mons Rümker"]);
  assert.equal(doc.observations[0].session, "dwarf:2030-01-01T03:00:00Z");
});

test("candidates only where imaging counts, imaging certificates first", () => {
  const c = R.candidates(catalog, ["Copernicus"], "imaging").map((x) => x.path);
  assert.ok(c.length);
  for (const p of ["lunar2.visual", "evo.visual", "lunar.binocular"]) assert.ok(!c.includes(p));
  assert.ok(c.lastIndexOf("lunar.imaging") < c.indexOf("lunar.visual"));
});

test("review needs what the requirement asks for", () => {
  let doc = apply(R.emptyDoc(), "marker.add", { asset: "a1", x: 0.2, y: 0.2, name: "Mons Rümker" }).doc;
  doc = apply(doc, "observation.fromMarkers", { asset: "a1" }).doc;
  const oid = doc.observations[0].id;
  let r = apply(doc, "evidence.link", { requirement: "lunar2.041", path: "lunar2.imaging", observation: oid });
  doc = r.doc; const eid = r.result.id;
  assert.equal(r.result.state, "captured");
  throws(() => apply(doc, "evidence.review", { id: eid, state: "verified" }), /description/);
  throws(() => apply(doc, "evidence.review", { id: eid, state: "insufficient" }), /why/);
  throws(() => apply(doc, "evidence.link", { requirement: "lunar2.041", path: "lunar2.imaging", observation: oid }), /already/);
  throws(() => apply(doc, "evidence.link", { requirement: "lunar2.041", path: "lunar2.visual", observation: oid }), /cannot count/);
  throws(() => apply(doc, "evidence.link", { requirement: "lunar.ne.mare-crisium", path: "lunar2.imaging", observation: oid }), /belong/);
  doc = apply(doc, "observation.update", { id: oid, description: "Low hills west of Oceanus Procellarum." }).doc;
  doc = apply(doc, "evidence.review", { id: eid, state: "verified" }).doc;
  assert.equal(R.pathProgress(catalog, doc, "lunar2.imaging").total, 1);
  doc = apply(doc, "evidence.review", { id: eid, state: "submitted" }).doc;
  throws(() => apply(doc, "evidence.unlink", { id: eid }), /submitted/);
});

test("sessions: details, remove/restore, visual sessions logged online", () => {
  throws(() => apply(R.emptyDoc(), "session.update", { key: "nope", sky: "clear" }), /session/);
  throws(() => apply(R.emptyDoc(), "session.update", { key: "moon-mosaic:2030", seeing: "great" }), /AL scale/);
  let doc = apply(R.emptyDoc(), "session.update", { key: "moon-mosaic:2030", sky: "clear", seeing: "P", notes: "turbulent" }).doc;
  doc = apply(doc, "session.remove", { key: "moon-mosaic:2030", reason: "duplicate" }).doc;
  assert.equal(doc.sessions["moon-mosaic:2030"].removed, true);
  doc = apply(doc, "session.restore", { key: "moon-mosaic:2030" }).doc;
  assert.equal(doc.sessions["moon-mosaic:2030"].removed, false);
  const r = apply(doc, "session.add", { start_utc: "2030-01-03T04:00:00Z", instrument: "binocular", sky: "clear" });
  doc = r.doc;
  doc = apply(doc, "observation.add", { session: r.result.key, modality: "binocular", features: ["mare crisium"], description: "Dark oval near the limb." }).doc;
  const oid = doc.observations.at(-1).id;
  throws(() => apply(doc, "evidence.link", { requirement: "lunar.ne.mare-crisium", path: "lunar.imaging", observation: oid }), /cannot count/);
  doc = apply(doc, "evidence.link", { requirement: "lunar.ne.mare-crisium", path: "lunar.binocular", observation: oid }).doc;
  doc = apply(doc, "evidence.review", { id: doc.evidence[0].id, state: "verified" }).doc;
  assert.equal(R.pathProgress(catalog, doc, "lunar.binocular").total, 1);
});

test("edits are pure: the input document is never changed", () => {
  const doc = R.emptyDoc();
  apply(doc, "marker.add", { asset: "a1", x: 0.5, y: 0.5, name: "Copernicus" });
  assert.deepEqual(doc, R.emptyDoc());
  throws(() => apply(doc, "nope", {}), /unknown edit/);
});

test("a composite can be removed and restored like a session", () => {
  const journal = { sessions: [], composites: [{ session_key: "composite:waxing" }] };
  let doc = R.emptyDoc();
  ({ doc } = R.applyEdit(doc, { op: "session.remove", args: { key: "composite:waxing", reason: "test" } }, { catalog, journal }));
  assert.equal(doc.sessions["composite:waxing"].removed, true);
  ({ doc } = R.applyEdit(doc, { op: "session.restore", args: { key: "composite:waxing" } }, { catalog, journal }));
  assert.equal(doc.sessions["composite:waxing"].removed, false);
  assert.throws(() => R.applyEdit(doc, { op: "session.remove", args: { key: "composite:nope" } }, { catalog, journal }));
});
