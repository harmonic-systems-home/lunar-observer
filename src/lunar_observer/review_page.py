"""Local review page: see each session with its image and approve or withdraw it for the public site.

Private by design: bound to 127.0.0.1, shows original images straight from the data folder,
and accepts changes only with a per-run token embedded in the page (so other web pages
open in the browser cannot post to it). Nothing leaves the machine until Rick commits and pushes.
"""
from __future__ import annotations

import html
import http.server
import datetime as dt
import json
import secrets
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import approvals, evidence, export, lunation
from .catalog import Catalog

SEEING = ["", "E", "VG", "G", "F", "P"]

_CSS = """:root { --bg:#fbfaf7; --fg:#1d1d1b; --muted:#6b6a65; --line:#dedbd2; --card:#fff; --accent:#2f5d8a; --ok:#2e7d4f; }
@media (prefers-color-scheme: dark) { :root { --bg:#121416; --fg:#e6e4de; --muted:#9a988f; --line:#2c3034;
  --card:#1a1d20; --accent:#8fb6dc; --ok:#6fbf8c; } }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui,-apple-system,sans-serif; }
main { max-width: 900px; margin: 0 auto; padding: 16px; }
h1 { margin: 0 0 4px; font-size: 1.4rem; } h2 { font-size: 1.1rem; margin: 0 0 8px; }
.muted { color: var(--muted); } .small { font-size: .875rem; }
.card { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:12px; margin:12px 0; }
.card.pub { border-color: var(--ok); }
.badge { float:right; font-size:.8rem; border:1px solid var(--line); border-radius:10px; padding:0 8px; }
.pub .badge { color: var(--ok); border-color: var(--ok); }
img { max-width:100%; max-height: 520px; display:block; margin: 0 auto; background:#000; }
figure { margin: 0 0 8px; } figcaption { font-size:.85rem; color:var(--muted); }
.row { display:flex; flex-wrap:wrap; gap:8px; align-items:end; } .grow { flex: 1 1 240px; }
label { display:flex; flex-direction:column; font-size:.8rem; color:var(--muted); }
input, select, textarea, button { font:inherit; color:var(--fg); background:var(--card); border:1px solid var(--line);
  border-radius:6px; padding:4px 8px; }
textarea { width: 100%; box-sizing: border-box; }
button { cursor:pointer; } button:disabled { opacity:.45; cursor:default; } button.primary { background:var(--accent); color:var(--bg); border-color:var(--accent); font-weight:600; }
article { scroll-margin-top: 8px; }
.msg { background: var(--card); border-left: 4px solid var(--ok); padding: 8px 12px; }

main.wrap { max-width: 1500px; }
.cols { display:grid; grid-template-columns: minmax(0, 3fr) minmax(320px, 2fr); gap: 16px; align-items:start; }
@media (max-width: 900px) { .cols { grid-template-columns: 1fr; } }
.stage { overflow: auto; max-height: 85vh; background:#000; border-radius: 6px; }
.frame { position: relative; width: 100%; }
.stage.full .frame { width: max-content; }
.stage img { max-width: none; max-height: none; width: 100%; display:block; cursor: crosshair; margin: 0; }
.stage.full img { width: auto; }
.mk { position:absolute; transform: translate(-50%, -50%); pointer-events:none; }
.mk i { display:block; width:14px; height:14px; border:2px solid #ffcc33; border-radius:50%; box-shadow:0 0 0 1px #000; }
.mk span { position:absolute; left:12px; top:-4px; white-space:nowrap; font-size:12px; color:#ffcc33;
  text-shadow: 0 0 3px #000, 0 0 3px #000; }
.mk.unv i { border-style: dashed; } .mk.pending i { border-color:#5fd0ff; } .mk.pending span { color:#5fd0ff; }
table { border-collapse: collapse; width: 100%; font-size: .875rem; }
td, th { text-align:left; padding: 4px 6px; border-bottom: 1px solid var(--line); vertical-align: top; }
.inline { display:inline; } .warn { color: #b26b00; } .okc { color: var(--ok); }
h3 { font-size: 1rem; margin: 16px 0 6px; }
"""


