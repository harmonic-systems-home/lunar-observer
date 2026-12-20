"""lunar-observer: command-line interface. Run with --help for the commands."""
from __future__ import annotations

import argparse
import datetime as dt
import functools
import http.server
import json
import sys
from pathlib import Path

from . import approvals, edits
from . import config as cfgmod
from . import db
from . import estimate as est
from . import export
from . import importers, places
from .catalog import Catalog

SITES = [("home-backyard", "Home backyard patio", "Pleasanton, CA"),
         ("common-lawn", "Common lawn, a few houses from home", "Pleasanton, CA"),
         ("home-balcony", "Home back balcony", "Pleasanton, CA")]


def _con(cfg):
    if not cfg.db_path.exists():
        raise SystemExit(f"No database at {cfg.db_path}; run `lunar-observer init` first.")
    db.migrate(cfg.db_path)
    return db.connect(cfg.db_path)


def _utc(s: str | None) -> str | None:
    """Local 'YYYY-MM-DD HH:MM' (home time zone) or ISO with offset -> UTC ISO."""
    if not s:
        return None
    t = dt.datetime.fromisoformat(s)
    if t.tzinfo is None:
        t = t.replace(tzinfo=importers.HOME_TZ)
    return importers.utc_iso(t)


# ---- commands ---------------------------------------------------------------
def cmd_init(a, cfg):
    for sub in ("inbox", "reference", "sites", "approvals", "backups"):
        (cfg.data_dir / sub).mkdir(parents=True, exist_ok=True)
    applied = db.migrate(cfg.db_path)
    con = db.connect(cfg.db_path)
    with con:
        for sid, label, pub in SITES:
            con.execute("INSERT OR IGNORE INTO sites (id, label, public_label) VALUES (?,?,?)", (sid, label, pub))
    print(f"database {cfg.db_path}: {'applied ' + ', '.join(applied) if applied else 'up to date'}")


def cmd_validate(a, cfg):
    cat = Catalog.load()
    errs = cat.validate()
    print("\n".join(cat.summary()))
    if errs:
        print("\nERRORS:\n  " + "\n  ".join(errs))
        sys.exit(1)
    print("\ncatalog valid")


def cmd_estimate(a, cfg):
    cat = Catalog.load()
    paths = [a.path] if a.path else list(cat.paths)
    res = [est.estimate(cat, p) for p in paths]
    if a.json:
        print(json.dumps(res, indent=1))
        return
    print("One target on its own night, minutes (setup + capture + target + processing):")
    for k, v in sorted(est.method_order(cat), key=lambda x: x[1]):
        print(f"  {cat.effort['methods'][k]['label']:58} {v:5.0f}")
    for e in res:
        print(f"\n{e['path']}: about {e['total_at_scope_min'] / 60:.1f} h at the instrument (incl. notes/sketches)"
              f" + {e['total_processing_min'] / 60:.1f} h processing; {len(e['lunar_age_windows'])} lunar-age windows"
              + (f"; {len(e['events'])} event tasks (eclipse, occultation, conjunction) not timed" if e["events"] else ""))
        for k, d in sorted(e["by_method"].items(), key=lambda kv: -kv[1]["at_scope_min"]):
            print(f"  {d['label']:58} {d['targets']:3} targets  {d['nights']:2} nights"
                  f"  {d['at_scope_min'] / 60:5.1f} h  + {d['processing_min'] / 60:4.1f} h processing")


