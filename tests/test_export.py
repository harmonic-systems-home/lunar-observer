import json
from conftest import evidence, observe
from lunar_observer import export


def test_private_fields_never_exported(cat, con):
    with con:
        con.execute("INSERT INTO assets (sha256, session_id, kind, original_path, provenance) VALUES"
                    " ('abc',1,'stack','/Users/someone/private/path.jpg','{\"secret\": 1}')")
        con.execute("UPDATE sessions SET public_approved_utc='2030-01-02T00:00:00Z'")
    observe(con, "imaging", 1)
    evidence(con, "lunar.bn.atlas", "lunar.imaging", 1, "verified")
    text = json.dumps(export.build(cat, con))
    for bad in ("/Users/", "original_path", "provenance", "Synthetic home", "secret"):
        assert bad not in text


def test_unapproved_sessions_hidden(cat, con):
    files = export.build(cat, con)
    assert files["journal.json"]["sessions"] == []


def test_dry_run_writes_nothing(cat, con, tmp_path):
    changed = export.write(export.build(cat, con), dest=tmp_path / "data", dry_run=True)
    assert changed and not (tmp_path / "data").exists()
