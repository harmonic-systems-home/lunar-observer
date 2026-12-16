# Lunar Observer — implementation brief for Claude Code

**Requested by:** Rick Wilson, Tri-Valley Stargazers / Astronomical League member  
**Date:** 2026-12-16  
**Working repository name:** `lunar-observer` (confirm organization and name with Rick)

## 1. Mission and implementation instructions

Build a personal lunar observing planner and public photographic journal for completing the Astronomical League's **Lunar**, **Lunar II**, and **Lunar Evolution** observing programs, including the applicable visual and imaging certifications. It should show Rick's actual progress, serve as an evidence portfolio for award coordinators, and recommend the best targets and equipment for the next feasible observing windows.

This is an ongoing project, likely 6–12 lunar cycles, not a one-time gallery or a race to complete the programs. Weather, seeing, horizon obstructions, illumination, and observing convenience are major constraints.

**Architecture preference:** a local-first application on Rick's Mac mini, with a static public GitHub Pages site generated from local data. Follow the pattern of Rick's existing portfolio dashboard where appropriate, but keep this repo independent. Relevant existing project: https://github.com/harmonic-systems-home/Vibe-Dashboard. Review the actual repo and any existing personal development conventions, Moon Mosaic app and scripts, local credential conventions, and launchd jobs before choosing an implementation stack. Do not assume exact file formats, repo location, or API credentials.

**First milestone:** build a usable catalog + local log + static public journal, with a small verified sample and clear import/reporting workflow. Then add the astronomy-aware recommendation engine and integrations in the stages below. Do not block initial progress on a paid API, automatic photo recognition, or a full lunar atlas.

Rick intends to have Claude Code create the repository. Confirm the intended GitHub account/organization, public/private setup and domain before publishing anything. Ask before actually exposing personal observations, installing persistent jobs, or enabling paid services. Do not use ChatGPT Sites; GitHub Pages is the preferred deployment.

## 2. Equipment and observing workflow

