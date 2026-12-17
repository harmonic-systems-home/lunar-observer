// Lunar Observer static site: reads data/*.json (made by `lunar-observer export`). No backend.
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const STATE_LABEL = {none: "not observed", captured: "captured, pending review", insufficient: "insufficient",
  verified: "verified", submitted: "submitted", accepted: "accepted"};
const PATH_ORDER = ["lunar.eyes-only", "lunar.binocular", "lunar.visual", "lunar.imaging",
  "lunar2.visual", "lunar2.imaging", "evo.visual", "evo.imaging"];
let D = {};

async function load() {
  const names = ["meta", "catalog", "progress", "journal"];
  try {
    const res = await Promise.all(names.map(n => fetch(`data/${n}.json`, {cache: "no-cache"}).then(r => {
      if (!r.ok) throw new Error(`${n}.json: ${r.status}`); return r.json(); })));
    names.forEach((n, i) => D[n] = res[i]);
  } catch (e) {
    $("#main").innerHTML = `<p>The data isn't available right now (${esc(e.message)}).</p>`; return;
  }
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
        <div class="small muted">${pend ? `${pend} pending review · ` : ""}${x.substitute_credits ? `${x.substitute_credits} from substitutes · ` : ""}${cert ? esc(cert.state) : "not submitted"}</div>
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
    <select id="f-path" aria-label="Path">${opts(PATH_ORDER.map(p => [p, paths()[p].program.name + ": " + paths()[p].name]))}</select>
    <select id="f-state" aria-label="Status"><option value="">Any status</option>${opts(Object.entries(STATE_LABEL))}</select>
    <select id="f-method" aria-label="Suggested method"><option value="">Any method</option>${opts(Object.entries(D.catalog.effort.methods).map(([k, m]) => [k, m.label]))}</select>
    <input id="f-text" type="search" placeholder="Search name or feature" aria-label="Search">
  </div><div id="req-table" class="scroll"></div>`;
}

function renderReqTable() {
  const path = $("#f-path").value, state = $("#f-state").value, method = $("#f-method").value;
  const text = $("#f-text").value.trim().toLowerCase();
  const prog = paths()[path].program.id, states = D.progress.paths[path].requirements;
  const items = D.catalog.estimates[path]?.methods || {};
  const ev = D.progress.evidence.filter(e => e.path_id === path);
  const rows = D.catalog.requirements.filter(r => r.program === prog && r.id in states)
    .filter(r => !state || states[r.id] === state)
    .filter(r => !method || items[r.id]?.method === method)
    .filter(r => !text || (r.name + " " + (r.features || []).join(" ")).toLowerCase().includes(text));
  const light = l => !l ? "" : l.age_days ? `${l.class === "midday" ? "midday, " : ""}day ${l.age_days.join(" or ")}` :
    ({research: "research the best time", any: "any phase", "near-new": `within ${l.max_hours_from_new || 72} h of new`}[l.class] || l.class.replace(/-/g, " "));
  $("#req-table").innerHTML = `<table><thead><tr><th>#</th><th>Requirement</th><th>Lighting</th><th>Suggested</th><th>Status</th></tr></thead><tbody>` +
    rows.map(r => {
      const it = items[r.id], m = it ? D.catalog.effort.methods[it.method] : null;
      const links = ev.filter(e => e.requirement_id === r.id).map(e =>
        `<a href="#journal-${e.session_id}">${e.image ? "image" : "log"}</a>`).join(" ");
      return `<tr><td>${esc(r.number ?? "")}</td><td><strong>${esc(r.name)}</strong>
        ${r.substitute ? `<span class="small muted"> · optional, counts ${r.substitute.credit}</span>` : ""}
        ${r.choose ? `<span class="small muted"> · any ${r.choose.count}</span>` : ""}
        ${r.summary ? `<div class="small muted">${esc(r.summary)}</div>` : ""}</td>
        <td class="small">${esc(light(r.lighting))}</td>
        <td class="small">${m ? esc(m.label.split(",")[0]) + `<div class="muted">${esc(it.reason)}</div>` : ""}</td>
        <td>${st(states[r.id])} ${links}</td></tr>`;
    }).join("") + `</tbody></table><p class="small muted">${rows.length} shown</p>`;
}

// Short camera ID for thumbnails: "DWARF 3 TELE" -> "DWARF3", "ZWO ASI482MC" -> "ASI482MC".
const camShort = c => !c ? "" : /^DWARF/i.test(c) ? "DWARF3" : c.replace(/^ZWO\s+/i, "");
const fmtDay = (iso, opts) => new Date(iso).toLocaleDateString(undefined, opts);