def _shell(title: str, body: str, msg: str = "", wide: bool = False) -> str:
    e = html.escape
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>{e(title)}</title>
<style>{_CSS}</style></head><body><main class="{'wrap' if wide else ''}">
{f'<p class="msg">{e(msg)}</p>' if msg else ''}
{body}
</main></body></html>"""


def _ev_summary(con, aid: int) -> str:
    n_ann = con.execute("SELECT count(*) FROM annotations WHERE asset_id=?", (aid,)).fetchone()[0]
    oid = evidence.image_observation(con, aid)
    rows = con.execute("SELECT state, count(*) n FROM evidence WHERE observation_id=? GROUP BY state", (oid,)).fetchall() if oid else []
    ev = ", ".join(f"{r['n']} {r['state']}" for r in rows)
    return f"{n_ann} marker{'s' if n_ann != 1 else ''}" + (f"; evidence: {ev}" if ev else "") + " ·"


def _page(cfg, con, token: str, msg: str = "") -> str:
    e = lambda v: html.escape(str(v)) if v is not None else ""
    approx = export.approx_label(cfg.approx_location()) or "no location"
    sites = [dict(r) for r in con.execute("SELECT id, label, public_label FROM sites ORDER BY id")]
    labels = {k: m["label"] for k, m in Catalog.load().effort["methods"].items()}
    cards = []
    for s in con.execute("SELECT s.*, t.public_label FROM sessions s LEFT JOIN sites t ON t.id=s.site_id"
                         " ORDER BY s.start_utc DESC"):
        assets = con.execute("SELECT * FROM assets WHERE session_id=? ORDER BY capture_utc", (s["id"],)).fetchall()
        public = bool(s["public_approved_utc"])
        all_imgs = assets and all(a["public_approved_utc"] for a in assets)
        state = ("Removed" if s["public_removed_utc"] else "Public" if public and all_imgs else "Partly public" if public or any(a["public_approved_utc"] for a in assets)
                 else "Private")
        figs = "".join(
            f'<figure><a href="/original/{a["id"]}" target="_blank"><img src="/original/{a["id"]}" alt=""></a>'
            f'<figcaption>Image {a["id"]}: {e(a["kind"])}, {a["width"]}×{a["height"]}, {e(a["camera"])} on {e(a["telescope"])}'
            f'{" · frames " + e(a["frames_captured"]) if a["frames_captured"] else ""}'
            f' · <b>{"public" if a["public_approved_utc"] else "private"}</b>'
            f' · {_ev_summary(con, a["id"])} <a href="/asset/{a["id"]}">Mark features and link evidence →</a></figcaption></figure>'
            for a in assets)
        site_opts = "".join(f'<option value="{e(t["id"])}"{" selected" if t["id"] == s["site_id"] else ""}>{e(t["label"])}</option>'
                            for t in sites)
        seeing_opts = "".join(f'<option{" selected" if v == (s["seeing"] or "") else ""}>{v}</option>' for v in SEEING)
        cards.append(f"""
<article class="card {'pub' if state == 'Public' else ''}" id="s{s['id']}">
  <h2>{e(export._local(s['start_utc'])[:16].replace('T', ' '))} <span class="muted">· {e(labels.get(s['instrument'], s['instrument']))}</span>
    <span class="badge">{state}</span></h2>
  {figs or '<p class="muted">No image in this session.</p>'}
  <form method="post" action="/details/{s['id']}" class="row">
    <input type="hidden" name="token" value="{token}">
    <label>Site <select name="site_id"><option value="">not set</option>{site_opts}</select></label>
    <label>Sky <input name="sky" value="{e(s['sky'])}" size="8"></label>
    <label>Seeing <select name="seeing">{seeing_opts}</select></label>
    <label class="grow">Notes <textarea name="notes" rows="4">{e(s['notes'])}</textarea></label>
    <button>Save details</button>
  </form>
  <p class="small muted">Moon images publish automatically. The journal shows: date and time, instrument, {e(s['public_label'] or 'no site label')}
    ({e(approx)}), sky, seeing and notes as above, and the image(s) at up to 2000 px with location rounded to {e(approx)}.</p>
  <form method="post" action="/{'restore' if s['public_removed_utc'] else 'remove'}/{s['id']}" class="row">
    <input type="hidden" name="token" value="{token}">
    {f'<span class="small muted">Removed: {e(s["public_removed_reason"] or "no reason given")}</span><button>Restore to the public site</button>'
     if s['public_removed_utc'] else '<input name="reason" placeholder="reason (duplicate, defective…)"><button>Remove from the public site</button>'}
  </form>
</article>""")
    body = f"""<h1>Review for the public journal</h1>
