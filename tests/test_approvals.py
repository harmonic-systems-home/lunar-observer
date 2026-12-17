import json
from lunar_observer import approvals, review_page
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


def test_review_page_renders_with_token(con, tmp_path):
    page = review_page._page(Config(data_dir=tmp_path), con, "TOKEN123")
    assert 'name="token" value="TOKEN123"' in page and "Publish this session" in page
