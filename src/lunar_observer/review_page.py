"""Local review page: see each session with its image and approve or withdraw it for the public site.

Private by design: bound to 127.0.0.1, shows original images straight from the data folder,
and accepts changes only with a per-run token embedded in the page (so other web pages
open in the browser cannot post to it). Nothing leaves the machine until Rick commits and pushes.
"""
from __future__ import annotations

import html
import http.server
import json
import secrets
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import approvals, export
from .catalog import Catalog

SEEING = ["", "E", "VG", "G", "F", "P"]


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
        state = ("Public" if public and all_imgs else "Partly public" if public or any(a["public_approved_utc"] for a in assets)
                 else "Private")
        figs = "".join(
            f'<figure><a href="/original/{a["id"]}" target="_blank"><img src="/original/{a["id"]}" alt=""></a>'
            f'<figcaption>Image {a["id"]}: {e(a["kind"])}, {a["width"]}×{a["height"]}, {e(a["camera"])} on {e(a["telescope"])}'
            f'{" · frames " + e(a["frames_captured"]) if a["frames_captured"] else ""}'
            f' · <b>{"public" if a["public_approved_utc"] else "private"}</b></figcaption></figure>' for a in assets)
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
  <p class="small muted">If published, the journal shows: date and time, instrument, {e(s['public_label'] or 'no site label')}
    ({e(approx)}), sky, seeing and notes as above, and the image(s) at up to 2000 px with location rounded to {e(approx)}.</p>
  <form method="post" action="/{'withdraw' if public else 'publish'}/{s['id']}">
    <input type="hidden" name="token" value="{token}">
    <button class="{'secondary' if public else 'primary'}">{'Withdraw from public site' if public else 'Publish this session and its image' + ('s' if len(assets) > 1 else '')}</button>
  </form>
</article>""")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Lunar Observer review</title>
<style>
:root {{ --bg:#fbfaf7; --fg:#1d1d1b; --muted:#6b6a65; --line:#dedbd2; --card:#fff; --accent:#2f5d8a; --ok:#2e7d4f; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg:#121416; --fg:#e6e4de; --muted:#9a988f; --line:#2c3034;
  --card:#1a1d20; --accent:#8fb6dc; --ok:#6fbf8c; }} }}
body {{ margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui,-apple-system,sans-serif; }}
main {{ max-width: 900px; margin: 0 auto; padding: 16px; }}
h1 {{ margin: 0 0 4px; font-size: 1.4rem; }} h2 {{ font-size: 1.1rem; margin: 0 0 8px; }}
.muted {{ color: var(--muted); }} .small {{ font-size: .875rem; }}
.card {{ background:var(--card); border:1px solid var(--line); border-radius:8px; padding:12px; margin:12px 0; }}
.card.pub {{ border-color: var(--ok); }}
.badge {{ float:right; font-size:.8rem; border:1px solid var(--line); border-radius:10px; padding:0 8px; }}
.pub .badge {{ color: var(--ok); border-color: var(--ok); }}
img {{ max-width:100%; max-height: 520px; display:block; margin: 0 auto; background:#000; }}
figure {{ margin: 0 0 8px; }} figcaption {{ font-size:.85rem; color:var(--muted); }}
.row {{ display:flex; flex-wrap:wrap; gap:8px; align-items:end; }} .grow {{ flex: 1 1 240px; }}
label {{ display:flex; flex-direction:column; font-size:.8rem; color:var(--muted); }}
input, select, textarea, button {{ font:inherit; color:var(--fg); background:var(--card); border:1px solid var(--line);
  border-radius:6px; padding:4px 8px; }}
textarea {{ width: 100%; box-sizing: border-box; }}
button {{ cursor:pointer; }} button.primary {{ background:var(--accent); color:var(--bg); border-color:var(--accent); font-weight:600; }}
article {{ scroll-margin-top: 8px; }}
.msg {{ background: var(--card); border-left: 4px solid var(--ok); padding: 8px 12px; }}
</style></head><body><main>
<h1>Review for the public journal</h1>
<p class="muted small">Local and private (127.0.0.1). Publishing here updates <code>site/</code> on this Mac only;
it goes online when the change is committed and pushed. Click an image to see it full size.</p>
{f'<p class="msg">{e(msg)}</p>' if msg else ''}
{''.join(cards) or '<p>No sessions yet.</p>'}
</main></body></html>"""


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
            try:
                action, sid = urlparse(self.path).path.strip("/").split("/")
                sid = int(sid)
            except ValueError:
                return self._send(404, b"not found", "text/plain")
            assets = [r["id"] for r in con.execute("SELECT id FROM assets WHERE session_id=?", (sid,))]
            if action == "publish":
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

    srv = http.server.HTTPServer(("127.0.0.1", port), H)
    print(f"Review page: http://127.0.0.1:{port}/  (localhost only; Ctrl-C to stop)")
    srv.serve_forever()
