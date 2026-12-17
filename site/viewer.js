// Image viewer (zoom and pan on the full-resolution file, with the same overlays) and the selenographic
// coordinate overlay. Plain ES module, no dependencies.

const RAD = Math.PI / 180;
const MOON_KM = 1737.4;

// ---- selenographic geometry ---------------------------------------------------------------------------
// geo: {cx, cy, r} of the disc in the original image's pixels; north_deg: lunar north's angle from
// image-up, counterclockwise; sub_earth_lat/lon: the libration (the point at the disc centre);
// mirrored: east and west swapped (a star diagonal). Returns image pixels and z (> 0: on the near side).
export function project(geo, lat, lon) {
  const p = lat * RAD, l = lon * RAD, p0 = geo.sub_earth_lat * RAD, l0 = geo.sub_earth_lon * RAD;
  const x0 = Math.cos(p) * Math.sin(l - l0), z1 = Math.cos(p) * Math.cos(l - l0);
  const y = Math.sin(p) * Math.cos(p0) - z1 * Math.sin(p0);
  const z = Math.sin(p) * Math.sin(p0) + z1 * Math.cos(p0);
  const x = geo.mirrored ? -x0 : x0, a = geo.north_deg * RAD;
  const xr = x * Math.cos(a) - y * Math.sin(a), yr = x * Math.sin(a) + y * Math.cos(a);
  return { x: geo.cx + geo.r * xr, y: geo.cy - geo.r * yr, z };
}

// Image pixels -> selenographic latitude/longitude (degrees), or null off the disc. The inverse of project().
export function unproject(geo, px, py) {
  const xr = (px - geo.cx) / geo.r, yr = (geo.cy - py) / geo.r, a = geo.north_deg * RAD;
  let x = xr * Math.cos(a) + yr * Math.sin(a);
  const y = -xr * Math.sin(a) + yr * Math.cos(a);
  if (geo.mirrored) x = -x;
  const q = 1 - x * x - y * y;
  if (q < 0) return null;
  const z = Math.sqrt(q), p0 = geo.sub_earth_lat * RAD;
  const sinp = y * Math.cos(p0) + z * Math.sin(p0), z1 = -y * Math.sin(p0) + z * Math.cos(p0);
  return { lat: Math.asin(Math.max(-1, Math.min(1, sinp))) / RAD,
           lon: ((geo.sub_earth_lon + Math.atan2(x, z1) / RAD + 540) % 360) - 180 };
}

