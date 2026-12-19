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
full-resolution copy in `site/images/journal/full/` (same sanitizing, credit and rounded location; JPEG quality 92)
for anyone who wants it as wallpaper; the journal links each image's largest copy.
Moon Mosaic's session report (`report.pdf`) is published beside a public mosaic in `site/images/journal/reports/`,
only after its text and metadata pass a check for coordinates, local paths and email addresses (the
2026-11-17 report, for one, prints the home site's coordinates and is never published); the privacy check
scans committed PDFs the same way. The reports give the site as "Home" and the Moon's altitude and azimuth at
the time, which places the observer only to about the town, the same as the published region. `lunar-observer remove <session>` keeps
a duplicate or defective one off for good. Photos that show the neighbourhood or the observing setting are
published only with Rick's individual approval.
The privacy check accepts an image's latitude/longitude only when both are whole degrees, and blocks any
other location field (altitude, GPS time, accuracy, XMP/IPTC places). The compass heading is allowed.

**Exception: the Moon's coordinates** (Rick's decision, 2026-12-19). The coordinate reference published with a
Moon image (`geo` in `journal.json`: libration, distance, lunar north's direction, time) is calculated from the real
site, not the rounded one, because the grid and the measuring tools need it. These values depend on the observing
site, so they are limited to 3 decimals for the libration, 2 for lunar north's direction and 1 for the distance.
Image metadata and every stated position stay at whole degrees.

## Automated checks

- `scripts/privacy-check.sh` scans files for coordinate-like values, private IPs, MAC addresses, serials, personal email addresses and image GPS metadata.
- `.githooks/pre-commit` runs it on staged files (`git config core.hooksPath .githooks`).
- CI runs it on every push and pull request.

For a deliberate match, such as an example in documentation, put `privacy-check: allow` on the same line.
