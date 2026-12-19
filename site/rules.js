// Lunar Observer rules: the one implementation of evidence and progress logic.
// Used by the public site (to show progress and to check edits before sending them) and by the
// Worker (which refuses any edit that breaks a rule before committing it). No dependencies.
//
// The edits document (edits.json in the private data repo) is the store of record for everything
// entered by hand: feature markers, observations, evidence links and reviews, session notes,
// visual sessions logged online, and removals. Captures and images come from the Mac (journal.json).
//
// Rules carried over from the Python version (Phase 2), unchanged:
//  - nothing is inferred: markers create no observation, observations create no evidence;
//  - a marker must be inside the image; a catalogued name (any case) is stored as that feature;
//  - evidence can only be linked where the observation's modality counts for that path;
//  - a counting state (verified/submitted/accepted) is refused while the requirement's asked-for
//    evidence is missing; "insufficient" needs a reason; submitted evidence can't be unlinked;
//  - progress counts only verified/submitted/accepted evidence, honours choose-N groups and
//    optional substitutes, separately per certification path.

export const SCHEMA = 1;
export const STATES = ["none", "insufficient", "captured", "verified", "submitted", "accepted"];
export const COUNTING = new Set(["verified", "submitted", "accepted"]);
export const MODALITIES = ["eye", "binocular", "telescope", "imaging"];
export const SEEING = ["E", "VG", "G", "F", "P"];
const PATH_MODALITIES = { "lunar.eyes-only": ["eye"], "lunar.binocular": ["eye", "binocular"] };
const LUNAR_PATH_LEVELS = {
  "lunar.eyes-only": ["naked-eye", "eyes-only"],
  "lunar.binocular": ["naked-eye", "binocular", "eyes-only"],
};
export const EVIDENCE_LABELS = {
  "description": "written description", "epoch-estimate": "epoch estimate", "epoch-actual": "actual epoch",
  "epoch-reasoning": "epoch reasoning", "sketch": "sketch", "image": "image", "sketch-or-image": "sketch or image",
  "site-rationale": "site rationale",
};
const OBS_FIELDS = ["description", "epoch_estimate", "epoch_actual", "epoch_reasoning", "site_rationale", "notes"];

export class RuleError extends Error {}
const fail = (msg) => { throw new RuleError(msg); };

export const emptyDoc = () => ({ schema: SCHEMA, next: 1, markers: [], observations: [], evidence: [], sessions: {} });

// ---- catalogue helpers ------------------------------------------------------------------------
// A name as it is compared: no accents, case or extra spaces, and a plain apostrophe ("Romer" finds "Römer").
export const foldName = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[\u2018\u2019]/g, "'")
  .toLowerCase().trim().replace(/\s+/g, " ");

export function index(catalog) {
  if (catalog._ix) return catalog._ix;
  const paths = {};
  for (const prog of catalog.programs) for (const p of prog.paths) paths[p.id] = { ...p, program: prog.id, prog };
  const ix = {
    paths,
    req: Object.fromEntries(catalog.requirements.map((r) => [r.id, r])),
    features: new Map(catalog.features.map((f) => [foldName(f.name), f.name])),
  };
  Object.defineProperty(catalog, "_ix", { value: ix, enumerable: false });
  return ix;
}

export function matchFeature(catalog, text) {
  return index(catalog).features.get(foldName(text)) || null;
}

export const pathModalities = (catalog, pid) => PATH_MODALITIES[pid] || index(catalog).paths[pid].modalities;
const imagingOnly = (catalog, pid) => {
  const m = index(catalog).paths[pid].modalities;
  return m.length === 1 && m[0] === "imaging";
};

export function pathRequirements(catalog, pid) {
  const p = index(catalog).paths[pid];
  const levels = LUNAR_PATH_LEVELS[pid];
  return catalog.requirements.filter((r) => r.program === p.program && (!levels || levels.includes(r.level)));
}

