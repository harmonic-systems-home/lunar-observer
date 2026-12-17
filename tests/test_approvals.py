import json
from lunar_observer import approvals
from lunar_observer.config import Config


def test_session_approve_withdraw_logged(con, tmp_path):
    cfg = Config(data_dir=tmp_path)
    assert approvals.approve_session(cfg, con, 1, "test")
    assert con.execute("SELECT public_approved_utc FROM sessions WHERE id=1").fetchone()[0]
    assert approvals.withdraw_session(cfg, con, 1, "test")
    assert con.execute("SELECT public_approved_utc FROM sessions WHERE id=1").fetchone()[0] is None
    log = json.loads((tmp_path / "approvals" / "published.json").read_text())
    assert [e["action"] for e in log] == ["approve-session", "withdraw-session"]


def test_withdraw_asset_removes_file(con, tmp_path):
    cfg = Config(data_dir=tmp_path)
    site = tmp_path / "site"
    (site / "images").mkdir(parents=True)
    (site / "images" / "x.jpg").write_bytes(b"x")
    with con:
        con.execute("INSERT INTO assets (id, sha256, session_id, kind, original_path, provenance, public_path, public_approved_utc)"
                    " VALUES (7,'abc',1,'stack','/nowhere.jpg','{}','images/x.jpg','2030-01-01')")
    approvals.withdraw_asset(cfg, con, 7, "test", site_dir=site)
    assert not (site / "images" / "x.jpg").exists()
    assert con.execute("SELECT public_path FROM assets WHERE id=7").fetchone()[0] is None


def test_auto_publish_skips_removed(con, tmp_path, monkeypatch):
    from lunar_observer import export
    monkeypatch.setattr(export, "make_public_image", lambda src, dest, approx=None: dest.parent.mkdir(parents=True, exist_ok=True) or dest.write_bytes(b"j"))
    monkeypatch.setattr(export, "ensure_thumbs", lambda con, site_dir=None: [])
    cfg = Config(data_dir=tmp_path)
    site = tmp_path / "site"
    with con:
        con.execute("INSERT INTO sessions (id, start_utc, instrument, source, created_utc) VALUES (2,'2030-01-02T03:00:00Z','dwarf','t','x')")
        for aid, sid in ((1, 1), (2, 2)):
            con.execute("INSERT INTO assets (id, sha256, session_id, kind, original_path, provenance, capture_utc)"
                        " VALUES (?,?,?,'stack','/x.png','{}','2030-01-01T03:00:00Z')", (aid, f"h{aid}", sid))
    approvals.remove_session(cfg, con, 2, "test", "duplicate")
    assert len(approvals.auto_publish(cfg, con, site)) == 1
    assert con.execute("SELECT public_approved_utc FROM sessions WHERE id=1").fetchone()[0]
    assert con.execute("SELECT public_path FROM assets WHERE id=2").fetchone()[0] is None
    assert approvals.auto_publish(cfg, con, site) == []          # nothing twice


def test_auto_publish_skips_sessions_removed_online(con, tmp_path, monkeypatch):
    from lunar_observer import export
    monkeypatch.setattr(export, "make_public_image", lambda src, dest, approx=None: dest.parent.mkdir(parents=True, exist_ok=True) or dest.write_bytes(b"j"))
    monkeypatch.setattr(export, "ensure_thumbs", lambda con, site_dir=None: [])
    cfg = Config(data_dir=tmp_path)
    with con:
        con.execute("UPDATE sessions SET external_id='dwarf:x' WHERE id=1")
        con.execute("INSERT INTO assets (id, sha256, session_id, kind, original_path, provenance, capture_utc)"
                    " VALUES (1,'h1',1,'stack','/x.png','{}','2030-01-01T03:00:00Z')")
    assert approvals.auto_publish(cfg, con, tmp_path / "site", removed_keys={"dwarf:x"}) == []
    assert len(approvals.auto_publish(cfg, con, tmp_path / "site")) == 1
    assert approvals.apply_removals(cfg, con, {"dwarf:x"}, tmp_path / "site") == [1]
    assert con.execute("SELECT public_path FROM assets WHERE id=1").fetchone()[0] is None
