// Image viewer (zoom and pan on the full-resolution file, with the same overlays) and the selenographic
// coordinate overlay. Plain ES module, no dependencies.

const RAD = Math.PI / 180;
const MOON_KM = 1737.4;

// ---- selenographic geometry ---------------------------------------------------------------------------
// geo: {cx, cy, r} of the disc in the original image's pixels; north_deg: lunar north's angle from
// image-up, counterclockwise; sub_earth_lat/lon: the libration (the point at the disc centre);
// mirrored: east and west swapped (a star diagonal). distance_radii: how far away we were, in Moon radii (about
// 220): nearer places look a little larger, so those halfway to the limb sit up to 0.23% of the radius further
// out than in a view from infinity (3.6 px in the mosaics). Without it (composites), the view is orthographic.
// Returns image pixels and z (> 0: in view).
export function project(geo, lat, lon) {
  const p = lat * RAD, l = lon * RAD, p0 = geo.sub_earth_lat * RAD, l0 = geo.sub_earth_lon * RAD;
  const x0 = Math.cos(p) * Math.sin(l - l0), z1 = Math.cos(p) * Math.cos(l - l0);
  const y = Math.sin(p) * Math.cos(p0) - z1 * Math.sin(p0);
  const z = Math.sin(p) * Math.sin(p0) + z1 * Math.cos(p0);
  const x = geo.mirrored ? -x0 : x0, a = geo.north_deg * RAD, D = geo.distance_radii;
  const k = D ? geo.r * Math.sqrt(D * D - 1) / (D - z) : geo.r;
  const xr = x * Math.cos(a) - y * Math.sin(a), yr = x * Math.sin(a) + y * Math.cos(a);
  return { x: geo.cx + k * xr, y: geo.cy - k * yr, z: D ? z - 1 / D : z };
}

// Image pixels -> selenographic latitude/longitude (degrees), or null off the disc. The inverse of project().
export function unproject(geo, px, py) {
  const xr = (px - geo.cx) / geo.r, yr = (geo.cy - py) / geo.r, a = geo.north_deg * RAD;
  let x = xr * Math.cos(a) + yr * Math.sin(a);
  let y = -xr * Math.sin(a) + yr * Math.cos(a);
  if (geo.mirrored) x = -x;
  const q = 1 - x * x - y * y, D = geo.distance_radii;
  if (q < 0) return null;
  let z = Math.sqrt(q);
  if (D) {                                               // where the line of sight meets the sphere
    const t2 = (1 - q) / (D * D - 1);
    z = (t2 * D + Math.sqrt(Math.max(0, 1 + t2 - t2 * D * D))) / (1 + t2);
    const s = (D - z) / Math.sqrt(D * D - 1); x *= s; y *= s;
  }
  const p0 = geo.sub_earth_lat * RAD;
  const sinp = y * Math.cos(p0) + z * Math.sin(p0), z1 = -y * Math.sin(p0) + z * Math.cos(p0);
  return { lat: Math.asin(Math.max(-1, Math.min(1, sinp))) / RAD,
           lon: ((geo.sub_earth_lon + Math.atan2(x, z1) / RAD + 540) % 360) - 180 };
}

// Points on the sphere: the great-circle midpoint, the angle between two points (radians), and the point a
// given angle away on a bearing (degrees clockwise from north).
const vec = p => [Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD), Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD), Math.sin(p.lat * RAD)];
const unvec = ([x, y, z]) => { const n = Math.hypot(x, y, z) || 1; return { lat: Math.asin(z / n) / RAD, lon: Math.atan2(y, x) / RAD }; };
export const midpoint = (a, b) => { const u = vec(a), w = vec(b); return unvec([u[0] + w[0], u[1] + w[1], u[2] + w[2]]); };
export const angleBetween = (a, b) => surfaceKm(a, b) / MOON_KM;
export function bearing(a, b) {                          // initial great-circle bearing from a to b, degrees from north
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
  return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / RAD;
}
export function destination(p, bearingDeg, rho) {
  const p1 = p.lat * RAD, l1 = p.lon * RAD, br = bearingDeg * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(rho) + Math.cos(p1) * Math.sin(rho) * Math.cos(br));
  const l2 = l1 + Math.atan2(Math.sin(br) * Math.sin(rho) * Math.cos(p1), Math.cos(rho) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / RAD, lon: ((l2 / RAD + 540) % 360) - 180 };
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

// A feature from the catalogue: a circle of its true size on the Moon's surface (an ellipse toward the limb, as the
// circle tool draws; none if the catalogue has no size), with ticks to its north, east, south and west, and its
// name; "" if it's on the far side. Around a small feature the ticks and name stand off, so it's easy to spot.
export function findSVG(geo, W, f) {
  const c = { lat: f.sel_lat, lon: f.sel_lon }, q = project(geo, c.lat, c.lon);
  if (q.z <= 0) return "";
  const size = (f.diameter_km || 0) / 2 / MOON_KM, rho = Math.max(W / 110 / geo.r, size), fs = W / 60;
  const at = (b, d) => { const p = destination(c, b, d); return project(geo, p.lat, p.lon); };
  const circle = d => Array.from({ length: 121 }, (_, k) => at(k * 3, d)), around = circle(rho);
  const ticks = [0, 90, 180, 270].map(b => polylines([at(b, rho + Math.min(0.15 * rho, 0.01)), at(b, rho + Math.min(0.6 * rho, 0.04))])).join("");
  const seen = around.filter(p => p.z > 0), right = Math.max(...seen.map(p => p.x)), top = Math.min(...seen.map(p => p.y));
  return `<g class="find">${size ? `<path class="ring" d="${polylines(circle(size))}"/>` : ""}<path d="${ticks}"/>
    <text x="${f1(right)}" y="${f1(top)}" font-size="${f1(fs)}">${f.name.replace(/[<&>]/g, "")}</text></g>`;
}