// ---- journal helpers (captures published by the Mac, plus sessions logged online) ---------------
export function assetsByKey(journal) {
  const out = {};
  for (const s of journal?.sessions || []) for (const a of s.assets || []) if (a.key) out[a.key] = { ...a, session: s.key };
  return out;
}
export function sessionKeys(journal, doc) {
  const keys = new Set((journal?.sessions || []).map((s) => s.key).filter(Boolean));
  for (const c of journal?.composites || []) if (c.session_key) keys.add(c.session_key);   // removable like a session
  for (const k of Object.keys(doc.sessions || {})) if (doc.sessions[k].created) keys.add(k);
  return keys;
}

// ---- evidence checks ------------------------------------------------------------------------------
export function missing(catalog, doc, ev) {
  const { req } = index(catalog);
  const o = doc.observations.find((x) => x.id === ev.observation);
  const r = req[ev.requirement];
  const hasImage = Boolean(o?.asset || ev.asset);
  const hasSketch = Boolean(o?.sketch);
  const imaging = imagingOnly(catalog, ev.path);
  const out = [];
  for (const need of r.evidence || []) {
    const ok = {
      "description": Boolean(o?.description), "epoch-estimate": Boolean(o?.epoch_estimate),
      "epoch-actual": Boolean(o?.epoch_actual), "epoch-reasoning": Boolean(o?.epoch_reasoning),
      "site-rationale": Boolean(o?.site_rationale), "sketch": hasSketch || (imaging && hasImage),
      "image": hasImage, "sketch-or-image": hasSketch || hasImage,
    }[need];
    if (ok === false) out.push(EVIDENCE_LABELS[need] || need);
  }
  if (imaging && !hasImage) out.push("an image");
  return out;
}

export function candidates(catalog, features, modality) {
  const { paths } = index(catalog);
  const fs = new Set(features);
  const out = [];
  for (const pid of Object.keys(paths)) {
    if (!pathModalities(catalog, pid).includes(modality)) continue;
    for (const r of pathRequirements(catalog, pid)) {
      const hit = (r.features || []).filter((f) => fs.has(f)).sort();
      if (hit.length) out.push({ path: pid, requirement: r.id, name: r.name, features: hit, all_features: r.features,
                                 lighting: r.lighting || {}, evidence: r.evidence || [] });
    }
  }
  const mono = (c) => (imagingOnly(catalog, c.path) && modality === "imaging" ? 0 : 1);
  return out.sort((a, b) => mono(a) - mono(b) || a.path.localeCompare(b.path) || a.requirement.localeCompare(b.requirement));
}

// ---- progress -----------------------------------------------------------------------------------------
export function requirementStates(catalog, doc, pid) {
  const allowed = pathModalities(catalog, pid);
  const obs = Object.fromEntries(doc.observations.map((o) => [o.id, o]));
  const best = {};
  for (const e of doc.evidence) {
    if (e.path !== pid) continue;
    const o = obs[e.observation];
    if (!o || !allowed.includes(o.modality)) continue;
    if (STATES.indexOf(e.state) > STATES.indexOf(best[e.requirement] || "none")) best[e.requirement] = e.state;
  }
  return Object.fromEntries(pathRequirements(catalog, pid).map((r) => [r.id, best[r.id] || "none"]));
}

export function pathProgress(catalog, doc, pid) {
  const states = requirementStates(catalog, doc, pid);
  const p = index(catalog).paths[pid];
  const need = p.need.credits;
  let credits = 0, substitutes = 0;
  const groupUsed = {}, counts = {};
  for (const r of pathRequirements(catalog, pid)) {
    const s = states[r.id];
    if (!r.substitute) counts[s] = (counts[s] || 0) + 1;
    if (!COUNTING.has(s)) continue;
    if (r.substitute) substitutes += r.substitute.credit;
    else if (r.choose) {
      const g = r.choose.group;
      if ((groupUsed[g] || 0) < r.choose.count) { groupUsed[g] = (groupUsed[g] || 0) + 1; credits += r.credit ?? 1; }
    } else credits += r.credit ?? 1;
  }
  const total = credits + substitutes;
  return { path: pid, need, credits, substitute_credits: substitutes, total: Math.min(total, need), complete: total >= need,
           states: counts, prerequisites: p.prerequisites || p.prog.prerequisites || [], requirements: states };
}

