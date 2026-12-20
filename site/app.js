// Lunar Observer static site. Captures and images come from data/*.json (made on the Mac by
// `lunar-observer export`); hand-entered records (markers, observations, evidence, session notes,
// removals) come from the edits document via the Worker, with data/edits.json as the fallback copy.
// Progress is computed here with the same rules the Worker enforces (rules.js).
import * as R from "./rules.js?v=dev";
import { openViewer, gridSVG, findSVG, featureShown, matchNames, project } from "./viewer.js?v=dev";
import { planNights, local, zoned, RULES as PLAN } from "./plan.js?v=dev";
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const STATE_LABEL = {none: "not observed", captured: "captured, pending review", insufficient: "insufficient",
  verified: "verified", submitted: "submitted", accepted: "accepted"};
const PATH_ORDER = ["lunar.eyes-only", "lunar.binocular", "lunar.visual", "lunar.imaging",
  "lunar2.visual", "lunar2.imaging", "evo.visual", "evo.imaging"];
let D = {};
let EDIT = { pass: null, by: "Rick", marking: null, pending: null, busy: false };
// The password is kept (in this browser, or only this tab on a shared device) until it's refused or
// "sign out" is chosen; the Edit button only turns editing on and off.
try { EDIT.pass = localStorage.getItem("lo-pass") || sessionStorage.getItem("lo-pass") || null; EDIT.on = Boolean(EDIT.pass) && localStorage.getItem("lo-editing") === "1"; } catch {}

async function load() {
  const names = ["meta", "catalog", "journal"];
  try {
    const res = await Promise.all(names.map(n => fetch(`data/${n}.json`, {cache: "no-cache"}).then(r => {
      if (!r.ok) throw new Error(`${n}.json: ${r.status}`); return r.json(); })));
    names.forEach((n, i) => D[n] = res[i]);
  } catch (e) {
    $("#main").innerHTML = `<p>The data isn't available right now (${esc(e.message)}).</p>`; return;
  }
  D.edits = await loadEdits();
  derive();
  const m = D.meta;
  $("#who").innerHTML = `${esc(m.observer)}, ${esc(m.region)}, <a href="${esc(m.club.url)}">${esc(m.club.name)}</a>`;
  const age = (Date.now() - Date.parse(m.generated_utc)) / 864e5;
  $("#foot").innerHTML = `Data updated ${esc(new Date(m.generated_utc).toLocaleString())}` +
    (age > 3 ? ` <strong>(${Math.floor(age)} days old)</strong>` : "") +
    (m.mode !== "live" ? ` · <strong>DEMO DATA, not real progress</strong>` : "") +
    (m.image_license ? ` · Images © ${esc(m.image_license.creator)}, <a href="${esc(m.image_license.url)}">${esc(m.image_license.name)}</a>` : "") +
    ` · Not affiliated with the Astronomical League. Progress shown is the observer's own review, not an award.`;
  route();
}

async function loadEdits() {
  for (const url of [D.meta.edits_url, "data/edits.json"].filter(Boolean)) {
    try {
      const r = await fetch(url, {cache: "no-store"});
      if (r.ok) { const j = await r.json(); D.editsSource = url === "data/edits.json" ? "snapshot" : "live"; return j.doc || j; }
    } catch {}
  }
  D.editsSource = "none";
  return R.emptyDoc();
}

// Everything shown is derived from catalog + journal + edits, so an edit only needs a re-render.
function derive() {
  const E = D.edits, J = D.journal;
  D.progress = {paths: {}, certifications: {}};
  for (const pid of PATH_ORDER) D.progress.paths[pid] = R.pathProgress(D.catalog, E, pid);
  const removed = k => E.sessions?.[k]?.removed;
  const sessions = J.sessions.map(s => {
    const o = E.sessions?.[s.key] || {};
    return {...s, sky: o.sky ?? s.sky, seeing: o.seeing ?? s.seeing, transparency: o.transparency ?? s.transparency,
            notes: o.notes ?? s.notes, removed: Boolean(o.removed), removed_reason: o.removed_reason};
  });
  // Sessions logged online (visual work): no images, shown in the journal like the others.
  for (const [k, v] of Object.entries(E.sessions || {})) {
    if (!v.created) continue;
    const start = v.start_utc;
    sessions.push({id: k.replace(/[^a-z0-9]/gi, ""), key: k, start_local: start, start_utc: start, site: v.site,
                   instrument: ({eye: "Naked eye", binocular: "Monarch M7 8×42 binoculars", telescope: "Evolution 8 EdgeHD, eyepiece"}[v.instrument] || v.instrument || ""),
                   sky: v.sky, seeing: v.seeing, transparency: v.transparency, notes: v.notes, assets: [], removed: Boolean(v.removed),
                   lunation: lunationOf(start), online: true});
  }
  sessions.sort((a, b) => Date.parse(b.start_utc || b.start_local) - Date.parse(a.start_utc || a.start_local));
  D.sessions = sessions;
  D.composites = (J.composites || []).map(c => { const o = E.sessions?.[c.session_key] || {};
    return {...c, removed: Boolean(o.removed), removed_reason: o.removed_reason}; });
  D.sessionByKey = Object.fromEntries(sessions.map(s => [s.key, s]));
  D.evidence = E.evidence.map(e => {
    const o = E.observations.find(x => x.id === e.observation) || {};
    const s = D.sessionByKey[o.session];
    return {...e, session: s && !removed(s.key) ? s : null, image: Boolean(o.asset)};
  });
}

// Meeus lunation (Astronomical Algorithms ch. 49, main terms) for sessions logged online;
// the Mac computes the same for captures.
function newMoon(k) {
  const T = k / 1236.85, rad = Math.PI / 180, sin = Math.sin;
  let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T;
  const E = 1 - 0.002516 * T, M = (2.5534 + 29.1053567 * k) * rad, Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T * T) * rad;
  const F = (160.7108 + 390.67050284 * k) * rad, Om = (124.7746 - 1.56375588 * k) * rad;
  jde += -0.4072 * sin(Mp) + 0.17241 * E * sin(M) + 0.01608 * sin(2 * Mp) + 0.01039 * sin(2 * F) + 0.00739 * E * sin(Mp - M)
    - 0.00514 * E * sin(Mp + M) + 0.00208 * E * E * sin(2 * M) - 0.00111 * sin(Mp - 2 * F) - 0.00057 * sin(Mp + 2 * F)
    + 0.00056 * E * sin(2 * Mp + M) - 0.00042 * sin(3 * Mp) + 0.00042 * E * sin(M + 2 * F) + 0.00038 * E * sin(M - 2 * F)
    - 0.00024 * E * sin(2 * Mp - M) - 0.00017 * sin(Om);
  return (jde - 2440587.5) * 864e5 - 69e3; // ms since 1970, TT -> UT
}
function lunationOf(iso) {
  const t = Date.parse(iso);
  let k = Math.floor((t - newMoon(0)) / (29.530588861 * 864e5));
  while (newMoon(k) > t) k--;
  while (newMoon(k + 1) <= t) k++;
  return {ln: k, new_moon_utc: new Date(newMoon(k)).toISOString(), age_days: (t - newMoon(k)) / 864e5};
}

const paths = () => Object.fromEntries(D.catalog.programs.flatMap(p => p.paths.map(x => [x.id, {...x, program: p}])));
const reqs = () => Object.fromEntries(D.catalog.requirements.map(r => [r.id, r]));
const st = s => `<span class="st st-${s}">${esc(STATE_LABEL[s] || s)}</span>`;
const hrs = m => (m / 60).toFixed(m < 600 ? 1 : 0);

function viewProgress() {
  const P = paths(), pr = D.progress.paths;
  let h = `<p class="muted">Credits verified on review, per certification path. Each path is counted separately;
    the same observation counts toward a path only if its method is allowed there. Lunar II and Lunar Evolution
    need the Lunar certificate before submission.</p>`;
  for (const prog of D.catalog.programs) {
    h += `<h2>${esc(prog.name)} <a class="small" href="${esc(prog.rules_url)}">official rules</a></h2><div class="grid">`;
    for (const p of prog.paths) {
      const x = pr[p.id], pct = Math.round(100 * x.total / x.need);
      const pend = x.states.captured || 0, cert = D.progress.certifications[p.id];
      h += `<div class="card"><div><strong>${esc(p.name)}</strong></div>
        <div class="big">${x.total} <span class="muted small">/ ${x.need}</span></div>
        <div class="bar" role="img" aria-label="${pct}%"><span style="width:${pct}%"></span></div>
        <div class="small muted">${pend ? `<a href="#review">${pend} pending review</a> · ` : ""}${x.substitute_credits ? `${x.substitute_credits} from substitutes · ` : ""}${cert ? esc(cert.state) : "not submitted"}</div>
        <div class="small">${esc(p.note)}</div></div>`;
    }
    h += `</div>`;
  }
  return h;
}

function viewRequirements() {
  const progs = D.catalog.programs;
  const opts = (arr) => arr.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
  return `<div class="filters">
    <select id="f-path" aria-label="Path"><option value="">Any path</option>${opts(PATH_ORDER.map(p => [p, paths()[p].program.name + ": " + paths()[p].name]))}</select>
    <select id="f-state" aria-label="Status"><option value="">Any status</option>${opts(Object.entries(STATE_LABEL))}</select>
    <select id="f-method" aria-label="Suggested method"><option value="">Any method</option>${opts(Object.entries(D.catalog.effort.methods).map(([k, m]) => [k, m.label]))}</select>
    <input id="f-text" type="search" placeholder="Search name or feature" aria-label="Search">
  </div><div id="req-table" class="scroll"></div>`;
}

function renderReqTable() {
  const path = $("#f-path").value, state = $("#f-state").value, method = $("#f-method").value;
  const text = $("#f-text").value.trim().toLowerCase();
  // One path, or every path ("Any path"): a requirement is listed once, with its state on each path it belongs to.
  const pids = path ? [path] : PATH_ORDER, P = paths();
  const on = r => pids.filter(p => r.id in D.progress.paths[p].requirements);
  const stateOn = (r, p) => D.progress.paths[p].requirements[r.id];
  const itemOf = r => on(r).map(p => D.catalog.estimates[p]?.methods?.[r.id]).find(Boolean);
  const ev = D.evidence.filter(e => pids.includes(e.path) && e.session);
  const rows = D.catalog.requirements.filter(r => on(r).length)
    .filter(r => !state || on(r).some(p => stateOn(r, p) === state))
    .filter(r => !method || itemOf(r)?.method === method)
    .filter(r => !text || (r.name + " " + (r.features || []).join(" ")).toLowerCase().includes(text));
  const light = l => !l ? "" : l.age_days ? `${l.class === "midday" ? "midday, " : ""}day ${l.age_days.join(" or ")}` :
    ({research: "research the best time", any: "any phase", "near-new": `within ${l.max_hours_from_new || 72} h of new`}[l.class] || l.class.replace(/-/g, " "));
  $("#req-table").innerHTML = `<table><thead><tr><th>#</th><th>Requirement</th><th>Lighting</th><th>Suggested</th><th>Status</th></tr></thead><tbody>` +
    rows.map(r => {
      const it = itemOf(r), m = it ? D.catalog.effort.methods[it.method] : null;
      const ps = on(r), seen = ps.filter(p => stateOn(r, p) !== "none");
      const status = path ? st(stateOn(r, path)) : seen.length
        ? seen.map(p => `<div class="small">${esc(P[p].name.replace(/ \(partial\)/, ""))}: ${st(stateOn(r, p))}</div>`).join("") : st("none");
      const links = ev.filter(e => e.requirement === r.id).map(e =>
        `<a href="#journal-${e.session.id}" title="${esc(STATE_LABEL[e.state])}">${e.image ? "image" : "log"}</a>`).join(" ");
      return `<tr><td>${esc(r.number ?? "")}</td><td>${path ? "" : `<span class="small muted">${esc(P[ps[0]].program.name)} · </span>`}<strong>${esc(r.name)}</strong>
        ${r.substitute ? `<span class="small muted"> · optional, counts ${r.substitute.credit}</span>` : ""}
        ${r.choose ? `<span class="small muted"> · any ${r.choose.count}</span>` : ""}
        ${r.summary ? `<div class="small muted">${esc(r.summary)}</div>` : ""}</td>
        <td class="small">${esc(light(r.lighting))}</td>
        <td class="small">${m ? esc(m.label.split(",")[0]) + `<div class="muted">${esc(it.reason)}</div>` : ""}</td>
        <td>${status} ${links}</td></tr>`;
    }).join("") + `</tbody></table><p class="small muted">${rows.length} shown</p>`;
}