<p class="muted small">Local and private (127.0.0.1). Publishing here updates <code>site/</code> on this Mac only;
it goes online when the change is committed and pushed. Open an image's page to mark features and link evidence.</p>
{''.join(cards) or '<p>No sessions yet.</p>'}"""
    return _shell("Lunar Observer review", body, msg)


def serve(cfg, con, port: int) -> None:
    token = secrets.token_urlsafe(16)
    state = {"msg": ""}

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, body: bytes, ctype="text/html; charset=utf-8", extra=()):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            for k, v in extra:
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = urlparse(self.path).path
            if path == "/":
                msg, state["msg"] = state["msg"], ""
                return self._send(200, _page(cfg, con, token, msg).encode())
            if path.startswith("/asset/"):
                try:
                    aid = int(path.split("/")[2])
                except ValueError:
                    return self._send(404, b"not found", "text/plain")
                msg, state["msg"] = state["msg"], ""
                page = _asset_page(cfg, con, Catalog.load(), token, aid, msg)
                return self._send(200, page.encode()) if page else self._send(404, b"no such image", "text/plain")
            if path.startswith("/original/"):
                row = con.execute("SELECT original_path FROM assets WHERE id=?", (path.rsplit("/", 1)[1],)).fetchone()
                p = Path(row["original_path"]) if row else None
                if p and p.exists():
                    return self._send(200, p.read_bytes(), "image/jpeg" if p.suffix.lower() in (".jpg", ".jpeg") else "image/png")
            self._send(404, b"not found", "text/plain")

        def do_POST(self):
            form = parse_qs(self.rfile.read(int(self.headers.get("Content-Length", 0))).decode())
            f = lambda k: form.get(k, [""])[0].strip()
            if not secrets.compare_digest(f("token"), token):
                return self._send(403, b"bad token; reload the page", "text/plain")
            parts = urlparse(self.path).path.strip("/").split("/")
            if parts[0] == "asset":
                return self._asset_post(parts, f)
            try:
                action, sid = parts
                sid = int(sid)
            except ValueError:
                return self._send(404, b"not found", "text/plain")
            assets = [r["id"] for r in con.execute("SELECT id FROM assets WHERE session_id=?", (sid,))]
            if action == "remove":
                approvals.remove_session(cfg, con, sid, "review-page", f("reason") or None)
                state["msg"] = f"Session {sid} removed from the public site."
            elif action == "restore":
                approvals.restore_session(cfg, con, sid, "review-page")
                state["msg"] = f"Session {sid} restored to the public site."
            elif action == "publish":
                approvals.approve_session(cfg, con, sid, "review-page")
                paths = [approvals.approve_asset(cfg, con, a, "review-page") for a in assets]
                state["msg"] = f"Session {sid} published locally ({len(paths)} image(s))."
            elif action == "withdraw":
                approvals.withdraw_session(cfg, con, sid, "review-page")
                for a in assets:
                    approvals.withdraw_asset(cfg, con, a, "review-page")
                state["msg"] = f"Session {sid} withdrawn; its public image files were removed."
            elif action == "details":
                seeing = f("seeing")
                if seeing not in SEEING:
                    return self._send(400, b"bad seeing value", "text/plain")
                with con:
                    con.execute("UPDATE sessions SET site_id=?, sky=?, seeing=?, notes=? WHERE id=?",
                                (f("site_id") or None, f("sky") or None, seeing or None, f("notes") or None, sid))
                state["msg"] = f"Session {sid} details saved."
            else:
                return self._send(404, b"not found", "text/plain")
            changed = export.write(export.build(Catalog.load(), con, cfg.approx_location()))
            if changed:
                state["msg"] += f" Site data updated: {', '.join(changed)}."
            self._send(303, b"", extra=[("Location", f"/#s{sid}")])

        def _asset_post(self, parts, f):
            cat = Catalog.load()
            try:
                aid = int(parts[1])
                act = parts[2:]
                anchor = ""
                if act == ["annotate"]:
                    evidence.annotate(con, cat, aid, float(f("x")), float(f("y")), f("feature"), f("label"), f("note"))
                    state["msg"], anchor = "Marker saved.", ""
                elif len(act) == 3 and act[0] == "ann":
                    if act[2] == "verify":
                        evidence.set_annotation_verified(con, int(act[1]), f("verified") == "1")
                        state["msg"] = "Marker updated."
                    elif act[2] == "delete":
                        evidence.delete_annotation(con, int(act[1]))
                        state["msg"] = "Marker removed."
                elif act == ["observe"]:
                    oid = evidence.observation_from_annotations(con, aid)
                    state["msg"] = f"Observation {oid} records the marked features."
                elif act == ["obsfields"]:
                    oid = evidence.image_observation(con, aid)
                    evidence.update_observation(con, oid, **{k: f(k) for k in (
                        "description", "epoch_estimate", "epoch_actual", "epoch_reasoning", "site_rationale", "notes")})
                    state["msg"] = "Observation details saved."
                elif act == ["link"]:
                    oid = evidence.image_observation(con, aid)
                    req = f("requirement")
                    eid = evidence.link(con, cat, req, f("path"), oid, aid)
                    state["msg"] = f"Linked {req} (evidence {eid}): captured, pending your review."
                elif len(act) == 3 and act[0] == "evidence":
                    eid = int(act[1])
                    if act[2] == "review":
                        evidence.review(con, cat, eid, f("state"), f("note"))
                        state["msg"] = f"Evidence {eid}: {f('state')}."
                    elif act[2] == "unlink":
                        evidence.unlink(con, eid)
                        state["msg"] = f"Evidence {eid} unlinked."
                else:
                    return self._send(404, b"not found", "text/plain")
            except (ValueError, IndexError) as err:  # EvidenceError is a ValueError
                state["msg"] = f"Not saved: {err}"
                return self._send(303, b"", extra=[("Location", f"/asset/{parts[1]}")])
            export.ensure_annotated(con)
            changed = export.write(export.build(cat, con, cfg.approx_location()))
            if changed:
                state["msg"] += f" Site data updated: {', '.join(changed)}."
            self._send(303, b"", extra=[("Location", f"/asset/{aid}{anchor}")])

    srv = http.server.HTTPServer(("127.0.0.1", port), H)
    print(f"Review page: http://127.0.0.1:{port}/  (localhost only; Ctrl-C to stop)")
    srv.serve_forever()


PATH_SHORT = {"lunar.imaging": "Lunar (imaging)", "lunar2.imaging": "Lunar II (imaging)", "evo.imaging": "Lunar Evolution (imaging)",
              "lunar.visual": "Lunar (regular; some imaging allowed, limit unconfirmed)"}
STATE_OPTS = ["captured", "insufficient", "verified", "submitted", "accepted"]


def _asset_page(cfg, con, cat: Catalog, token: str, aid: int, msg: str = "") -> str | None:
    e = lambda v: html.escape(str(v)) if v is not None else ""
    a = con.execute("SELECT * FROM assets WHERE id=?", (aid,)).fetchone()
    if not a:
        return None
    s = con.execute("SELECT * FROM sessions WHERE id=?", (a["session_id"],)).fetchone()
    labels = {k: m["label"] for k, m in cat.effort["methods"].items()}
    proc = json.loads(a["processing"]) if a["processing"] else {}
    lun = lunation.lunation(dt.datetime.fromisoformat(a["capture_utc"].replace("Z", "+00:00"))) if a["capture_utc"] else None
    anns = con.execute("SELECT * FROM annotations WHERE asset_id=? ORDER BY id", (aid,)).fetchall()
    hid = f'<input type="hidden" name="token" value="{token}">'
    markers = "".join(
        f'<div class="mk{"" if x["verified"] else " unv"}" style="left:{x["x"] * 100:.3f}%;top:{x["y"] * 100:.3f}%">'
        f'<i></i><span>{e(x["feature"] or x["label"])}</span></div>' for x in anns)
    ann_rows = "".join(f"""<tr><td>{e(x['feature'] or x['label'])}{'' if x['feature'] else ' <span class="small warn">(not in the catalogue)</span>'}{(' · ' + e(x['label'])) if x['label'] and x['feature'] else ''}
      {f'<div class="muted small">{e(x["note"])}</div>' if x['note'] else ''}</td>
      <td class="small muted">{x['x']:.3f}, {x['y']:.3f}</td>
      <td><form class="inline" method="post" action="/asset/{aid}/ann/{x['id']}/verify">{hid}
        <input type="hidden" name="verified" value="{0 if x['verified'] else 1}">
        <button title="{'Click to mark as not confirmed' if x['verified'] else 'Confirm you identified this feature'}">{'✓ Confirmed (undo)' if x['verified'] else 'Confirm'}</button></form>
      <form class="inline" method="post" action="/asset/{aid}/ann/{x['id']}/delete">{hid}<button>Remove</button></form></td></tr>"""
                       for x in anns)
    oid = evidence.image_observation(con, aid)
    o = con.execute("SELECT * FROM observations WHERE id=?", (oid,)).fetchone() if oid else None
    feats = {r["feature"] for r in con.execute("SELECT feature FROM observation_features WHERE observation_id=?", (oid,))} if oid else set()
    marked = {x["feature"] for x in anns if x["feature"]}
    if not o:
        obs_html = f"""<p class="small">No observation recorded for this image yet. Mark the features you can identify,
          then record them as an imaging observation.{'' if marked or not anns else ' <span class="warn">None of the markers is named after a catalogued feature, so there is nothing to record yet.</span>'}</p>
          <form method="post" action="/asset/{aid}/observe">{hid}<button class="primary" {'disabled' if not marked else ''}>
          Record imaging observation of the {len(marked)} marked feature{'s' if len(marked) != 1 else ''}</button></form>"""
    else:
        newer = marked - feats
        fields = [("description", "Written description"), ("epoch_estimate", "Epoch estimate"),
                  ("epoch_actual", "Actual epoch"), ("epoch_reasoning", "Epoch reasoning"),
                  ("site_rationale", "Site rationale"), ("notes", "Notes")]
        obs_html = f"""<p class="small">Observation {o['id']} (imaging): {e(', '.join(sorted(feats)) or 'no features')}.</p>
          {f'<form method="post" action="/asset/{aid}/observe">{hid}<button>Add {len(newer)} newly marked feature(s) to the observation</button></form>' if newer else ''}
          <form method="post" action="/asset/{aid}/obsfields">{hid}
          {''.join(f'<label>{lbl}<textarea name="{k}" rows="{3 if k in ("description", "epoch_reasoning") else 1}">{e(o[k])}</textarea></label>' for k, lbl in fields if k in ("description", "notes"))}
          <details{" open" if any(o[k] for k in ("epoch_estimate", "epoch_actual", "epoch_reasoning", "site_rationale")) else ""}>
          <summary class="small">Epochs and site rationale (Lunar Evolution, some Lunar II tasks)</summary>
          {''.join(f'<label>{lbl}<textarea name="{k}" rows="{3 if k == "epoch_reasoning" else 1}">{e(o[k])}</textarea></label>' for k, lbl in fields if k not in ("description", "notes"))}
          </details>
          <button>Save observation details</button></form>"""
    # candidates and evidence
    ev_html, cand_html = "", ""
    if o:
        evs = con.execute("SELECT * FROM evidence WHERE observation_id=? ORDER BY path_id, requirement_id", (oid,)).fetchall()
        linked = {(x["requirement_id"], x["path_id"]) for x in evs}
        rows = []
        for x in evs:
            r = cat.req[x["requirement_id"]]
            gaps = evidence.missing(con, cat, x["id"])
            opts = "".join(f'<option{" selected" if v == x["state"] else ""}>{v}</option>' for v in STATE_OPTS)
            rows.append(f"""<tr><td><b>{e(r['id'])}</b> {e(r['name'])}<div class="small muted">{e(PATH_SHORT.get(x['path_id'], x['path_id']))}
              · lighting: {e(r.get('lighting', {}).get('class'))}</div>
              {f'<div class="small warn">Missing before it can count: {e(", ".join(gaps))}</div>' if gaps else '<div class="small okc">Has what the requirement asks for</div>'}
              {f'<div class="small muted">Review note: {e(x["review_note"])}</div>' if x['review_note'] else ''}</td>
              <td><form method="post" action="/asset/{aid}/evidence/{x['id']}/review">{hid}
                <select name="state">{opts}</select> <input name="note" placeholder="note (required if insufficient)" value="{e(x['review_note'])}">
                <button>Save</button></form>
                <form class="inline" method="post" action="/asset/{aid}/evidence/{x['id']}/unlink">{hid}<button>Unlink</button></form></td></tr>""")
        ev_html = (f"<table><tr><th>Requirement</th><th>Review</th></tr>{''.join(rows)}</table>" if rows
                   else '<p class="small muted">No evidence linked yet.</p>')
        cands = [c for c in evidence.candidates(cat, feats, "imaging") if (c["requirement"], c["path"]) not in linked]
        crow = "".join(f"""<tr><td><b>{e(c['requirement'])}</b> {e(c['name'])}<div class="small muted">{e(PATH_SHORT.get(c['path'], c['path']))}
            · needs {e(', '.join(c['all_features']))} · lighting: {e(c['lighting'].get('class'))}
            {f"(age {'–'.join(str(v) for v in c['lighting']['age_days'])} d)" if c['lighting'].get('age_days') else ''}
            {(' · asks for ' + e(', '.join(evidence.EVIDENCE_LABELS.get(v, v) for v in c['evidence']))) if c['evidence'] else ''}</div></td>
            <td><form method="post" action="/asset/{aid}/link">{hid}<input type="hidden" name="requirement" value="{e(c['requirement'])}">
            <input type="hidden" name="path" value="{e(c['path'])}"><button>Link</button></form></td></tr>""" for c in cands)
        req_opts = "".join(f'<option value="{e(r["id"])}">{e(r["name"])}</option>' for r in cat.requirements)
        path_opts = "".join(f'<option value="{p}">{e(PATH_SHORT[p])}</option>' for p in PATH_SHORT)
        cand_html = (f"<table>{crow}</table>" if crow else '<p class="small muted">No other requirements name the observed features.</p>') + f"""
          <form method="post" action="/asset/{aid}/link" class="row">{hid}
          <label class="grow">Other requirement (e.g. a whole-Moon task)<input name="requirement" list="reqs" placeholder="lunar2.001"></label>
          <label>Path<select name="path">{path_opts}</select></label><button>Link</button></form>
          <datalist id="reqs">{req_opts}</datalist>"""
    feat_opts = "".join(f'<option value="{e(f["name"])}">' for f in cat.features)
    orient = proc.get("orientation") or "as captured (no rotation or mirroring recorded)"
    body = f"""<p class="small"><a href="/#s{a['session_id']}">← All sessions</a></p>