function viewJournal() {
  const S = D.journal.sessions;
  if (!S.length) return `<p>No published sessions yet. Sessions appear here once reviewed and approved.</p>`;
  // Group by Meeus Lunation Number (sessions arrive newest first).
  const groups = [];
  for (const s of S) {
    const ln = s.lunation ? s.lunation.ln : null;
    if (!groups.length || groups[groups.length - 1].ln !== ln) groups.push({ln, lun: s.lunation, sessions: []});
    groups[groups.length - 1].sessions.push(s);
  }
  const lnTitle = g => g.ln == null ? "Lunation unknown"
    : `LN ${g.ln} <span class="muted">· new Moon ${esc(fmtDay(g.lun.new_moon_utc, {month: "short", day: "numeric", year: "numeric"}))}</span>`;
  const rail = groups.map(g => `<div class="jgroup"><div class="jln">${lnTitle(g)}</div><div class="jthumbs">
    ${g.sessions.map(s => s.assets.map(a => `<button type="button" class="jthumb" data-target="journal-${s.id}" title="${esc(s.instrument)}">
      <img src="${esc(a.thumb || a.image)}" alt="" loading="lazy">
      <span class="jcap"><span>${esc(fmtDay(s.start_local, {month: "short", day: "numeric"}))}</span><span class="jcam">${esc(camShort(a.camera))}</span></span>
      ${s.lunation ? `<span>day ${s.lunation.age_days.toFixed(1)}</span>` : ""}
    </button>`).join("")).join("")}</div></div>`).join("");
  const entries = groups.map(g => `<h2 class="jlnhead">${lnTitle(g)}</h2>` + g.sessions.map(s => {
    const d = new Date(s.start_local);
    const moon = s.moon ? `Moon ${s.moon.lit_percent}% lit (${esc(s.moon.phase)}), ${Math.round(s.moon.altitude_deg)}° up` : "";
    const lun = s.lunation ? `LN ${s.lunation.ln}, day ${s.lunation.age_days.toFixed(1)} of the lunation` : "";
    return `<article class="card jentry" id="journal-${s.id}">
      <h3>${esc(d.toLocaleDateString(undefined, {weekday: "short", year: "numeric", month: "short", day: "numeric"}))}
        <span class="muted small">${esc(d.toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"}))} · ${esc(s.instrument)} · ${esc([s.site, s.approx_location && `(${s.approx_location})`].filter(Boolean).join(" "))}</span></h3>
      <p class="small">${[lun, moon, s.sky && `sky ${esc(s.sky)}`, s.seeing && `seeing ${esc(s.seeing)}`, s.transparency && `transparency ${s.transparency}/6`].filter(Boolean).join(" · ")}</p>
      ${s.notes ? `<p class="note small">${esc(s.notes)}</p>` : ""}
      ${s.assets.map(a => `<figure class="jfig${a.annotations?.length ? " has-marks" : ""}"><div class="jimg"><a href="${esc(a.image)}"><img src="${esc(a.image)}" loading="lazy"${a.width && a.height ? ` width="${a.width}" height="${a.height}"` : ""} alt="${esc(a.kind)} of the Moon, ${esc(s.start_local.slice(0, 10))}"></a>
        ${(a.annotations || []).map(m => `<span class="jmark" style="left:${(m.x * 100).toFixed(3)}%;top:${(m.y * 100).toFixed(3)}%"><i></i><b>${esc(m.label)}</b></span>`).join("")}</div>
        ${a.annotations?.length ? `<p class="small"><button type="button" class="jlabels" aria-pressed="false">Show ${a.annotations.length} labelled feature${a.annotations.length > 1 ? "s" : ""}</button>${a.annotated ? ` · <a href="${esc(a.annotated)}">labelled copy</a>` : ""}</p>` : ""}
        <figcaption>${[a.telescope, a.camera, a.exposure_s != null && `${+(a.exposure_s * 1000).toFixed(2)} ms`, a.gain != null && `gain ${a.gain}`,
          a.iso != null && `ISO ${a.iso}`, a.frames_captured != null && `${a.frames_captured} frames${a.processing?.frames_captured_is ? " " + esc(a.processing.frames_captured_is) : ""}`,
          a.frames_stacked != null ? `stacked: ${a.frames_stacked}`
            : a.processing?.frames_stacked_per_tile_setting ? `stacked: best 25% (${a.processing.frames_stacked_per_tile_setting} per tile, stacker setting)`
            : "stacked: not recorded", a.processing?.stacker].filter(Boolean).map(esc).join(" · ")}</figcaption></figure>`).join("")}
      ${s.observations.map(o => `<p class="small"><strong>${esc(o.modality)}</strong> ${esc(o.features.join(", "))}${o.description ? ": " + esc(o.description) : ""}</p>`).join("")}
    </article>`;
  }).join("")).join("");
  return `<p class="muted small">Grouped by Meeus Lunation Number (LN 0 began with the new Moon of 2000 January 6).
    Day = days since that lunation's new Moon.</p>
    <div class="journal"><aside class="jrail" aria-label="Sessions">${rail}</aside><div class="jentries">${entries}</div></div>`;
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
  document.querySelectorAll(".jlabels").forEach(b => b.addEventListener("click", () => {
    const fig = b.closest("figure"), on = fig.classList.toggle("show-marks");
    b.setAttribute("aria-pressed", on); b.textContent = (on ? "Hide " : "Show ") + b.textContent.replace(/^(Show|Hide) /, "");
  }));
  thumbs.forEach(t => t.addEventListener("click", () => {
    pinned = t.dataset.target;
    select(pinned);
    document.getElementById(pinned)?.scrollIntoView({behavior: "smooth", block: "start"});
    history.replaceState(null, "", "#" + pinned);
  }));
  const update = () => {
    queued = false;
    if (!document.body.contains(rail) || pinned) return;
    const line = window.innerHeight * 0.3;
    let active = entries[0];
    for (const e of entries) { if (e.getBoundingClientRect().top <= line) active = e; else break; }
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
  if (journalScroll) window.removeEventListener("scroll", journalScroll);
  journalScroll = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  window.addEventListener("scroll", journalScroll, {passive: true});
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

function viewAbout() {
  return `<h2>About</h2>
  <p>A practical log of working through the Astronomical League's lunar observing programs from home, by
  ${esc(D.meta.observer)} (${esc(D.meta.region)}), a member of <a href="${esc(D.meta.club.url)}">${esc(D.meta.club.name)}</a>.</p>
  <p>You don't need a dark site or an open horizon for this. Both observing spots are in a townhouse
  community, with trees and rooflines blocking the sky up to about 20–28° toward the southwest, and the Moon is
  still a fine target from either.</p>
  <div class="pair">
    <figure><img src="images/setting/setting_home-backyard_2026-12-12.jpg" alt="DWARF 3 smart telescope on a townhouse patio at dusk, crescent Moon above the trees" loading="lazy">
      <figcaption>Backyard patio, 12 Dec 2026: the crescent Moon in a gap in the trees.</figcaption></figure>
    <figure><img src="images/setting/setting_common-lawn_2026-12-13.jpg" alt="DWARF 3 on a tripod on a shared lawn at night, Moon above the trees" loading="lazy">
      <figcaption>Common lawn a few doors away, 13 Dec 2026.</figcaption></figure>
  </div>
  <h2>Equipment</h2>
  <ul><li>Naked eye</li><li>Nikon Monarch M7 8×42 binoculars (8.3° field)</li>
  <li>DWARF 3 smart telescope: quick whole-Moon stacks</li>
  <li>Celestron NexStar Evolution 8 EdgeHD with eyepieces, and a ZWO ASI482MC camera for single-feature captures
  and full-Moon mosaics</li></ul>
  <h2>How this works</h2>
  <p>Requirements are summarized from the official program documents (linked on the Progress page), which are
  authoritative. An observation counts only after it has been linked to a requirement by hand and reviewed;
  nothing is credited automatically, and nothing here is an award. The planner suggests what to look at and when;
  it doesn't steer a telescope or identify features.</p>
  <h2>Data sources</h2>
  <ul><li>Requirements: Astronomical League program pages and checklists (retrieved 2026-12-16)</li>
  <li>Feature positions: USGS/IAU Gazetteer of Planetary Nomenclature (public domain)</li></ul>`;
}

const VIEWS = {progress: viewProgress, requirements: viewRequirements, journal: viewJournal, effort: viewEffort, about: viewAbout};
function route() {
  if (!D.meta) return;
  const [name, anchor] = (location.hash.slice(1) || "progress").split("-");
  const view = VIEWS[name] ? name : "progress";
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + view));
  $("#main").innerHTML = VIEWS[view]();
  if (view === "requirements") {
    ["#f-path", "#f-state", "#f-method", "#f-text"].forEach(s => $(s).addEventListener("input", renderReqTable));
    renderReqTable();
  }
  document.body.classList.toggle("wide", view === "journal");
  if (view === "journal") wireJournal();
  if (anchor) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
window.addEventListener("hashchange", route);
$("#night").addEventListener("click", () => {
  const r = document.documentElement, on = r.dataset.theme === "night";
  if (on) delete r.dataset.theme; else r.dataset.theme = "night";
  try { localStorage.setItem("night", on ? "" : "1"); } catch {}
});
try { if (localStorage.getItem("night")) document.documentElement.dataset.theme = "night"; } catch {}
load();
