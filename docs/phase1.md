# Phase 1: catalog, local log, static site

Status 2026-12-16: built, reviewed and live at https://harmonic-systems-home.github.io/lunar-observer/ (GitHub Pages, deployed by `.github/workflows/pages.yml` after the privacy check).

## What exists

| Part | Where | Notes |
|---|---|---|
| Programs and paths | `catalog/programs.json` | 8 certification paths; need-counts from the official documents |
| Requirements | `catalog/requirements/{lunar,lunar2,evo}.json` | 108 + 106 + 57 entries (baseline + optional substitutes); stable ids such as `lunar.bn.copernicus`, `lunar2.091`, `evo.12`; own-words summaries |
| Features | `catalog/features.json` | 208 names from the programs matched to the USGS/IAU Gazetteer (`program: true`), plus its 1,184 other near-side and limb features (no lettered satellite craters); 8 domes/chains with non-IAU names located via a nearby named feature (`feature-aliases.json`); tool: `tools/match_features.py` |
| Effort model | `catalog/effort.json` | Editable heuristics, see below |
| Database | `<data>/lunar-observer.sqlite` | Numbered migrations, backup before each; sessions, assets, observations, annotations, evidence, certifications |
| CLI | `lunar-observer` | init, validate-catalog, estimate, import, sessions, session-add/-set, observe, link, review, status, approve, export, serve |
| Site | `site/` | Progress, Requirements (filter by path/status/method/text), Journal, Effort, About; reads `site/data/*.json`; dark and red night modes; works from a subpath |
| Tests | `tests/` | 20 synthetic tests: counts, repeats, longitudes, modality rules, choose-4, substitutes, insufficient evidence, import idempotence and atomicity, export allowlist, estimates |

`validate-catalog` confirms: Eyes-Only 18, Binocular 64, Lunar 100, Lunar II 100 (tasks numbered exactly 1–100), Lunar Evolution 57 (1–57).

## Effort estimates

One target on a night of its own (setup + capture + target + processing, minutes): naked eye 2,
binoculars 7, DWARF 30, EdgeHD eyepiece 51, EdgeHD single target 80, EdgeHD Moon Mosaic 198.
Targets lit on the same night share the setup; a DWARF capture or a mosaic covers all of them.

The estimator picks a method per requirement and path: visual paths by level (naked eye, binoculars,
EdgeHD eyepiece); imaging paths use the DWARF for whole-disk tasks and features of 25 km or more,
the EdgeHD for smaller or narrow features (rilles, scarps, valleys, chains, ridges, single peaks, domes),
and a Moon Mosaic when four or more EdgeHD targets fall on the same night. Nights are grouped by an
approximate lunar age from each feature's longitude until Phase 3 brings real geometry.

| Path | At the instrument | Processing | Lighting windows |
|---|---|---|---|
| Lunar Eyes-Only | 0.6 h | – | 4 |
| Lunar Binocular | 4 h | – | 9 |
| Lunar visual | 15 h | – | 13 |
| Lunar imaging | 13 h | 6 h | 13 |
| Lunar II visual | 41 h | – | 20 + 4 events |
| Lunar II imaging | 33 h | 17 h | 20 + 4 events |
| Lunar Evolution visual | 32 h | – | 14 |
| Lunar Evolution imaging | 30 h | 8 h | 14 |

"At the instrument" includes writing descriptions, sketches and epoch reasoning. Weather is not included.

## Real data imported

Sessions 1–2: the two 2026-12-15 Moon Mosaic runs (sky clear, seeing P). Sessions 3–6: DWARF 3 stacks of
2026-12-12, -14, -15 (backyard patio) and -13 (common lawn), imported from the capture folders copied off the
DWARF: 16-bit stacked PNGs, with frame counts, gain and exposure from `shotsInfo.json` (400, 600, 600, 400 frames).
Published by Rick on the review page: sessions 1, 2 and 5. Sessions 3, 4 and 6 are private.
No observations or evidence yet.

## Still open

- Publish the 12-12, -13 and -14 DWARF stacks?
- Import the November Moon Mosaic runs too?
