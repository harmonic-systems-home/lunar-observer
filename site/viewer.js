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
export function openViewer(fig, { title = "", tools = "", onOpen } = {}) {
  const W = +fig.dataset.w, H = +fig.dataset.h, full = fig.dataset.full;
  const v = document.createElement("div");
  v.className = "viewer " + [...fig.classList].filter(c => c.startsWith("show-") || c === "always-marks").join(" ");
  v.setAttribute("role", "dialog"); v.setAttribute("aria-modal", "true"); v.setAttribute("aria-label", title || "Image viewer");
  v.innerHTML = `<div class="vbar"><strong class="vtitle"></strong><span class="vtools">${tools}</span>
      <span class="vzoom muted"></span>${full ? `<a href="${full}" target="_blank" rel="noopener">Open the file</a>` : ""}
      <button type="button" class="vclose" aria-label="Close">✕</button></div>
    <div class="vstage"><div class="vcontent"></div></div>
    <div class="vhint">Scroll or pinch to zoom · drag to move · double-click to zoom in or out · Esc to close</div>`;
  v.querySelector(".vtitle").textContent = title;
  const content = v.querySelector(".vcontent");
  const jimg = fig.querySelector(".jimg").cloneNode(true);
  const link = jimg.querySelector("a.zoomable"), img = link.querySelector("img");
  link.replaceWith(img);
  ["srcset", "sizes", "loading"].forEach(k => img.removeAttribute(k));
  if (full && !img.currentSrc?.endsWith(full)) { const pre = new Image(); pre.onload = () => { img.src = full; }; pre.src = full; }
  content.append(jimg);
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
  const pts = new Map(); let last = null;
  const gesture = () => { const [a, b] = [...pts.values()];
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { x: a.x, y: a.y, d: 0 }; };
  stage.addEventListener("pointerdown", e => {
    stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = gesture(); if (pts.size === 1) moved = 0; stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture();
    moved += Math.abs(g.x - last.x) + Math.abs(g.y - last.y);
    tx += g.x - last.x; ty += g.y - last.y;
    if (g.d && last.d) { const r = stage.getBoundingClientRect(); zoomAt(z * g.d / last.d, g.x - r.left, g.y - r.top); }
    else apply();
    last = g;
  });
  const up = e => { pts.delete(e.pointerId); last = pts.size ? gesture() : null; if (!pts.size) stage.classList.remove("dragging"); };
  stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
  stage.addEventListener("dblclick", e => { const [x, y] = local(e); zoomAt(z < 1.5 ? Math.min(maxZ(), Math.max(2.5, 1 / base)) : 1, x, y); });
  // A drag shouldn't follow a link it started on; a real click on a link (a composite's night) closes the
  // viewer, then follows the link.
  stage.addEventListener("click", e => {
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