// ---- shadow profile ---------------------------------------------------------------------------------------
// Brightness along a shadow's axis, from the sunlit summit out past the shadow's tip. at(x, y): the image's
// brightness at an image point (null outside); k: file pixels per image pixel; sum: a point near the summit;
// [ux, uy]: the way the shadow points; L: about how long it is. Everything along the axis is in image pixels
// from the returned sum. slide: how far the axis may shift sideways to run down the middle of the shadow.
export function readProfile(at, k, sum, [ux, uy], L, slide = Math.max(4, 0.25 * L)) {
  let bestJ = 0, bestV = Infinity;                       // sideways: where 15% to 90% of the length is darkest
  for (let jj = -slide; jj <= slide; jj += 0.5 / k) {
    let a = 0, n = 0;
    for (let t = 0.15 * L; t <= 0.9 * L; t += 1 / k) { const v = at(sum[0] + ux * t - uy * jj, sum[1] + uy * t + ux * jj); if (v != null) { a += v; n++; } }
    if (n && a / n + Math.abs(jj) * 1e-3 < bestV) { bestV = a / n + Math.abs(jj) * 1e-3; bestJ = jj; }
  }
  sum = [sum[0] - uy * bestJ, sum[1] + ux * bestJ];
  const t0 = -0.6 * L, t1 = 2 * L, out = [];
  for (let t = t0; t <= t1; t += 0.5 / k) {              // 3 pixels across: a peak's shadow tapers to a point, which a wider band would wash out
    let a = 0, n = 0;
    for (let j = -1; j <= 1; j++) { const v = at(sum[0] + ux * t - uy * j / k, sum[1] + uy * t + ux * j / k); if (v != null) { a += v; n++; } }
    if (n) out.push([t, a / n]);
  }
  const sm = out.map((q, i) => { let a = 0, n = 0; for (let j = i - 1; j <= i + 1; j++) if (out[j]) { a += out[j][1]; n++; } return [q[0], a / n]; });
  const res = { sm, vmin: Math.min(...sm.map(q => q[1])), vmax: Math.max(...sm.map(q => q[1])), ok: false, sum, ux, uy, L, t0, t1 };
  // The levels: the sunlit face (brightest near the summit), the shadow's floor (darkest inside) and the lit
  // ground (the median just beyond the tip).
  const face = sm.filter(q => q[0] >= -0.3 * L && q[0] <= 0.3 * L), inner = sm.filter(q => q[0] >= 0 && q[0] <= 1.2 * L);
  const beyond = sm.filter(q => q[0] >= 1.2 * L && q[0] <= 1.5 * L).map(q => q[1]).sort((a, b) => a - b);
  if (!face.length || !inner.length || beyond.length < 3) return res;
  const peak = Math.max(...face.map(q => q[1])), dark = inner.reduce((m, q) => q[1] < m[1] ? q : m);
  const floor = dark[1], span = beyond[Math.floor(beyond.length / 2)] - floor, start = sm.indexOf(dark);
  // The summit's edge: walking back from the darkest point, the first place halfway up to the lit face (so with
  // several bright bumps, the one right before the shadow). The tip: 20%, 50% and 80% of the way up to the lit ground.
  let summit = null;
  if (peak - floor > 8) for (let i = start; i >= 0 && sm[i][0] >= -0.3 * L; i--) if (sm[i][1] >= floor + 0.5 * (peak - floor)) { summit = sm[i + 1]?.[0] ?? sm[i][0]; break; }
  const cross = f => { for (let i = start; i < sm.length && sm[i][0] <= 1.5 * L; i++) if (sm[i][1] >= floor + f * span) return sm[i][0]; return null; };
  const half = cross(0.5);
  // A shadow only if there's real contrast and its tip lies beyond the summit.
  return { ...res, summit, dark: cross(0.2), half, fade: cross(0.8), ok: span > 8 && half != null && half > (summit ?? 0) };
}

// The shadow near a drawn line. The levels depend on the length read, so read again from the summit and tip just
// found until they settle: the marks then belong to the shadow, not to how the line was drawn.
export function findShadow(at, k, sum, dir, L) {
  let p = readProfile(at, k, sum, dir, L);
  for (let n = 0; n < 8 && p.ok && p.summit != null; n++) {
    const s = p.summit, len = p.half - s;
    if (Math.abs(s) < 0.5 / k && Math.abs(len - p.L) < 0.5 / k || len * k < 5) break;
    const q = readProfile(at, k, [p.sum[0] + p.ux * s, p.sum[1] + p.uy * s], dir, len, 1.5 / k);
    if (!q.ok || q.summit == null) break;
    p = q;
  }
  return p;
}

// The features whose name holds every word typed, or part of one, wherever it comes: names that start with the
// text first, then those with a word that does, then the rest, each by name. fold: how names are compared.
export function matchNames(features, text, fold) {
  const t = fold(text), words = t.split(" ");
  if (!t) return [];
  const rank = n => n.startsWith(t) ? 0 : words.every(w => (" " + n.replace(/[^\p{L}\p{N}]+/gu, " ")).includes(" " + w)) ? 1 : 2;
  return features.map(f => ({ f, n: fold(f.name) })).filter(({ n }) => words.every(w => n.includes(w)))
    .map(o => ({ ...o, k: rank(o.n) })).sort((a, b) => a.k - b.k || (a.n < b.n ? -1 : 1)).map(o => o.f);
}

// How a feature shows on a photo W by H pixels: in view (on this side, inside the frame), with any of it in
// sunlight, and near the terminator (some of it with the Sun 0° to 10° up, when relief stands out). sunFor: as below.
export function featureShown(geo, W, H, f, sunFor) {
  const q = project(geo, f.sel_lat, f.sel_lon), inView = q.z > 0 && q.x >= 0 && q.y >= 0 && q.x <= W && q.y <= H;
  const sun = inView && sunFor(f.sel_lat, f.sel_lon, q.x, q.y);
  if (!sun) return { inView, lit: false, terminator: false };
  const alt = sunAt({ lat: f.sel_lat, lon: f.sel_lon }, sun).alt, rho = (f.diameter_km || 0) / 2 / MOON_KM / RAD;
  return { inView, lit: alt + rho > 0, terminator: alt + rho > 0 && alt - rho <= 10, alt };
}