<h1>{e(export._local(a['capture_utc'])[:16].replace('T', ' '))} · {e(labels.get(s['instrument'], s['instrument']))}</h1>
<p class="small muted">Image {aid}: {e(a['kind'])}, {a['width']}×{a['height']} · {e(a['camera'])}
 {f"· LN {lun['ln']}, day {lun['age_days']}" if lun else ''} · orientation: {e(orient)}
 · markers are stored as fractions of this image's width and height, so they carry over to the public copy.</p>
<div class="cols">
 <div>
  <p class="small"><button type="button" id="zoom">Full size</button> Click the image to place a marker.</p>
  <div class="stage" id="stage"><div class="frame"><img id="img" src="/original/{aid}" alt="">{markers}
    <div class="mk pending" id="pending" hidden><i></i><span>new</span></div></div></div>
 </div>
 <div>
  <h3>New marker</h3>
  <form method="post" action="/asset/{aid}/annotate" id="annform">{hid}
   <input type="hidden" name="x" id="fx"><input type="hidden" name="y" id="fy">
   <label>Feature (pick from the list, or type any name)<input name="label" list="feats" placeholder="click the image first" autocomplete="off"></label>
   <label>Note<input name="note"></label>
   <button class="primary" id="savemk" disabled>Save marker</button></form>
  <datalist id="feats">{feat_opts}</datalist>
  <h3>Markers ({len(anns)})</h3>
  {f'<table>{ann_rows}</table>' if anns else '<p class="small muted">None yet.</p>'}
  <p class="small muted">Dashed rings are not yet confirmed. Only confirmed markers on published images appear on the public site.</p>
  <h3>Observation</h3>{obs_html}
  {f'<h3>Linked evidence</h3>{ev_html}<h3>Requirements naming these features</h3>{cand_html}' if o else ''}
 </div>
</div>
<script>
const img = document.getElementById("img"), stage = document.getElementById("stage"), pend = document.getElementById("pending");
img.addEventListener("click", ev => {{
  const r = img.getBoundingClientRect();
  const x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
  document.getElementById("fx").value = x.toFixed(5); document.getElementById("fy").value = y.toFixed(5);
  pend.hidden = false; pend.style.left = (x * 100) + "%"; pend.style.top = (y * 100) + "%";
  document.getElementById("savemk").disabled = false;
  document.querySelector("#annform input[name=label]").focus();
}});
document.getElementById("zoom").addEventListener("click", ev => {{
  const full = stage.classList.toggle("full"); ev.target.textContent = full ? "Fit" : "Full size";
}});
</script>"""
    return _shell(f"Image {aid} · Lunar Observer review", body, msg, wide=True)