| Equipment | Primary workflow |
|---|---|
| Naked eye | Visual phase, earthshine, large features, other naked-eye tasks |
| Nikon Monarch M7 binoculars (exact model/magnification to be confirmed) | Binocular-level visual targets; portable observations |
| DWARF 3 | Primary whole-Moon imager; quickly set up in backyard or take to open horizon, phone-controlled; typically 600 frames per capture |
| Celestron NexStar Evolution 8-inch EdgeHD with eyepieces | Telescopic visual observations at home |
| EdgeHD + ZWO ASI482MC + Moon Mosaic (Rick's existing app) | Full/partial lunar mosaics, multiple detailed feature regions |
| EdgeHD + ASI482MC + ASIStudio | Targeted high-resolution capture of individual features, typically 1,000–2,000 frames; avoid a full mosaic if unnecessary |

The DWARF is an excellent first-pass instrument, even for many advanced targets. Do not presume all targets require the EdgeHD or that a DWARF photo is automatically sufficient. A representative 600-frame DWARF image from December 15, 2026 showed good crater detail. Approximate native sampling is 2.75 arcsec/pixel (about 5 km/pixel near mean lunar distance), vs 0.59 arcsec/pixel (about 1.1 km/pixel) for the EdgeHD/ASI482MC at native f/10. Real resolution depends on seeing, focus, illumination, processing and sampling; these are not guaranteed resolvable feature sizes.

The EdgeHD is much easier to use from home than transport elsewhere. Use the DWARF + binoculars for horizon-limited thin crescents, earthshine, or special events. Use the backyard EdgeHD for targeted detail only when conditions merit the setup effort. Moonlight and Bortle class are not major obstacles for ordinary lunar surface imaging.

A useful initial imaging baseline from the 2026-12-15 Moon Mosaic run:
- native working focal length about 2028 mm, no reducer/Barlow; sensor 1920×1080, raw 8-bit SER.
- 1.5 ms shutter, gain 195, 23.3 fps, ~70 frames per tile in 3 s, 13 of 17 planned tiles captured; native final mosaic 3408×3408.
- PSS (PlanetarySystemStacker) followed by Hugin stitching, color balancing and finishing; no clipping in raw-frame report.
- poor seeing observed live; Moon altitude ~31°. A diagnostic analysis of one SER tile showed local distortion and frame-quality variation. Do not infer these conditions are typical.
- Proposed experiment: capture ~600 frames/tile (~26 s at 23.3 fps) and compare retained fractions of 10%, 25%, 50%; for targeted ASIStudio imaging capture 1,000–2,000 frames. These are experimental capture presets, not observing program rules.

## 3. Official program sources and certification semantics

Treat current official documents as authoritative. Download source versions to a private/local reference directory, record retrieval date and version/hash, and validate requirements against the coordinator rules before submissions. Avoid redistributing the full copyrighted worksheets or verbatim explanatory text publicly unless permission is clear. Publicly display normalized factual target names, short original descriptions, own evidence, and links to original resources. Preserve official IDs and required distinctions in the private catalog.

| Program | Source |
|---|---|
| Lunar rules | https://www.astroleague.org/lunar-observing-program/ |
| Lunar checklist PDF (2025-08-11) | https://www.astroleague.org/wp-content/uploads/2025/08/Lunar-Checklist-v20250811.pdf |
| Lunar checklist Excel | https://www.astroleague.org/wp-content/uploads/2025/08/Lunar-Checklist-v20250811.xlsx |
| Lunar II rules | https://www.astroleague.org/lunar-ii-observing-program/ |
| Lunar II target list | https://www.astroleague.org/wp-content/uploads/2023/06/L_II_Targets.pdf |
| Lunar Evolution rules | https://www.astroleague.org/lunar-evolution-observing-program/ |
| Lunar Evolution checklist | https://www.astroleague.org/wp-content/uploads/2024/06/Lunar-Evolution-Checklist-v3.pdf |

### Requirements model

- Lunar: 18 naked-eye, 46 binocular, 36 telescopic, for a baseline total of 100. Four of the optional lunar pareidolia choices count, not all choices. Alternate activities can replace specified observations according to rules; represent substitution groups and credit values explicitly.
- Eyes-only and binocular partial certifications have stricter instrument eligibility. Lunar regular visual may allow some imaging per current rules, but keep pure visual progress separate. Imaging requires equivalent observation of the full set via imaging, subject to approved substitutions.
- Lunar and Lunar II offer visual and imaging paths, with separate certificates but one pin per program. Lunar II requires prior Lunar completion; its 100 numbered task credits include grouped/multiple-credit observations, repeated lighting conditions, possible substitutes, occultation/eclipse, etc. Do not equate 100 tasks with 100 different features or 100 photographs.
- Lunar II permits reuse of earlier Lunar observations if the expanded requirements are met. Visual path includes specified descriptions/sketches; imaging path requires all applicable tasks documented via images.
- Lunar Evolution has 57 numbered observation entries in the current checklist (including repeats and Apollo sites). It requires prior Lunar certification and geological epoch assessment/reasoning. Record estimated epoch *before* reference lookup where practical, actual epoch, and observable reasons. Preserve the specified observation and evidence coverage requirements, and verify whether the coordinator permits separate visual and imaging awards; don't assume identical award semantics to Lunar/Lunar II.
- 100 + 100 + 57 = 257 baseline numbered/credited requirements, **not** unique features, and not a simple universal completion denominator. Optional substitution groups, multi-credit tasks, visual/imaging paths and prerequisites need deliberate modeling.
- Several targets require different lunar sunrise, sunset or high-Sun conditions; never collapse them into a single completed item just because the target name matches.
- Multiple features may be shown in a single image when clearly visible and identified. The League prefers reviewable web images for Lunar/Lunar II, with exposure and stacked frame count; submit required logs and private contact details separately.
- For Lunar II the participant must personally locate, identify and observe targets. Telescope automation to locate the Moon is allowed, but charts must not automatically identify features or steer the telescope to individual features. **Planner suggests what and when, not automatic telescope slewing or automatic identification for certification.** Provide static references and manual image annotations; ask coordinators before introducing automation that could violate rules.
- Apollo observations are the landing *regions* and surrounding geological features, not claims of directly resolving equipment or footprints.
- Coordinate questions with Charles E. Allen III (Lunar and Lunar Evolution) and Jack Fitzmier (Lunar II); their contact details are on the current rules pages, which also settle interpretations. Do not send email automatically.

Keep a distinction between personal progress and officially submitted/accepted certification, including award date and certificate number (optional public disclosure). Do not claim award acceptance based solely on app validation.

## 4. Domain data model and evidence

Use stable, versioned IDs. Separate **physical features**, **program requirements**, **observing sessions**, **observations**, **media assets**, **evidence associations**, **certification status**, and **forecasts**. Store timestamps in UTC ISO 8601 and render local time with the site timezone (America/Los_Angeles for home). Distinguish missing data from zero. Prefer local SQLite (with migrations/backups and JSON export) or structured JSON/YAML for the canonical catalog/log if consistent with Rick's tooling. Static site consumes only versioned public JSON outputs.

### Suggested entities

| Entity | Key fields |
|---|---|
| Feature | ID, official name, aliases, type, selenographic lat/lon, diameter/extent if applicable, source, geological reference if available |
| Requirement | Program, official ID/credit/group, required feature IDs or activity type, instructions summary, evidence and modality rules, prerequisite/optional/substitution logic, lighting constraints, repeat requirements, source revision |
| Session | Start/end UTC, site ID, observer, instrument and configuration, intended targets, actual measured visual seeing/transparency, notes, weather snapshot reference |
| Observation | Session ID, feature or activity IDs, time, modality (eye/binocular/telescope/imaging), observed illumination, description/sketch or imagery, assessment, optional geological reasoning; equipment settings if different from session |
| Asset | Content hash, capture time, relative path, original local path (private only), derivative paths, exposure/gain/filter/focal length, frames captured and stacked, processing settings, dimensions, source/import provenance |
| Annotation | Asset ID, feature ID, normalized image coordinates or shape, label, manual verification, confidence and note; preserve unannotated original |
| Evidence link | Requirement ID, observation/asset IDs, modality, review state, review notes, approved time; many-to-many |
| Site | Private lat/lon/elevation, time zone, horizon mask by azimuth, public region label, equipment availability and setup effort |
| Forecast | Provider, issue/fetch time, valid start/end, time resolution, variables, units, quality/freshness |
| Opportunity | Requirement IDs, site, start/end, illumination geometry, weather, rank, equipment, rationale, confidence/missing data |
| Certification | Program/path, eligibility/progress, submission state, coordinator feedback, official award details |

Use separate progress statuses for each eligible certification path:
- not observed
- captured / pending review
- observed but insufficient detail/evidence
- verified sufficient
- submitted
- accepted/awarded (manual)

One image can support many carefully annotated requirements, but evidence links must not infer credit automatically. Reuse the same observation where allowed, only after checking each requirement's criteria. Completion calculations must be deterministic and testable. Avoid an ambiguous all-program percent. Display distinct visual and image progress for each applicable award, including credit/group information and remaining mandatory tasks.

### Import and review

Provide a simple local entry workflow (initially a CLI and/or local web review UI):
1. Import a capture or a folder/session manifest; deduplicate by checksum or external ID.
2. Extract available metadata without guessing; allow overrides with provenance.
3. Enter seeing, transparency, location and visual observations; keep original records intact.
4. Open image preview, identify features manually, add tags/annotations/notes, assign evidence to requirements.
5. Review adequacy per requirement; record the reason if insufficient.
6. Generate annotated derivatives, thumbnails and public metadata; keep originals local.
7. Export logs suitable for submission (CSV and printable HTML/PDF, with links to marked images, as later milestone).

Allow an existing previous observation to be imported retroactively with truthful capture date, not today's date. Add missing information only when known. In particular, try importing Rick's Dec 15 DWARF stack and Moon Mosaic report as initial fixtures with real data only when files are located on the Mac. Do not fabricate past completion or automatically mark them as sufficient.

## 5. Lunar ephemeris and target catalog

Use a reliable offline astronomy engine. Suggested Python stack: Skyfield with cached JPL planetary/lunar ephemeris kernels and lunar orientation reference frame. See:
- https://rhodesmill.org/skyfield/planetary.html (Moon-fixed frame, libration, subsolar coordinates)
- https://planetarynames.wr.usgs.gov/ (USGS/IAU Gazetteer)
- https://www.usgs.gov/tools/gazetteer-planetary-nomenclature
- https://planetarynames.wr.usgs.gov/GIS_Downloads

Download a versioned named-feature dataset, normalize coordinates and longitudes (east-positive, document the exact frame), and manually resolve fuzzy name matches. Handle multi-feature tasks, sites, unnamed features and activities that are not point locations (e.g. earthshine, occultation, ray systems). Keep unknown coordinates explicit rather than invented. Some observed structures are extended; store a region or several anchor points when useful.

Calculate at 5–15 minute intervals for 7–30 days:
- observer-local topocentric Moon altitude, azimuth, distance and angular diameter;
- Sun altitude, lunar illumination/age, waxing/waning, rise/set/transit;
- subsolar and sub-observer coordinates and optical libration;
- local solar elevation at target using lunar surface geometry; distinguish sunrise/sunset using direction/rate of change;
- target visibility and foreshortening via emission/viewing angle, and horizon mask of the observer site;
- available twilight/sky contrast appropriate to the *specific* activity (don't require astronomical darkness for routine lunar imaging);
- special events (eclipses, conjunctions, occultations and perigee/apogee) in separate activity-aware logic.

Store official approximate best lunar days from source when provided; use computed physical conditions to refine those windows, not override required criteria. Separate hard requirements from empirical recommended illumination ranges; initial preferences should be editable and marked as heuristics. Validate sign conventions, rise/set boundaries, waxing/waning, and near-limb behavior against independent reputable ephemerides and fixed timestamps. For targets near the limb, account for libration and projection.

Optional later: calibrated measurements of apparent diameter, libration, shadow length and mountain heights, with pixel scale and foreshortening/uncertainty. Height = true horizontal shadow length × tan(local Sun elevation), with terrain effects and measurement uncertainties documented. No invented precision, no automated award identification.

## 6. Weather integrations

Use replaceable provider adapters, normalized timestamps/units, and a cached last-good dataset per site. Do not scrape sites without verifying permission, and do not republish provider data or images beyond allowed terms.

| Provider | Purpose and integration |
|---|---|
| Clear Outside | Official public forecast embed/link where allowed, updated by provider. https://clearoutside.com/forecast_embed — no documented public structured-data API identified. Do not derive recommendations from the screenshot or reverse-engineer undocumented endpoints. Use only coarse area coordinates in public markup/links. |
| Meteoblue | Familiar seeing visual forecast, link or authorized embed/API; verify exact API package, pricing and license with Rick before integrating structured values. https://content.meteoblue.com/en/private-customers/website-help/outdoor-and-sports/astronomy-seeing and https://docs.meteoblue.com/en/apis/weather-data/packages-api |
| Open-Meteo | Suggested initial hourly cloud/weather source (total, low/mid/high clouds, wind, humidity, precipitation, dew point or relevant available parameters). https://open-meteo.com/en/docs — confirm current noncommercial use and attribution, use official endpoint. |
| 7Timer! ASTRO | Suggested initial 3-day astronomical seeing/transparency source, coarser time intervals. https://www.7timer.info/doc.php?lang=en — official JSON API, seeing bands vs continuous values; verify current license/attribution and availability. |

Meteoblue's free visual seeing forecast is described as a three-day service, with seven days via paid options; do not assume that access to the visual website grants rights to re-use data programmatically. If structured seeing is unavailable, still provide cloud/geometry recommendations but mark seeing as unknown instead of manufacturing a value. Do not extrapolate fine hourly seeing from 3-hour bands or carry predictions across missing data. Show forecast issuance, valid time, source, age and confidence; future days are less reliable.

Fetch with timeouts, bounded retries/backoff, and caching. Honor provider limits. Keep last good data on transient failure, flag it as stale and do not present stale results as live. Normalize forecasts to UTC, preserving local time labeling and provider interval coverage. Do not mix units or infer equivalent seeing indices without documentation. Provider predictions are forecasts, not measured local seeing. Keep actual observing conditions separate to compare errors over time.

## 7. Opportunity ranking (explainable, not a black box)

For every remaining eligible requirement, evaluate each valid location/equipment/time window.

1. **Eligibility:** exclude completed applicable requirement/path; verify prerequisites for award eligibility but allow early evidence capture if the rules allow reuse. Satisfy required modality, visibility, illumination class and any event/time constraints. Treat unknown requirements as unknown, not generic eligible targets.
2. **Geometry:** use topocentric Moon altitude relative to horizon mask, target visibility/libration, foreshortening, terminator alignment, activity-specific twilight.
3. **Weather:** cloud layers, precipitation, wind/dew risk, seeing with appropriate validity and confidence. Favor actual unobstructed opportunity vs nominal night designation.
4. **Equipment fit:** enough resolution and suitable field of view; account for easy DWARF deployment vs EdgeHD setup time and need for unobstructed horizon. Treat instrument suitability as per-target editable judgement, refined by evidence.
5. **Urgency:** next repeatable favorable window vs one that expires soon; highlight rare event and thin-crescent deadlines; identify valuable overlapping requirements.
6. **Rank and group:** merge contiguous viable time slots and group outstanding tasks into sessions by site and instrument. Return reasons and uncertainty. Avoid an arbitrary precise score presented as measured probability.

Initial configurable guidance (not official criteria, not calibrated):
- DWARF: tolerant of mediocre seeing for broad features; shorter setup time; lower acceptable Moon altitude depending on horizon and task.
- EdgeHD: prefer higher Moon altitude and stronger seeing forecast (e.g. 1–2 arcsec, if provided), with no cloud/precip concerns; recommend setting up early for thermal equilibrium. Poor forecast can still be overridden by actual live view or urgent observation.
- Binocular/naked-eye: seeing less important; consider clear sky, twilight, phase and unobstructed horizon.
- Set explicit ranges per requirement instead of applying a uniform lunar phase. Offer separate "geometry-only" timeline beyond forecast horizon.

Example recommendations (illustrative, not current forecast):
- "Tonight 18:00–20:00: try Rupes Recta near sunrise; high-priority detailed target, EdgeHD if seeing allows; DWARF fallback."
- "Next clear evening within 48 h of new Moon: waxing crescent / earthshine; portable setup, west horizon."
- "Next repeat high-Sun opportunity: document ray systems and compare the previous low-Sun capture."
- "No forecast available: show favorable geometry and mark the weather unknown."

Do not make forecast-dependent notifications or claims without data. Later add a nightly candidate list and optional reminders (opt-in only). If actual frame sharpness becomes available it can be used to compare local seeing and tune presets without rewriting historical forecasts.

## 8. Website and local UI requirements

Responsive, accessible, readable on phone outdoors and laptop. This is a practical observing log, not a decorative astronomy landing page. Use real verified user photos instead of generic stock images when showing progress.

### Public site
- **Tonight/upcoming:** next useful windows, local time, Moon phase, altitude, cloud and seeing where available, forecast timestamps, instrument suggestions and actual outstanding targets with reasons.
- **Programs:** separate per-path progress; filters for status, program, method, feature/type, lighting and equipment; requirement details and links to official rules.
- **Journal/gallery:** chronological sessions with image thumbnails, full processed image, optional annotations, capture notes, observing conditions, exposure and stacked frame count; link from requirements to evidence.
- **Atlas (later):** accurate lunar near-side reference or licensed basemap with a manual overlay of feature/status markers. Clearly distinguish reference maps from original imagery. No telescope control or automated feature identification as part of certification workflow.
- **Export/award review (later):** stable evidence URLs, printable summary/log and links to annotated images; personal submission details supplied privately.
- **About/data sources:** equipment, observing project purpose, attribution/licenses, latest successful data update, how forecasts/rankings are derived. No placeholder claims or test data masquerading as actual progress.

### Local-only workflow
- A CLI is sufficient at first for imports and record updates, but provide an easy review/annotation UI before scaling. No public write access or public admin endpoints. A local web service may bind to localhost only. Keep data source versioned and validate schema.
- Make modifications explicit: no silent acceptance of a target, no report of a finished award without manual approval.
- Support keyboard-friendly and phone-friendly browsing. Store photo marker coordinates normalized to image dimensions, handle rotated/mirrored images and preserve original orientation metadata.
- Public GitHub Pages output must function on a repo subpath with no active backend, use relative assets and handle empty/unavailable/stale data. Mock/demo fixture mode clearly marked, excluded from production progress.

## 9. Repo layout and operations

Proposed layout (adapt to existing projects):
```text
lunar-observer/
  README.md
  pyproject.toml
  catalog/                 # normalized original factual feature/requirement catalog
  schemas/                 # versioned canonical & public JSON schemas
  src/lunar_observer/      # import, ephemeris, forecast, score, render/publish modules
  ui/                      # static web frontend source and build (if needed)
  docs/                    # generated GitHub Pages public site
    index.html
    data/                  # progress.json, opportunities.json, forecast.json, observations.json
    images/                # small approved derivatives only, stable relative URLs
  tests/                   # synthetic/authorized fixtures, no private GPS or secrets
  scripts/                 # bootstrap, launchd wrapper/templates, publish commands
```

Private canonical session data, source worksheets if needed, credentials, original media, private logs and exact home configuration should be outside the public repo/Git history (e.g., user-chosen local Application Support directory plus media archive on Synology). Do not merely hide sensitive data using the frontend or rely on .gitignore after tracking. Add a public export allowlist and CI privacy validation. Strip location/sensitive EXIF from published derivatives, no personal email/address, no raw logs or secrets. Preserve original full-resolution assets locally. Avoid uploading raw SERs or all TIFFs to GitHub; consider reasonable processed image size caps and a future static object storage backend if the portfolio grows. Preserve stable evidence URLs.

Use existing credential conventions (Rick stores credentials in 1Password and caches in macOS Keychain using a script). Never embed keys in website JS, generated JSON, logs or commits. No keys required for an initial Open-Meteo/7Timer adapter if current terms allow. No paid API commitment without Rick's approval.

Local CLI design (names illustrative):
```sh
lunar-observer init
lunar-observer validate-catalog
lunar-observer import --source moon-mosaic --path <session-directory>
lunar-observer import --source dwarf --path <capture-directory>
lunar-observer review
lunar-observer update --forecast --ephemeris --opportunities
lunar-observer export --public --dry-run
lunar-observer publish --dry-run
lunar-observer publish
```

Provide idempotent commands and atomic export. Separate update, review/approval and publish. After setup, scheduled Mac job can update forecast and ephemeris and publish *already approved* material; it must not approve new private imagery or data. Demo/test data must never be committed as actual observations. Preserve local logs, handle Mac sleep/restart, avoid overlapping runs, log failures and avoid commit/push if nothing has changed. Include a dry-run and manual recovery command.

Suggested launchd schedule: after midnight/local early morning (capture imports, update and publish approved progress) and midafternoon before observing (refresh short-term forecast). Optionally run once after each completed session. Review existing scheduler conventions and choose exact hours with Rick. Provide plist template and docs; do not install a job silently. If the Mac has been sleeping, serve cached data with age/freshness state until successful refresh.

GitHub Pages: initial `docs/` from main branch or Pages deploy workflow consistent with Rick's tooling. Tests and schema validation before deployment. Never create/update credentials without authorization. The public report should not be the only copy of the evidence.

## 10. Phased deliverables and acceptance tests

**Phase 0 — discovery:** inspect existing repos/tooling, identify available lunar capture reports, PSS metadata, data/secret paths, asset policies. Confirm repo and publishing destination. Present a compact plan, verify program sources and baseline counts. Identify unclear award rules and questions for coordinators.

**Phase 1 — catalog and log (first usable release):**
- Source-referenced, reviewed list of official baseline requirements and optional groups. Preserve IDs, descriptions summarized in own words, modality, credit, prerequisites, repeat conditions, feature identifiers and source revision. Catalog import/extraction report with duplicates/ambiguous rows clearly flagged; no claim of completeness until reviewed.
- Cross-reference feature names and aliases, preserve distinct conditions for repeated observations; track physical feature vs requirement separately.
- Local data schema, migrations/validation, import/review workflow, real seed data only if provided/located; initial blank system otherwise.
- Static progress and journal page functioning from JSON, fixture-driven tests; separate visual and imaging status and eligibility. No fictional progress presented as real.

**Phase 2 — photographic evidence:**
- Moon Mosaic importer based on actual run log and report schema; use structured JSON as canonical where available. Parse PSS frame counts and sharpening only if documented; missing values left empty. DWARF/ASIStudio import adapters, manually enter missing fields.
- Thumbnails and annotated derivatives, feature linking and review, public export/provenance. One image supports multiple requirements only via deliberate links. Review page works without backend exposure.
- Invariants: duplicate imports don't create duplicate observations; failed import doesn't alter data; image rotation/mirror handled correctly; incomplete evidence cannot silently count.

**Phase 3 — geometry + forecasting:**
- Implement Skyfield/JPL and tested lunar geometry; verify dated observations against independent ephemeris references. Use horizon mask by azimuth, adjustable constraints per target.
- Open-Meteo and 7Timer adapters (or authorized Meteoblue structured API later), with fixtures, stale/cache handling, uncertainty, timestamps and source provenance; display Clear Outside and Meteoblue through allowed public embeds/links.
- Build explainable multi-day opportunity ranking and equipment grouping, geometry-only lookahead, rare event handling, forecast/availability conflicts. Test lunar sunrise vs sunset, near limb/hidden feature, Moon below local horizon, cloud/seeing disagreement, missing seeing, data failure and PST/PDT transitions.
- Verify recommended sessions do not include completed tasks unless explicitly requesting repeats or new modality/illumination. Explain why a target is recommended and which qualifying requirements it covers.

**Phase 4 — deploy and automate:**
- Validate public build on GitHub Pages subpath and mobile, asset links and stable evidence URLs, no secrets/private data or mock progress. Deploy only after Rick reviews.
- Add cron/launchd template and docs, simulate duplicate job, stale-data scenario and failed push; verify no publish without approved records. Provide exact local commands and setup checklist.
- Optional opt-in email/notification only after request, with daily windows and high-priority tasks.

**Phase 5 — atlas and certification export:**
- Licensed/reference lunar atlas, manual annotations and viewing history, source credits.
- Printable program logs and submission-specific evidence index with dates/times, equipment, location, seeing/transparency, imaging exposure and actual retained-frame counts, descriptions, sketch/image references and geological notes as required. Private submission packet (do not publicly publish contact fields or exact home site).
- Validate sample export against current official requirements; ask coordinators about public website format, eligibility and overlap before making claims of award acceptance.

### Definition of done for first release

A GitHub repo contains the project source, tested and documented catalog/model, local import/review commands, buildable static site and dry-run public export. Rick can add a real observation and see the correct requirement/path update in a local preview, with an inspectable evidence link. There are no invented measurements, unapproved public images, paid API dependencies or secret data. README contains setup, operation, data-source licenses/limitations, known gaps and next milestones. Public publishing/scheduled installation are separately approved.

## 11. Discussion agenda for Rick

- Where are Moon Mosaic run JSON, processed mosaics, DWARF output and ASIStudio folders currently located? Which metadata is authoritative in each?
- Which Monarch M7 model and eyepieces are available? Does ASIStudio/PSS export actual selected frame count?
- Public repo name/account, whether to keep source repo public or separate private working data, and final site title.
- Home observing site horizon mask (estimate initial azimuth/elevation obstruction profile; add portable site profiles). Private coordinates/config only.
- Confirm whether desired public journal uses real name, region label and all approved photos.
- Decide how to represent multiple visual/imaging paths, coordinator confirmations, and optional substitutions.
- Decide whether paid Meteoblue API is worth integrating after the free forecast implementation is evaluated.

**Primary principle:** automate planning, metadata collection, logging and presentation; preserve the observer's own identification, qualitative observations, judgments, and actual evidence. Optimize for frequent practical observing rather than exhaustive telescope setup.
