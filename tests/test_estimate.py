from lunar_observer import estimate as est


def test_method_order_matches_expectation(cat):
    """Naked eye < binoculars < DWARF < EdgeHD single target < EdgeHD mosaic, for one target alone."""
    cost = dict(est.method_order(cat))
    assert cost["eye"] < cost["binocular"] < cost["dwarf"] < cost["evolution-single"] < cost["evolution-mosaic"]


def test_small_and_narrow_features_go_to_edgehd(cat):
    assert est.imaging_method(cat, cat.req["lunar.ts.rima-hyginus"])[0] == "evolution-single"
    assert est.imaging_method(cat, cat.req["lunar.ts.cassini-b"])[0] == "evolution-single"
    assert est.imaging_method(cat, cat.req["lunar.bn.copernicus"])[0] == "dwarf"


def test_approx_age_sides(cat):
    east, _ = est.approx_age(cat, cat.req["lunar2.076"])    # Mare Crisium: early in the lunation
    west, _ = est.approx_age(cat, cat.req["lunar2.069"])    # Wargentin: late
    assert east < 5 < 11 < west


def test_estimates_cover_every_baseline_item(cat):
    for p in cat.paths:
        e = est.estimate(cat, p)
        assert len(e["items"]) == cat.baseline_credits(p)
        assert e["total_at_scope_min"] > 0
