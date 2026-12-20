# Planning: the week ahead

The Plan page (`#plan`) shows the next eight nights: when the Moon is up in a dark enough sky, the cloud
forecast for those hours, and which outstanding requirements the Moon's lighting suits each night. It runs in
the visitor's browser; nothing is computed on the Mac and there is no scheduled job.

- **Geometry** (`site/sky.js`): the Sun and Moon from Meeus, *Astronomical Algorithms* (main terms), the Moon's
  libration and the Sun's position over the lunar surface. Tested against the exporter's astropy values in
  `journal.json`: the Sun over the Moon to 0.03°, the Moon's altitude to about 0.2°, new Moon to the minute.
- **Cloud**: Open-Meteo (free, no key), fetched for the published reference point (docs/privacy.md) and kept for
  an hour in the browser; if it can't be fetched the page says so and shows geometry only (or the last forecast,
  marked as old, for up to two days). Low and mid cloud count in full, high cloud at half. The best-match model
  colours the hours; the share of five models (ECMWF, GFS, ICON, UK Met Office, GEM) calling an hour clear shows
  how sure the forecast is. Seeing and fog aren't included: Clear Outside is linked for those.
- **Which tasks** (`site/plan.js`): requirements not yet verified on some path, with choose-N groups already
  filled left out. Each task's lighting is checked at every usable hour:

| Lighting class | Fits when |
|---|---|
| full | within 2 days of the moment of full Moon (Rick, 2026-12-20) |
| gibbous | 55–99% lit |
| age ("about N days old") | within a day of N, and the feature lit |
| near-new | within the hours from new Moon the requirement gives, Sun 3° down, Moon 3° up |
| terminator, sunrise, sunset, Lunar II "research" | Sun 0–15° over the feature (morning or evening as asked) |
| midday | within 25° (about 2 days) of local noon over the feature |
| any | listed once, as "any clear night" |
| event | not predicted yet |

An hour is usable when the Sun is 6° or more below the horizon and the Moon at least 20° up (about the tree
line). Features more than 85° from the centre of the disk are left out. All of these are in `RULES` in
`site/plan.js`; they are planning guidance, not the programs' rules, and nothing is credited automatically.
