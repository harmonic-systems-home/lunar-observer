import pytest
from lunar_observer import db
from lunar_observer.catalog import Catalog


@pytest.fixture(scope="session")
def cat():
    return Catalog.load()


@pytest.fixture
def con(tmp_path):
    path = tmp_path / "t.sqlite"
    db.migrate(path)
    c = db.connect(path)
    with c:
        c.execute("INSERT INTO sites VALUES ('home-backyard','Synthetic home','Somewhere, CA',NULL)")
        c.execute("INSERT INTO sessions (id, site_id, start_utc, instrument, source, created_utc)"
                  " VALUES (1,'home-backyard','2030-01-01T03:00:00Z','dwarf','test','2030-01-01T00:00:00Z')")
    return c


def observe(con, modality, oid):
    with con:
        con.execute("INSERT INTO observations (id, session_id, modality, created_utc) VALUES (?,1,?, 'x')", (oid, modality))


def evidence(con, req, path, oid, state):
    with con:
        con.execute("INSERT INTO evidence (requirement_id, path_id, observation_id, state, created_utc)"
                    " VALUES (?,?,?,?,'x')", (req, path, oid, state))