// A thumbnail framed on the Moon's disc, so every thumbnail shows the Moon at the same size
// (the disc fills DISC_FILL of the square; parts outside the photo stay black). Small discs
// (DWARF frames) use the public image instead of the thumbnail so they stay sharp.
const DISC_FILL = 0.92;
function discThumb(a) {
  const g = a.geo, plain = `<img src="${esc(a.thumb || a.image)}" alt="" loading="lazy">`;
  if (!g || !g.r || !a.width || !a.height) return plain;
  const S = 2 * g.r / DISC_FILL, pct = v => (100 * v / S).toFixed(3) + "%";
  const thumbScale = 360 / Math.max(a.width, a.height);
  const src = a.thumb && 2 * g.r * thumbScale >= 240 ? a.thumb : a.image;
  return `<span class="jdisc"><img src="${esc(src)}" alt="" loading="lazy" style="width:${pct(a.width)};left:${pct(S / 2 - g.cx)};top:${pct(S / 2 - g.cy)}"></span>`;
}

// Short camera ID for thumbnails: "DWARF 3 TELE" -> "DWARF3", "ZWO ASI482MC" -> "ASI482MC".
const camShort = c => !c ? "" : /^DWARF/i.test(c) ? "DWARF3" : c.replace(/^ZWO\s+/i, "");
const fmtDay = (iso, opts) => new Date(iso).toLocaleDateString(undefined, opts);

const editing = () => Boolean(EDIT.pass && EDIT.on);
// A mosaic's frames, all per tile: recorded, saved (left out when that was all of them), and the share stacked,
// which is the stacker's own count where it reported one, or else its setting.
function tileFrames(a) {
  const tiles = a.processing?.tiles; if (!tiles?.length) return null;
  const span = k => { const v = tiles.map(t => t[k]).filter(n => n != null), lo = Math.min(...v), hi = Math.max(...v);
    return v.length ? lo === hi ? `${lo}` : `${lo}–${hi}` : null; };
  const rec = span("frames_recorded"), saved = span("frames_saved"), counted = tiles.every(t => t.frames_stacked != null),
    stk = span(counted ? "frames_stacked" : "frames_stacked_setting");
  return rec && stk ? [`frames per tile: ${rec} recorded, ${saved && saved !== rec ? `${saved} saved, ` : ""}best ${stk} stacked${counted ? "" : " (25%, stacker setting)"}`] : null;
}
const markersOf = key => (D.edits.markers || []).filter(m => m.asset === key);
const obsOfAsset = key => (D.edits.observations || []).find(o => o.asset === key && o.modality === "imaging");
const obsOfSession = k => (D.edits.observations || []).filter(o => o.session === k && !o.asset);
const PATH_NAME = pid => { const p = paths()[pid]; return `${p.program.name}: ${p.name}`; };

function viewJournal() {
  const onlyMarked = markedOnly();
  const hasMarks = s => s.assets.some(a => markersOf(a.key).length);
  const S = D.sessions.filter(s => (editing() || !s.removed) && (!onlyMarked || hasMarks(s)));
  if (!S.length) return onlyMarked ? `${finderBar()}<p>No photos have marked features yet.</p>` : `<p>No published sessions yet.</p>${editing() ? logForm() : ""}`;
  // Group by Meeus Lunation Number (sessions arrive newest first).
  const groups = [];
  for (const s of S) {
    const ln = s.lunation ? s.lunation.ln : null;
    if (!groups.length || groups[groups.length - 1].ln !== ln) groups.push({ln, lun: s.lunation, sessions: []});
    groups[groups.length - 1].sessions.push(s);
  }
  const lnTitle = g => g.ln == null ? "Lunation unknown"
    : `LN ${g.ln} <span class="muted">· new Moon ${esc(fmtDay(g.lun.new_moon_utc, {month: "short", day: "numeric", year: "numeric"}))}</span>`;
  const thumb = (s, a) => `<button type="button" class="jthumb${s.removed ? " removed" : ""}" data-target="journal-${s.id}" title="${esc(s.instrument)}">
      ${a ? discThumb(a) : `<span class="jnoimg">${esc(s.instrument.split(" ")[0] || "log")}</span>`}
      <span class="jcap"><span>${esc(fmtDay(s.start_local, {month: "short", day: "numeric"}))}</span><span class="jcam">${esc(a ? camShort(a.camera) : "visual")}</span></span>
      ${s.lunation ? `<span>day ${s.lunation.age_days.toFixed(1)}</span>` : ""}
    </button>`;
  const C = onlyMarked ? [] : D.composites.filter(c => editing() || !c.removed);
  const cthumb = c => `<button type="button" class="jthumb" data-target="journal-composite-${esc(c.lighting)}" title="Terminator composite, ${esc(c.lighting)}">
      ${discThumb(c)}
      <span class="jcap"><span>${esc(c.lighting === "waxing" ? "Waxing" : "Waning")}</span><span class="jcam">${c.pieces.length} parts</span></span>
      <span>composite</span></button>`;
  const crail = C.length ? `<div class="jgroup"><div class="jln">Terminator composites</div><div class="jthumbs">${C.map(cthumb).join("")}</div></div>` : "";
  const centries = C.length ? `<h2 class="jlnhead">Terminator composites</h2>` + C.map(composite).join("") : "";
  const rail = groups.map(g => `<div class="jgroup"><div class="jln">${lnTitle(g)}</div><div class="jthumbs">
    ${g.sessions.map(s => s.assets.length ? s.assets.map(a => thumb(s, a)).join("") : thumb(s, null)).join("")}</div></div>`).join("");
  const entries = groups.map(g => `<h2 class="jlnhead">${lnTitle(g)}</h2>` + g.sessions.map(entry).join("")).join("");
  return `<p class="muted small">Grouped by Meeus Lunation Number (LN 0 began with the new Moon of 2000 January 6).
    Day = days since that lunation's new Moon.${editing() ? ` <strong>Editing</strong> as ${esc(EDIT.by)} <button type="button" class="linkish" data-signout title="Forget the saved password on this device">sign out</button>.` : ""}</p>
    ${editing() ? logForm() : ""}
    ${finderBar()}
    <div class="journal"><aside class="jrail" aria-label="Sessions"><div class="jtop"><button type="button" data-top>↑ Top</button><span class="fbtn">${findButton()}<button type="button" data-findreset hidden aria-label="Clear the search" title="Clear the search and show all photos">✕</button></span></div>${crail}${rail}</aside><div class="jentries">${entries}${centries}</div></div>`;
}

// ---- terminator composites: one full Moon from the low-Sun parts of many nights -----------------------
const PIECE_COLOUR = p => p.role === "base" ? "#c8c8d0" : p.kind === "dwarf" ? "#5fd0ff" : "#ffcc33";

