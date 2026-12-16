def test_catalog_valid(cat):
    assert cat.validate() == []


def test_baseline_counts(cat):
    assert {p: cat.baseline_credits(p) for p in cat.paths} == {
        "lunar.eyes-only": 18, "lunar.binocular": 64, "lunar.visual": 100, "lunar.imaging": 100,
        "lunar2.visual": 100, "lunar2.imaging": 100, "evo.visual": 57, "evo.imaging": 57}


def test_lunar_levels(cat):
    lv = [r["level"] for r in cat.requirements if r["program"] == "lunar" and not r.get("substitute")]
    assert (lv.count("naked-eye"), lv.count("binocular"), lv.count("telescope")) == (26, 46, 36)  # 26 = 14 + 12 figures (any 4)
    assert len([r for r in cat.requirements if r["program"] == "lunar" and r.get("substitute")]) == 9


def test_repeats_keep_distinct_lighting(cat):
    """Same target under different lighting stays separate requirements."""
    tycho = [r for r in cat.requirements if r["program"] == "evo" and r["name"] == "Tycho"]
    assert len(tycho) == 2 and {r["lighting"]["class"] for r in tycho} == {"terminator", "midday"}
    rr = [r for r in cat.requirements if r["program"] == "lunar2" and r.get("repeat_of") == "Rupes Recta"]
    assert {r["lighting"]["class"] for r in rr} == {"sunrise", "sunset"}


def test_feature_longitudes_east_positive(cat):
    f = cat.feature_by_name
    assert f["Mare Crisium"]["gazetteer"]["sel_lon"] > 50      # east limb
    assert f["Grimaldi"]["gazetteer"]["sel_lon"] < -60         # west limb
    assert all(-180 <= x["gazetteer"]["sel_lon"] <= 180 for x in cat.features if x.get("gazetteer"))
