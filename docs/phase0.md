# Phase 0: discovery

Status as of 2026-12-16. Covers what the brief ([brief.md](brief.md)) calls Phase 0: the existing
tooling, where the data is, the official sources, the baseline counts and the
questions still open.

## Decisions

| Topic | Decision |
|---|---|
| Repo | `harmonic-systems-home/lunar-observer`, public |
| Private data | `/Volumes/Express2T/Astrophotography/Lunar Observer/` on the Express drive, beside the Moon Mosaic, DWARF 3 and ASIStudio folders. No private `-data` repo; the NAS may back it up. The path is set in `config/lunar-observer.local.toml`, never hard-coded. |
| Home site | Read from Celestron-Workbench's `config/site.local.toml` (git-ignored there). Coordinates are never written into this repo or its public output. |
| Official sources | Downloaded to `<data>/reference/astroleague/`, with `SOURCES.json` giving the URL, retrieval date, size and SHA-256 of each. Not redistributed. |

## Existing tooling this builds on

- **Celestron-Workbench** (public): the Moon Mosaic app, `scripts/moon_process.py`
  (Planetary System Stacker, then Hugin) and `scripts/moon_finish.py` (JPEG,
  report.pdf and the run log). Its privacy rules, `privacy-check.sh`, pre-commit
  hook and CI are copied here. Its 2026-11-20 policy for publishing the owner's
  own Moon images (CC0, location rounded to whole degrees, serials removed,
  stacking metadata kept) is the starting point for public derivatives here.
- **Vibe-Dashboard**: a static `index.html` reading generated JSON on GitHub
  Pages. Its launchd pattern runs the job from a separate clone in
  `~/Library/Application Support/launchd-jobs/<repo>/`, because launchd can't
  read the Express drive without Full Disk Access. Any scheduled job here has
  to account for that, since the private data is on the Express drive too.
- Python scripts in Celestron-Workbench run under `uv` with inline
  dependencies. Skyfield isn't installed anywhere yet.

## Real data located

| Source | Where | Notes |
|---|---|---|
| Moon Mosaic runs | `Astrophotography/Moon Mosaic/<YYYY-MM-DD_HH-MM>/` | `captures/run-record.json`, `session.ndjson`, `processing/stitch.json`, the TIFF/JPEG, `report.pdf` |
| Moon Mosaic run log | `Astrophotography/Moon Mosaic/Run log.json` | `equipment`, `issues` and `runs` (28), keyed by folder; Moon altitude, phase, exposure, gain, frames per tile, stitch results. `conditions` and `outcome` are hand-entered and empty for 2026-12-15. |
| 2026-12-15 mosaics | `2026-12-15_20-04` and `2026-12-15_20-07` | ASI482MC, 1.5 ms, gain 195, 70 frames per tile, 13 of 17 tiles, Moon about 31° up, 40% lit, age 6.7 days |
| DWARF comparison shots | `DWARF_*.jpg` / `.fits` inside several November Moon Mosaic runs | 2026-11-19, -23, -25 |
| DWARF 3 library | `Astrophotography/DWARF 3/Astronomy/` | Latest Moon raw is 2026-10-24 |
| 2026-12-15 DWARF stack | Apple Photos (stack); DWARF device (raw frames) | Not on disk yet; needs export |
| ASIStudio | `Astrophotography/ASIStudio/` | Only 2026-11-10..12 (M31), no lunar sessions |

## Official sources (retrieved 2026-12-16)

| Program | Documents | Version |
|---|---|---|
| Lunar | rules page; checklist PDF + XLSX; "Figures on the Moon" pareidolia PDF | checklist v20250811; figures 2024-08 |
| Lunar II | rules page; target list PDF, XLS, DOC | The PDF is served from a 2023/06 upload path, but all three files were created in 2005–2006 and their text matches |
| Lunar Evolution | rules page; checklist PDF + XLSX | v3 (2024-06) |

## Baseline counts, verified against the documents

**Lunar (checklist v20250811):** 100 observations.

- 18 naked-eye: 4 phase/earthshine tasks, **any 4 of 12** pareidolia figures, 10 maria.
- 46 binocular: 7 (rays, Mare Vaporum, paludes, sinus), then craters grouped as
  about 4 days (8), 7 days (14), 10 days (14) and 14 days (3).
- 36 telescope: 16 "research the best time" features, then craters grouped as
  about 4 days (6), 7 days (5), 10 days (6) and 14 days (3).
- Optional activities, each worth 2 observations: **9 listed** (5 eyes-only,
  2 binocular, 2 telescope). The rules page says 10.
- Certifications: Eyes-Only (the 18, no optics), Binocular (the 18 + 46, no
  telescope), Regular visual (100, any instrument, some imaging allowed),
  Imaging (all 100 through imaging, "I" suffix). One pin.
- Falling back to a larger instrument is allowed (naked-eye → binocular →
  telescope), but not for the partial certifications' instrument limits.

**Lunar II (target list):** 100 numbered tasks; requires Lunar first.

- 1–3: full-Moon nearside map (one activity, 3 credits).
- 4–70: targets with a written description (67).
- 71–82: targets with a sketch; 72–73 Clavius and 78–79 Montes Jura are 2 credits each.
- 83 earthshine; 84–85 libration (2 credits); 86 conjunction.
- 87–94: four targets, each under two lighting conditions (Byrgius A, Proclus,
  Rupes Recta, Tycho).
