# Capture details of the pictures

How each picture was captured, under the same names wherever it is written. Only what is known is there; nothing is
estimated. Pixels aren't touched.

| Where | What |
|---|---|
| Moon Mosaic run (private) | `capture` in `processing/finish.json`, and the run's JPEG, written by Celestron-Workbench |
| On the website | `capture` on each asset in `site/data/journal.json` |
| In the public JPEGs | XMP, namespace `https://harmonic-systems-home.github.io/lunar-observer/ns/capture/1/`, prefix `capture`, apart from the coordinates ([moon-coordinates.md](moon-coordinates.md)) |
| Also in the public JPEGs | EXIF `Model` (camera), `ExposureTime` (only if every tile had the same), `FocalLength`, `ISO` (if the camera reported one) |

| Field | Meaning |
|---|---|
| `camera`, `telescope` | Their names |
| `aperture_mm`, `focal_length_mm` | The telescope's own, not measured |
| `exposure_ms`, `gain` | Per frame; gain in the camera's own units |
| `tiles` | Tiles stacked into the mosaic |
| `frames_recorded` | Frames recorded, per tile for a mosaic |
| `frames_saved` | Frames the app kept, the sharpest, per tile |
| `frames_stacked` | Frames averaged, per tile. Only the stacker's own count, never one worked out from a setting |
| `stacker`, `stitcher` | The programs |

`exposure_ms`, `gain` and the frame counts are `[lowest, highest]` over the tiles in JSON. In the XMP they are text: one
number if both are the same, else `910-913`. Composites have no capture details of their own; their parts are listed in
`journal.json`.
