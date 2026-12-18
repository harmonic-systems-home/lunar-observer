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
// that applies there (or null); features: catalogue features [{name, sel_lat, sel_lon, diameter_km}] for the
// circle tool's "nearest crater".
// onMarker(x, y, name, note): when signed in to edit, saves a circle's centre as a feature marker (x, y as
// fractions of the image); resolves to the saved marker or null.
// layers: {photo: url, render: url, elevation: url} for the Photo / Render / Elevation picker (layer: the one
// showing; legend: HTML shown with Elevation); onLayer(k) tells the page which one was picked.
export function openViewer(fig, { title = "", tools = "", onOpen, geo = null, sunFor = () => null, features = [], onMarker = null,
                                  layers = null, layer = "photo", legend = "", onLayer = null } = {}) {
  const W = +fig.dataset.w, H = +fig.dataset.h, full = fig.dataset.full;
  const v = document.createElement("div");
  v.className = "viewer " + [...fig.classList].filter(c => c.startsWith("show-") || c === "always-marks").join(" ");
  v.setAttribute("role", "dialog"); v.setAttribute("aria-modal", "true"); v.setAttribute("aria-label", title || "Image viewer");
  v.innerHTML = `<div class="vbar"><strong class="vtitle"></strong>${layers ? `<span class="layers vlayers"><span class="seg" role="radiogroup" aria-label="View">${Object.keys(layers).map(k =>
        `<label><input type="radio" name="vlayer" value="${k}"${k === layer ? " checked" : ""}> ${k[0].toUpperCase() + k.slice(1)}</label>`).join("")}</span>${legend}</span>` : ""}
      <span class="vtools">${tools}</span>
      ${geo ? `<label title="Turn the image so lunar north is up"><input type="checkbox" class="vnorth"> North up</label>` : ""}
      <span class="vmodes"><button type="button" class="vmeasure" data-mode="measure" aria-pressed="false" title="Drag a line to measure; its ends snap to guide crossings and circle centres">📏 Measure</button>
      <button type="button" class="vmeasure" data-mode="guide" aria-pressed="false" title="Drag guide segments along edges (a shadow's sides); measuring snaps to where their lines cross">⟋ Guides</button>
      <button type="button" class="vmeasure" data-mode="circle" aria-pressed="false" title="Drag across a crater from rim to rim; scroll over it (or Shift+scroll) to resize">◯ Circle</button>
      <button type="button" class="vclear" hidden>Clear</button></span>
      <span class="vzoom muted"></span>${full ? `<a href="${full}" target="_blank" rel="noopener">Open the file</a>` : ""}
      <button type="button" class="vclose" aria-label="Close">✕</button></div>
    <div class="vstage"><div class="vcontent"><div class="vrotor"></div></div><div class="vread" hidden></div></div>
    <div class="vhint">Scroll or pinch to zoom · drag to move · double-click to zoom · drag a handle to adjust, the middle of a line to move it · Delete removes the selected aid · Esc closes</div>`;
  v.querySelector(".vtitle").textContent = title;
  if (onMarker) { const dl = document.createElement("datalist"); dl.id = "vfeats";
    dl.innerHTML = features.map(f => `<option value="${f.name.replace(/["<&>]/g, "")}">`).join(""); v.append(dl); }
  const content = v.querySelector(".vcontent"), rotor = v.querySelector(".vrotor");
  const jimg = fig.querySelector(".jimg").cloneNode(true);
  // A fresh <img> (not the page's): one chosen from a srcset reports a density-scaled natural size, which
  // would throw off reading its pixels for the brightness profile.
  const link = jimg.querySelector("a.zoomable"), old = link.querySelector("img"), img = document.createElement("img");
  img.src = old.currentSrc || old.src; img.alt = old.alt;
  link.replaceWith(img);
  if (full && !img.currentSrc?.endsWith(full)) { const pre = new Image(); pre.onload = () => { img.src = full; }; pre.src = full; }
  rotor.append(jimg);
  if (layers) {
    const leg = v.querySelector(".vlayers .elegend"), open = v.querySelector(".vbar a[target]");
    const show = k => { if (leg) leg.hidden = k !== "elevation"; if (open) open.href = layers[k]; };
    show(layer);
    v.querySelectorAll("input[name=vlayer]").forEach(i => i.addEventListener("change", () => {
      if (!i.checked) return;
      const k = i.value;
      img.src = layers[k];
      show(k); onLayer?.(k);
    }));
  }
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
  const north = v.querySelector(".vnorth");
  if (north) {
    try { north.checked = localStorage.getItem("lo-northup") === "1"; } catch {}
    const setRot = () => { rot = north.checked ? geo.north_deg : 0; z = 1; fit(); apply(); };
    north.addEventListener("change", () => { try { localStorage.setItem("lo-northup", north.checked ? "1" : "0"); } catch {} setRot(); });
    if (north.checked) rot = geo.north_deg;
  }

  // ---- aids: a measuring line, guide segments (graphical alignment aids) and circles, all in image pixels.
  // Handles at the ends adjust; the middle of a line moves it; a circle has a centre and a side handle. ----
  let mode = null, line = null, guides = [], circles = [], sel = null, drag = null;
  const read = v.querySelector(".vread"), clearBtn = v.querySelector(".vclear");
  v.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => {
    mode = mode === b.dataset.mode ? null : b.dataset.mode;
    v.querySelectorAll("[data-mode]").forEach(x => x.setAttribute("aria-pressed", x.dataset.mode === mode));
    stage.classList.toggle("measuring", Boolean(mode));
    draw();
  }));
  clearBtn.addEventListener("click", () => { line = null; guides = []; circles = []; sel = null; draw(); });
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
    if (may("measure") && line) for (const k of ["a", "b"]) if (near(line[k])) return { kind: "line", obj: line, part: k };
    if (may("guide")) for (const g of guides) for (const k of ["a", "b"]) if (near(g[k])) return { kind: "guide", obj: g, part: k };
    if (may("measure") && line && segDist(p, line.a, line.b) < T) return { kind: "line", obj: line, part: "body" };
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
    if (line) h += `<line class="meas${sel?.obj === line ? " sel" : ""}" x1="${line.a[0]}" y1="${line.a[1]}" x2="${line.b[0]}" y2="${line.b[1]}"/>` + handle(line.a) + handle(line.b);
    msvg.innerHTML = h;
    const showCircle = sel?.kind === "circle" ? sel.obj : (!line && circles.length ? circles[circles.length - 1] : null);
    if (showCircle) { read.hidden = false; read.innerHTML = circleReadout(showCircle); }
    else if (line) { read.hidden = false; read.innerHTML = readout(line.a[0], line.a[1], line.b[0], line.b[1]); }
    else read.hidden = true;
  }
  const drawLine = draw;                                 // the readout's tabs redraw through this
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
    if (onMarker) {
      if (c.markName == null) c.markName = match ? match.name : "";
      rows.push(`<span class="vmark">Feature <input class="mname" list="vfeats" autocomplete="off" value="${c.markName.replace(/["<&>]/g, "")}">`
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
  // Brightness along the measuring line, from the summit out past the shadow's tip: the image (the full file
  // once it has loaded) is sampled in a small crop, averaging 3 pixels across the line (a peak's shadow tapers
  // to a point, so a wider band would wash out its tip).
  let prof = null;                                       // the last profile, for the "move the tip" buttons
  function profileAlong(sum, tipP) {
    if (!img.complete || !img.naturalWidth) return null;
    const k = img.naturalWidth / W;                      // image px -> file px
    const L = Math.hypot(tipP[0] - sum[0], tipP[1] - sum[1]);
    if (L * k < 6) return null;
    const ux = (tipP[0] - sum[0]) / L, uy = (tipP[1] - sum[1]) / L, from = -0.3 * L, to = 1.5 * L, rr = Math.max(4, 0.25 * L);
    const ends = [[sum[0] + ux * from, sum[1] + uy * from], [sum[0] + ux * to, sum[1] + uy * to]];
    const x0 = Math.max(0, Math.floor((Math.min(ends[0][0], ends[1][0]) - rr) * k) - 4), y0 = Math.max(0, Math.floor((Math.min(ends[0][1], ends[1][1]) - rr) * k) - 4);
    const x1 = Math.min(img.naturalWidth, Math.ceil((Math.max(ends[0][0], ends[1][0]) + rr) * k) + 4), y1 = Math.min(img.naturalHeight, Math.ceil((Math.max(ends[0][1], ends[1][1]) + rr) * k) + 4);
    const cw = x1 - x0, ch = y1 - y0; if (cw < 2 || ch < 2) return null;
    const cv = document.createElement("canvas"); cv.width = cw; cv.height = ch;
    const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(img, x0, y0, cw, ch, 0, 0, cw, ch);
    let data; try { data = cx.getImageData(0, 0, cw, ch).data; } catch { return null; }
    const at = (x, y) => { const xi = Math.round(x * k - x0), yi = Math.round(y * k - y0);
      if (xi < 0 || yi < 0 || xi >= cw || yi >= ch) return null; const o = (yi * cw + xi) * 4; return (data[o] + data[o + 1] + data[o + 2]) / 3; };
    // Centre the axis on the shadow: slide it sideways (up to a quarter of the line's length) to where the run
    // from 15% to 90% of the line is darkest, so it goes down the middle of a tapering shadow.
    let bestJ = 0, bestV = Infinity;
    for (let jj = -rr; jj <= rr; jj += 0.5 / k) {
      let a = 0, n = 0;
      for (let t = 0.15 * L; t <= 0.9 * L; t += 1 / k) { const v = at(sum[0] + ux * t - uy * jj, sum[1] + uy * t + ux * jj); if (v != null) { a += v; n++; } }
      if (n && a / n + Math.abs(jj) * 1e-3 < bestV) { bestV = a / n + Math.abs(jj) * 1e-3; bestJ = jj; }
    }
    sum = [sum[0] - uy * bestJ, sum[1] + ux * bestJ];
    const step = 0.5 / k, out = [];
    for (let t = from; t <= to; t += step) {
      let sumv = 0, n = 0;
      for (let j = -1; j <= 1; j++) { const v = at(sum[0] + ux * t - uy * j / k, sum[1] + uy * t + ux * j / k); if (v != null) { sumv += v; n++; } }
      if (n) out.push([t / L, sumv / n]);                // position as a fraction of the line (0 summit, 1 current tip)
    }
    // smooth over about 1.5 file pixels
    const sm = out.map((q, i) => { let a = 0, n = 0; for (let j = i - 1; j <= i + 1; j++) if (out[j]) { a += out[j][1]; n++; } return [q[0], a / n]; });
    // levels: the shadow's floor (darkest from the summit to just past the tip) and the lit ground beyond the tip
    // The summit: where the sunlit face (brightest near the line's start) drops halfway to the shadow's floor.
    // The tip: where, past the darkest point, it climbs back 20%, 50% and 80% of the way to the lit ground.
    const face = sm.filter(q => q[0] >= -0.3 && q[0] <= 0.3), beyond = sm.filter(q => q[0] >= 1.2).map(q => q[1]).sort((a, b) => a - b);
    const inner = sm.filter(q => q[0] >= 0 && q[0] <= 1.2);
    const vals = sm.map(q => q[1]), vmin = Math.min(...vals), vmax = Math.max(...vals);
    if (!face.length || !inner.length || beyond.length < 3) return { sm, vmin, vmax, ok: false, sum, ux, uy, L };
    let iPeak = 0; face.forEach((q, i) => { if (q[1] > face[iPeak][1]) iPeak = i; });
    let iMin = 0; inner.forEach((q, i) => { if (q[1] < inner[iMin][1]) iMin = i; });
    const floor = inner[iMin][1], peak = face[iPeak][1], lit = beyond[Math.floor(beyond.length / 2)], span = lit - floor;
    // The summit edge: walking back from the shadow's darkest point, the first place the brightness is back up
    // halfway to the lit face (so with several bright bumps near the start, the one right before the shadow).
    const start = sm.indexOf(inner[iMin]);
    let summit = null;
    if (peak - floor > 8) for (let i = start; i >= 0 && sm[i][0] >= -0.3; i--) if (sm[i][1] >= floor + 0.5 * (peak - floor)) { summit = sm[i + 1]?.[0] ?? sm[i][0]; break; }
    const cross = f => { for (let i = start; i < sm.length; i++) if (sm[i][1] >= floor + f * span) return sm[i][0]; return null; };
    const half = cross(0.5);
    // Found a shadow only if there's real contrast and its tip lies beyond the summit.
    const ok = span > 8 && half != null && half > (summit ?? 0);
    return { sm, vmin, vmax, ok, floor, lit, span, peak, summit, dark: cross(0.2), half, fade: cross(0.8), sum, ux, uy, L };
  }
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
    if (mk && onMarker && mc) {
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
    if (mv && prof?.ok && line) {                            // move the line's ends to profile markers (along the shadow's axis)
      const at = f => [prof.sum[0] + prof.ux * prof.L * f, prof.sum[1] + prof.uy * prof.L * f];
      const sumKey = Math.hypot(line.a[0] - prof.sum[0], line.a[1] - prof.sum[1]) < 1e-6 ? "a" : "b", tipKey = sumKey === "a" ? "b" : "a";
      const which = mv.dataset.tipto, s0 = prof.summit ?? 0;
      if (which === "fit") { if (prof.half == null) return; line[tipKey] = at(prof.half); line[sumKey] = at(s0); }
      else { const f = prof[which]; if (f == null) return; line[tipKey] = at(f); }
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
        const L = km * 1000, h = L * Math.tan(tip * RAD) + L * L / (2 * MOON_KM * 1000);
        const perPx = (km / Math.max(px, 1)) * 1000 * Math.tan(tip * RAD);
        // The Sun is a disc 0.53° across, so a shadow's tip is soft: the faint outer end is where the Sun's lower
        // edge grazes the summit (Sun 0.27° lower), the fully dark end where its upper edge does (0.27° higher).
        const hAt = (alt, Lm = L) => Lm * Math.tan(alt * RAD) + Lm * Lm / (2 * MOON_KM * 1000);
        // the summit is the end with the higher Sun
        const [sumP, tipP] = s.alt >= e.alt ? [[x1, y1], [x2, y2]] : [[x2, y2], [x1, y1]];
        // A shadow points straight away from the Sun, so profile along that direction from the summit (the line's
        // length, not its angle, sets how far): a line a few degrees off the axis would leave the narrow shadow early.
        const sumG = s.alt >= e.alt ? a : b, sunG = s.alt >= e.alt ? sunA : sunB;
        const away = destination(sumG, bearing(sumG, sunG) + 180, 0.002), q = project(geo, away.lat, away.lon);
        const len = Math.hypot(tipP[0] - sumP[0], tipP[1] - sumP[1]), dl = Math.hypot(q.x - sumP[0], q.y - sumP[1]) || 1;
        const axisTip = [sumP[0] + (q.x - sumP[0]) / dl * len, sumP[1] + (q.y - sumP[1]) / dl * len];
        const offDeg = Math.abs(((Math.atan2(tipP[1] - sumP[1], tipP[0] - sumP[0]) - Math.atan2(axisTip[1] - sumP[1], axisTip[0] - sumP[0])) / RAD + 540) % 360 - 180);
        prof = profileAlong(sumP, axisTip);
        let profRows = [];
        if (prof) {                                       // always chart the brightness; mark the shadow only if one was found
          const Wd = 420, Hd = 90, lo = prof.vmin, hi = prof.vmax, rng = (hi - lo) || 1;
          const xs = f => ((f + 0.3) / 1.8 * Wd).toFixed(1), ys = v => (Hd - 4 - (Math.min(hi, Math.max(lo, v)) - lo) / rng * (Hd - 16)).toFixed(1);
          const pl = prof.sm.map(q => `${xs(q[0])},${ys(q[1])}`).join(" ");
          const mk = (f, cls, lab, ty = 10) => f == null || !prof.ok ? "" : `<line class="${cls}" x1="${xs(f)}" x2="${xs(f)}" y1="${ty + 2}" y2="${Hd - 2}"/><text x="${xs(f)}" y="${ty}" class="${cls}">${lab}</text>`;
          const s0 = prof.summit ?? 0;
          const hFor = f => f == null ? "—" : `${r10(hAt(tip, L * (f - s0)))} m`;
          // The chart's position axis follows your line: the grey dashes are its two ends (projected onto the
          // shadow's axis), so moving an end moves its dash; the coloured marks are what the profile found.
          const ends = `<line class="tick" x1="${xs(0)}" x2="${xs(0)}" y1="12" y2="${Hd}"/><text class="tick" x="${xs(0)}" y="${Hd - 2}">start</text>`
            + `<line class="tick" x1="${xs(1)}" x2="${xs(1)}" y1="12" y2="${Hd}"/><text class="tick" x="${xs(1)}" y="${Hd - 2}">end</text>`;
          profRows = [`<svg class="mprof" viewBox="0 0 ${Wd} ${Hd}" preserveAspectRatio="none" aria-label="Brightness along the shadow">`
            + ends + mk(prof.summit, "m-sum", "summit") + mk(prof.dark, "m-dark", "20%", 21) + mk(prof.half, "m-half", "½") + mk(prof.fade, "m-fade", "80%", 32)
            + `<polyline points="${pl}"/></svg>`,
            prof.ok ? `<strong>Profile</strong>: ${(L * (prof.half - s0) / 1000).toFixed(1)} km from the summit's edge to the tip's halfway point → height ≈ <strong>${hFor(prof.half)}</strong>`
            + ` <span class="muted">(${hFor(prof.dark)}–${hFor(prof.fade)} at the 20% and 80% points)${prof.summit == null ? " · no sunlit face found near your start" : ""}</span>`
            + ` · <button type="button" class="linkish" data-tipto="fit">Fit the line to it</button>`
            : `<strong>Profile</strong>: <span class="muted">no single shadow found along the axis (a lit face, then dark, then lit ground);`
            + ` read the curve and place the ends by eye.</span>`,
            ...(offDeg > 3 ? [`<span class="muted">Your line is ${offDeg.toFixed(0)}° off the shadow's axis (straight away from the Sun); the profile follows the axis.</span>`] : [])];
        }
        return [`<label class="small"><input type="checkbox" data-sunaxis${sunAxisOn ? " checked" : ""}> Keep the line along the Sun's direction</label>`
          + ` <span class="muted">(drag an end; the line pivots on the other one)</span>`, ...profRows,
          `<strong>Your line</strong>: ${dist} → height ≈ <strong>${r10(h)} m</strong> <span class="muted">(±${r10(perPx)} m per pixel;`
          + ` ${r10(hAt(tip - 0.267))} m if your tip is where the shadow fades out, ${r10(hAt(tip + 0.267))} m if where it's fully dark)</span>`,
          `<span class="muted">Sun ${tip.toFixed(2)}° up at the tip. Start the line at the peak, end it past the shadow's tip; the profile then finds`
          + ` both ends itself along the shadow's axis (the chart: brightness from the lit face, through the shadow, to the lit ground).`
          + ` h = L·tan(Sun at the tip) + L²/2R.</span>`];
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
      const p = toImage(e), h = hit(p);
      if (h && !(mode && h.part === "select")) {                      // with a tool on, clicking inside a circle starts a new aid
        sel = { kind: h.kind, obj: h.obj }; moved = 0;
        if (h.part !== "select") { drag = { id: e.pointerId, ...h, start: p, orig: copy(h.obj) }; draw(); return; }
        draw();
      } else if (mode) {
        if (h) sel = { kind: h.kind, obj: h.obj };
        moved = 0;
        if (mode === "measure") { const q = snap(p); line = { a: q, b: [...q] }; sel = { kind: "line", obj: line }; drag = { id: e.pointerId, kind: "line", obj: line, part: "b", isNew: true }; }
        if (mode === "guide") { const g = { a: p, b: [...p] }; guides.push(g); sel = { kind: "guide", obj: g }; drag = { id: e.pointerId, kind: "guide", obj: g, part: "b", isNew: true }; }
        if (mode === "circle") { const c = shape({ c: p, r: 0, s: null }); circles.push(c); sel = { kind: "circle", obj: c }; drag = { id: e.pointerId, kind: "circle", obj: c, part: "new", start: p, isNew: true }; }
        draw(); return;
      } else if (sel) { sel = null; draw(); }
    }
    if (drag) {                                                        // a second finger: drop the edit, pinch instead
      if (drag.isNew) { guides = guides.filter(g => g !== drag.obj); circles = circles.filter(c => c !== drag.obj); if (drag.obj === line && drag.isNew) line = null; }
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
    if ((e.key === "Delete" || e.key === "Backspace") && sel && !e.target.closest("input, textarea")) {
      e.preventDefault();
      if (sel.kind === "line") line = null;
      guides = guides.filter(g => g !== sel.obj); circles = circles.filter(c => c !== sel.obj);
      sel = null; draw();
    }
  };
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