- 95–97: Tranquility Base plus two other mission sites, with mission notes.
- 98: occultation, 1 credit, or 2 if ingress and egress are both logged.
- 99–100: lunar eclipse (2 credits).
- Optional OPT-A…F substitute for 1 or 2 credits each.
- Visual path: written descriptions for about three-quarters and sketches for
  about one-quarter. Imaging path: every task documented by image.
- Rule 4: automation may steer only to the Moon; charts may not identify
  features or steer to them.

**Lunar Evolution (checklist v3):** 57 numbered entries; requires Lunar first.

- 1–50 features; 51–57 Apollo sites (6 sites, Apollo 16 twice).
- Repeats under different lighting: Copernicus 11/12, Furnerius 18/19,
  Kepler 28/29, Proclus 42/43, Tycho 48/49, Apollo 16 55/56. The second entry
  is "mid-day" (a lunation day); the others list "best days" as two lunation
  days (morning and evening terminator).
- Each entry records estimated epoch, actual epoch and reasoning.
- Up to 5 non-Apollo features may be swapped for features of the same epoch.
- Visual: sketch or image at least one feature per epoch plus every Apollo
  site, descriptions for all. Imaging: image all objects.

The 257 total in the brief (100 + 100 + 57) is confirmed as numbered or credited
entries, not unique features.

## Questions for the coordinators

Draft only. Nothing is sent without Rick.

Lunar and Lunar Evolution (Charles Allen):

1. The rules page says 10 optional activities, but checklist v20250811 lists 9. Is one missing, or is the page out of date?
2. For the **Imaging** certification ("all 100 through imaging"), can optional activities that aren't imaging tasks (estimating the third quarter, the dime comparison, reading newsprint) substitute? Or must substitutes for imaging also be imaged?
3. Regular visual "may include some observations done through imaging": is there a limit?
4. Is a smart telescope such as the DWARF 3 (it finds the Moon on its own) acceptable for the Imaging certification and for the telescope-level objects?
5. Lunar Evolution: is there an imaging certificate with an "I" suffix, as for Lunar and Lunar II? The page describes two ways to earn it but doesn't say whether both can be earned.
6. Is a public web gallery with per-image annotations an acceptable submission format for Lunar Evolution, as it is for Lunar?

Lunar II (Jack Fitzmier):

7. Moon Mosaic steers the mount across a grid of tiles over the whole Moon, not to particular features. Does that fit rule 4 ("steering to the Moon itself")? A planner that suggests when to look at a feature, with no steering, should be fine; please confirm.
8. Task 98 can count 2 if both ingress and egress are logged. Does the extra credit reduce how many other tasks are needed (so that 99 numbered tasks reach 100)?
9. On the imaging path, can tasks 1–3 (full-Moon sketch map) be met with an annotated full-Moon image?
10. Is the 2006 target list (served as the 2023 PDF) still current?

## Answers from Rick (2026-12-16)

- **Binoculars:** Nikon Monarch M7 8×42, 8.3° field.
- **Prior certificates:** none (no Lunar certificate yet, no 2019 Apollo 50th). Lunar comes first; Lunar II and Lunar Evolution evidence can be gathered early but can't be submitted until Lunar is awarded.
- **Public identity:** Rick Wilson, Pleasanton CA, member of [Tri-Valley Stargazers](https://trivalleystargazers.org/).
- **Sites:** the backyard patio and a common lawn about four houses away, both with the DWARF. Rough horizon profiles (private) were fitted from one iPhone photo each, calibrated on the Moon's computed position: toward the southwest the trees and rooflines stand about 20–28° high, with gaps down to about 12° (backyard) and 14° (lawn). The compass headings were 2–3° off.
- **Publishing setting photos:** allowed, one by one with Rick's approval, with the location rounded to whole degrees. Purpose: show that lunar observing works from a townhouse patio with trees and rooftops in the way; the About page should make this point.
- **DWARF stacks:** 2026-12-12, -14 and -15 exported from Photos and staged in the private inbox. Their frame counts aren't in the EXIF.
- **2026-12-15 conditions:** sky clear, seeing poor (turbulent), now recorded in the Moon Mosaic run log.

## Next: Phase 1 plan

1. `catalog/`: normalized requirements for the three programs (YAML, stable IDs such as `lunar:ne-maria-crisium`, `lunar2:087`, `evo:12`), with credit, groups, substitutions, lighting class, modality and source revision. Short summaries in our own words. A `validate-catalog` command checks the counts above.
2. Features cross-referenced to the USGS/IAU Gazetteer (download versioned; resolve fuzzy matches by hand, flagging source spellings that differ from the Gazetteer, such as Lunar II's "Rima Aridaeus" (Ariadaeus) and "Humboltianum" (Humboldtianum)).
3. SQLite store in the data folder with migrations, and a JSON export.
4. CLI: `init`, `validate-catalog`, `import --source moon-mosaic`, manual observation entry, `export --public --dry-run`.
5. Static site in `site/`, deployed by a GitHub Pages workflow (`docs/` holds the project notes): programs and progress per certification path, plus the journal, from the public JSON.