// ---- edits ----------------------------------------------------------------------------------------------
// applyEdit(doc, edit, ctx) -> {doc, result}. Pure: returns a new document or throws RuleError.
// ctx = {catalog, journal, now: ISO string, by: name}
export function applyEdit(doc0, edit, ctx) {
  const doc = structuredClone(doc0 || emptyDoc());
  const { catalog, journal } = ctx;
  const at = ctx.now || new Date().toISOString();
  const by = ctx.by || null;
  const assets = assetsByKey(journal);
  const id = (p) => `${p}${doc.next++}`;
  const str = (v, max = 4000) => (v == null ? null : String(v).trim().slice(0, max) || null);
  const findOr = (list, x, what) => list.find((y) => y.id === x) || fail(`no such ${what}`);
  const a = edit.args || {};
  let result = null;

  switch (edit.op) {
    case "marker.add": {
      const asset = assets[a.asset] || fail("no such image");
      const x = Number(a.x), y = Number(a.y);
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) fail("marker must be inside the image (0..1)");
      const name = str(a.name, 200);
      if (!name) fail("give a feature or a label");
      const feature = matchFeature(catalog, name);
      const m = { id: id("m"), asset: a.asset, session: asset.session, x: +x.toFixed(5), y: +y.toFixed(5),
                  feature, label: feature ? null : name, note: str(a.note, 500), confirmed: false, at, by };
      doc.markers.push(m); result = m; break;
    }
    case "marker.confirm": {
      const m = findOr(doc.markers, a.id, "marker"); m.confirmed = Boolean(a.confirmed); m.at = at; result = m; break;
    }
    case "marker.delete": {
      findOr(doc.markers, a.id, "marker"); doc.markers = doc.markers.filter((m) => m.id !== a.id); break;
    }
    case "observation.fromMarkers": {
      const asset = assets[a.asset] || fail("no such image");
      const feats = [...new Set(doc.markers.filter((m) => m.asset === a.asset && m.feature).map((m) => m.feature))].sort();
      if (!feats.length) fail("none of the markers is named after a catalogued feature");
      let o = doc.observations.find((x) => x.asset === a.asset && x.modality === "imaging");
      if (!o) {
        o = { id: id("o"), session: asset.session, asset: a.asset, modality: "imaging", method: null,
              time_utc: asset.capture_utc || null, features: [], at, by };
        for (const k of OBS_FIELDS) o[k] = null;
        doc.observations.push(o);
      }
      o.features = [...new Set([...o.features, ...feats])].sort(); o.at = at; result = o; break;
    }
    case "observation.add": { // a visual (or other) observation logged by hand, e.g. at the eyepiece
      if (!sessionKeys(journal, doc).has(a.session)) fail("no such session");
      if (!MODALITIES.includes(a.modality)) fail("modality must be eye, binocular, telescope or imaging");
      const feats = (a.features || []).map((f) => matchFeature(catalog, f) || fail(`unknown feature ${f}`));
      const o = { id: id("o"), session: a.session, asset: null, modality: a.modality, method: str(a.method, 60),
                  time_utc: str(a.time_utc, 40), features: [...new Set(feats)].sort(), at, by };
      for (const k of OBS_FIELDS) o[k] = str(a[k]);
      doc.observations.push(o); result = o; break;
    }
    case "observation.update": {
      const o = findOr(doc.observations, a.id, "observation");
      for (const k of OBS_FIELDS) if (k in a) o[k] = str(a[k]);
      if (a.features) o.features = [...new Set(a.features.map((f) => matchFeature(catalog, f) || fail(`unknown feature ${f}`)))].sort();
      o.at = at; result = o; break;
    }
    case "evidence.link": {
      const { req, paths } = index(catalog);
      const r = req[a.requirement] || fail(`unknown requirement ${a.requirement}`);
      if (!paths[a.path] || !pathRequirements(catalog, a.path).includes(r)) fail(`${a.requirement} does not belong to path ${a.path}`);
      const o = findOr(doc.observations, a.observation, "observation");
      if (!pathModalities(catalog, a.path).includes(o.modality)) fail(`a ${o.modality} observation cannot count toward ${a.path}`);
      if (doc.evidence.some((e) => e.requirement === a.requirement && e.path === a.path && e.observation === o.id)) fail("already linked");
      const e = { id: id("e"), requirement: a.requirement, path: a.path, observation: o.id, asset: o.asset || null,
                  state: "captured", note: null, reviewed: null, at, by };
      doc.evidence.push(e); result = e; break;
    }
    case "evidence.review": {
      const e = findOr(doc.evidence, a.id, "evidence");
      if (!STATES.includes(a.state) || a.state === "none") fail("unknown state");
      const note = str(a.note, 1000);
      if (a.state === "insufficient" && !note) fail("say why it is insufficient");
      if (COUNTING.has(a.state)) {
        const gaps = missing(catalog, doc, e);
        if (gaps.length) fail("can't count yet; missing: " + gaps.join(", "));
      }
      e.state = a.state; e.note = note; e.reviewed = at; e.by = by; result = e; break;
    }
    case "evidence.unlink": {
      const e = findOr(doc.evidence, a.id, "evidence");
      if (e.state === "submitted" || e.state === "accepted") fail("submitted evidence stays; record the outcome instead");
      doc.evidence = doc.evidence.filter((x) => x.id !== a.id); break;
    }
    case "session.update": {
      if (!sessionKeys(journal, doc).has(a.key)) fail("no such session");
      const s = (doc.sessions[a.key] ||= {});
      if ("sky" in a) s.sky = str(a.sky, 60);
      if ("seeing" in a) { if (a.seeing && !SEEING.includes(a.seeing)) fail("seeing uses the AL scale: E, VG, G, F, P"); s.seeing = a.seeing || null; }
      if ("transparency" in a) { const t = a.transparency === "" || a.transparency == null ? null : Number(a.transparency);
        if (t != null && !(Number.isInteger(t) && t >= 1 && t <= 6)) fail("transparency is 1-6"); s.transparency = t; }
      if ("notes" in a) s.notes = str(a.notes);
      s.at = at; result = s; break;
    }
    case "session.add": { // a session logged online (visual work with no Mac import)
      const start = str(a.start_utc, 40);
      if (!start || Number.isNaN(Date.parse(start))) fail("give the start time");
      const key = `web:${id("s")}`;
      doc.sessions[key] = { created: true, start_utc: new Date(start).toISOString().replace(/\.\d{3}Z$/, "Z"),
                            instrument: str(a.instrument, 60), site: str(a.site, 60), sky: str(a.sky, 60),
                            seeing: SEEING.includes(a.seeing) ? a.seeing : null, notes: str(a.notes), at, by };
      result = { key, ...doc.sessions[key] }; break;
    }
    case "session.remove": {
      if (!sessionKeys(journal, doc).has(a.key)) fail("no such session");
      const s = (doc.sessions[a.key] ||= {}); s.removed = true; s.removed_reason = str(a.reason, 300); s.at = at; result = s; break;
    }
    case "session.restore": {
      const s = doc.sessions[a.key] || fail("no such session"); s.removed = false; s.removed_reason = null; s.at = at; result = s; break;
    }
    default: fail(`unknown edit ${edit.op}`);
  }
  doc.updated = at;
  return { doc, result };
}

export const OPS = ["marker.add", "marker.confirm", "marker.delete", "observation.fromMarkers", "observation.add",
  "observation.update", "evidence.link", "evidence.review", "evidence.unlink", "session.update", "session.add",
  "session.remove", "session.restore"];
