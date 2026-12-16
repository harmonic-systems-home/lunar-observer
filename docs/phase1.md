# Phase 1: catalog, local log, static site

Status 2026-12-16: built and tested; waiting for Rick's review. GitHub Pages is not enabled yet.

## What exists

| Part | Where | Notes |
|---|---|---|
| Programs and paths | `catalog/programs.json` | 8 certification paths; need-counts from the official documents |
| Requirements | `catalog/requirements/{lunar,lunar2,evo}.json` | 108 + 106 + 57 entries (baseline + optional substitutes); stable ids such as `lunar.bn.copernicus`, `lunar2.091`, `evo.12`; own-words summaries |
| Features | `catalog/features.json` | 208 names matched to the USGS/IAU Gazetteer; 8 domes/chains with non-IAU names located via a nearby named feature (`feature-aliases.json`); tool: `tools/match_features.py` |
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

## Real data imported (private)

Sessions 1–2: the two 2026-12-15 Moon Mosaic runs (sky clear, seeing P). Sessions 3–5: DWARF stacks of
2026-12-12, -14, -15 (site and frame counts not yet known). No observations, evidence or approvals yet.

## For Rick to decide

- Approve the 2026-12-15 mosaic(s) and the DWARF stacks for the public journal (`approve session` / `approve asset`).
- Which site the DWARF stacks came from, and their frame counts if the DWARF folders show them.
- Enable GitHub Pages (Actions deploy of `site/`) once the local preview looks right.
- Whether to import the November Moon Mosaic runs too.
