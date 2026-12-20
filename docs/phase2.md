# Phase 2: photographic evidence

Status 2026-12-16: built and tested; waiting for Rick's review.

## Capture adapters

| Source | Command | What it reads | Left empty on purpose |
|---|---|---|---|
| Moon Mosaic | `import moon-mosaic <run folder>` (`--refresh` re-reads processing details) | Run log entry, `processing/stitch.json`, per-tile `captures/session.ndjson` | PSS's actual stacked count (PSS doesn't report it) |
| DWARF 3 | `import dwarf <capture folder copied off the DWARF>` | 16-bit `stacked-16_*.png`, `shotsInfo.json` (frames taken/stacked, exposure, gain), `stacked.jpg` EXIF time | — |
| ASIStudio | `import asistudio <stacked JPEG/PNG/TIFF> [--telescope ...]` | The `<prefix>-CapObj.*.txt` capture settings, stack percent from the output name or ASIVideoStack's FITS header | Telescope (not recorded); stacked count (only the percent setting) |

Moon Mosaic stacking: Celestron-Workbench's `moon_process.py` has PSS stack the best quarter of each tile's
recorded frames (since 2026-10-31; the app saves only the sharpest frames since 2026-12-02, so the PSS percent
is scaled to match). The importer records that setting per tile (for example 43–44 of 174–176 recorded frames)
and the site shows it as a setting, not a measured count.
Since 2026-12-19 the runs are stacked and stitched by Celestron-Workbench's own Rust tools, at the same best
quarter; `processing/stitch.json` names the `stacker` and the `stitcher` (none recorded means Hugin).

ASIStudio quirk: ASICap writes `StartCapture` with a `Z` but in local time, with `TimeZone` giving the offset.
The importer converts it and checks it against the UTC file-name prefix; if they disagree it uses the file name.
The only ASIStudio captures on the Express drive (2026-11-10/11) are of Saturn, so none were imported.

## Review page (local only)

`uv run lunar-observer review-page` → http://127.0.0.1:8792/. Each image has a page ("Mark features and link evidence"):

1. **Mark** features by clicking the image (Fit or Full size); pick the feature from the catalog list or type a label.
   Markers are stored as fractions of the stored image, so they line up on every scaled copy. Images are never
   rotated by EXIF (making a public copy refuses an EXIF-rotated source); the run's orientation note is shown.
2. **Confirm** each marker you're sure of. Unconfirmed markers stay private.
3. **Record the observation**: one imaging observation per image, with the marked features. Nothing is created
   until you click; new markers are added only when you click again.
4. **Link** requirements: the page lists requirements naming the observed features, on paths where imaging counts
   (imaging certificates first; the regular Lunar path accepts some imaging, limit unconfirmed). Whole-Moon tasks
   can be linked by id. A link starts as *captured, pending review*.
5. **Review**: verified / insufficient (needs a reason) / submitted / accepted. A counting state is refused while
   the requirement's asked-for evidence is missing (written description, epochs, site rationale, image or sketch).

## Public output

- Confirmed markers on published images appear on the journal behind a "Show labelled features" button.
- A labelled SVG copy (`images/journal/annotated/*.svg`) references the public JPEG and draws the markers, with the
  credit line; the JPEG itself is never altered.
- Progress counts only verified, submitted or accepted evidence, per path, as before.

## Invariants (tests)

Duplicate imports are skipped (checksum or source id); a failed import changes nothing; markers outside the image
or for unknown features are refused; markers alone create no observation and no evidence; imaging evidence can't
be linked to visual-only paths; evidence can't count while incomplete; submitted evidence can't be unlinked;
only confirmed markers on approved images are public; EXIF-rotated sources are refused. 39 tests, synthetic data.