def cmd_import(a, cfg):
    con = _con(cfg)
    fn = {"moon-mosaic": importers.import_moon_mosaic, "dwarf": importers.import_dwarf,
          "asistudio": importers.import_asistudio, "composite": importers.import_composite}[a.source]
    for p in a.paths:
        try:
            if a.source == "composite":
                for lighting, sid, state in importers.import_composite(con, Path(p), a.site or "home-backyard"):
                    print(f"composite {lighting} -> session {sid} ({state})")
                continue
            if a.source == "dwarf" and Path(p).is_dir():
                sid, was_public = importers.import_dwarf_folder(con, Path(p), a.site)
                print(f"imported {p} -> session {sid}")
                if was_public:  # the public copy was made from the old source: rebuild it from the new one
                    approvals.withdraw_asset(cfg, con, was_public, "import (source replaced)")
                    print(f"  republished asset {was_public} -> site/"
                          f"{approvals.approve_asset(cfg, con, was_public, 'import (source replaced)')}")
                continue
            if a.source == "asistudio":
                sid = fn(con, Path(p), a.site or "home-backyard", telescope=a.telescope)
            elif a.source == "moon-mosaic":
                sid = fn(con, Path(p), a.site or "home-backyard", refresh=a.refresh)
            else:
                sid = fn(con, Path(p), a.site) if a.site else fn(con, Path(p))
            print(f"imported {p} -> session {sid}")
        except importers.Skip as s:
            print(f"skipped {p}: already imported ({s})")
        except ValueError as e:
            print(f"FAILED {p}: {e}")
    _auto(cfg, con)


def _auto(cfg, con, doc=None):
    """Apply online removals, then publish every new Moon image. Returns the edits document."""
    if doc is None:
        doc, src = edits.load(cfg)
        print(f"online edits: {src}")
    removed = edits.removed_sessions(doc)
    for sid in approvals.apply_removals(cfg, con, removed):
        print(f"removed online: session {sid} taken off the site")
    for rel in approvals.auto_publish(cfg, con, removed_keys=removed):
        print(f"published site/{rel}")
    return doc


def cmd_sessions(a, cfg):
    con = _con(cfg)
    for s in con.execute("SELECT s.*, (SELECT count(*) FROM assets WHERE session_id=s.id) n_assets,"
                         " (SELECT count(*) FROM observations WHERE session_id=s.id) n_obs FROM sessions s ORDER BY start_utc"):
        pub = "public" if s["public_approved_utc"] else "private"
        print(f"{s['id']:4}  {export._local(s['start_utc'])[:16]}  {s['instrument'] or '?':17} site={s['site_id'] or '?':13}"
              f" sky={s['sky'] or '?'} seeing={s['seeing'] or '?'} assets={s['n_assets']} obs={s['n_obs']} {pub}")
    for x in con.execute("SELECT id, session_id, kind, width, height, frames_captured, public_path FROM assets ORDER BY id"):
        print(f"   asset {x['id']}: session {x['session_id']} {x['kind']} {x['width']}x{x['height']}"
              f" frames={x['frames_captured'] or '?'} {x['public_path'] or 'private'}")


def cmd_session_set(a, cfg):
    con = _con(cfg)
    fields = {k: getattr(a, k) for k in ("site_id", "sky", "seeing", "transparency", "notes") if getattr(a, k) is not None}
    if a.seeing and a.seeing not in ("E", "VG", "G", "F", "P"):
        raise SystemExit("seeing uses the AL scale: E, VG, G, F, P")
    with con:
        n = con.execute(f"UPDATE sessions SET {', '.join(k + '=?' for k in fields)} WHERE id=?",
                        (*fields.values(), a.id)).rowcount
    print("updated" if n else "no such session")


def cmd_approve(a, cfg):
    con = _con(cfg)
    if a.kind == "session":
        ok = approvals.approve_session(cfg, con, a.id, "cli")
        print("session approved for the public journal" if ok else "no such session")
    else:
        print(f"asset {a.id} -> site/{approvals.approve_asset(cfg, con, a.id, 'cli')}")


def cmd_withdraw(a, cfg):
    con = _con(cfg)
    if a.kind == "session":
        print("session withdrawn" if approvals.withdraw_session(cfg, con, a.id, "cli") else "no such session")
    else:
        approvals.withdraw_asset(cfg, con, a.id, "cli")
        print(f"asset {a.id} withdrawn and its public file removed")


def cmd_remove(a, cfg):
    con = _con(cfg)
    if a.restore:
        approvals.restore_session(cfg, con, a.id, "cli")
        print(f"session {a.id} restored (published again)")
    else:
        print(f"session {a.id} removed from the site" if approvals.remove_session(cfg, con, a.id, "cli", a.reason)
              else "no such session")