// ---- viewer -----------------------------------------------------------------------------------------------
// fig: a .jfig with data-w, data-h, data-full. tools: HTML for the toolbar (the overlay checkboxes).
// geo: the image's selenographic reference (or null); sunFor(lat, lon, px, py): the sub-solar point {lat, lon, how}
// that applies there (or null); features: catalogue features [{name, sel_lat, sel_lon, diameter_km}] for the
// circle tool's "nearest crater".
// findTool: HTML for a Find button; the returned element has showFind(feature, go) and findStatus(feature).
// onMarker(x, y, name, note), offered while canMark() is true (signed in to edit): saves a circle's centre as a feature marker (x, y as
// fractions of the image); resolves to the saved marker or null.
export function openViewer(fig, { title = "", tools = "", onOpen, geo = null, sunFor = () => null, features = [], onMarker = null, canMark = () => true, findTool = "", onClose } = {}) {
  const W = +fig.dataset.w, H = +fig.dataset.h, full = fig.dataset.full;
  const v = document.createElement("div");
  v.className = "viewer " + [...fig.classList].filter(c => c.startsWith("show-") || c === "always-marks").join(" ");
  v.setAttribute("role", "dialog"); v.setAttribute("aria-modal", "true"); v.setAttribute("aria-label", title || "Image viewer");
  v.innerHTML = `<div class="vbar"><strong class="vtitle"></strong>${findTool}<span class="vtools">${tools}</span>
      ${geo ? `<label title="Turn the image so lunar north is up"><input type="checkbox" class="vnorth"> North up</label>` : ""}
      <span class="vmodes"><button type="button" class="vmeasure" data-mode="measure" aria-pressed="false" title="Draw a line to measure, then adjust it; its ends snap to guide crossings and circle centres">📏 Measure</button>
      <button type="button" class="vmeasure" data-mode="guide" aria-pressed="false" title="Drag guide segments along edges (a shadow's sides); measuring snaps to where their lines cross">⟋ Guides</button>
      <button type="button" class="vmeasure" data-mode="circle" aria-pressed="false" title="Drag across a crater from rim to rim; scroll over it (or Shift+scroll) to resize">◯ Circle</button>
      <button type="button" class="vclear" hidden>Clear</button></span>
      <span class="vzoom muted"></span>${full ? `<a href="${full}" target="_blank" rel="noopener">Open the file</a>` : ""}
      ${geo ? `<span class="vpos" aria-live="off" title="Lunar latitude and longitude under the pointer"></span>` : ""}
      <button type="button" class="vclose" aria-label="Close">✕</button></div>
    <div class="vstage"><div class="vcontent"><div class="vrotor"></div></div><div class="vread" hidden></div></div>
    <div class="vhint">Scroll or pinch to zoom · drag to move · double-click to zoom · drag a handle to adjust, the middle of a line to move it · arrow keys nudge its chosen end · Delete removes the selected aid · Esc closes</div>`;
  v.querySelector(".vtitle").textContent = title;
  const content = v.querySelector(".vcontent"), rotor = v.querySelector(".vrotor");
  const jimg = fig.querySelector(".jimg").cloneNode(true);
  // A fresh <img> (not the page's): one chosen from a srcset reports a density-scaled natural size, which
  // would throw off reading its pixels for the brightness profile.
  const link = jimg.querySelector("a.zoomable"), old = link.querySelector("img"), img = document.createElement("img");
  img.src = old.currentSrc || old.src; img.alt = old.alt;
  link.replaceWith(img);
  if (full && !img.currentSrc?.endsWith(full)) { const pre = new Image(); pre.onload = () => { img.src = full; }; pre.src = full; }
  rotor.append(jimg);
  const msvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  msvg.setAttribute("class", "vmline"); msvg.setAttribute("viewBox", `0 0 ${W} ${H}`); msvg.setAttribute("preserveAspectRatio", "none");
  jimg.append(msvg);
  document.body.append(v); document.body.classList.add("viewing");
  const stage = v.querySelector(".vstage"), zl = v.querySelector(".vzoom");

  // ---- view: translate + zoom on .vcontent, rotation (north up) on .vrotor about the image centre ----
  let z = 1, tx = 0, ty = 0, base = 1, moved = 0, rot = 0;
  const bw = () => Math.abs(W * Math.cos(rot * RAD)) + Math.abs(H * Math.sin(rot * RAD));   // rotated bounding box
  const bh = () => Math.abs(W * Math.sin(rot * RAD)) + Math.abs(H * Math.cos(rot * RAD));
  const maxZ = () => Math.max(4, 3 / base);
  const fit = () => { base = Math.min(stage.clientWidth / bw(), stage.clientHeight / bh());
    content.style.width = `${W * base}px`; content.style.height = `${H * base}px`; };
  const clamp = () => {
    const sw = stage.clientWidth, sh = stage.clientHeight, k = z * base;
    const cx = tx + k * W / 2, cy = ty + k * H / 2, w = k * bw(), h = k * bh();
    const ncx = w <= sw ? sw / 2 : Math.min(w / 2, Math.max(sw - w / 2, cx));
    const ncy = h <= sh ? sh / 2 : Math.min(h / 2, Math.max(sh - h / 2, cy));
    tx = ncx - k * W / 2; ty = ncy - k * H / 2;
  };
  const apply = () => {
    clamp();
    content.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
    content.style.setProperty("--z", z);
    content.style.setProperty("--k", z * base);                       // screen px per image px, for the aids' strokes
    rotor.style.transform = `rotate(${rot}deg)`;
    content.style.setProperty("--rot", `${rot}deg`);
    zl.textContent = `${Math.round(z * base * devicePixelRatio * 100)}% of full size`;
  };
  const zoomAt = (nz, px, py) => {
    nz = Math.min(maxZ(), Math.max(1, nz));
    tx = px - (px - tx) * nz / z; ty = py - (py - ty) * nz / z; z = nz; apply();
  };
  const local = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const toImage = e => {                                 // screen -> image pixels, undoing zoom, pan and rotation
    const [sx, sy] = local(e), k = z * base, t = rot * RAD;
    const u = (sx - tx) / k - W / 2, w = (sy - ty) / k - H / 2;
    return [u * Math.cos(t) + w * Math.sin(t) + W / 2, -u * Math.sin(t) + w * Math.cos(t) + H / 2];
  };
  // Live coordinates under the pointer (shown while the lunar grid is on).
  const pos = v.querySelector(".vpos");
  if (pos) {
    // "10.9°S 6.1°W", the usual notation; a second decimal once zoomed in past full size, where 0.1° (3 km) is coarse.
    const f = (x, p, n) => `${Math.abs(x).toFixed(z * base * devicePixelRatio >= 1 ? 2 : 1)}°${x >= 0 ? p : n}`;
    stage.addEventListener("pointermove", e => {
      if (!v.classList.contains("show-grid")) return;
      const [px, py] = toImage(e), g = unproject(geo, px, py);
      pos.textContent = g ? `${f(g.lat, "N", "S")} ${f(g.lon, "E", "W")}` : "off the Moon";
    });
    stage.addEventListener("pointerleave", () => { pos.textContent = ""; });
  }
  const north = v.querySelector(".vnorth");
  if (north) {
    try { north.checked = localStorage.getItem("lo-northup") === "1"; } catch {}
    const setRot = () => { rot = north.checked ? geo.north_deg : 0; z = 1; fit(); apply(); };
    north.addEventListener("change", () => { try { localStorage.setItem("lo-northup", north.checked ? "1" : "0"); } catch {} setRot(); });
    if (north.checked) rot = geo.north_deg;
  }

  // A feature from the finder: its ring, and how it shows here. go: zoom to it, if it's in view.
  v.findStatus = f => geo && featureShown(geo, W, H, f, sunFor);
  v.showFind = (f, go) => {
    const svg = jimg.querySelector("svg.cfind"); if (!svg || !geo) return;
    const seen = f && v.findStatus(f).inView;
    svg.innerHTML = seen ? findSVG(geo, W, f) : "";
    if (!seen || !go) return;
    const q = project(geo, f.sel_lat, f.sel_lon), size = Math.max(W / 55, 2 * geo.r * (f.diameter_km || 20) / 2 / MOON_KM);
    z = Math.min(maxZ(), Math.max(1, 0.3 * Math.min(stage.clientWidth, stage.clientHeight) / (size * base)));
    const k = z * base, t = rot * RAD, u = q.x - W / 2, w = q.y - H / 2;
    tx = stage.clientWidth / 2 - k * (u * Math.cos(t) - w * Math.sin(t) + W / 2);
    ty = stage.clientHeight / 2 - k * (u * Math.sin(t) + w * Math.cos(t) + H / 2);
    apply();
  };

  // ---- aids: a measuring line, guide segments (graphical alignment aids) and circles, all in image pixels.
  // Handles at the ends adjust; the middle of a line moves it; a circle has a centre and a side handle. ----
  let mode = null, lines = [], line = null, guides = [], circles = [], sel = null, drag = null, endKey = "b";   // line: the chosen one of lines (the readout's); endKey: its end that the arrow keys nudge
  const read = v.querySelector(".vread"), clearBtn = v.querySelector(".vclear");
  v.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => {
    mode = mode === b.dataset.mode ? null : b.dataset.mode;
    v.querySelectorAll("[data-mode]").forEach(x => x.setAttribute("aria-pressed", x.dataset.mode === mode));
    if (mode === "measure" && line) sel = { kind: "line", obj: line };
    draw();
  }));
  // The measuring lines. Measure draws one; after that a press elsewhere moves the image, and ⌘-drag (Ctrl-drag
  // off the Mac) draws another. Each line keeps its own shadow profile.
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform), addKey = e => isMac ? e.metaKey : e.ctrlKey;
  const profs = new WeakMap();
  function chooseLine(l) { if (l !== line) { if (line && prof?.line === line) profs.set(line, prof); line = l || null; prof = profs.get(line) || null; } }
  function removeLine(l) { lines = lines.filter(x => x !== l); if (line === l) chooseLine(lines[lines.length - 1]); }
  const drawsNew = e => mode && (mode !== "measure" || !lines.length || addKey(e));
  const hintEl = v.querySelector(".vhint"), hint0 = hintEl.textContent;
  function showMode(adding = false) {
    stage.classList.toggle("measuring", Boolean(drawsNew({ metaKey: adding, ctrlKey: adding })));
    hintEl.textContent = mode !== "measure" ? hint0 : !lines.length ? "Measuring: drag from one point to another · scroll or pinch to zoom · Esc closes"
      : `Measuring: drag an end or the middle of the line to adjust it · drag elsewhere to move the image · ${isMac ? "⌘" : "Ctrl"}-drag draws another line · arrow keys nudge the chosen end · Delete removes the line · Esc closes`;
  }
  clearBtn.addEventListener("click", () => { lines = []; chooseLine(null); guides = []; circles = []; sel = null; draw(); });
  const tol = () => 12 / (base * z);
  const crossings = () => {
    const out = [];
    for (let i = 0; i < guides.length; i++) for (let j = i + 1; j < guides.length; j++) {
      const [x1, y1] = guides[i].a, [x2, y2] = guides[i].b, [x3, y3] = guides[j].a, [x4, y4] = guides[j].b;
      const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
      if (Math.abs(d) < 1e-9) continue;
      const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d;
      const p = [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
      if (p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H) out.push(p);
    }
    return out;
  };
  // Shadow mode option: keep the measuring line along the Sun's direction (a shadow's axis), pivoting on the
  // end that isn't being dragged.
  let sunAxisOn = (() => { try { return localStorage.getItem("lo-sunaxis") === "1"; } catch { return false; } })();
  function sunAxis(p) {
    const g = geo && unproject(geo, p[0], p[1]), sun = g && sunFor(g.lat, g.lon, p[0], p[1]);
    if (!sun) return null;
    const away = destination(g, bearing(g, sun) + 180, 0.002), q = project(geo, away.lat, away.lon), d = Math.hypot(q.x - p[0], q.y - p[1]);
    return d ? [(q.x - p[0]) / d, (q.y - p[1]) / d] : null;
  }
  const alongSun = (fixed, p) => { const u = sunAxis(fixed); if (!u) return p;
    const t = (p[0] - fixed[0]) * u[0] + (p[1] - fixed[1]) * u[1]; return [fixed[0] + u[0] * t, fixed[1] + u[1] * t]; };
  const snap = p => {                                    // to a guide crossing or a circle's centre
    let best = null, bd = 14 / (base * z);
    for (const c of [...crossings(), ...circles.map(c => c.c)]) {
      const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < bd) { bd = d; best = c; }
    }
    return best ? [...best] : p;
  };
  const segDist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  // A circle is a circle on the Moon (centre and angular radius) drawn as it projects: an ellipse toward the
  // limb, so it fits a crater or a whole mare. Without a coordinate reference it's a plain image circle.
  function shape(c) {
    if (c.s) {
      const q = project(geo, c.s.lat, c.s.lon); c.c = [q.x, q.y];
      const ring = []; for (let k = 0; k <= 120; k++) { const d = destination(c.s, k * 3, c.s.rho), r = project(geo, d.lat, d.lon); ring.push(r); }
      c.pts = ring.filter(r => r.z > 0).map(r => [r.x, r.y]);
      c.path = polylines(ring);
      const e = destination(c.s, 90, c.s.rho), r = project(geo, e.lat, e.lon); c.sideP = [r.x, r.y];
    } else {
      c.pts = []; for (let k = 0; k <= 120; k++) c.pts.push([c.c[0] + c.r * Math.cos(k * 3 * RAD), c.c[1] + c.r * Math.sin(k * 3 * RAD)]);
      c.path = "M" + c.pts.map(q => q.map(n => n.toFixed(1)).join(",")).join("L"); c.sideP = [c.c[0] + c.r, c.c[1]];
    }
    return c;
  }
  const side = c => c.sideP;
  const inPoly = (p, poly) => { let ins = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) ins = !ins; }
    return ins; };
  const rimDist = (p, c) => Math.min(...c.pts.map(q => Math.hypot(q[0] - p[0], q[1] - p[1])));
  // What a press grabs. With a tool on, only that tool's own aids can be grabbed (so Measure can start on a
  // guide crossing or circle centre instead of moving the guide); with no tool on, any aid can be.
  function hit(p) {                                      // handles first, then bodies
    const T = tol(), near = q => Math.hypot(q[0] - p[0], q[1] - p[1]) < T, may = k => !mode || mode === k;
    if (may("circle")) for (const c of circles) if (near(side(c))) return { kind: "circle", obj: c, part: "move" };   // the centre is a snap point, not a handle
    const own = [...lines].sort((l, m) => (m === line) - (l === line));     // the chosen line first
    if (may("measure")) for (const l of own) for (const k of ["b", "a"]) if (near(l[k])) return { kind: "line", obj: l, part: k };
    if (may("guide")) for (const g of guides) for (const k of ["a", "b"]) if (near(g[k])) return { kind: "guide", obj: g, part: k };
    if (may("measure")) for (const l of own) if (segDist(p, l.a, l.b) < T) return { kind: "line", obj: l, part: "body" };
    if (may("guide")) for (const g of guides) if (segDist(p, g.a, g.b) < T) return { kind: "guide", obj: g, part: "body" };
    if (may("circle")) for (const c of circles) if (rimDist(p, c) < T || inPoly(p, c.pts)) return { kind: "circle", obj: c, part: "select" };
    return null;
  }
  const extend = g => {
    const [x1, y1] = g.a, [x2, y2] = g.b, L = Math.hypot(x2 - x1, y2 - y1) || 1, k = (W + H) * 2 / L;
    return [x1 - (x2 - x1) * k, y1 - (y2 - y1) * k, x2 + (x2 - x1) * k, y2 + (y2 - y1) * k].map(n => n.toFixed(1));
  };
  const handle = (p, cls = "") => `<circle class="h ${cls}" cx="${p[0]}" cy="${p[1]}" r="1"/>`;
  function draw() {
    clearBtn.hidden = !(line || guides.length || circles.length);
    let h = "";
    for (const g of guides) {
      const [a, b, c, d] = extend(g), on = sel?.obj === g ? " sel" : "";
      h += `<line class="gext" x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`
        + `<line class="guide${on}" x1="${g.a[0]}" y1="${g.a[1]}" x2="${g.b[0]}" y2="${g.b[1]}"/>` + handle(g.a, "g") + handle(g.b, "g");
    }
    h += crossings().map(([x, y]) => `<circle class="cross" cx="${x}" cy="${y}" r="1"/>`).join("");
    for (const c of circles) {
      const on = sel?.obj === c ? " sel" : "";
      h += `<path class="circ${on}" d="${c.path}"/><circle class="ctr" cx="${c.c[0]}" cy="${c.c[1]}" r="1"/>` + handle(side(c), "c");
    }
    for (const l of lines) h += `<line class="meas${sel?.obj === l ? " sel" : l !== line ? " other" : ""}" x1="${l.a[0]}" y1="${l.a[1]}" x2="${l.b[0]}" y2="${l.b[1]}"/>`
      + ["a", "b"].map(k => handle(l[k], l !== line ? "other" : sel?.obj === l && k === endKey ? "act" : "")).join("");
    showMode();
    msvg.innerHTML = h;
    const showCircle = sel?.kind === "circle" ? sel.obj : (!line && circles.length ? circles[circles.length - 1] : null);
    if (showCircle) { read.hidden = false; read.innerHTML = circleReadout(showCircle); }
    else if (line) { read.hidden = false; read.innerHTML = readout(line.a[0], line.a[1], line.b[0], line.b[1]); }
    else read.hidden = true;
    if (line && !read.hidden && !chartDrag && (!drag || drag.isNew)) placeRead();
  }
  // Keep the readout off the line: move it to the other bottom corner if it covers an end there and wouldn't here.
  function placeRead() {
    const st = stage.getBoundingClientRect(), r = read.getBoundingClientRect(), mr = msvg.getScreenCTM();
    const on = [line.a, line.b].map(q => new DOMPoint(q[0], q[1]).matrixTransform(mr)), top = r.top - 16;
    const covers = right => { const x0 = right ? st.right - 12 - r.width : st.left + 12; return on.some(q => q.y > top && q.x > x0 - 16 && q.x < x0 + r.width + 16); };
    const right = read.classList.contains("right");
    if (covers(right) && !covers(!right)) read.classList.toggle("right");
  }
  const drawLine = draw;
  v.redraw = () => draw();                               // e.g. after signing in to edit                                 // the readout's tabs redraw through this
  const dmsC = (v, p, n) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? p : n}`;
  function circleReadout(c) {
    if (!c.s) return `Circle: <strong>${(2 * c.r).toFixed(0)} px</strong> across<br><span class="muted">`
      + (geo ? "Draw it with both ends on the Moon to get km." : "This image has no coordinate reference, so no km.") + `</span>`;
    const ctr = { lat: c.s.lat, lon: c.s.lon }, km = 2 * c.s.rho * MOON_KM;
    const pxAcross = Math.max(...c.pts.map(q => Math.hypot(q[0] - c.c[0], q[1] - c.c[1]))) * 2;
    const rows = [`Diameter <strong>${km < 10 ? km.toFixed(2) : km.toFixed(1)} km</strong> on the surface`
      + ` <span class="muted">(${pxAcross.toFixed(0)} px at its widest; ±${(km / Math.max(pxAcross, 1)).toFixed(2)} km per pixel)</span>`,
      `Centre ${dmsC(ctr.lat, "N", "S")} ${dmsC(ctr.lon, "E", "W")}`];
    // The best catalogue match: close relative to its size, and of a similar size (so a big crater isn't
    // matched to a small one on its rim).
    let best = null, bd = Infinity, bs = Infinity;
    for (const f of features) {
      if (f.sel_lat == null || !f.diameter_km) continue;
      const d = surfaceKm(ctr, { lat: f.sel_lat, lon: f.sel_lon }), sc = d / (0.5 * f.diameter_km + 1) + 0.7 * Math.abs(Math.log(km / f.diameter_km));
      if (sc < bs) { bs = sc; bd = d; best = f; }
    }
    const match = best && km && bd < Math.max(km, best.diameter_km) ? best : null;
    if (match) rows.push(`Nearest catalogued: <strong>${match.name.replace(/[<&>]/g, "")}</strong>, ${match.diameter_km.toFixed(1)} km (IAU), centre ${bd.toFixed(1)} km away`);
    if (onMarker && canMark()) {
      if (c.markName == null) c.markName = match ? match.name : "";
      rows.push(`<span class="vmark">Feature <input class="mname" data-feats="one" autocomplete="off" value="${c.markName.replace(/["<&>]/g, "")}">`
        + ` <button type="button" class="vbtn" data-mark>Save as a marker</button></span>`);
    }
    rows.push(`<span class="muted">A circle on the Moon's surface, drawn as it projects (an ellipse toward the limb). Drag rim to rim to make one;`
      + ` scroll over it (or Shift+scroll) to resize; drag its side handle to move it. Its centre is a snap point for 📏 Measure,`
      + ` so you can measure between two craters' or maria's centres.</span>`);
    return rows.join("<br>");
  }
  const dms = (v, p, n) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? p : n}`;
  const clock = h => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`;
  // The readout: tabs for the plain measurement, a shadow's height, and the time from the terminator.
  let tab = (() => { try { return localStorage.getItem("lo-mtab") || "basic"; } catch { return "basic"; } })();
  // The image's brightness (the full file once it has loaded) near a line from a to a point len along [ux, uy].
  function sampler(a, [ux, uy], len) {
    if (!img.complete || !img.naturalWidth) return null;
    const k = img.naturalWidth / W, rr = Math.max(8, 0.3 * len), e = [-1.2 * len, 3 * len].map(t => [a[0] + ux * t, a[1] + uy * t]);
    const x0 = Math.max(0, Math.floor((Math.min(e[0][0], e[1][0]) - rr) * k)), y0 = Math.max(0, Math.floor((Math.min(e[0][1], e[1][1]) - rr) * k));
    const x1 = Math.min(img.naturalWidth, Math.ceil((Math.max(e[0][0], e[1][0]) + rr) * k)), y1 = Math.min(img.naturalHeight, Math.ceil((Math.max(e[0][1], e[1][1]) + rr) * k));
    const cw = x1 - x0, ch = y1 - y0; if (cw < 2 || ch < 2) return null;
    const cv = document.createElement("canvas"); cv.width = cw; cv.height = ch;
    const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(img, x0, y0, cw, ch, 0, 0, cw, ch);
    let data; try { data = cx.getImageData(0, 0, cw, ch).data; } catch { return null; }
    const px = (x, y) => { const o = (y * cw + x) * 4; return (data[o] + data[o + 1] + data[o + 2]) / 3; };
    return { k, at: (x, y) => {                          // between pixel centres, linearly
      const fx = x * k - x0 - 0.5, fy = y * k - y0 - 0.5, xi = Math.floor(fx), yi = Math.floor(fy), u = fx - xi, w = fy - yi;
      if (xi < 0 || yi < 0 || xi + 1 >= cw || yi + 1 >= ch) return null;
      return (px(xi, yi) * (1 - u) + px(xi + 1, yi) * u) * (1 - w) + (px(xi, yi + 1) * (1 - u) + px(xi + 1, yi + 1) * u) * w; } };
  }
  // The shadow's profile stays put while the line's ends are dragged over it. It's read again for a new line,
  // when the whole line is moved, when an end is dropped off the chart or the summit end well off the axis, or
  // when the full file has loaded.
  let prof = null;
  const axisT = p => (p[0] - prof.sum[0]) * prof.ux + (p[1] - prof.sum[1]) * prof.uy;
  const axisP = t => [prof.sum[0] + prof.ux * t, prof.sum[1] + prof.uy * t];
  const offChart = (sumP, tipP) => [sumP, tipP].some(p => axisT(p) < prof.t0 || axisT(p) > prof.t1)
    || Math.abs((sumP[1] - prof.sum[1]) * prof.ux - (sumP[0] - prof.sum[0]) * prof.uy) > Math.max(4, 0.25 * prof.L);
  function profileFor(sumP, tipP, sumKey) {
    const moving = drag?.obj === line && (drag.isNew || drag.part === "body");
    if (prof?.ok && prof.line === line && prof.sumKey === sumKey && prof.nw === img.naturalWidth && !moving
        && (drag?.obj === line || !offChart(sumP, tipP))) return prof;
    const len = Math.hypot(tipP[0] - sumP[0], tipP[1] - sumP[1]), dir = sunAxis(sumP), sm = dir && len > 0 && sampler(sumP, dir, len);
    if (!sm || len * sm.k < 6) return null;
    const r = findShadow(sm.at, sm.k, sumP, dir, len);
    return r.sm.length < 3 ? null : { ...r, line, sumKey, nw: img.naturalWidth };
  }
  // Snap a line's end to the profile's marks (the summit's edge, or the tip's 20%, 50% and 80% points) within tolT px.
  const snapMark = (key, t, tolT) => {
    const marks = (key === prof.sumKey ? [prof.summit] : [prof.dark, prof.half, prof.fade]).filter(m => m != null);
    const m = marks.reduce((b, x) => b == null || Math.abs(x - t) < Math.abs(b - t) ? x : b, null);
    return m != null && Math.abs(m - t) <= tolT ? m : null;
  };
  const profLive = () => tab === "shadow" && prof?.ok && prof.line === line;
  // Dragging the line's ends on the chart.
  let chartDrag = null;
  const chartT = (e, svg) => { const r = svg.getBoundingClientRect(); return prof.t0 + (e.clientX - r.left) / r.width * (prof.t1 - prof.t0); };
  read.addEventListener("pointerdown", e => {
    const svg = e.target.closest(".mprof"); if (!svg || !line || !profLive()) return;
    const t = chartT(e, svg), tA = axisT(line.a), tB = axisT(line.b);
    chartDrag = { id: e.pointerId, key: Math.abs(t - tA) < Math.abs(t - tB) ? "a" : "b", moved: false, x: e.clientX };
    sel = { kind: "line", obj: line }; endKey = chartDrag.key;
    read.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation(); draw();   // draw() replaces the chart, so the stage could no longer tell the press was here
  });
  read.addEventListener("pointermove", e => {
    if (chartDrag?.id !== e.pointerId) return;
    const svg = read.querySelector(".mprof"); if (!svg || !line || !profLive()) return;
    if (!chartDrag.moved && Math.abs(e.clientX - chartDrag.x) < 3) return;
    chartDrag.moved = true;
    const t = Math.min(prof.t1, Math.max(prof.t0, chartT(e, svg))), perPx = (prof.t1 - prof.t0) / svg.getBoundingClientRect().width;
    const other = chartDrag.key === "a" ? "b" : "a";
    line[other] = axisP(Math.min(prof.t1, Math.max(prof.t0, axisT(line[other]))));       // both ends onto the shadow's axis
    line[chartDrag.key] = axisP(e.altKey ? t : snapMark(chartDrag.key, t, 5 * perPx) ?? t);
    draw();
  });
  const chartUp = e => { if (chartDrag?.id === e.pointerId) { chartDrag = null; draw(); } };
  read.addEventListener("pointerup", chartUp); read.addEventListener("pointercancel", chartUp);
  let helpOpen = false;
  read.addEventListener("toggle", e => { if (e.target.matches("details.mhelp")) helpOpen = e.target.open; }, true);
  read.addEventListener("change", e => {
    if (!e.target.matches("[data-sunaxis]")) return;
    sunAxisOn = e.target.checked; try { localStorage.setItem("lo-sunaxis", sunAxisOn ? "1" : "0"); } catch {}
    if (sunAxisOn && line) { const [sP, tP] = (() => { const ga = unproject(geo, ...line.a), gb = unproject(geo, ...line.b);
        const sa = ga && sunFor(ga.lat, ga.lon, ...line.a), sb = gb && sunFor(gb.lat, gb.lon, ...line.b);
        return sa && sb && sunAt(ga, sa).alt < sunAt(gb, sb).alt ? ["b", "a"] : ["a", "b"]; })();
      line[tP] = alongSun(line[sP], line[tP]); }                     // line it up now, pivoting on the summit end
    drawLine();
  });
  read.addEventListener("input", e => { const c = sel?.kind === "circle" ? sel.obj : null; if (c && e.target.matches(".mname")) c.markName = e.target.value; });
  read.addEventListener("click", async e => {
    const mk = e.target.closest("[data-mark]");
    const mc = sel?.kind === "circle" ? sel.obj : (!line && circles.length ? circles[circles.length - 1] : null);
    if (mk && onMarker && canMark() && mc) {
      const name = (read.querySelector(".mname")?.value || "").trim();
      if (!name) { read.querySelector(".mname")?.focus(); return; }
      const ctr = mc.s ? ` at ${dmsC(mc.s.lat, "N", "S")} ${dmsC(mc.s.lon, "E", "W")}` : "";
      const note = mc.s ? `circle ${(2 * mc.s.rho * MOON_KM).toFixed(1)} km across${ctr}` : "";
      mk.disabled = true;
      const m = await onMarker(mc.c[0] / W, mc.c[1] / H, name, note);
      mk.disabled = false;
      if (m) {                                           // show it here too
        const sp = document.createElement("span");
        sp.className = "jmark unconf"; sp.style.left = `${(m.x * 100).toFixed(3)}%`; sp.style.top = `${(m.y * 100).toFixed(3)}%`;
        sp.innerHTML = "<i></i><b></b>"; sp.querySelector("b").textContent = m.feature || m.label; jimg.append(sp);
        v.classList.add("show-marks");
        circles = circles.filter(x => x !== mc); sel = null; draw();
      }
      return;
    }
    const mv = e.target.closest("[data-tipto]");
    if (mv && profLive()) {                                // the line's ends to the summit's edge and the tip's halfway point
      line[prof.sumKey] = axisP(prof.summit ?? 0); line[prof.sumKey === "a" ? "b" : "a"] = axisP(prof.half);
      drawLine(); return;
    }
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
        // The Sun is a disc 0.53° across, so a shadow's tip is soft: the faint outer end is where the Sun's lower
        // edge grazes the summit (Sun 0.27° lower), the fully dark end where its upper edge does (0.27° higher).
        const hAt = (alt, Lm) => Lm * Math.tan(alt * RAD) + Lm * Lm / (2 * MOON_KM * 1000);
        const L = km * 1000, h = hAt(tip, L), perPx = (L / Math.max(px, 1)) * Math.tan(tip * RAD);
        const m = v => `${r10(v).toLocaleString("en-US")} m`;
        const sumKey = s.alt >= e.alt ? "a" : "b", [sumP, tipP] = sumKey === "a" ? [line.a, line.b] : [line.b, line.a];
        prof = profileFor(sumP, tipP, sumKey);
        const tile = (cap, val, sub, cls = "") => `<div class="mtile ${cls}"><span>${cap}</span><strong>${val}</strong><span class="muted">${sub}</span></div>`;
        const tiles = [tile("Height from your line", m(h), `±${m(perPx)} per pixel · ${km.toFixed(1)} km shadow`, "main")];
        let chart = "", note = "";
        if (prof) {                                       // always chart the brightness; mark the shadow only if one was found
          const Wd = 420, Hd = 90, lo = prof.vmin, rng = (prof.vmax - lo) || 1;
          const xs = t => ((Math.min(prof.t1, Math.max(prof.t0, t)) - prof.t0) / (prof.t1 - prof.t0) * Wd).toFixed(1), ys = v => (Hd - 4 - (v - lo) / rng * (Hd - 16)).toFixed(1);
          const mk = (t, cls, lab, ty = 10) => t == null || !prof.ok ? "" : `<line class="${cls}" x1="${xs(t)}" x2="${xs(t)}" y1="${ty + 2}" y2="${Hd - 2}"/><text x="${xs(t)}" y="${ty}" class="${cls}">${lab}</text>`;
          const end = (key, lab) => { const x = xs(axisT(line[key])), on = key === endKey ? " act" : "";
            return `<line class="tick${on}" x1="${x}" x2="${x}" y1="12" y2="${Hd}"/><text class="tick${on}" x="${x}" y="${Hd - 2}">${lab}</text>`; };
          chart = `<svg class="mprof${prof.ok ? " live" : ""}" viewBox="0 0 ${Wd} ${Hd}" preserveAspectRatio="none" aria-label="Brightness along the shadow">`
            + end(sumKey, "peak") + end(sumKey === "a" ? "b" : "a", "tip") + mk(prof.summit, "m-sum", "summit") + mk(prof.dark, "m-dark", "20%", 21) + mk(prof.half, "m-half", "½") + mk(prof.fade, "m-fade", "80%", 32)
            + `<polyline points="${prof.sm.map(q => `${xs(q[0])},${ys(q[1])}`).join(" ")}"/></svg>`;
          if (prof.ok) {
            const s0 = axisP(prof.summit ?? 0), g0 = unproject(geo, ...s0);
            const hTo = t => { const q = t != null && axisP(t), g = q && unproject(geo, ...q), sun = g && sunFor(g.lat, g.lon, ...q);
              return sun && g0 ? hAt(sunAt(g, sun).alt, surfaceKm(g0, g) * 1000) : null; };
            const mid = hTo(prof.half), range = [hTo(prof.dark), hTo(prof.fade)];
            if (mid != null) tiles.push(tile("From the brightness profile", m(mid), `${range.every(v => v != null) ? `${m(range[0])} to ${m(range[1])} · ` : ""}<button type="button" class="linkish" data-tipto="fit">fit the line</button>`));
            if (prof.summit == null) note = `<div class="muted">No sunlit face found near the peak end.</div>`;
          } else note = `<div class="muted">No single shadow found along the axis (a lit face, then dark, then lit ground); read the curve and place the ends by eye.</div>`;
        }
        return [`<div class="mtiles">${tiles.join("")}</div>${chart}${note}<div class="muted">Height of the peak above the ground where the shadow ends, not above the lowest floor.</div>`
          + `<label class="small"><input type="checkbox" data-sunaxis${sunAxisOn ? " checked" : ""}> Keep the line along the Sun's direction</label>`
          + `<details class="mhelp"${helpOpen ? " open" : ""}><summary>How to use it, and the details</summary>`
          + `<p>Draw from the peak past the shadow's tip. Drag either end, on the image or the chart; it snaps to the marks (hold Alt not to).`
          + ` Arrow keys nudge the chosen end by ¼ px (Shift: 1 px). The marks stay put until you move the whole line or draw a new one.</p>`
          + `<p>Marks: the summit's edge is halfway down from the lit face to the shadow; 20%, ½ and 80% are the way back up to the lit ground.</p>`
          + `<p>Sun ${tip.toFixed(2)}° up at the tip of your line. Its disc is 0.53° wide, so your line gives ${m(hAt(tip - 0.267, L))} if it ends where the shadow fades out,`
          + ` ${m(hAt(tip + 0.267, L))} if where it's fully dark. h = L·tan(Sun at the tip) + L²/2R.</p>`
          + `<p>Blur usually makes a narrow peak's shadow look shorter, so expect heights on the low side. Ground that rises toward the tip shortens it too.</p></details>`];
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

  // ---- pointers: one pointer edits an aid or draws a new one (when a tool is on) or pans; two pinch ----
  const pts = new Map(); let last = null;
  const gesture = () => { const [a, b] = [...pts.values()];
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { x: a.x, y: a.y, d: 0 }; };
  const copy = o => JSON.parse(JSON.stringify(o));
  stage.addEventListener("pointerdown", e => {
    if (e.target.closest(".vread")) return;                            // the readout's tabs are ordinary buttons
    stage.setPointerCapture(e.pointerId);
    if (pts.size === 0 && !drag) {
      const p = toImage(e), h = mode === "measure" && addKey(e) ? null : hit(p);
      if (h?.kind === "line") chooseLine(h.obj);
      if (h && !(mode && h.part === "select")) {                      // with a tool on, clicking inside a circle starts a new aid
        sel = { kind: h.kind, obj: h.obj }; moved = 0;
        if (h.kind === "line" && h.part !== "body") endKey = h.part;
        if (h.part !== "select") { drag = { id: e.pointerId, ...h, start: p, orig: copy(h.obj) }; draw(); return; }
        draw();
      } else if (drawsNew(e)) {
        if (h) sel = { kind: h.kind, obj: h.obj };
        moved = 0;
        if (mode === "measure") { const q = snap(p); const l = { a: q, b: [...q] }; lines.push(l); chooseLine(l); endKey = "b"; sel = { kind: "line", obj: line }; drag = { id: e.pointerId, kind: "line", obj: line, part: "b", isNew: true }; }
        if (mode === "guide") { const g = { a: p, b: [...p] }; guides.push(g); sel = { kind: "guide", obj: g }; drag = { id: e.pointerId, kind: "guide", obj: g, part: "b", isNew: true }; }
        if (mode === "circle") { const c = shape({ c: p, r: 0, s: null }); circles.push(c); sel = { kind: "circle", obj: c }; drag = { id: e.pointerId, kind: "circle", obj: c, part: "new", start: p, isNew: true }; }
        draw(); return;
      } else if (sel && !mode) { sel = null; draw(); }
    }
    if (drag) {                                                        // a second finger: drop the edit, pinch instead
      if (drag.isNew) { guides = guides.filter(g => g !== drag.obj); circles = circles.filter(c => c !== drag.obj); if (drag.kind === "line") removeLine(drag.obj); }
      else { Object.assign(drag.obj, drag.orig); if (drag.kind === "circle") shape(drag.obj); }
      drag = null; draw();
    }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = gesture(); if (pts.size === 1) moved = 0; stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", e => {
    if (drag && e.pointerId === drag.id) {
      const p = toImage(e), o = drag.obj; moved += 1;
      if (drag.part === "a" || drag.part === "b") {
        o[drag.part] = drag.kind === "line" ? snap(p) : p;
        if (drag.kind === "line" && sunAxisOn) o[drag.part] = alongSun(o[drag.part === "a" ? "b" : "a"], o[drag.part]);
        if (drag.kind === "line" && !drag.isNew && profLive() && !e.altKey) {                          // near a mark: onto it
          const t = axisT(o[drag.part]), m = snapMark(drag.part, t, 6 / (base * z)), q = m != null && axisP(m);
          if (q && Math.hypot(q[0] - o[drag.part][0], q[1] - o[drag.part][1]) < 12 / (base * z)) o[drag.part] = q;
        }
      }
      else if (drag.part === "body") { const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
        o.a = [drag.orig.a[0] + dx, drag.orig.a[1] + dy]; o.b = [drag.orig.b[0] + dx, drag.orig.b[1] + dy]; }
      else if (drag.part === "move") {
        const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1], np = [drag.orig.c[0] + dx, drag.orig.c[1] + dy];
        const g = o.s && unproject(geo, np[0], np[1]);
        if (o.s && g) { o.s = { ...o.s, lat: g.lat, lon: g.lon }; } else if (!o.s) o.c = np;
        shape(o);
      }
      else if (drag.part === "new") {
        const a = geo && unproject(geo, drag.start[0], drag.start[1]), b = geo && unproject(geo, p[0], p[1]);
        if (a && b) { const m = midpoint(a, b); o.s = { lat: m.lat, lon: m.lon, rho: angleBetween(a, b) / 2 }; }
        else { o.s = null; o.c = [(drag.start[0] + p[0]) / 2, (drag.start[1] + p[1]) / 2]; o.r = Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) / 2; }
        shape(o);
      }
      draw(); return;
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
  const up = e => {
    if (drag && e.pointerId === drag.id) {
      const o = drag.obj, small = 8 / (base * z);                      // a click, not a drag: no new aid
      if (drag.isNew && drag.kind === "guide" && Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) < small) { guides = guides.filter(g => g !== o); sel = null; }
      if (drag.isNew && drag.kind === "circle" && Math.max(0, ...o.pts.map(q => Math.hypot(q[0] - o.c[0], q[1] - o.c[1]))) * 2 < small) { circles = circles.filter(c => c !== o); sel = null; }
      drag = null; moved = 10; draw(); return;
    }
    pts.delete(e.pointerId); last = pts.size ? gesture() : null; if (!pts.size) stage.classList.remove("dragging");
  };
  stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
  stage.addEventListener("wheel", e => {
    e.preventDefault();
    const c = sel?.kind === "circle" ? sel.obj : null;
    if (c && !e.ctrlKey) {                                             // resize the selected circle: over it, or with Shift/Alt
      const p = toImage(e);
      if (e.shiftKey || e.altKey || inPoly(p, c.pts) || rimDist(p, c) < tol()) {
        const d = e.deltaY || e.deltaX;                                // Shift+wheel turns into deltaX on some systems
        const f = Math.exp(-d * 0.0006);                             // about 6% per wheel notch
        if (c.s) c.s.rho = Math.max(1e-5, Math.min(1.5, c.s.rho * f)); else c.r = Math.max(1 / (base * z), c.r * f);
        shape(c); draw(); return;
      }
    }
    const [x, y] = local(e);
    zoomAt(z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), x, y);   // ctrlKey: a trackpad pinch
  }, { passive: false });
  stage.addEventListener("dblclick", e => { if (hit(toImage(e))) return; const [x, y] = local(e); zoomAt(z < 1.5 ? Math.min(maxZ(), Math.max(2.5, 1 / base)) : 1, x, y); });
  // A drag shouldn't follow a link it started on; a real click on a link (a composite's night) closes the
  // viewer, then follows the link.
  stage.addEventListener("click", e => {
    if (e.target.closest(".vread")) return;
    if (moved > 6 || mode) { e.preventDefault(); e.stopPropagation(); return; }
    const a = e.target.closest("a");
    if (a) { e.preventDefault(); const href = a.getAttribute("href"); close(() => { location.hash = href; }); }
  }, true);

  // The viewer is a history entry of its own, so the browser's Back button closes it (and nothing else).
  history.pushState({ viewer: true }, "", location.href);
  let after = null, open = true;
  const pop = () => { if (open) teardown(); const f = after; after = null; f?.(); };
  window.addEventListener("popstate", pop);
  const key = e => {
    if (e.key === "Escape") { close(); return; }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (arrow && line && sel?.obj === line && !drag && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest("input:not([type=checkbox]), textarea")) {
      e.preventDefault();                                              // nudge the chosen end, as seen on the screen
      const t = rot * RAD, d = [arrow[0] * Math.cos(t) + arrow[1] * Math.sin(t), -arrow[0] * Math.sin(t) + arrow[1] * Math.cos(t)], n = e.shiftKey ? 1 : 0.25;
      const p = line[endKey], u = tab === "shadow" && sunAxisOn && sunAxis(line[endKey === "a" ? "b" : "a"]);
      const along = u && d[0] * u[0] + d[1] * u[1];
      if (u && Math.abs(along) < 0.3) return;                          // across the shadow: the line stays on its axis
      line[endKey] = u ? [p[0] + u[0] * n * Math.sign(along), p[1] + u[1] * n * Math.sign(along)] : [p[0] + d[0] * n, p[1] + d[1] * n];
      draw(); return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && sel && !e.target.closest("input, textarea")) {
      e.preventDefault();
      if (sel.kind === "line") removeLine(sel.obj);
      guides = guides.filter(g => g !== sel.obj); circles = circles.filter(c => c !== sel.obj);
      sel = mode === "measure" && line ? { kind: "line", obj: line } : null; draw();
    }
    if (mode === "measure" && (e.key === "Meta" || e.key === "Control")) showMode(addKey(e));
  };
  const keyUp = e => { if (e.key === "Meta" || e.key === "Control") showMode(); };
  const keyUpAll = () => showMode();
  const resize = () => { const k = base; fit(); tx *= base / k; ty *= base / k; apply(); };
  function teardown() {
    open = false;
    v.remove(); document.body.classList.remove("viewing"); onClose?.();
    document.removeEventListener("keydown", key); document.removeEventListener("keyup", keyUp); window.removeEventListener("blur", keyUpAll); window.removeEventListener("resize", resize);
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
  document.addEventListener("keydown", key); document.addEventListener("keyup", keyUp); window.addEventListener("blur", keyUpAll); window.addEventListener("resize", resize);
  fit(); apply();
  v.querySelector(".vclose").focus();
  onOpen?.(v);
  return v;
}
