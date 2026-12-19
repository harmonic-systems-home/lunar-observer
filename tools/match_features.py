"""Match catalog feature names to the USGS/IAU Gazetteer of Planetary Nomenclature.

    uv run --with pyshp tools/match_features.py <MOON_nomenclature_center_pts.dbf>

Writes catalog/features.json and prints the names that did not match exactly.
It holds the features the programs' requirements name ("program": true), then
every other near-side and limb feature in the Gazetteer (longitude within
NEAR_LON of the meridian; "program": false), so the photo finder, the viewer and
markers know them too. Lettered satellite craters are included only when a
requirement names them. Hand decisions live in catalog/feature-aliases.json
(catalog name -> Gazetteer name, or null for "no Gazetteer entry").
Longitudes are converted from the Gazetteer's 0-360 east to -180..180 east.
"""
import json, sys, unicodedata, re
from pathlib import Path
import shapefile

ROOT = Path(__file__).resolve().parent.parent
CAT = ROOT / "catalog"
NEAR_LON = 98  # degrees: the near side plus the limb that libration brings into view

def key(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", s.lower())

def entry(d):
    lon = d["center_lon"] - 360 if d["center_lon"] > 180 else d["center_lon"]
    return {"name": d["clean_name"], "id": int(d["link"].rsplit("/", 1)[1]), "type": d["type"].split(",")[0],
            "sel_lat": round(d["center_lat"], 4), "sel_lon": round(lon, 4),
            "diameter_km": round(d["diameter"], 2) if d["diameter"] else None, "approval": d["approval"]}

def main(dbf):
    r = shapefile.Reader(dbf=open(dbf, "rb"))
    names = [f[0] for f in r.fields[1:]]
    gaz, records = {}, [dict(zip(names, rec)) for rec in r.iterRecords()]
    for d in records:
        gaz.setdefault(key(d["clean_name"]), d)
        gaz.setdefault(key(d["name"]), d)
    aliases = json.loads((CAT / "feature-aliases.json").read_text()) if (CAT / "feature-aliases.json").exists() else {}
    wanted = sorted({f for p in ("lunar", "lunar2", "evo")
                     for req in json.loads((CAT / "requirements" / f"{p}.json").read_text())
                     for f in req.get("features", [])})
    out, missing = [], []
    for name in wanted:
        target = aliases.get(name, name)
        near = None
        if isinstance(target, dict):
            near, target = target, target["near"]
        if target is None:
            out.append({"id": key(name), "name": name, "program": True, "gazetteer": None}); continue
        d = gaz.get(key(target))
        if not d:
            missing.append(name); continue
        out.append({"id": key(name), "name": name, "program": True, "gazetteer": entry(d)})
        if near:
            out[-1]["gazetteer"]["diameter_km"] = None
            out[-1].update(approximate=True, note=near["note"])
    # A feature a requirement names is listed once, under the program's spelling.
    have = {f["gazetteer"]["id"] for f in out if f["gazetteer"] and not f.get("approximate")}
    ids = {f["id"] for f in out}
    extra = []
    for d in sorted(records, key=lambda d: key(d["name"])):
        g = entry(d)
        if g["type"] == "Satellite Feature" or abs(g["sel_lon"]) > NEAR_LON or g["id"] in have:
            continue
        if key(d["name"]) in ids:
            print("skipped, name already used:", d["name"]); continue
        ids.add(key(d["name"]))
        extra.append({"id": key(d["name"]), "name": d["name"], "program": False, "gazetteer": g})
    (CAT / "features.json").write_text(json.dumps({
        "source": "USGS/IAU Gazetteer of Planetary Nomenclature, MOON_nomenclature_center_pts (public domain)",
        "frame": "selenographic (planetocentric) sel_lat; sel_lon east-positive, -180..180 (converted from 0-360 E)",
        "features": out + extra}, indent=1, ensure_ascii=False) + "\n")
    print(f"{len(out)} program features matched, {len(extra)} others added, {len(missing)} missing:")
    for m in missing: print("  ", m)

if __name__ == "__main__":
    main(sys.argv[1])