def cmd_export(a, cfg):
    cat = Catalog.load()
    con = _con(cfg)
    doc, src = edits.load(cfg)
    print(f"online edits: {src}")
    if not a.dry_run:
        _auto(cfg, con, doc)
        for t in export.ensure_thumbs(con):
            print(f"thumbnail {t}")
        for f in export.ensure_full(con, cfg.approx_location()):
            print(f"full resolution {f}")
        for f in export.ensure_reports(con):
            print(f"session report {f}")
        for f in export.ensure_rights():
            print(f"credit and licence added: {f}")
    build = lambda: export.build(cat, con, cfg.approx_location(), doc if src != "none" else None,
                                 place_of=lambda site_id: places.published_place(cfg, site_id))
    files = build()
    if not a.dry_run:
        put = {"coordinates": export.ensure_coordinates(files["journal.json"]),
               "capture details": export.ensure_capture(files["journal.json"])}
        for what, where in put.items():
            for f in where:
                print(f"{what} written into {f}")
        if any(put.values()):
            files = build()                       # the JPEGs' sizes have changed
    changed = export.write(files, dry_run=a.dry_run)
    verb = "would change" if a.dry_run else "wrote"
    print(f"{verb}: {', '.join(changed) if changed else 'nothing (up to date)'}")
    j = files["journal.json"]["sessions"]
    print(f"journal: {len(j)} approved sessions, {sum(len(s['assets']) for s in j)} images")


def cmd_serve(a, cfg):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(cfgmod.SITE))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), handler)
    print(f"http://127.0.0.1:{a.port}/  (localhost only; Ctrl-C to stop)")
    srv.serve_forever()


def main(argv=None):
    ap = argparse.ArgumentParser(prog="lunar-observer", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init", help="create the data folder and database")
    sub.add_parser("validate-catalog", help="check the catalog and its counts")
    p = sub.add_parser("estimate", help="effort estimate per certification path")
    p.add_argument("--path"); p.add_argument("--json", action="store_true")
    p = sub.add_parser("import", help="import Moon Mosaic runs, DWARF stacks (a JPEG, or a capture folder copied from the DWARF),"
                       " ASIStudio stacks, or the terminator composites (their folder; re-run to update)")
    p.add_argument("source", choices=["moon-mosaic", "dwarf", "asistudio", "composite"]); p.add_argument("paths", nargs="+")
    p.add_argument("--site", help="site id (moon-mosaic defaults to home-backyard; dwarf has none)")
    p.add_argument("--telescope", help="asistudio: the telescope (ASIStudio doesn't record it)")
    p.add_argument("--refresh", action="store_true", help="moon-mosaic: re-read processing details of an imported run")
    sub.add_parser("sessions", help="list sessions and assets")
    p = sub.add_parser("session-set", help="set conditions or notes on a session")
    p.add_argument("id", type=int); p.add_argument("--site", dest="site_id"); p.add_argument("--sky")
    p.add_argument("--seeing"); p.add_argument("--transparency", type=int); p.add_argument("--notes")
    p = sub.add_parser("approve", help="approve a session or image for the public site")
    p.add_argument("kind", choices=["session", "asset"]); p.add_argument("id", type=int)
    p = sub.add_parser("withdraw", help="take a session or image off the public site")
    p.add_argument("kind", choices=["session", "asset"]); p.add_argument("id", type=int)
    p = sub.add_parser("remove", help="keep a session off the site from the Mac (normally: Remove on the website)")
    p.add_argument("id", type=int); p.add_argument("--reason"); p.add_argument("--restore", action="store_true")
    p = sub.add_parser("export", help="write the public JSON for the site")
    p.add_argument("--dry-run", action="store_true")
    p = sub.add_parser("serve", help="preview the site on localhost")
    p.add_argument("--port", type=int, default=8765)
    a = ap.parse_args(argv)
    cfg = None if a.cmd in ("validate-catalog", "estimate", "serve") else cfgmod.load()
    {"init": cmd_init, "validate-catalog": cmd_validate, "estimate": cmd_estimate, "import": cmd_import,
     "sessions": cmd_sessions, "session-set": cmd_session_set, "approve": cmd_approve, "withdraw": cmd_withdraw,
     "remove": cmd_remove, "export": cmd_export, "serve": cmd_serve}[a.cmd](a, cfg)


if __name__ == "__main__":
    main()