// Great-circle distance on the Moon, km.
export function surfaceKm(a, b) {
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dp = p2 - p1, dl = (b.lon - a.lon) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * MOON_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The Sun at a point, given the sub-solar point: altitude (degrees) and the local lunar time (a 24-hour
// clock over one lunar day: 06:00 sunrise, 12:00 noon, 18:00 sunset).
export function sunAt(pt, sun) {
  const p = pt.lat * RAD, ps = sun.lat * RAD, hdeg = ((pt.lon - sun.lon + 540) % 360) - 180;
  const alt = Math.asin(Math.sin(p) * Math.sin(ps) + Math.cos(p) * Math.cos(ps) * Math.cos(hdeg * RAD)) / RAD;
  return { alt, hours: (12 + hdeg / 15 + 24) % 24 };
}

const f1 = v => v.toFixed(1);

function polylines(pts) {           // split where the line goes behind the limb
  const out = []; let cur = [];
  for (const p of pts) {
    if (p.z > 0) cur.push(`${f1(p.x)},${f1(p.y)}`);
    else if (cur.length) { if (cur.length > 1) out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out.map(c => "M" + c.join("L")).join("");
}

const deg = (v, pos, neg) => v === 0 ? "0°" : `${Math.abs(v)}°${v > 0 ? pos : neg}`;

// The grid: meridians and parallels every 10°, labelled along the equator and the central meridian.
export function gridSVG(geo, W) {
  const fs = W / 85;
  let minor = "", major = "", labels = "";
  for (let lon = -180; lon < 180; lon += 10) {
    const pts = []; for (let lat = -90; lat <= 90; lat += 2) pts.push(project(geo, lat, lon));
    (lon === 0 ? (s => major += s) : (s => minor += s))(polylines(pts));
    const q = project(geo, 0, lon);
    if (q.z > 0.2) labels += `<text x="${f1(q.x)}" y="${f1(q.y - fs * 0.6)}" font-size="${f1(fs)}">${deg(lon, "E", "W")}</text>`;
  }
  const midLon = Math.round(geo.sub_earth_lon / 10) * 10 + 5;    // between two meridians
  for (let lat = -80; lat <= 80; lat += 10) {
    const pts = []; for (let lon = -180; lon <= 180; lon += 2) pts.push(project(geo, lat, lon));
    (lat === 0 ? (s => major += s) : (s => minor += s))(polylines(pts));
    const q = project(geo, lat, midLon);
    if (lat && q.z > 0.15) labels += `<text x="${f1(q.x)}" y="${f1(q.y - fs * 0.6)}" font-size="${f1(fs)}">${deg(lat, "N", "S")}</text>`;
  }
  return `<path class="gminor" d="${minor}"/><path class="gmajor" d="${major}"/>
    <circle class="glimb" cx="${f1(geo.cx)}" cy="${f1(geo.cy)}" r="${f1(geo.r)}"/><g class="glabels">${labels}</g>`;
}

// A feature from the catalogue: a ring of its size (not foreshortened) and its name; "" if it's on the far side.
export function findSVG(geo, W, f) {
  const q = project(geo, f.sel_lat, f.sel_lon);
  if (q.z <= 0) return "";
  const r = Math.max(W / 110, geo.r * ((f.diameter_km || 20) / 2) / MOON_KM);
  const fs = W / 60;
  return `<g class="find"><circle cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r)}"/>
    <path d="M${f1(q.x - r * 1.6)},${f1(q.y)}H${f1(q.x - r * 1.15)}M${f1(q.x + r * 1.15)},${f1(q.y)}H${f1(q.x + r * 1.6)}M${f1(q.x)},${f1(q.y - r * 1.6)}V${f1(q.y - r * 1.15)}M${f1(q.x)},${f1(q.y + r * 1.15)}V${f1(q.y + r * 1.6)}"/>
    <text x="${f1(q.x + r * 1.25)}" y="${f1(q.y - r * 1.25)}" font-size="${f1(fs)}">${f.name.replace(/[<&>]/g, "")}</text></g>`;
}

// ---- viewer -----------------------------------------------------------------------------------------------
// fig: a .jfig with data-w, data-h, data-full. tools: HTML for the toolbar (the overlay checkboxes).
// geo: the image's selenographic reference (or null); sunFor(lat, lon, px, py): the sub-solar point {lat, lon, how}
// that applies there (or null).
export function openViewer(fig, { title = "", tools = "", onOpen, geo = null, sunFor = () => null } = {}) {
  const W = +fig.dataset.w, H = +fig.dataset.h, full = fig.dataset.full;
  const v = document.createElement("div");
  v.className = "viewer " + [...fig.classList].filter(c => c.startsWith("show-") || c === "always-marks").join(" ");
  v.setAttribute("role", "dialog"); v.setAttribute("aria-modal", "true"); v.setAttribute("aria-label", title || "Image viewer");
  v.innerHTML = `<div class="vbar"><strong class="vtitle"></strong><span class="vtools">${tools}</span>
      <span class="vmodes"><button type="button" class="vmeasure" data-mode="measure" aria-pressed="false" title="Drag a line to measure; its ends snap to guide-line crossings">📏 Measure</button>
      <button type="button" class="vmeasure" data-mode="guide" aria-pressed="false" title="Drag guide lines along edges (shadow sides); where two cross, measuring snaps to the crossing">⟋ Guide lines</button>
      <button type="button" class="vclear" hidden>Clear guides</button></span>
      <span class="vzoom muted"></span>${full ? `<a href="${full}" target="_blank" rel="noopener">Open the file</a>` : ""}
      <button type="button" class="vclose" aria-label="Close">✕</button></div>
    <div class="vstage"><div class="vcontent"></div><div class="vread" hidden></div></div>
    <div class="vhint">Scroll or pinch to zoom · drag to move · double-click to zoom in or out · Esc to close</div>`;
  v.querySelector(".vtitle").textContent = title;
  const content = v.querySelector(".vcontent");
  const jimg = fig.querySelector(".jimg").cloneNode(true);
  const link = jimg.querySelector("a.zoomable"), img = link.querySelector("img");
  link.replaceWith(img);
  ["srcset", "sizes", "loading"].forEach(k => img.removeAttribute(k));
  if (full && !img.currentSrc?.endsWith(full)) { const pre = new Image(); pre.onload = () => { img.src = full; }; pre.src = full; }
  content.append(jimg);
  const msvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  msvg.setAttribute("class", "vmline"); msvg.setAttribute("viewBox", `0 0 ${W} ${H}`); msvg.setAttribute("preserveAspectRatio", "none");
  jimg.append(msvg);
  document.body.append(v); document.body.classList.add("viewing");
  const stage = v.querySelector(".vstage"), zl = v.querySelector(".vzoom");

  let z = 1, tx = 0, ty = 0, base = 1, moved = 0;
  const maxZ = () => Math.max(4, 3 / base);                    // well past one image pixel per screen pixel
  const fit = () => { base = Math.min(stage.clientWidth / W, stage.clientHeight / H);
    content.style.width = `${W * base}px`; content.style.height = `${H * base}px`; };
  const clamp = () => {
    const sw = stage.clientWidth, sh = stage.clientHeight, cw = W * base * z, ch = H * base * z;
    tx = cw <= sw ? (sw - cw) / 2 : Math.min(0, Math.max(sw - cw, tx));
    ty = ch <= sh ? (sh - ch) / 2 : Math.min(0, Math.max(sh - ch, ty));
  };
  const apply = () => {
    clamp();
    content.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
    content.style.setProperty("--z", z);
    zl.textContent = `${Math.round(z * base * devicePixelRatio * 100)}% of full size`;
  };
  const zoomAt = (nz, px, py) => {
    nz = Math.min(maxZ(), Math.max(1, nz));
    tx = px - (px - tx) * nz / z; ty = py - (py - ty) * nz / z; z = nz; apply();
  };
  const local = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  stage.addEventListener("wheel", e => {
    e.preventDefault();
    const [x, y] = local(e);
    zoomAt(z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), x, y);   // ctrlKey: a trackpad pinch
  }, { passive: false });
  // ---- measuring, with graphical alignment aids: guide lines drawn along edges (a shadow's two sides,
  // say), extended across the image; measuring snaps to where two of them cross ----
  let mode = null, line = null, guides = [], drawing = null, drawingGuide = null;
  const read = v.querySelector(".vread"), clearBtn = v.querySelector(".vclear");
  const toImage = e => { const r = stage.getBoundingClientRect();
    return [(e.clientX - r.left - tx) / (base * z), (e.clientY - r.top - ty) / (base * z)]; };
  v.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => {
    mode = mode === b.dataset.mode ? null : b.dataset.mode;
    v.querySelectorAll("[data-mode]").forEach(x => x.setAttribute("aria-pressed", x.dataset.mode === mode));
    stage.classList.toggle("measuring", Boolean(mode));
    drawLine();
  }));
  clearBtn.addEventListener("click", () => { guides = []; drawLine(); });
  const crossings = () => {
    const out = [];
    for (let i = 0; i < guides.length; i++) for (let j = i + 1; j < guides.length; j++) {
      const [[x1, y1], [x2, y2]] = guides[i], [[x3, y3], [x4, y4]] = guides[j];
      const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
      if (Math.abs(d) < 1e-9) continue;
      const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d;
      const p = [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
      if (p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H) out.push(p);
    }
    return out;
  };
  const snap = p => {                                    // to a crossing within ~14 screen pixels
    const tol = 14 / (base * z);
    let best = null, bd = tol;
    for (const c of crossings()) { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < bd) { bd = d; best = c; } }
    return best ? [...best] : p;
  };
  const extend = ([[x1, y1], [x2, y2]]) => {             // a guide's line across the whole image
    const L = Math.hypot(x2 - x1, y2 - y1) || 1, k = (W + H) * 2 / L;
    return [x1 - (x2 - x1) * k, y1 - (y2 - y1) * k, x2 + (x2 - x1) * k, y2 + (y2 - y1) * k].map(n => n.toFixed(1));
  };
  function drawLine() {
    clearBtn.hidden = !guides.length;
    let h = guides.map(g => { const [a, b, c, d] = extend(g); return `<line class="guide" x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`; }).join("")
      + crossings().map(([x, y]) => `<circle class="cross" cx="${x}" cy="${y}" r="1"/>`).join("");
    if (line) {
      const [[x1, y1], [x2, y2]] = line;
      h += `<line class="meas" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><circle class="end" cx="${x1}" cy="${y1}" r="1"/><circle class="end" cx="${x2}" cy="${y2}" r="1"/>`;
      read.hidden = false; read.innerHTML = readout(x1, y1, x2, y2);
    } else read.hidden = true;
    msvg.innerHTML = h;
  }
  const dms = (v, p, n) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? p : n}`;
  const clock = h => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`;
  // The readout: tabs for the plain measurement, a shadow's height, and the time from the terminator.
  let tab = (() => { try { return localStorage.getItem("lo-mtab") || "basic"; } catch { return "basic"; } })();
  read.addEventListener("click", e => {
    const t = e.target.closest("[data-mtab]"); if (!t) return;
    tab = t.dataset.mtab; try { localStorage.setItem("lo-mtab", tab); } catch {}
    drawLine();
  });
  const r10 = v => v < 10000 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100;
  function readout(x1, y1, x2, y2) {
    const px = Math.hypot(x2 - x1, y2 - y1);
    const a = geo && unproject(geo, x1, y1), b = geo && unproject(geo, x2, y2);
    if (!a || !b) return `<strong>${px.toFixed(0)} px</strong> in the image`
      + (geo ? " (an end is off the Moon)" : "<br><span class='muted'>This image has no coordinate reference, so no distances in km.</span>");
    const km = surfaceKm(a, b);
    const sunA = sunFor(a.lat, a.lon, x1, y1), sunB = sunFor(b.lat, b.lon, x2, y2) || sunA;
    const s = sunA && sunAt(a, sunA), e = sunB && sunAt(b, sunB);
    const dist = `<strong>${km < 10 ? km.toFixed(2) : km.toFixed(1)} km</strong> along the surface · ${px.toFixed(0)} px`;
    const tabs = {
      basic: () => [dist, `From ${dms(a.lat, "N", "S")} ${dms(a.lon, "E", "W")} to ${dms(b.lat, "N", "S")} ${dms(b.lon, "E", "W")}`,
        s ? `Sun at the start: <strong>${s.alt.toFixed(2)}°</strong> up, local lunar time ${clock(s.hours)}`
          + ` · at the end: ${e.alt.toFixed(2)}°, ${clock(e.hours)}` : `<span class="muted">No Sun position for this image.</span>`],
      shadow: () => {
        if (!s) return [dist, `<span class="muted">No Sun position for this image, so no heights.</span>`];
        // Whichever end has the lower Sun is the shadow's tip (shadows point away from the Sun). The grazing ray
        // reaches the tip at the tip's Sun altitude, and the peak's own ground lies L²/2R below the tip's horizon.
        const tip = Math.min(s.alt, e.alt);
        if (tip <= 0) {
          // A summit lit beyond the terminator: its base is in night, so it must rise at least far enough to see
          // the Sun's upper edge over the horizon: h ≥ R(1/cos(d − 0.27°) − 1), d = the Sun's depression there.
          const kmPx = MOON_KM / geo.r;
          const bound = d => d <= 0 ? 0 : MOON_KM * 1000 * (1 / Math.cos(d * RAD) - 1);
          const one = (pt, sAlt, which) => {
            const d = -sAlt, lim = bound(d - 0.267), ctr = bound(d), step = bound(d - 0.267 + kmPx / MOON_KM / RAD) - lim;
            return `Lit summit at ${which}, ${d.toFixed(2)}° into the night: higher than <strong>${r10(lim)} m</strong>`
              + ` <span class="muted">(${r10(ctr)} m if the whole Sun is up there; ±${r10(Math.abs(step))} m for each pixel of position)</span>`;
          };
          const rows = [];
          if (s.alt <= 0) rows.push(one(a, s.alt, "the start"));
          if (e.alt <= 0 && px > 1) rows.push(one(b, e.alt, "the end"));
          rows.push(`<span class="muted">Click (or drag to) the bright point of a peak standing out of the shadow; it must be at least this high`
            + ` to catch the Sun's upper edge, so this is a lower bound: the peak may well be taller.</span>`);
          return rows;
        }
        const L = km * 1000, h = L * Math.tan(tip * RAD) + L * L / (2 * MOON_KM * 1000);
        const perPx = (km / Math.max(px, 1)) * 1000 * Math.tan(tip * RAD);
        return [`Height ≈ <strong>${r10(h)} m</strong> <span class="muted">±${r10(perPx)} m for each pixel of length</span>`,
          `Shadow ${dist}; Sun ${tip.toFixed(2)}° up at its tip`,
          `<span class="muted">Drag between the summit (where the sunlit slope meets the shadow, not the middle of the bright patch)`
          + ` and the shadow's tip, either way round. For a soft tip, draw ⟋ Guide lines along the shadow's two edges:`
          + ` the measuring line snaps to where they cross. h = L·tan(Sun at the tip) + L²/2R for the Moon's curve.</span>`];
      },
      terminator: () => {
        const dlon = Math.abs(((b.lon - a.lon + 540) % 360) - 180), hrs = dlon * 29.53 * 24 / 360;
        return [`${dlon.toFixed(2)}° of longitude to the terminator: sunrise or sunset is about `
          + `<strong>${hrs < 48 ? hrs.toFixed(1) + " hours" : (hrs / 24).toFixed(1) + " days"}</strong> away (${(dlon / 15).toFixed(2)} lunar hours)`,
          `Local lunar time ${clock(6 + dlon / 15)} if the terminator is the sunrise one, ${clock(18 - dlon / 15)} if it's the sunset one`,
          s ? `<span class="muted">Check, from the ephemeris: ${clock(s.hours)} at the start</span>` : "",
          `<span class="muted">Drag from the point to the terminator along its parallel (east-west).</span>`].filter(Boolean);
      },
    };
    if (!tabs[tab]) tab = "basic";
    const names = {basic: "Basic", shadow: "Shadow height", terminator: "Terminator time"};
    return `<div class="mtabs" role="tablist">${Object.keys(names).map(k =>
        `<button type="button" role="tab" data-mtab="${k}" aria-selected="${k === tab}">${names[k]}</button>`).join("")}</div>`
      + tabs[tab]().join("<br>") + (sunA ? `<br><span class="muted">Sun from ${sunA.how}</span>` : "");
  }

  const pts = new Map(); let last = null;
  const gesture = () => { const [a, b] = [...pts.values()];
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { x: a.x, y: a.y, d: 0 }; };
  stage.addEventListener("pointerdown", e => {
    if (e.target.closest(".vread")) return;                            // the readout's tabs are ordinary buttons
    stage.setPointerCapture(e.pointerId);
    if (mode && pts.size === 0) {        // one finger/mouse draws; two still pinch
      drawing = e.pointerId; moved = 0;
      if (mode === "guide") { const p = toImage(e); drawingGuide = [p, p]; guides.push(drawingGuide); }
      else { const p = snap(toImage(e)); line = [p, p]; }
      drawLine(); return;
    }
    if (drawing != null) {                                             // a second finger: switch to pinch
      if (drawingGuide) { guides = guides.filter(g => g !== drawingGuide); drawingGuide = null; }
      drawing = null;
    }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = gesture(); if (pts.size === 1) moved = 0; stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", e => {
    if (e.pointerId === drawing) {
      if (drawingGuide) drawingGuide[1] = toImage(e); else line[1] = snap(toImage(e));
      moved += 1; drawLine(); return;
    }
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture();
    moved += Math.abs(g.x - last.x) + Math.abs(g.y - last.y);
    tx += g.x - last.x; ty += g.y - last.y;
    if (g.d && last.d) { const r = stage.getBoundingClientRect(); zoomAt(z * g.d / last.d, g.x - r.left, g.y - r.top); }
    else apply();
    last = g;
  });
  const up = e => { if (e.pointerId === drawing) {
      if (drawingGuide) {                                              // a click, not a drag: no guide
        const [[x1, y1], [x2, y2]] = drawingGuide;
        if (Math.hypot(x2 - x1, y2 - y1) * base * z < 8) guides = guides.filter(g => g !== drawingGuide);
        drawingGuide = null; drawLine();
      }
      drawing = null; moved = 10; return; } pts.delete(e.pointerId); last = pts.size ? gesture() : null; if (!pts.size) stage.classList.remove("dragging"); };
  stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
  stage.addEventListener("dblclick", e => { const [x, y] = local(e); zoomAt(z < 1.5 ? Math.min(maxZ(), Math.max(2.5, 1 / base)) : 1, x, y); });
  // A drag shouldn't follow a link it started on; a real click on a link (a composite's night) closes the
  // viewer, then follows the link.
  stage.addEventListener("click", e => {
    if (e.target.closest(".vread")) return;
    if (moved > 6) { e.preventDefault(); e.stopPropagation(); return; }
    const a = e.target.closest("a");
    if (a) { e.preventDefault(); const href = a.getAttribute("href"); close(() => { location.hash = href; }); }
  }, true);

  // The viewer is a history entry of its own, so the browser's Back button closes it (and nothing else).
  history.pushState({ viewer: true }, "", location.href);
  let after = null, open = true;
  const pop = () => { if (open) teardown(); const f = after; after = null; f?.(); };
  window.addEventListener("popstate", pop);
  const key = e => { if (e.key === "Escape") close(); };
  const resize = () => { const k = base; fit(); tx *= base / k; ty *= base / k; apply(); };
  function teardown() {
    open = false;
    v.remove(); document.body.classList.remove("viewing");
    document.removeEventListener("keydown", key); window.removeEventListener("resize", resize);
  }
  // Close from the page (✕, Esc, a link): step back over the viewer's history entry; popstate tears down.
  function close(then) {
    if (!open) { then?.(); return; }
    after = then || null;
    if (history.state?.viewer) history.back();
    else { teardown(); window.removeEventListener("popstate", pop); after?.(); after = null; }
  }
  v.close = close;
  v.querySelector(".vclose").addEventListener("click", () => close());
  document.addEventListener("keydown", key); window.addEventListener("resize", resize);
  fit(); apply();
  v.querySelector(".vclose").focus();
  onOpen?.(v);
  return v;
}
