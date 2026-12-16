from conftest import evidence, observe
from lunar_observer.progress import path_progress


def test_empty(cat, con):
    p = path_progress(cat, con, "lunar.visual")
    assert p["total"] == 0 and not p["complete"]


def test_only_verified_counts(cat, con):
    observe(con, "eye", 1)
    evidence(con, "lunar.ne.mare-crisium", "lunar.visual", 1, "captured")
    assert path_progress(cat, con, "lunar.visual")["total"] == 0
    with con:
        con.execute("UPDATE evidence SET state='verified'")
    assert path_progress(cat, con, "lunar.visual")["total"] == 1


def test_modality_rules(cat, con):
    """A telescope observation never counts for the binocular partial; imaging only for imaging."""
    observe(con, "telescope", 1)
    evidence(con, "lunar.bn.atlas", "lunar.binocular", 1, "verified")
    assert path_progress(cat, con, "lunar.binocular")["total"] == 0
    observe(con, "eye", 2)
    evidence(con, "lunar.ne.mare-crisium", "lunar.imaging", 2, "verified")
    assert path_progress(cat, con, "lunar.imaging")["total"] == 0


def test_figures_capped_at_four(cat, con):
    figs = [r["id"] for r in cat.requirements if r.get("choose")]
    for i, rid in enumerate(figs, start=1):
        observe(con, "eye", i)
        evidence(con, rid, "lunar.eyes-only", i, "verified")
    assert path_progress(cat, con, "lunar.eyes-only")["credits"] == 4


def test_substitute_counts_double(cat, con):
    observe(con, "eye", 1)
    evidence(con, "lunar.opt.full-moon", "lunar.visual", 1, "verified")
    p = path_progress(cat, con, "lunar.visual")
    assert p["substitute_credits"] == 2 and p["total"] == 2


def test_insufficient_does_not_count(cat, con):
    observe(con, "imaging", 1)
    evidence(con, "lunar2.091", "lunar2.imaging", 1, "insufficient")
    assert path_progress(cat, con, "lunar2.imaging")["total"] == 0
