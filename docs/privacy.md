# Privacy

This repository and its GitHub Pages site are public. The observing data behind them is not.

## What stays out of the repo

| Category | Examples |
|---|---|
| Observing location | Home latitude/longitude and elevation, exact portable sites, horizon details that identify the house |
| Image metadata | EXIF/XMP GPS, FITS site keywords, device and camera serial numbers |
| Originals | SER videos, raw frames, TIFFs, full-size stacks, Moon Mosaic run folders |
| Private records | The local database, import logs, submission packets, contact details |
| Official worksheets | The AL checklists and target lists (linked, summarized, never copied) |
| Credentials | API keys and tokens (1Password, cached in the Keychain; never in JS, JSON, logs or commits) |

## Where it lives instead

- **Data folder** (`data_dir` in `config/lunar-observer.local.toml`): the database, imports, reference copies of official documents. Currently on the Express drive; may be backed up to the NAS.
- **Site:** read from Celestron-Workbench's git-ignored `config/site.local.toml`. Public output uses only a region label.
- **Fixtures:** synthetic data only, clearly marked, never counted as progress.

## Published images

Public derivatives follow Celestron-Workbench's 2026-11-20 rule for the owner's own Moon images:
location rounded to whole degrees (or removed) in every metadata field, altitude removed,
serial numbers and unique identifiers removed, capture time and stacking details kept.
`approve asset` removes the original location and writes back the home site rounded to whole degrees
(38°N 122°W, about 100 km), and the journal shows the same rounded position, so viewers can tell where the
Moon was seen from and how it was oriented. Altitude, GPS time and finer digits are never published.
Every published image (and thumbnail) carries the credit and licence in EXIF and XMP: Artist and creator
"Rick Wilson", copyright notice, and CC BY 4.0 (`XMP-cc:License`, `xmpRights:WebStatement`).

Moon images (DWARF, Moon Mosaic and ASIStudio stacks) and their sessions are published automatically, at most
2000 px on the long side, in `site/images/` (Rick's decision, 2026-12-16). A larger original also gets a
full-resolution copy in `site/images/journal/full/` (same sanitizing, credit and rounded location)
to measure from or use as wallpaper; the journal links each image's largest copy. It keeps the original JPEG's exact
picture data: every embedded detail is removed except the colour profile, camera, capture time and exposure
(`export.KEEP_EXIF`), and the image isn't compressed again.
Moon Mosaic's session report (`report.pdf`) is published beside a public mosaic in `site/images/journal/reports/`,
only after its text and metadata pass a check for coordinates, local paths and email addresses (the
2026-11-17 report, for one, prints the home site's coordinates and is never published); the privacy check
scans committed PDFs the same way. The reports give the site as "Home" and the Moon's altitude and azimuth at
the time, which places the observer only to about the town, the same as the published region. `lunar-observer remove <session>` keeps
a duplicate or defective one off for good. Photos that show the neighbourhood or the observing setting are
published only with Rick's individual approval.
The privacy check accepts an image's latitude/longitude only when both are whole degrees, and blocks any
other location field (altitude, GPS time, accuracy, XMP/IPTC places). The compass heading is allowed.

**The Moon's coordinates** (Rick's decision, 2026-12-19). Libration, distance and the direction of the zenith depend
on where a picture was taken. The records on the Mac keep the real place. `export` calculates the published values
again (`places.py`, `facing.py`):

- from a **private place** (Rick's home, someone else's home): as seen from that place's fixed reference point,
  within 1 km of it. That changes libration by about 0.0001° and the zenith's direction by about 0.01°.
- from a **public place**: as seen from the place itself.

A site is private unless `sites.toml` in the data folder says it's public, and an unlisted site stops the export.
The point itself is published with each Moon picture (`observer_lat`, `observer_lon` in `journal.json` and in the JPEG's
XMP). The real place, and the point's distance and direction from it, are not. The point is fixed because rounding, or a new
offset each time, would average out to the real place as pictures are added. EXIF GPS fields, and photos of anything else, stay at whole degrees. The
public statement is on the About page and in [moon-coordinates.md](moon-coordinates.md).

Moon Mosaic's session reports don't do this yet: they give the Moon's altitude, azimuth and tilt, to 0.1°, from
the real site. Pictures aren't altered either, so one turned zenith up shows the real zenith. Rick accepts both.

**Plan page forecast**: the visitor's browser asks Open-Meteo for the cloud forecast at the published reference point
(the one used most often in `journal.json`, to 0.01°). Nothing else is sent, and no new location is published: the point is
already public, and the Clear Outside link on the page uses the same point.

**Contact address** (Rick's decision, 2026-12-19): the email address on the Contact page is published on purpose. It's an
address for this work; the personal one it forwards to is private. It's set in
one place, `CONTACT_EMAIL` in `site/app.js`.

## Automated checks

- `scripts/privacy-check.sh` scans files for coordinate-like values, private IPs, MAC addresses, serials, personal email addresses and image GPS metadata.
- `.githooks/pre-commit` runs it on staged files (`git config core.hooksPath .githooks`).
- CI runs it on every push and pull request.

For a deliberate match, such as an example in documentation, put `privacy-check: allow` on the same line.