function composite(c) {
  const W = c.width, H = c.height, fs = Math.round(W / 70);
  const cam = p => p.kind === "dwarf" ? "DWARF3" : camShort(p.camera || "");
  const label = p => `${fmtDay(p.night + "T12:00", {month: "short", day: "numeric"})} ${cam(p)}`;  // a local date, not UTC midnight
  // Nudge labels that would print on top of each other.
  const placed = [];
  const at = p => { let [x, y] = p.label_at; const w = label(p).length * fs * 0.55;
    while (placed.some(([u, v, ww]) => Math.abs(v - y) < fs * 1.1 && Math.abs(u - x) < (w + ww) / 2)) y += fs * 1.25;
    placed.push([x, y, w]); return [x, y]; };
  const link = p => { const s = p.journal && D.sessionByKey[p.journal]; return s && !s.removed ? `#journal-${s.id}` : null; };
  const shapes = c.pieces.map(p => {
    const d = p.outline.map(r => "M" + r.map(([x, y]) => `${x},${y}`).join("L") + "Z").join("");
    const col = PIECE_COLOUR(p), href = link(p);
    const body = `<path d="${d}" fill="${col}" fill-opacity="0.07" fill-rule="evenodd" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"${p.role === "base" ? ` stroke-dasharray="6 6"` : ""}/>
      ${p.label_at ? `<text x="${at(p)[0]}" y="${placed[placed.length - 1][1]}" font-size="${fs}" fill="${col}" text-anchor="middle" dominant-baseline="middle"
        stroke="#000" stroke-width="${fs / 5}" paint-order="stroke">${esc(p.role === "base" ? label(p) + " (base)" : label(p))}</text>` : ""}`;
    return href ? `<a href="${href}"><title>${esc(label(p))}: open that night's journal entry</title>${body}</a>` : `<g>${body}</g>`;
  }).join("");
  const row = p => { const href = link(p);
    return `<li><span class="swatch" style="background:${PIECE_COLOUR(p)}"></span>${href ? `<a href="${href}">${esc(label(p))}</a>` : esc(label(p))}
      <span class="muted">${[p.role === "base" ? "base (full Moon)" : "terminator", p.local_time && p.local_time.slice(11),
        p.lit_percent != null && `${p.lit_percent}% lit`, p.sun_altitude_median_deg != null && `Sun ${p.sun_altitude_median_deg}° up`,
        p.share_of_disc != null && `${(p.share_of_disc * 100).toFixed(p.share_of_disc < 0.01 ? 1 : 0)}% of the disc`].filter(Boolean).map(esc).join(" · ")}</span></li>`; };
  const nights = new Set(c.pieces.filter(p => p.role !== "base").map(p => p.night)).size;
  return `<article class="card jentry${c.removed ? " removed" : ""}" id="journal-composite-${esc(c.lighting)}" data-key="${esc(c.key)}">
    <h3>Terminator composite: ${c.lighting === "waxing" ? "waxing (morning light)" : "waning (evening light)"}
      <span class="muted small">updated ${esc(c.made_local || "")}</span></h3>
    <p class="small">One full Moon assembled from the low-Sun strips near the terminator on ${nights} night${nights === 1 ? "" : "s"},
      laid over a full-Moon mosaic. It grows as more nights are added. Lunar north up, Mare Crisium to the right.</p>
    ${c.removed ? `<p class="small warn">Removed from the public site${c.removed_reason ? `: ${esc(c.removed_reason)}` : ""}.</p>` : ""}
    <figure class="jfig cfig ${prefClasses()}"${figAttrs(c)} data-title="Terminator composite, ${esc(c.lighting)}">
      ${imageBlock(c, `Terminator composite of the Moon, ${c.lighting}`,
        `<svg class="cpieces" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Where each night's part is">${shapes}</svg>`)}
      <p class="small jtools"><span class="vt">${prefBox("pieces", "Show each night's part")} ${prefBox("grid", "Lunar coordinates")}</span>
        ${fileLinks(c)}</p>
      <ul class="cparts small">${c.pieces.map(row).join("")}</ul>
    </figure>
    ${editing() ? `<form class="row editor" data-form="${c.removed ? "restore" : "remove"}" data-key="${esc(c.session_key)}">
      ${c.removed ? `<button>Restore to the public site</button>` : `<input name="reason" placeholder="reason (duplicate, defective…)"><button>Remove from the public site</button>`}</form>` : ""}
  </article>`;
}

function entry(s) {
  const d = new Date(s.start_local);
  const moon = s.moon ? `Moon ${s.moon.lit_percent}% lit (${esc(s.moon.phase)}), ${Math.round(s.moon.altitude_deg)}° up` : "";
  const lun = s.lunation ? `LN ${s.lunation.ln}, day ${s.lunation.age_days.toFixed(1)} of the lunation` : "";
  const visual = obsOfSession(s.key);
  return `<article class="card jentry${s.removed ? " removed" : ""}" id="journal-${s.id}" data-key="${esc(s.key)}">
    <h3>${esc(d.toLocaleDateString(undefined, {weekday: "short", year: "numeric", month: "short", day: "numeric"}))}
      <span class="muted small">${esc(d.toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"}))} · ${esc(s.instrument)} · ${esc([s.site, s.approx_location && `(${s.approx_location})`].filter(Boolean).join(" "))}</span></h3>
    ${s.removed ? `<p class="small warn">Removed from the public site${s.removed_reason ? `: ${esc(s.removed_reason)}` : ""}.</p>` : ""}
    <p class="small">${[lun, moon, s.sky && `sky ${esc(s.sky)}`, s.seeing && `seeing ${esc(s.seeing)}`, s.transparency && `transparency ${s.transparency}/6`].filter(Boolean).join(" · ")}</p>
    ${s.notes ? `<p class="note small">${esc(s.notes)}</p>` : ""}
    ${s.assets.map(a => figure(s, a)).join("")}
    ${visual.map(o => `<div class="small"><strong>${esc(o.modality)}</strong> ${esc(o.features.join(", "))}${o.description ? ": " + esc(o.description) : ""}
       ${editing() ? obsEditor(o) : ""}</div>`).join("")}
    ${editing() ? sessionEditor(s) : ""}
  </article>`;
}

// ---- overlays: identified features, a composite's parts, the coordinate grid ----------------------------
// One checkbox per photo, but each choice applies to every photo (and the viewer) and is remembered.
const PREFS = {labels: ["lo-labels", false, "show-marks"], pieces: ["lo-pieces", true, "show-pieces"], grid: ["lo-grid", false, "show-grid"]};
function pref(n) { try { const v = localStorage.getItem(PREFS[n][0]); return v == null ? PREFS[n][1] : v === "1"; } catch { return PREFS[n][1]; } }
function setPref(n, on) { try { localStorage.setItem(PREFS[n][0], on ? "1" : "0"); } catch {} applyPrefs(); }
function prefClasses() { return Object.keys(PREFS).filter(pref).map(n => PREFS[n][2]).join(" "); }
function applyPrefs() {
  document.querySelectorAll(".jfig, .viewer").forEach(f => { for (const n in PREFS) f.classList.toggle(PREFS[n][2], pref(n)); });
  document.querySelectorAll("input[data-pref]").forEach(i => { i.checked = pref(i.dataset.pref); });
}
document.addEventListener("change", e => { const i = e.target.closest?.("input[data-pref]"); if (i) setPref(i.dataset.pref, i.checked); });
const prefBox = (n, text) => `<label><input type="checkbox" data-pref="${n}"${pref(n) ? " checked" : ""}> ${text}</label>`;

// Feature finder: the chosen catalogue feature, drawn on every photo that has a coordinate reference.
let FIND = null;
const ONLY = { lit: false, terminator: false, waxing: false, waning: false };                           // the "Only photos" boxes: the first two need a feature
// Waxing (morning light, shadows pointing west on the Moon) or waning (evening light, east).
function lightOf(fig, g) {
  const c = fig.closest('[id^="journal-composite-"]'); if (c) return c.id.slice(18);
  return g.sub_solar_lon == null ? null : ((g.sub_solar_lon - g.sub_earth_lon + 540) % 360) - 180 > 0 ? "waxing" : "waning";
}
function drawFinds() {
  let shown = 0, far = 0, match = 0;
  const keep = new Set(), hows = FIND ? ["lit", "terminator"].filter(k => ONLY[k]) : [],
    lights = ["waxing", "waning"].filter(k => ONLY[k]), filter = hows.length || lights.length === 1;
  document.querySelectorAll(".jfig[data-geo]").forEach(fig => {
    const svg = fig.querySelector("svg.cfind"); if (!svg) return;
    const g = JSON.parse(fig.dataset.geo), W = +fig.dataset.w;
    const how = FIND ? featureShown(g, W, +fig.dataset.h, FIND, sunFinder(fig, g)) : null;
    svg.innerHTML = how?.inView ? findSVG(g, W, FIND) : "";
    if (how) how.inView ? shown++ : far++;
    if (filter && hows.every(k => how[k]) && (lights.length !== 1 || lightOf(fig, g) === lights[0])) { match++; keep.add(fig.closest(".jentry")?.id); }
  });
  // Photos the filter leaves out are hidden, with their thumbnails and any heading left with nothing under it.
  const hide = (el, yes) => el.classList.toggle("unfound", Boolean(yes));
  document.querySelectorAll(".jentry").forEach(e => hide(e, filter && !keep.has(e.id)));
  document.querySelectorAll(".jthumb").forEach(t => hide(t, filter && !keep.has(t.dataset.target)));
  document.querySelectorAll(".jgroup").forEach(g => hide(g, !g.querySelector(".jthumb:not(.unfound)")));
  document.querySelectorAll(".jentries .jlnhead").forEach(h => { let e = h.nextElementSibling, any = false;
    for (; e && !e.matches(".jlnhead"); e = e.nextElementSibling) any ||= e.matches(".jentry:not(.unfound)");
    hide(h, !any); });
  const what = [...hows.map(k => k === "lit" ? "in sunlight" : "near the terminator"), ...(lights.length === 1 ? [lights[0]] : [])].join(", ");
  const note = !FIND ? (filter ? `${match} ${lights[0]} photo${match === 1 ? "" : "s"}.` : "")
    : filter ? `${FIND.name}: ${match} of ${shown + far} photos (${what}).` : `${FIND.name}: in view on ${shown} of ${shown + far} photos.`;
  document.querySelectorAll(".findnote").forEach(n => { n.textContent = [note, markedOnly() && "Only photos with marked features."].filter(Boolean).join(" "); });
  const any = Boolean(FIND || filter || markedOnly());
  document.querySelectorAll("[data-findreset]").forEach(b => { b.hidden = !any; });
  document.querySelectorAll("[data-findopen]").forEach(b => b.classList.toggle("active", b.closest(".viewer") ? Boolean(FIND) : any));
  document.querySelectorAll("[data-findclear]").forEach(b => { b.hidden = !FIND; });
  drawFindPanel();
}
function setMarkedOnly(on) { try { localStorage.setItem("lo-marked", on ? "1" : "0"); } catch {} }
function markedOnly() { try { return localStorage.getItem("lo-marked") === "1"; } catch { return false; } }
const onlyBox = (k, text, title) => `<label title="${title}"><input type="checkbox" data-only="${k}"> ${text}</label>`;
const findButton = (cls = "") => `<button type="button" class="${cls}" data-findopen aria-haspopup="dialog" title="Find a feature, and choose which photos to show">🔍 Find</button>`;
function finderBar() {
  return `<div class="finder small">${findButton()} <button type="button" data-findreset hidden title="Clear the search and show all photos">✕ Clear</button>
    <span class="findnote muted"></span> ${prefBox("labels", "Show marked features")} ${prefBox("grid", "Show lunar coordinates")}</div>`;
}

// The Find panel: one for the whole page, beside the gallery or over an open photo. It stays open while the
// photos behind it are moved and zoomed. Over an open photo it's only about that photo: no filters, no counts.
let findPanel = null;
function makeFindPanel() {
  const p = document.createElement("div");
  p.id = "findpanel"; p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Find"); p.hidden = true;
  p.innerHTML = `<div class="fphead"><strong>Find</strong><button type="button" data-fpclose aria-label="Close Find" title="Close (Esc)">✕</button></div>
    <div class="findbox"><input id="findfeat" placeholder="Feature, e.g. Copernicus" aria-label="Feature" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="findlist" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
      <button type="button" id="findclear" title="Clear the search (Esc)" aria-label="Clear the search" hidden>✕</button></div>
    <ul id="findlist" role="listbox" aria-label="Matching features" hidden></ul>
    <div id="findinfo"></div>
    <fieldset><legend>Only show photos</legend>
      ${onlyBox("lit", "with the feature in sunlight", "In view, and not in the dark")}
      ${onlyBox("terminator", "with the feature near the terminator", "Some of it has the Sun up to 10° high, when relief stands out")}
      ${onlyBox("waxing", "waxing", "Morning light: shadows point west on the Moon")}
      ${onlyBox("waning", "waning", "Evening light: shadows point east on the Moon")}
      <label><input type="checkbox" id="onlymarked"> with marked features</label></fieldset>
    <p class="fpall"><span class="findnote"></span> <button type="button" class="linkish" data-findreset hidden>Clear all</button></p>`;
  document.body.append(p);
  const ff = $("#findfeat", p), fx = $("#findclear", p);
  const clear = () => { clearFind(); ff.focus(); };
  fx.addEventListener("click", clear);
  ff.addEventListener("input", () => {
    fx.hidden = !ff.value;
    const name = R.matchFeature(D.catalog, ff.value);
    FIND = D.catalog.features.find(f => f.name === name && f.sel_lat != null) || null;
    suggest(ff.value);
    findChanged();
  });
  const list = $("#findlist", p);
  list.addEventListener("pointerdown", e => { if (e.pointerType === "mouse") e.preventDefault(); });   // the box keeps the keyboard
  list.addEventListener("click", e => { const li = e.target.closest("li"); if (!li) return;
    pick(li.dataset.name);
    if (e.pointerType && e.pointerType !== "mouse") ff.blur(); });                      // a tap: put the on-screen keyboard away
  p.addEventListener("change", e => {
    if (e.target.dataset.only) { ONLY[e.target.dataset.only] = e.target.checked; drawFinds(); }
    if (e.target.id === "onlymarked") { setMarkedOnly(e.target.checked); rerender(true); }
  });
  // Its keys are its own: the viewer behind it also listens for Esc, the arrows and Delete.
  p.addEventListener("keydown", e => {
    e.stopPropagation();
    // Enter takes the suggestion chosen with the arrows, or the first one if what's typed isn't a whole name. It
    // stays open for a name it doesn't know, or a feature that isn't on the open photo.
    if (e.key === "Enter" && e.target === ff && !e.isComposing) {
      e.preventDefault();
      const li = list.querySelector("[aria-selected=true]") || !FIND && list.querySelector("li");
      if (li) pick(li.dataset.name);
      const v = viewerOpen(); if (FIND ? !v || v.findStatus(FIND)?.inView : !ff.value.trim()) closeFind();
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target === ff && !list.hidden) {
      e.preventDefault();
      stepOptions(ff, list, e.key === "ArrowDown");
    }
    if (e.key === "Escape") { e.preventDefault(); if (e.target === ff && ff.value) clear(); else closeFind(); }
  });
  p.querySelector("[data-fpclose]").addEventListener("click", () => closeFind());
  return p;
}
// The suggestions under the box: our own, as a browser's own list may only match how a name starts (iPad).
// On an open photo, only what's on it.
function suggest(text) {
  const v = viewerOpen(), list = $("#findlist"), ff = $("#findfeat");
  const found = text ? matchNames(D.catalog.features.filter(f => f.sel_lat != null), text, R.foldName)
    .filter(f => !v || v.findStatus(f)?.inView) : [];
  const show = found.length > 0 && !(found.length === 1 && found[0] === FIND);
  fillOptions(ff, list, show ? found : []);
}
function fillOptions(box, list, found) {
  list.innerHTML = found.map((f, i) => `<li role="option" id="${list.id}${i}" data-name="${esc(f.name)}" aria-selected="false">${esc(f.name)}${
    f.diameter_km ? ` <span class="muted">${Math.round(f.diameter_km) || "<1"} km</span>` : ""}</li>`).join("");
  list.hidden = !found.length; list.scrollTop = 0;
  box.setAttribute("aria-expanded", found.length > 0); box.removeAttribute("aria-activedescendant");
}
function stepOptions(box, list, down) {
  const all = [...list.children], at = all.findIndex(li => li.getAttribute("aria-selected") === "true"), n = all.length,
    to = down ? (at + 1) % n : (at <= 0 ? n : at) - 1;
  all.forEach((li, i) => li.setAttribute("aria-selected", i === to));
  box.setAttribute("aria-activedescendant", all[to].id); all[to].scrollIntoView({ block: "nearest" });
}
// The same suggestions for the boxes that name features when editing: data-feats="one" for a single name, or
// "many" for names with commas between, where the last one typed is matched. Any other text can still be typed.
const featList = document.createElement("ul");
featList.id = "featlist"; featList.setAttribute("role", "listbox"); featList.setAttribute("aria-label", "Matching features"); featList.hidden = true;
document.body.append(featList);
let featBox = null;
const hideFeats = () => { featList.hidden = true; featBox?.setAttribute("aria-expanded", false); featBox?.removeAttribute("aria-activedescendant"); };
function placeFeats() {                                   // below the box, or above it where there's more room
  if (featList.hidden) return;
  if (!featBox.isConnected) { hideFeats(); return; }
  const b = featBox.getBoundingClientRect(), vv = window.visualViewport, top = vv?.offsetTop || 0, bottom = top + (vv?.height || innerHeight);
  const under = bottom - b.bottom - 12, over = b.top - top - 12, up = under < 160 && over > under;
  Object.assign(featList.style, { left: `${b.left}px`, width: `${Math.max(220, b.width)}px`, maxHeight: `${Math.max(80, Math.min(240, up ? over : under))}px`,
    top: up ? "" : `${b.bottom + 4}px`, bottom: up ? `${document.documentElement.clientHeight - b.top + 4}px` : "" });
}
function pickFeat(name) {
  const many = featBox.dataset.feats === "many", at = many ? featBox.value.lastIndexOf(",") + 1 : 0;
  featBox.value = (at ? featBox.value.slice(0, at) + " " : "") + name + (many ? ", " : "");
  featBox.dispatchEvent(new Event("input", { bubbles: true }));
  hideFeats();
}
document.addEventListener("input", e => {
  const box = e.target; if (!box.matches?.("[data-feats]")) return;
  featBox = box; box.setAttribute("role", "combobox"); box.setAttribute("aria-autocomplete", "list"); box.setAttribute("aria-controls", "featlist");
  const text = box.dataset.feats === "many" ? box.value.slice(box.value.lastIndexOf(",") + 1) : box.value;
  const found = box.dataset.feats === "req" ? matchNames(reqChoices(box), text, R.foldName).slice(0, 40)
    : matchNames(D.catalog.features, text, R.foldName);
  fillOptions(box, featList, found.length === 1 && found[0].name === text.trim() ? [] : found);
  placeFeats();
});
featList.addEventListener("pointerdown", e => { if (e.pointerType === "mouse") e.preventDefault(); });
featList.addEventListener("click", e => { const li = e.target.closest("li"); if (li && featBox) { pickFeat(li.dataset.name); featBox.focus(); } });
document.addEventListener("focusout", e => { if (e.target === featBox) setTimeout(() => { if (document.activeElement !== featBox) hideFeats(); }, 250); });
window.addEventListener("scroll", placeFeats, { capture: true, passive: true }); window.addEventListener("resize", placeFeats);
window.visualViewport?.addEventListener("resize", placeFeats); window.visualViewport?.addEventListener("scroll", placeFeats);
// Before the viewer and the forms see them. Enter saves what's typed, unless a suggestion was chosen with the arrows.
window.addEventListener("keydown", e => {
  if (featList.hidden || e.target !== featBox || e.isComposing) return;
  const chosen = featList.querySelector("[aria-selected=true]");
  if (e.key === "ArrowDown" || e.key === "ArrowUp") stepOptions(featBox, featList, e.key === "ArrowDown");
  else if (e.key === "Enter" && chosen) pickFeat(chosen.dataset.name);
  else if (e.key === "Escape") hideFeats();
  else return;
  e.preventDefault(); e.stopPropagation();
}, true);
// The requirements of the path chosen beside a "req" box, as "Name (id)".
function reqChoices(box) {
  const pid = box.form?.elements.path?.value;
  return pid ? R.pathRequirements(D.catalog, pid).map(r => ({name: `${r.name} (${r.id})`})) : [];
}
const reqIdOf = (t) => (String(t).match(/\(([^()\s]+)\)\s*$/)?.[1] || String(t)).trim();
function pick(name) { setFind(D.catalog.features.find(f => f.name === name)); viewerOpen()?.showFind(FIND, true); }
// A search made on an open photo ends with it: the gallery goes back to its own search, or none.
let galleryFind = null;
function setFind(f) {
  FIND = f;
  if (findPanel) { $("#findfeat").value = f?.name || ""; $("#findclear").hidden = !f; suggest(""); }
  drawFinds();
}
// Clearing the gallery's search on an open photo clears it in the gallery too; its filters stay.
function clearFind() {
  if (FIND && FIND === galleryFind) galleryFind = null;
  setFind(null); viewerOpen()?.showFind(null);
}
const viewerOpen = () => document.querySelector(".viewer");
function findChanged() { drawFinds(); viewerOpen()?.showFind(FIND, true); }
let findOpener = null;
function openFind(from) {
  findPanel ??= makeFindPanel();
  if (!findPanel.hidden && from) { closeFind(); return; }
  findOpener = from || null;
  findPanel.hidden = false;
  const top = viewerOpen() ? $(".viewer .vbar").getBoundingClientRect().bottom + 8 : Math.min(Math.max(8, from.getBoundingClientRect().bottom + 6), innerHeight * 0.4);
  findPanel.style.setProperty("--top", `${Math.round(top)}px`);
  // In the gallery, beside the thumbnails, so what the filters leave can be seen; on a narrow window, at the left.
  const rail = $(".jrail")?.getBoundingClientRect();
  findPanel.style.left = !viewerOpen() && rail && rail.right + 360 < innerWidth ? `${Math.round(rail.right + 8)}px` : "";
  drawFinds();
  $("#findfeat").focus(); $("#findfeat").select();
}
function closeFind() { if (!findPanel || findPanel.hidden) return; findPanel.hidden = true; if (findOpener?.isConnected) findOpener.focus(); }
function resetFind() {
  FIND = null; for (const k in ONLY) ONLY[k] = false;
  if (findPanel) { $("#findfeat").value = ""; $("#findclear").hidden = true; suggest(""); }
  if (markedOnly()) { setMarkedOnly(false); rerender(true); }
  findChanged();
}
document.addEventListener("click", e => {
  const b = e.target.closest?.("[data-findopen], [data-findreset], [data-findclear]"); if (!b) return;
  if (b.matches("[data-findopen]")) { openFind(b); return; }
  const next = b.closest(".fbtn")?.querySelector("[data-findopen]");
  if (b.matches("[data-findclear]")) clearFind(); else resetFind();
  if (next?.isConnected) next.focus({ preventScroll: true });       // the ✕ just clicked is gone
});
// The panel's own state, with what's known about the feature, and how it shows on the open photo.
function drawFindPanel() {
  if (!findPanel) return;
  findPanel.querySelectorAll("[data-only]").forEach(b => { b.checked = ONLY[b.dataset.only];
    if (b.matches("[data-only=lit], [data-only=terminator]")) { b.disabled = !FIND; b.closest("label").classList.toggle("off", !FIND); } });
  $("#onlymarked").checked = markedOnly();
  const at = (v, p, n) => `${Math.abs(v).toFixed(1)}° ${v >= 0 ? p : n}`, box = $("#findinfo"), typed = $("#findfeat").value.trim();
  const v = viewerOpen(), here = FIND && v?.findStatus?.(FIND);
  findPanel.classList.toggle("one", Boolean(v));
  box.innerHTML = !FIND ? (typed && $("#findlist").hidden ? `<span class="muted">No feature ${v ? "on this photo" : "in the catalog"} matches “${esc(typed)}”.</span>` : "")
    : `<strong>${esc(FIND.name)}</strong> <span class="muted">${[FIND.type && esc(FIND.type), FIND.diameter_km && `${Math.round(FIND.diameter_km)} km`,
        `${at(FIND.sel_lat, "N", "S")}, ${at(FIND.sel_lon, "E", "W")}`].filter(Boolean).join(" · ")}</span>`
      + (here ? `<br>On this photo: ${!here.inView ? "not in view" : here.alt == null ? "in view" : `${!here.lit ? "in the dark" : here.terminator ? "near the terminator" : "in sunlight"}, Sun ${
          here.alt < 0 ? `${Math.abs(here.alt).toFixed(0)}° below the horizon` : `${here.alt.toFixed(0)}° high`}`}.` : "");
}

// Where the Sun was for a point of an image: the image's sub-solar point, or for a composite, the colongitude
// of the night whose part covers that point.
function inRings(rings, x, y) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function sunFinder(fig, geo) {
  if (geo && geo.sub_solar_lat != null && geo.sub_solar_lon != null)
    return () => ({lat: geo.sub_solar_lat, lon: geo.sub_solar_lon, how: "the ephemeris at the time of capture"});
  const c = fig.classList.contains("cfig") && D.composites.find(c => fig.closest(`#journal-composite-${c.lighting}`));
  if (!c) return () => null;
  return (lat, lon, px, py) => {
    const p = [...c.pieces].reverse().find(p => p.role !== "base" && inRings(p.outline, px, py))
      || c.pieces.find(p => p.role === "base" && inRings(p.outline, px, py));
    if (!p) return null;
    const who = `${p.night} ${p.kind === "dwarf" ? "DWARF 3" : p.camera || ""}`;
    if (p.sub_solar_lat != null && p.sub_solar_lon != null)
      return {lat: p.sub_solar_lat, lon: p.sub_solar_lon, how: `the ephemeris for ${who}, the part covering this point`};
    if (p.colongitude_deg == null) return null;
    return {lat: 0, lon: 90 - p.colongitude_deg, how: `${who}'s colongitude ${p.colongitude_deg}° (Sun's latitude taken as 0°)`};
  };
}

// The image with its overlay layers. item: an asset or a composite; extra: more layers (markers, parts).
function imageBlock(item, alt, extra = "") {
  const W = item.width, H = item.height;
  const big = item.full && item.full !== item.image;
  const k = Math.min(1, 2000 / Math.max(W || 1, H || 1));
  const srcset = big && W ? ` srcset="${esc(item.image)} ${Math.round(W * k)}w, ${esc(item.full)} ${W}w" sizes="(min-width: 1100px) 62vw, 96vw"` : "";
  // --w and --h hold the picture's place before it has loaded, so the page doesn't grow while it's scrolled.
  return `<div class="jimg"${W && H ? ` style="--w:${W};--h:${H}"` : ""}><a class="zoomable" href="${esc(item.full || item.image)}" title="Zoom in"><img src="${esc(item.image)}"${srcset} loading="lazy"${W && H ? ` width="${W}" height="${H}"` : ""} alt="${esc(alt)}"></a>
      ${extra}
      ${item.geo ? `<svg class="cgrid" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${gridSVG(item.geo, W)}</svg>
        <svg class="cfind" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"></svg>` : ""}</div>`;
}
const figAttrs = item => ` data-w="${item.width || ""}" data-h="${item.height || ""}" data-full="${esc(item.full || item.image)}"${item.geo ? ` data-geo='${esc(JSON.stringify(item.geo))}'` : ""}`;
const REPORT_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 1h5l4 4v10H4z M9 1v4h4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6 8h5M6 10.5h5M6 13h3" stroke="currentColor" stroke-width="1.1"/></svg>`;
function fileLinks(item, reportTitle) {
  return `${item.full ? `<a href="${esc(item.full)}" download>Full resolution${fullSize(item)}</a>` : ""}
    ${item.report ? `<a class="report" href="${esc(item.report)}" target="_blank" rel="noopener" title="${esc(reportTitle)}">${REPORT_ICON} Session report (PDF)</a>` : ""}
    <button type="button" class="linkish" data-zoom>Zoom</button>`;
}

function fullSize(a) {
  // The original's size for a /full/ copy; otherwise the public image, which is capped at 2000 px.
  const k = a.full.includes("/full/") ? 1 : Math.min(1, 2000 / Math.max(a.width || 1, a.height || 1));
  const dims = a.width && a.height ? `${Math.round(a.width * k)}×${Math.round(a.height * k)}` : "";
  const mb = a.full_bytes ? `${(a.full_bytes / 1e6).toFixed(1)} MB` : "";
  const t = [dims, mb].filter(Boolean).join(", ");
  return t ? ` (${t})` : "";
}

// A marker on a photo, with the requirements its observation is linked to: those naming the feature, and
// whole-Moon ones (no features, e.g. Lunar rays). Tap or click the name to see them.
function markerReqs(asset, feature) {
  const R_ = reqs(), obs = new Map(D.edits.observations.filter(o => o.asset === asset).map(o => [o.id, o]));
  return D.edits.evidence.filter(e => {
    const o = obs.get(e.observation), r = R_[e.requirement];
    return o && r && o.features.includes(feature) && (!(r.features || []).length || r.features.includes(feature));
  }).map(e => ({name: R_[e.requirement].name, id: e.requirement, path: PATH_NAME(e.path), state: e.state}));
}
function markSpan(asset, m) {
  const rs = m.feature ? markerReqs(asset, m.feature) : [];
  const tip = rs.map(r => `${r.name} (${r.path}): ${STATE_LABEL[r.state] || r.state}`).join("\n");
  return `<span class="jmark${m.confirmed ? "" : " unconf"}" style="left:${(m.x * 100).toFixed(3)}%;top:${(m.y * 100).toFixed(3)}%"><i></i>`
    + (rs.length ? `<b class="has-reqs" role="button" tabindex="0" title="${esc(tip)}">${esc(m.feature || m.label)} <sup>${rs.length}</sup></b>`
      + `<span class="mreqs">${rs.map(r => `<span><strong>${esc(r.name)}</strong> ${esc(r.path)} · <span class="st st-${r.state}">${esc(STATE_LABEL[r.state] || r.state)}</span></span>`).join("")}</span>`
      : `<b>${esc(m.feature || m.label)}</b>`) + `</span>`;
}

function figure(s, a) {
  const marks = markersOf(a.key);
  const conf = marks;                       // the overlay shows every marker; unconfirmed ones are dashed
  const unsure = marks.some(m => !m.confirmed);
  const o = obsOfAsset(a.key);
  const ed = editing();
  const title = `${a.kind === "mosaic" ? "Mosaic" : "Stack"}, ${fmtDay(s.start_local, {month: "short", day: "numeric", year: "numeric"})} ${s.start_local.slice(11, 16)}`;
  return `<figure class="jfig ${prefClasses()}${EDIT.marking === a.key ? " always-marks marking" : ""}" data-asset="${esc(a.key)}"${figAttrs(a)} data-title="${esc(title)}">
    ${imageBlock(a, `${a.kind} of the Moon, ${s.start_local.slice(0, 10)}`,
      marks.map(m => markSpan(a.key, m)).join("")
      + (EDIT.pending?.asset === a.key ? `<span class="jmark pending" style="left:${(EDIT.pending.x * 100).toFixed(3)}%;top:${(EDIT.pending.y * 100).toFixed(3)}%"><i></i><b>new</b></span>` : ""))}
    <p class="small jtools"><span class="vt">${conf.length ? `${prefBox("labels", `Show ${conf.length} marked feature${conf.length > 1 ? "s" : ""}`)}${unsure ? ` <span class="muted">(dashed: not yet confirmed)</span>` : ""}` : ""}
      ${a.geo ? prefBox("grid", "Lunar coordinates") : ""}</span>
      ${fileLinks(a, "Moon Mosaic's report for this run: plan, capture, processing")}</p>
    <figcaption>${[a.telescope, a.camera, a.exposure_s != null && `${+(a.exposure_s * 1000).toFixed(2)} ms`, a.gain != null && `gain ${a.gain}`,
      a.iso != null && `ISO ${a.iso}`, ...(tileFrames(a) || [a.frames_captured != null && `${a.frames_captured} frames${a.processing?.frames_captured_is ? " " + esc(a.processing.frames_captured_is) : ""}`,
      a.frames_stacked != null ? `stacked: ${a.frames_stacked}`
        : a.processing?.frames_stacked_per_tile_setting ? `stacked: best 25% (${a.processing.frames_stacked_per_tile_setting} per tile, stacker setting)`
        : "stacked: not recorded"]), a.processing?.stacker].filter(Boolean).map(esc).join(" · ")}</figcaption>
    ${!ed && o ? `<p class="small"><strong>Identified:</strong> ${esc(o.features.join(", "))}${o.description ? " — " + esc(o.description) : ""}</p>` : ""}
    ${ed ? imageEditor(s, a, marks, o) : ""}
  </figure>`;
}

// ---- editing (only with the password; every change goes through the Worker and rules.js) ----------
function imageEditor(s, a, marks, o) {
  const k = esc(a.key);
  const pend = EDIT.pending?.asset === a.key;
  const catalogued = [...new Set(marks.filter(m => m.feature).map(m => m.feature))];
  const newer = o ? catalogued.filter(f => !o.features.includes(f)) : catalogued;
  return `<div class="editor">
    <p class="small"><button type="button" data-act="mark" data-asset="${k}">${EDIT.marking === a.key ? "Stop marking" : "Mark features"}</button>
      ${EDIT.marking === a.key ? `<span class="muted">Click the image where the feature is.</span>` : ""}</p>
    ${pend ? `<form class="row" data-form="marker" data-asset="${k}">
      <label class="grow">Feature (pick from the list, or type any name)<input name="name" data-feats="one" autocomplete="off" required></label>
      <label>Note<input name="note"></label><button>Save marker</button><button type="button" data-act="cancel">Cancel</button></form>` : ""}
    ${marks.length ? `<table class="small"><tbody>${marks.map(m => `<tr><td>${esc(m.feature || m.label)}${m.feature ? "" : ' <span class="warn">(not in the catalogue)</span>'}${m.note ? `<div class="muted">${esc(m.note)}</div>` : ""}</td>
      <td><button type="button" data-act="confirm" data-id="${m.id}" data-on="${m.confirmed ? 0 : 1}">${m.confirmed ? "✓ Confirmed (undo)" : "Confirm"}</button>
      <button type="button" data-act="unmark" data-id="${m.id}">Remove</button></td></tr>`).join("")}</tbody></table>
      <p class="small muted">Dashed rings aren't confirmed yet; only confirmed markers show to visitors.</p>` : ""}
    ${newer.length ? `<p><button type="button" class="primary" data-act="observe" data-asset="${k}">${o ? `Add ${newer.length} newly marked feature(s) to the observation` : `Record imaging observation of ${catalogued.length} marked feature(s)`}</button></p>`
      : !o && marks.length ? `<p class="small warn">None of the markers is named after a catalogued feature yet.</p>` : ""}
    ${o ? obsEditor(o) : ""}
  </div>`;
}

function obsEditor(o) {
  const ev = D.edits.evidence.filter(e => e.observation === o.id);
  const linked = new Set(ev.map(e => e.requirement + "|" + e.path));
  // A photo is linked to the imaging paths only; visual paths that also accept images (Lunar's regular path) are left out.
  const imagingPath = p => { const m = R.pathModalities(D.catalog, p); return m.length === 1 && m[0] === "imaging"; };
  const pathOK = p => o.modality !== "imaging" || imagingPath(p);
  const cands = R.candidates(D.catalog, o.features, o.modality).filter(c => pathOK(c.path) && !linked.has(c.requirement + "|" + c.path));
  const R_ = Object.fromEntries(D.catalog.requirements.map(r => [r.id, r]));
  const f = (k, lbl, rows = 1) => `<label>${lbl}<textarea name="${k}" rows="${rows}">${esc(o[k] || "")}</textarea></label>`;
  const okPaths = Object.keys(D.progress.paths).filter(p => R.pathModalities(D.catalog, p).includes(o.modality) && pathOK(p));
  return `<div class="editor obs">
    <h4>Observation (${esc(o.modality)}): ${esc(o.features.join(", ") || "no features")}</h4>
    <form data-form="obs" data-id="${o.id}">${f("description", "Written description", 3)}${f("notes", "Notes")}
      <details${o.epoch_estimate || o.epoch_actual || o.epoch_reasoning || o.site_rationale ? " open" : ""}><summary class="small">Epochs and site rationale (Lunar Evolution, some Lunar II tasks)</summary>
      ${f("epoch_estimate", "Epoch estimate")}${f("epoch_actual", "Actual epoch")}${f("epoch_reasoning", "Epoch reasoning", 3)}${f("site_rationale", "Site rationale")}</details>
      <button>Save observation details</button></form>
    <h4>Linked evidence</h4>
    ${ev.length ? `<table class="small"><tbody>${ev.map(e => {
      const gaps = R.missing(D.catalog, D.edits, e);
      return `<tr><td><b>${esc(e.requirement)}</b> ${esc(R_[e.requirement]?.name)}<div class="muted">${esc(PATH_NAME(e.path))}</div>
        ${gaps.length ? `<div class="warn">Missing before it can count: ${esc(gaps.join(", "))}</div>` : `<div class="okc">Has what the requirement asks for</div>`}</td>
        <td><form class="row" data-form="review" data-id="${e.id}"><select name="state">${["captured", "insufficient", "verified", "submitted", "accepted"].map(v => `<option${v === e.state ? " selected" : ""}>${v}</option>`).join("")}</select>
          <input name="note" placeholder="note (needed if insufficient)" value="${esc(e.note || "")}"><button>Save</button>
          <button type="button" data-act="unlink" data-id="${e.id}">Unlink</button></form></td></tr>`;
    }).join("")}</tbody></table>` : `<p class="small muted">Nothing linked yet.</p>`}
    <h4>Requirements naming these features</h4>
    ${cands.length ? `<table class="small"><tbody>${cands.map(c => `<tr><td><b>${esc(c.requirement)}</b> ${esc(c.name)}<div class="muted">${esc(PATH_NAME(c.path))}
        · lighting: ${esc(c.lighting.class || "")}${c.evidence.length ? " · asks for " + esc(c.evidence.map(v => R.EVIDENCE_LABELS[v] || v).join(", ")) : ""}</div></td>
      <td><button type="button" data-act="link" data-obs="${o.id}" data-req="${esc(c.requirement)}" data-path="${esc(c.path)}">Link</button></td></tr>`).join("")}</tbody></table>`
      : `<p class="small muted">No other requirements name these features.</p>`}
    <form class="row" data-form="linkid" data-obs="${o.id}"><label class="grow">Other requirement (e.g. a whole-Moon task): type any part of its name<input name="req" data-feats="req" autocomplete="off" placeholder="rays"></label>
      <label>Path<select name="path">${okPaths.map(p => `<option value="${p}">${esc(PATH_NAME(p))}</option>`).join("")}</select></label><button>Link</button></form>
  </div>`;
}

function sessionEditor(s) {
  const k = esc(s.key);
  return `<div class="editor">
    <form class="row" data-form="session" data-key="${k}">
      <label>Sky<input name="sky" value="${esc(s.sky || "")}" size="8"></label>
      <label>Seeing<select name="seeing">${["", ...R.SEEING].map(v => `<option${v === (s.seeing || "") ? " selected" : ""}>${v}</option>`).join("")}</select></label>
      <label>Transparency<select name="transparency">${["", 1, 2, 3, 4, 5, 6].map(v => `<option${String(v) === String(s.transparency ?? "") ? " selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="grow">Notes<textarea name="notes" rows="2">${esc(s.notes || "")}</textarea></label><button>Save session</button></form>
    ${s.online ? `<form class="row" data-form="visualobs" data-key="${k}">
      <label>Seen with<select name="modality">${["eye", "binocular", "telescope"].map(v => `<option>${v}</option>`).join("")}</select></label>
      <label class="grow">Features (comma-separated)<input name="features" data-feats="many" autocomplete="off"></label>
      <label class="grow">Description<input name="description"></label><button>Add observation</button></form>` : ""}
    <form class="row" data-form="${s.removed ? "restore" : "remove"}" data-key="${k}">
      ${s.removed ? `<button>Restore to the public site</button>` : `<input name="reason" placeholder="reason (duplicate, defective…)"><button>Remove from the public site</button>`}</form>
  </div>`;
}

function logForm() {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  return `<details class="card editor"><summary><strong>Log a visual session</strong> <span class="small muted">(eye, binoculars or eyepiece)</span></summary>
    <form class="row" data-form="newsession">
      <label>When<input type="datetime-local" name="start" value="${now}" required></label>
      <label>Instrument<select name="instrument"><option value="eye">Naked eye</option><option value="binocular" selected>Binoculars</option><option value="telescope">EdgeHD eyepiece</option></select></label>
      <label>Site<select name="site"><option>Pleasanton, CA</option><option>Elsewhere</option></select></label>
      <label>Sky<input name="sky" size="8" value="clear"></label>
      <label>Seeing<select name="seeing">${["", ...R.SEEING].map(v => `<option>${v}</option>`).join("")}</select></label>
      <label class="grow">Features seen (comma-separated)<input name="features" data-feats="many" autocomplete="off"></label>
      <label class="grow">Description<input name="description"></label>
      <label class="grow">Notes<input name="notes"></label><button>Save</button></form></details>`;
}

async function edit(op, args, opts = {}) {
  if (EDIT.busy) return;
  // Check locally first (same rules as the Worker) for an immediate answer.
  try { R.applyEdit(D.edits, {op, args}, {catalog: D.catalog, journal: {sessions: D.journal.sessions, composites: D.journal.composites || []}, by: EDIT.by}); }
  catch (e) { if (e instanceof R.RuleError) { toast(e.message, true); return null; } throw e; }
  EDIT.busy = true; document.body.classList.add("busy");
  try {
    const r = await fetch(D.meta.edits_url.replace(/\/edits$/, "/edit"), {method: "POST",
      headers: {"Content-Type": "application/json", "X-Lunar-Auth": EDIT.pass}, body: JSON.stringify({op, args, by: EDIT.by})});
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { signOut(); toast("Wrong password; signed out.", true); return null; }
    if (!r.ok) { toast(j.error || `Save failed (${r.status})`, true); return null; }
    D.edits = j.doc; derive(); rerender(opts.keepViewer); toast("Saved.");
    if (savedFlash) { const f = [...document.querySelectorAll("#main form[data-form]")].find(x => formKey(x) === savedFlash); if (f) flash(f, "✓ Saved", true); }
    return j.result;
  } catch (e) { toast("Couldn't reach the server: " + e.message, true); return null; }
  finally { EDIT.busy = false; savedFlash = null; document.body.classList.remove("busy"); }
}

// Which form this is (survives a re-draw), whether anything in it differs from what was saved, and a
// short note beside its Save button.
const formKey = f => f.dataset.form + "|" + (f.dataset.id || f.dataset.key || f.dataset.asset || f.dataset.obs || "");
const fieldChanged = el => el.tagName === "SELECT" ? [...el.options].some(o => o.selected !== o.defaultSelected) : el.value !== el.defaultValue;
const formChanged = f => [...f.elements].some(el => el.name && fieldChanged(el));
let savedFlash = null;
function flash(f, text, ok) {
  const b = [...f.querySelectorAll("button")].find(x => x.type !== "button"); if (!b) return;
  f.querySelector(".saved-note")?.remove();
  const n = document.createElement("span"); n.className = "saved-note" + (ok ? " ok" : ""); n.textContent = text; b.after(n);
  setTimeout(() => n.remove(), 2500);
}
// Re-drawing after a save keeps what's been typed or chosen in the other forms but not saved yet.
function rerender(keepViewer = false) {
  const y = window.scrollY, unsaved = [];
  document.querySelectorAll("#main form[data-form]").forEach(f => {
    const key = f.dataset.form + "|" + (f.dataset.id || f.dataset.key || f.dataset.asset || f.dataset.obs || "");
    for (const el of f.elements) {
      if (!el.name) continue;
      const changed = el.tagName === "SELECT" ? [...el.options].some(o => o.selected !== o.defaultSelected) : el.value !== el.defaultValue;
      if (changed) unsaved.push([key, el.name, el.value]);
    }
  });
  route(keepViewer === true);
  for (const [key, name, value] of unsaved) {
    const [form, id] = key.split("|");
    const f = [...document.querySelectorAll(`#main form[data-form="${form}"]`)].find(x => (x.dataset.id || x.dataset.key || x.dataset.asset || x.dataset.obs || "") === id);
    if (f?.elements[name]) f.elements[name].value = value;
  }
  window.scrollTo(0, y);
}
function toast(msg, bad) {
  let t = $("#toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.append(t); }
  t.textContent = msg; t.className = bad ? "bad" : ""; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 2000);
}
function signOut() { EDIT.pass = null; EDIT.on = false; try { localStorage.removeItem("lo-pass"); sessionStorage.removeItem("lo-pass"); localStorage.removeItem("lo-editing"); } catch {} afterEditToggle(); }
function updateEditButton() {
  const t = editing() ? "Done editing" : "Edit";
  document.querySelectorAll("#editbtn, .viewer [data-viewedit]").forEach(b => { b.textContent = t; b.setAttribute("aria-pressed", editing()); });
}
// Edit: turn editing on (asking for the password only if none is saved) or off (the password stays).
function toggleEditing() {
  if (!editing() && !EDIT.pass) {
    const p = prompt("Password to edit (markers, evidence reviews, session notes, removals):");
    if (!p) return;
    EDIT.pass = p;
    const keep = confirm("Remember the password on this device?\n\nChoose Cancel on a shared device: it's then forgotten when this tab closes.");
    try { (keep ? localStorage : sessionStorage).setItem("lo-pass", p); } catch {}
  }
  EDIT.on = !editing();
  try { localStorage.setItem("lo-editing", EDIT.on ? "1" : "0"); } catch {}
  afterEditToggle();
}
function afterEditToggle() {
  updateEditButton();
  const v = viewerOpen();
  if (!v && editing() && /^#(progress|requirements|effort|plan|about|contact)/.test(location.hash)) { location.hash = "#gallery"; return; }
  rerender(Boolean(v));
  v?.redraw?.();
}

function wireEditing() {
  const main = $("#main");
  main.onclick = async ev => {
    const img = ev.target.closest(".jfig.marking .jimg");
    if (img) {
      ev.preventDefault();
      const r = img.querySelector("img").getBoundingClientRect();
      EDIT.pending = {asset: img.closest("figure").dataset.asset, x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height};
      rerender(); main.querySelector(`[data-form="marker"] input[name=name]`)?.focus(); return;
    }
    const b = ev.target.closest("button[data-act]"); if (!b) return;
    const act = b.dataset.act, d = b.dataset;
    if (act === "mark") { EDIT.marking = EDIT.marking === d.asset ? null : d.asset; EDIT.pending = null; rerender(); }
    else if (act === "cancel") { EDIT.pending = null; rerender(); }
    else if (act === "confirm") await edit("marker.confirm", {id: d.id, confirmed: d.on === "1"});
    else if (act === "unmark") await edit("marker.delete", {id: d.id});
    else if (act === "observe") await edit("observation.fromMarkers", {asset: d.asset});
    else if (act === "link") await edit("evidence.link", {requirement: d.req, path: d.path, observation: d.obs});
    else if (act === "unlink") { if (confirm("Unlink this evidence?")) await edit("evidence.unlink", {id: d.id}); }
  };
  main.onsubmit = async ev => {
    const f = ev.target.closest("form[data-form]"); if (!f) return;
    ev.preventDefault();
    // Saving a form with nothing changed sends nothing, and says so beside its button.
    if (["obs", "review", "session"].includes(f.dataset.form) && !formChanged(f)) { flash(f, "Nothing changed"); return; }
    const key = formKey(f);
    savedFlash = key;
    const v = Object.fromEntries(new FormData(f)), d = f.dataset;
    const list = t => String(t || "").split(",").map(x => x.trim()).filter(Boolean);
    switch (d.form) {
      case "marker": if (await edit("marker.add", {asset: d.asset, x: EDIT.pending.x, y: EDIT.pending.y, name: v.name, note: v.note})) { EDIT.pending = null; rerender(); } break;
      case "obs": await edit("observation.update", {id: d.id, ...v}); break;
      case "review": await edit("evidence.review", {id: d.id, state: v.state, note: v.note}); break;
      case "linkid": await edit("evidence.link", {requirement: reqIdOf(v.req), path: v.path, observation: d.obs}); break;
      case "session": await edit("session.update", {key: d.key, sky: v.sky, seeing: v.seeing, transparency: v.transparency, notes: v.notes}); break;
      case "remove": await edit("session.remove", {key: d.key, reason: v.reason}); break;
      case "restore": await edit("session.restore", {key: d.key}); break;
      case "visualobs": await edit("observation.add", {session: d.key, modality: v.modality, features: list(v.features), description: v.description}); break;
      case "newsession": {
        const s = await edit("session.add", {start_utc: new Date(v.start).toISOString(), instrument: v.instrument, site: v.site, sky: v.sky, seeing: v.seeing, notes: v.notes});
        if (s && (list(v.features).length || v.description))
          await edit("observation.add", {session: s.key, modality: v.instrument, features: list(v.features), description: v.description});
        break;
      }
    }
    savedFlash = null;
  };
}

let journalScroll = null;
function wireJournal() {
  const rail = $(".jrail");
  if (!rail) return;
  const thumbs = [...rail.querySelectorAll(".jthumb")];
  const entries = [...document.querySelectorAll(".jentry")];
  let current = null, queued = false, pinned = null;
  // A clicked thumbnail stays selected (even if its entry can't reach the top near the end of the page)
  // until the reader scrolls by hand.
  const unpin = () => { pinned = null; };
  ["wheel", "touchstart", "keydown", "pointerdown"].forEach(ev => window.addEventListener(ev, unpin, {passive: true}));
  // Over the thumbnails the wheel scrolls only them, never the page; the rail is kept as tall as the part of the
  // window below its top, so all of it can be reached wherever the page is. (On a narrow screen it's a strip.)
  const strip = window.matchMedia("(max-width: 720px)");
  const fitRail = () => { rail.style.maxHeight = strip.matches ? "" : `${Math.max(160, window.innerHeight - Math.max(8, rail.getBoundingClientRect().top) - 8)}px`; };
  rail.addEventListener("wheel", e => { if (!strip.matches && !e.ctrlKey && rail.scrollHeight <= rail.clientHeight + 1) e.preventDefault(); }, {passive: false});
  rail.querySelector("[data-top]").addEventListener("click", () => { pinned = null; rail.scrollTop = 0; window.scrollTo({top: 0, behavior: "smooth"}); });
  // Zoom: clicking a photo (or "Zoom") opens the viewer on the full-resolution file. Not while marking.
  const zoom = fig => { const geo = fig.dataset.geo ? JSON.parse(fig.dataset.geo) : null;
    const asset = fig.dataset.asset;
    openViewer(fig, {title: fig.dataset.title || "", geo, sunFor: sunFinder(fig, geo), features: D.catalog.features,
      findTool: (geo ? `<span class="fbtn">${findButton("vfind")}<button type="button" class="vfind" data-findclear hidden aria-label="Clear the search" title="Clear the search">✕</button></span>` : "")
        + (asset ? `<button type="button" class="vfind" data-viewedit aria-pressed="${editing()}" title="Edit: save circles as feature markers">${editing() ? "Done editing" : "Edit"}</button>` : ""),
      onMarker: asset ? (x, y, name, note) => edit("marker.add", {asset, x, y, name, note}, {keepViewer: true}) : null, canMark: editing,
      tools: [...fig.querySelectorAll(".jtools .vt label")].map(l => l.outerHTML).join(" "), onOpen: v => { galleryFind = FIND; applyPrefs(v); v.showFind(FIND, false); drawFinds(); }, onClose: () => { closeFind(); setFind(galleryFind); }}); };
  document.querySelectorAll(".jfig a.zoomable").forEach(a => a.addEventListener("click", e => {
    const fig = a.closest(".jfig");
    if (fig.classList.contains("marking") || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault(); zoom(fig);
  }));
  document.querySelectorAll(".jfig [data-zoom]").forEach(b => b.addEventListener("click", () => zoom(b.closest(".jfig"))));
  drawFinds();
  thumbs.forEach(t => t.addEventListener("click", () => {
    pinned = t.dataset.target;
    select(pinned);
    goTo(pinned);
    history.replaceState(null, "", "#" + pinned);
  }));
  // A smooth scroll can stop short (pictures loading on the way, a browser giving up on it): once the page is
  // still, finish the move, unless the reader has scrolled by hand.
  function goTo(id) {
    const el = document.getElementById(id); if (!el) return;
    el.scrollIntoView({behavior: "smooth", block: "start"});
    let y = scrollY, still = 0, tries = 0;
    const look = () => {
      if (pinned !== id || !el.isConnected) return;
      if (scrollY !== y) { y = scrollY; still = 0; } else still++;
      if (still < 12) { requestAnimationFrame(look); return; }
      el.scrollIntoView({behavior: "instant", block: "start"});           // no move if it's already there
      if (scrollY !== y && ++tries < 5) { y = scrollY; still = 0; requestAnimationFrame(look); }
    };
    requestAnimationFrame(look);
  }
  const update = () => {
    queued = false;
    if (!document.body.contains(rail)) return;
    fitRail();
    if (pinned) return;
    const line = window.innerHeight * 0.3;
    let active = entries[0];
    for (const e of entries) { if (e.classList.contains("unfound")) continue; if (e.getBoundingClientRect().top <= line) active = e; else break; }
    if (active) select(active.id);
  };
  function select(id) {
    if (id === current) return;
    current = id;
    thumbs.forEach(t => t.classList.toggle("on", t.dataset.target === current));
    const t = thumbs.find(x => x.dataset.target === current);
    if (!t) return;
    // Keep the active thumbnail visible inside the rail without moving the page.
    const r = rail.getBoundingClientRect(), b = t.getBoundingClientRect();
    if (rail.scrollHeight > rail.clientHeight + 1 && (b.top < r.top || b.bottom > r.bottom))
      rail.scrollTop += b.top - r.top - (rail.clientHeight - b.height) / 2;
    if (rail.scrollWidth > rail.clientWidth + 1 && (b.left < r.left || b.right > r.right))
      rail.scrollLeft += b.left - r.left - (rail.clientWidth - b.width) / 2;
  }
  if (journalScroll) { window.removeEventListener("scroll", journalScroll); window.removeEventListener("resize", journalScroll); }
  journalScroll = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  window.addEventListener("scroll", journalScroll, {passive: true}); window.addEventListener("resize", journalScroll);
  update();
}

function viewEffort() {
  const M = D.catalog.effort.methods, E = D.catalog.estimates;
  let h = `<p class="muted">Rough planning estimates (heuristics, not measurements): time at the instrument including notes
    and sketches, plus processing afterwards. Targets lit on the same night share one setup, and one whole-disk
    DWARF capture or one Moon Mosaic covers many of them. Weather, which multiplies the calendar time, is not included.</p>
    <div class="scroll"><table><thead><tr><th>Path</th><th>At the instrument</th><th>Processing</th><th>Lighting windows</th><th>By method</th></tr></thead><tbody>`;
  for (const p of PATH_ORDER) {
    const e = E[p], P = paths()[p];
    h += `<tr><td><strong>${esc(P.program.name)}</strong> ${esc(P.name)}</td><td>${hrs(e.total_at_scope_min)} h</td>
      <td>${hrs(e.total_processing_min)} h</td><td>${e.lunar_age_windows.length}${e.events.length ? ` + ${e.events.length} events` : ""}</td>
      <td class="small">${Object.entries(e.by_method).map(([k, d]) => `${esc(M[k].label.split(",")[0].split(" (")[0])}${k.startsWith("evolution") ? " " + (k.endsWith("mosaic") ? "mosaic" : "single") : ""}: ${d.targets} targets, ${d.nights} night${d.nights === 1 ? "" : "s"}`).join("<br>")}</td></tr>`;
  }
  h += `</tbody></table></div><h2>Methods</h2>`;
  h += Object.values(M).map(m => `<p><strong>${esc(m.label)}</strong><br><span class="small muted">${esc(m.basis)}</span></p>`).join("");
  return h;
}

// ---- The week ahead (#plan) ------------------------------------------------------------------------
// Moon geometry is computed here (sky.js); cloud comes from Open-Meteo (free, no key, CORS), fetched by
// the visitor's browser for the published reference point and kept for an hour.
const PLAN_TZ = "America/Los_Angeles";
const FC_MODELS = ["ecmwf_ifs025", "gfs_seamless", "icon_seamless", "ukmo_seamless", "gem_seamless"];
const FC_NAMES = {ecmwf_ifs025: "ECMWF", gfs_seamless: "GFS", icon_seamless: "ICON", ukmo_seamless: "UK Met Office", gem_seamless: "GEM"};

// The observing point: the published reference point used most often (home), from the journal.
function planPlace() {
  const n = new Map();
  for (const s of D.journal.sessions) for (const a of s.assets || []) {
    const g = a.geo; if (g?.observer_lat == null) continue;
    const k = `${g.observer_lat.toFixed(2)},${g.observer_lon.toFixed(2)}`; n.set(k, (n.get(k) || 0) + 1);
  }
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  if (!best) return null;
  const [lat, lon] = best[0].split(",").map(Number);
  return {lat, lon};
}

// Requirements still to do on some path (choose-N groups already filled are left out), with those paths.
function outstanding() {
  const out = new Map();
  for (const pid of PATH_ORDER) {
    const pr = D.progress.paths[pid]; if (pr.complete) continue;
    const list = R.pathRequirements(D.catalog, pid), filled = {};
    for (const r of list) if (r.choose && R.COUNTING.has(pr.requirements[r.id])) filled[r.choose.group] = (filled[r.choose.group] || 0) + 1;
    for (const r of list) {
      if (R.COUNTING.has(pr.requirements[r.id]) || (r.choose && (filled[r.choose.group] || 0) >= r.choose.count)) continue;
      if (r.together && r.together[0] !== r.id) continue;          // one sketch map counts as tasks 1-3
      if (!out.has(r.id)) out.set(r.id, {...r, paths: []});
      out.get(r.id).paths.push(pid);
    }
  }
  return [...out.values()];
}

async function fetchForecast(place) {
  const key = "lo-forecast", where = `${place.lat},${place.lon}`;
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(key) || "null"); } catch {}
  if (cached?.where === where && Date.now() - cached.fetched < 36e5) return cached;
  const base = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&timeformat=unixtime&forecast_days=9`;
  try {
    const get = async (q) => { const r = await fetch(base + q, {signal: AbortSignal.timeout(12000)}); if (!r.ok) throw new Error(r.status); return r.json(); };
    const [main, models] = await Promise.all([
      get("&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation_probability"),
      get(`&hourly=cloud_cover&models=${FC_MODELS.join(",")}`).catch(() => null)]);
    const fc = {where, fetched: Date.now(), hourly: main.hourly, models: models?.hourly || null};
    try { localStorage.setItem(key, JSON.stringify(fc)); } catch {}
    return fc;
  } catch (e) {
    if (cached?.where === where && Date.now() - cached.fetched < 2 * 864e5) return {...cached, stale: true};
    return {error: String(e.message || e)};
  }
}

function forecastMap(fc) {
  if (!fc?.hourly) return null;
  const h = fc.hourly, m = fc.models, map = new Map();
  h.time.forEach((t, i) => {
    const models = m ? FC_MODELS.map(k => m[`cloud_cover_${k}`]?.[i]).filter(v => v != null) : [];
    map.set(t * 1000, {total: h.cloud_cover[i], low: h.cloud_cover_low[i], mid: h.cloud_cover_mid[i], high: h.cloud_cover_high[i],
      precip: h.precipitation_probability?.[i], models, agree: models.filter(v => v <= PLAN.clear).length});
  });
  return map;
}

function viewPlan() {
  return `<h2>The week ahead</h2><div id="plan"><p class="muted">Working out the Moon and fetching the cloud forecast…</p></div>`;
}

const fmtT = (ms, o = {hour: "2-digit", minute: "2-digit", hourCycle: "h23"}) => new Intl.DateTimeFormat(undefined, {timeZone: PLAN_TZ, ...o}).format(ms);
const nightName = (n) => new Intl.DateTimeFormat(undefined, {timeZone: "UTC", weekday: "short", day: "numeric", month: "short"})
  .format(Date.UTC(n.date.y, n.date.m - 1, n.date.d));
const RATING = {good: "Good", fair: "Fair", poor: "Cloudy", unknown: "No forecast", "no-moon": "Moon not up"};
function spans(hours) {            // "17–23, 02–05": runs of consecutive hours
  const out = [];
  for (const h of hours) { const last = out[out.length - 1]; if (last && h.t - last[1] === 36e5) last[1] = h.t; else out.push([h.t, h.t]); }
  return out.map(([a, b]) => `${fmtT(a)}–${fmtT(b + 36e5)}`).join(", ");
}
const phaseName = (m) => m.lit > 0.985 ? "full" : m.lit < 0.02 ? "new" : `${m.waxing ? "waxing" : "waning"} ${m.lit < 0.47 ? "crescent" : m.lit < 0.53 ? "quarter" : "gibbous"}`;
const groupOf = (r) => `${D.catalog.programs.find(p => p.id === r.program).name}: ${r.section}`;

async function wirePlan() {
  const box = $("#plan"), place = planPlace();
  if (!box) return;
  if (!place) { box.innerHTML = `<p>No published observing point yet.</p>`; return; }
  const fc = await fetchForecast(place);
  if (!document.body.contains(box)) return;
  const now = Date.now(), p = local(now, PLAN_TZ);
  let start = zoned(p.y, p.m, p.d, 16, PLAN_TZ);
  if (p.h < 8) start -= 864e5;                          // before 08:00 "tonight" is the night now ending
  const features = new Map(D.catalog.features.map(f => [f.name, f]));
  const all = outstanding(), anyNight = all.filter(r => r.lighting?.class === "any");
  const reqList = all.filter(r => r.lighting?.class !== "any" && r.lighting?.class !== "event");
  const nights = planNights({start, nights: 8, place, tz: PLAN_TZ, forecast: forecastMap(fc), requirements: reqList, features, now});
  const P = paths();
  // Rows: one per program section with tasks to do; columns: the nights.
  const groups = new Map();
  for (const r of reqList) { const g = groupOf(r); if (!groups.has(g)) groups.set(g, {name: g, total: 0, choose: r.choose, cls: r.lighting?.class}); groups.get(g).total++; }
  nights.forEach((n, i) => n.tasks.forEach(t => { const g = groups.get(groupOf(t.req)); (g.nights ||= {})[i] ||= []; g.nights[i].push(t); }));
  const cellSky = (n, ts) => { const hs = ts.flatMap(t => t.when); return n.rating === "unknown" || !hs.some(h => h.sky) ? "unknown"
    : hs.some(h => h.sky === "clear") ? "good" : hs.some(h => h.sky === "partly") ? "fair" : "poor"; };
  const fcNote = fc.error ? `<strong>No cloud forecast</strong> (${esc(fc.error)}): Moon geometry only.`
    : `Cloud: <a href="https://open-meteo.com/">Open-Meteo</a>, fetched ${fmtT(fc.fetched)}${fc.stale ? " <strong>(couldn't refresh: older forecast)</strong>" : ""}.`;
  let h = `<p class="small muted">Nights from ${esc(D.meta.region)}, times ${esc(PLAN_TZ.replace("_", " "))}. ${fcNote}
    Compare <a href="https://clearoutside.com/forecast/${place.lat}/${place.lon}">Clear Outside</a> (seeing, fog).
    Suggestions only: nothing is credited until observed, linked and reviewed.</p>`;
  // Best chances: clear nights, with the kinds of task that fit their clear hours.
  const best = nights.map((n, i) => {
    const counts = new Map();
    for (const t of n.tasks) if (t.clear) counts.set(groupOf(t.req), (counts.get(groupOf(t.req)) || 0) + 1);
    return {n, i, counts: [...counts].sort((a, b) => b[1] - a[1])};
  }).filter(b => b.n.rating === "good" || (b.n.rating === "fair" && b.counts.length));
  h += `<h3>Best chances</h3>` + (best.length ? `<ul>${best.map(({n, i, counts}) => `<li><a href="#plan-${i}"><strong>${esc(nightName(n))}</strong></a>
    <span class="badge sky-${n.rating}">${RATING[n.rating]}</span> <span class="small">clear ${spans(n.hours.filter(x => x.usable && !x.past && x.sky === "clear")) || "only in patches"}:
    ${counts.slice(0, 5).map(([g, k]) => `${esc(g.replace(/^[^:]+: /, ""))} (${k})`).join(", ")}${counts.length > 5 ? ", …" : ""}</span></li>`).join("")}</ul>`
    : `<p>${fc.error ? "No forecast to judge by." : "No clear nights with the Moon up are forecast this week."}</p>`);
  h += `<h3>When each kind of task fits</h3><div class="scroll"><table class="plangrid"><thead><tr><th>Still to do</th>
    ${nights.map((n, i) => `<th><a href="#plan-${i}">${esc(nightName(n))}</a><br><span class="small muted">${Math.round(n.moon.lit * 100)}%${n.moon.full ? " full" : ""}</span></th>`).join("")}</tr></thead><tbody>`;
  for (const g of [...groups.values()].filter(g => g.nights)) {
    h += `<tr><td>${esc(g.name)} <span class="small muted">${g.total} to do${g.choose ? `, any ${g.choose.count}` : ""}</span></td>`;
    h += nights.map((n, i) => { const ts = g.nights[i]; if (!ts) return `<td></td>`;
      const k = cellSky(n, ts); return `<td><a class="chip sky-${k}" href="#plan-${i}" title="${esc(nightName(n))}: ${ts.length} task${ts.length > 1 ? "s" : ""}, ${RATING[k] || k}">${ts.length}</a></td>`; }).join("");
    h += `</tr>`;
  }
  const none = [...groups.values()].filter(g => !g.nights);
  const anyNames = anyNight.map(r => esc(r.name.replace(/ \(.*\)$/, "")));
  h += `</tbody></table></div><p class="small muted">Green: clear forecast during the hours that suit those tasks; amber: partly cloudy;
    red: cloudy; grey: no forecast. ${none.length ? `Not this week: ${none.map(g => esc(g.name)).join("; ")}.` : ""}
    Eclipses, occultations and conjunctions aren't predicted here yet.</p>
    ${anyNames.length ? `<p class="small"><strong>Any clear night with the Moon up</strong> (${anyNames.length}): ${anyNames.join("; ")}.</p>` : ""}`;
  nights.forEach((n, i) => {
    const m = n.moon, up = n.hours.filter(x => x.usable && !x.past), clear = up.filter(x => x.sky === "clear");
    const models = up.filter(x => x.fc?.models?.length);
    const agree = models.length ? Math.round(100 * models.reduce((a, x) => a + x.fc.agree / x.fc.models.length, 0) / models.length) : null;
    h += `<section class="night card" id="plan-${i}"><div class="nhead"><strong>${esc(nightName(n))}</strong>
      <span class="badge sky-${n.rating === "no-moon" ? "unknown" : n.rating}">${RATING[n.rating]}</span>
      <span class="small muted">Moon ${phaseName(m)}, ${Math.round(m.lit * 100)}% lit, ${m.age.toFixed(1)} days old${m.full ? `; full at ${fmtT(m.full)}` : ""}${m.newMoon ? `; new at ${fmtT(m.newMoon)}` : ""}</span></div>`;
    h += `<div class="strip" role="img" aria-label="Hourly cloud and Moon altitude">${n.hours.map(x => {
      const cls = [x.sky ? "sky-" + x.sky : "sky-unknown", x.dark ? "" : "day", x.up ? "up" : "down", x.past ? "past" : ""].join(" ");
      const tip = `${fmtT(x.t)}: Moon ${Math.round(x.moon)}°, Sun ${Math.round(x.sun)}°` + (x.fc ? `; cloud ${x.fc.total}% (low ${x.fc.low}, mid ${x.fc.mid}, high ${x.fc.high})` +
        (x.fc.models.length ? `; ${x.fc.agree} of ${x.fc.models.length} models clear` : "") + (x.fc.precip ? `; rain ${x.fc.precip}%` : "") : "");
      return `<span class="${cls}" title="${esc(tip)}"><b>${fmtT(x.t, {hour: "2-digit", hourCycle: "h23"})}</b><i style="height:${Math.max(0, Math.round(x.moon / 90 * 100))}%"></i></span>`; }).join("")}</div>`;
    h += `<p class="small">${up.length ? `Moon above ${PLAN.minMoonAlt}° in a dark sky ${spans(up)}` : "The Moon isn't above the trees in a dark sky this night"}${
      n.rating !== "unknown" && up.length ? `; ${clear.length ? `clear ${spans(clear)}` : "no clear hours forecast"}` : ""}${
      agree != null ? ` <span class="muted">(models agree it's clear ${agree}% of the time)</span>` : ""}.</p>`;
    const byGroup = new Map();
    for (const t of n.tasks) { const g = groupOf(t.req); if (!byGroup.has(g)) byGroup.set(g, []); byGroup.get(g).push(t); }
    for (const [g, ts] of byGroup) {
      h += `<details><summary>${esc(g)} <span class="muted">(${ts.length})</span></summary><ul class="small">${ts.map(t =>
        `<li><strong>${esc(t.req.name)}</strong> <span class="muted">${esc(t.why)}; ${spans(t.when)}; ${t.req.paths.map(p => esc(P[p].name.replace(/ \(partial\)/, ""))).join(", ")}</span></li>`).join("")}</ul></details>`;
    }
    h += `</section>`;
  });
  h += `<details class="small"><summary>How this is worked out</summary><ul>
    <li>Moon and Sun positions are computed in the browser (Meeus, <i>Astronomical Algorithms</i>), to about 0.2° in altitude.</li>
    <li>An hour counts when the Sun is ${-PLAN.darkSun}° or more below the horizon and the Moon at least ${PLAN.minMoonAlt}° up
      (crescents near new Moon: Sun ${-PLAN.twilightSun}° down, Moon ${PLAN.crescentAlt}° up).</li>
    <li>Cloud: an hour is clear when low and mid cloud are at most ${PLAN.clear}% (high, thin cloud counts half), partly cloudy up to ${PLAN.partly}%.
      Open-Meteo's best model sets the colour; the model count (${FC_MODELS.map(k => FC_NAMES[k]).join(", ")}) shows how sure it is.
      Seeing and fog aren't included.</li>
    <li>Lighting: "full Moon" means within ${PLAN.fullHours / 24} days of full; "about N days old" within ${PLAN.ageDays} day;
      terminator, sunrise and sunset tasks when the Sun is 0–${PLAN.lowSun}° over the feature (morning or evening as asked);
      "midday" within ${PLAN.middayFromNoon}° of local noon; Lunar II tasks with no set lighting near the terminator.
      Features more than ${PLAN.limb}° from the centre of the disk are left out. These are planning guides, not the programs' rules.</li>
    <li>Tasks already verified, and choose-N groups already filled, are left out.</li></ul></details>`;
  box.innerHTML = h;
  if (location.hash.startsWith("#plan-")) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

// Review: every linked piece of evidence, each with its photo.
function viewReview() {
  const R_ = reqs(), obs = new Map(D.edits.observations.map(o => [o.id, o]));
  const where = new Map();
  for (const s of D.sessions) { where.set(s.key, s); for (const a of s.assets || []) where.set(a.key, {...s, asset: a}); }
  // A fixed order (by photo, then requirement), so rows don't move as they're reviewed; the ones to review are tinted.
  const when = e => { const o = obs.get(e.observation), w = where.get(e.asset) || where.get(o?.session); return w?.start_local || ""; };
  const ev = [...D.edits.evidence].sort((a, b) => when(a).localeCompare(when(b)) || a.requirement.localeCompare(b.requirement));
  const pending = ev.filter(e => e.state === "captured").length, ed = editing();
  let h = `<h2>Review</h2><p class="muted">${pending} of ${ev.length} linked observation${ev.length === 1 ? "" : "s"} still to review. An observation counts
    toward a path only once it's marked verified (or submitted, accepted), and only if it has what the requirement asks for.
    ${ed ? "" : "<strong>Sign in with Edit to review.</strong>"}</p>`;
  if (!ev.length) return h + `<p>Nothing linked yet: link requirements from a photo's observation in the gallery.</p>`;
  h += `<div class="scroll"><table class="small review"><thead><tr><th>Photo</th><th>Requirement</th><th>Observation</th><th>Review</th></tr></thead><tbody>`;
  for (const e of ev) {
    const o = obs.get(e.observation), w = where.get(e.asset) || where.get(o?.session), a = w?.asset;
    const gaps = R.missing(D.catalog, D.edits, e);
    h += `<tr class="${e.state === "captured" ? "pendrow" : ""}"><td>${w ? `<span class="rphoto">${a ? `<button type="button" class="linkish" data-peek="${esc(a.key)}" title="Look at the photo and its markers here">${discThumb(a)}</button>` : ""}
        <a href="#journal-${w.id}" title="Open in the gallery">${esc(fmtDay(w.start_local, {month: "short", day: "numeric", year: "numeric"}))}</a></span>` : ""}</td>
      <td><b>${esc(R_[e.requirement]?.name || e.requirement)}</b> <span class="muted">${esc(e.requirement)}</span><div class="muted">${esc(PATH_NAME(e.path))}</div>
        ${gaps.length ? `<div class="warn">Missing before it can count: ${esc(gaps.join(", "))}</div>` : `<div class="okc">Has what the requirement asks for</div>`}</td>
      <td>${esc(o?.modality || "")}${o?.features?.length ? `: ${esc(o.features.join(", "))}` : ""}${o?.description ? `<div class="muted">${esc(o.description)}</div>` : ""}</td>
      <td>${ed ? `<form class="row" data-form="review" data-id="${e.id}"><select name="state">${["captured", "insufficient", "verified", "submitted", "accepted"].map(v => `<option${v === e.state ? " selected" : ""}>${v}</option>`).join("")}</select>
        <input name="note" placeholder="note (needed if insufficient)" value="${esc(e.note || "")}"><button>Save</button></form>`
        : `<span class="st st-${e.state}">${esc(STATE_LABEL[e.state] || e.state)}</span>${e.note ? `<div class="muted">${esc(e.note)}</div>` : ""}`}</td></tr>`;
  }
  return h + `</tbody></table></div>`;
}

// A photo opened over the Review page, markers showing, so the place in the list is kept.
function wireReview() {
  const main = $("#main");
  if (main.dataset.peekWired) return;                  // #main stays; one listener is enough
  main.dataset.peekWired = "1";
  main.addEventListener("click", e => {
    const b = e.target.closest("[data-peek]"); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const s = D.sessions.find(x => (x.assets || []).some(a => a.key === b.dataset.peek)), a = s?.assets.find(x => x.key === b.dataset.peek);
    if (!a) return;
    const box = document.createElement("div"); box.hidden = true; box.innerHTML = figure(s, a); document.body.append(box);
    const fig = box.querySelector(".jfig"); fig.classList.add("show-marks");
    const geo = fig.dataset.geo ? JSON.parse(fig.dataset.geo) : null;
    openViewer(fig, {title: fig.dataset.title || "", geo, sunFor: sunFinder(fig, geo), features: D.catalog.features,
      tools: [...fig.querySelectorAll(".jtools .vt label")].map(l => l.outerHTML).join(" "),
      onOpen: v => { v.classList.add("show-marks"); v.querySelector("input[data-pref=labels]")?.closest("label")?.remove(); },
      onClose: () => box.remove()});
  }, true);
}

const CONTACT_EMAIL = "lunar@harmonicsystems.com";   // published on purpose: docs/privacy.md

function viewContact() {
  return `<h2>Contact</h2>
  <p><strong>${esc(D.meta.observer)}</strong><br><a href="mailto:${CONTACT_EMAIL}?subject=Lunar%20Observer">${CONTACT_EMAIL}</a></p>
  <p>Questions and corrections are welcome, about the photos, their lunar coordinates or the data. If you're using them
  for research and need a more precise observing location than the <a href="#about">published one</a>, please say what it's for.</p>`;
}

function viewAbout() {
  return `<h2>About</h2>
  <p>A practical log of working through the Astronomical League's lunar observing programs from home, by
  ${esc(D.meta.observer)} (${esc(D.meta.region)}), a member of <a href="${esc(D.meta.club.url)}">${esc(D.meta.club.name)}</a>.</p>
  <p>You don't need a dark site or an open horizon for this. All three observing spots are in a townhouse
  community, with trees and rooflines blocking the sky up to about 20–28° toward the southwest, and the Moon is
  still a fine target from each.</p>
  <div class="pair">
    <figure><img src="images/setting/setting_home-backyard_2026-12-12.jpg" alt="DWARF 3 smart telescope on a townhouse patio at dusk, crescent Moon above the trees" loading="lazy">
      <figcaption>Backyard patio, 12 Dec 2026: the crescent Moon in a gap in the trees.</figcaption></figure>
    <figure><img src="images/setting/setting_common-lawn_2026-12-13.jpg" alt="DWARF 3 on a tripod on a shared lawn at night, Moon above the trees" loading="lazy">
      <figcaption>Common lawn a few doors away, 13 Dec 2026.</figcaption></figure>
    <figure><img src="images/setting/setting_home-balcony_2026-11-19.jpg" alt="DWARF 3 and the Evolution 8 on tripods on a narrow back balcony at night, laptop and iPad on a table, Moon above tall trees" loading="lazy">
      <figcaption>Back balcony, 19 Nov 2026: the DWARF 3 (run from the iPad) and the Evolution 8 (run from the Mac) side by side.</figcaption></figure>
  </div>
  <h2>Observing location</h2>
  <p>To protect residential privacy, published observing coordinates incorporate a fixed geographic offset of less than 1 km.
All observations from the same site use the same offset.</p>
  <p>Images and capture times are not altered. Libration, distance and zenith direction are calculated for the published
coordinates; the offset changes them by about 0.0001°, 0.001 lunar radii and 0.01°. The precise location correction may be
made available for scientific research requiring greater geographic precision: <a href="#contact">contact me</a>.</p>
  <h2>Equipment</h2>
  <ul><li>Naked eye</li><li>Nikon Monarch M7 8×42 binoculars (8.3° field)</li>
  <li>DWARF 3 smart telescope: quick whole-Moon stacks</li>
  <li>Celestron NexStar Evolution 8 EdgeHD with eyepieces, and a ZWO ASI482MC camera for single-feature captures
  and full-Moon mosaics</li></ul>
  <h2>Learn the features</h2>
  <p>A flash-card deck of the Lunar program's 90 features, each ringed on a NASA-rendered view of the Moon with
  its named neighbours for context, is free for the <a href="https://kennit.app">Kennit</a> app:
  <a href="https://kennit.app/decks/moon-features-lunar.kennitdeck">download the Moon: Lunar Program Features deck</a>
  (12 MB; open it in Kennit), or browse <a href="https://kennit.app/decks/">all Kennit decks</a>.</p>
  <h2>How this works</h2>
  <p>Requirements are summarized from the official program documents (linked on the Progress page), which are
  authoritative. An observation counts only after it has been linked to a requirement by hand and reviewed;
  nothing is credited automatically, and nothing here is an award. The planner suggests what to look at and when;
  it doesn't steer a telescope or identify features.</p>
  <h2>Data sources</h2>
  <ul><li>Requirements: Astronomical League program pages and checklists (retrieved 2026-12-16)</li>
  <li>Feature positions: USGS/IAU Gazetteer of Planetary Nomenclature (public domain)</li>
  <li>Cloud forecast on the Plan page: <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0), from the ECMWF, NOAA GFS,
  DWD ICON, UK Met Office and Environment Canada GEM models</li></ul>`;
}

// The gallery (photos and journal entries) is the landing page; "#journal" and its entry anchors
// ("#journal-18") still lead to it.
const VIEWS = {gallery: viewJournal, journal: viewJournal, progress: viewProgress, requirements: viewRequirements, effort: viewEffort, plan: viewPlan, review: viewReview, about: viewAbout, contact: viewContact};
function route(keepViewer) {
  if (!D.meta) return;
  if (keepViewer !== true) { document.querySelector(".viewer")?.remove(); document.body.classList.remove("viewing"); }   // never left over a new view
  const [name, anchor] = (location.hash.slice(1) || "gallery").split("-");
  const view = name === "journal" ? "gallery" : VIEWS[name] ? name : "gallery";
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + view));
  $("#main").innerHTML = VIEWS[view]();
  if (view === "requirements") {
    // The filters are remembered in this browser, so coming back to the list finds them as they were.
    const F = ["#f-path", "#f-state", "#f-method", "#f-text"];
    let saved = {}; try { saved = JSON.parse(localStorage.getItem("lo-reqfilters") || "{}"); } catch {}
    F.forEach(s => { const el = $(s); if (saved[s] != null && (el.tagName !== "SELECT" || [...el.options].some(o => o.value === saved[s]))) el.value = saved[s];
      el.addEventListener("input", () => { try { localStorage.setItem("lo-reqfilters", JSON.stringify(Object.fromEntries(F.map(x => [x, $(x).value])))); } catch {} renderReqTable(); }); });
    renderReqTable();
  }
  document.body.classList.toggle("wide", view === "gallery");
  if (view !== "gallery") closeFind();
  if (view === "plan") wirePlan();
  if (view === "review") { if (editing()) wireEditing(); wireReview(); }
  if (view === "gallery") { wireJournal(); if (editing()) wireEditing(); }
  if (anchor) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
window.addEventListener("hashchange", route);
$("#editbtn").addEventListener("click", toggleEditing);
// A marker's name with linked requirements opens the list (not the photo); anywhere else closes it.
function toggleMarkReqs(e) {
  const b = e.target.closest?.(".jmark b.has-reqs");
  if (e.target.closest?.(".mreqs")) { e.preventDefault(); e.stopPropagation(); return; }
  const open = b?.closest(".jmark");
  document.querySelectorAll(".jmark.open").forEach(x => { if (x !== open) x.classList.remove("open"); });
  if (!b || b.closest(".marking")) return;
  e.preventDefault(); e.stopPropagation();
  open.classList.toggle("open");
}
window.addEventListener("click", toggleMarkReqs, true);
window.addEventListener("pointerdown", e => { if (e.target.closest?.(".viewer .jmark b.has-reqs, .viewer .mreqs")) e.stopPropagation(); }, true);
window.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".jmark b.has-reqs")) toggleMarkReqs(e); }, true);
document.addEventListener("click", e => {
  if (e.target.closest(".viewer [data-viewedit]")) toggleEditing();
  if (e.target.closest("[data-signout]")) signOut();
});
updateEditButton();
$("#night").addEventListener("click", () => {
  const r = document.documentElement, on = r.dataset.theme === "night";
  if (on) delete r.dataset.theme; else r.dataset.theme = "night";
  try { localStorage.setItem("night", on ? "" : "1"); } catch {}
});
try { if (localStorage.getItem("night")) document.documentElement.dataset.theme = "night"; } catch {}
load();
