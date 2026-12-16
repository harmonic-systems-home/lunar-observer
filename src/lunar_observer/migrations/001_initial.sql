-- Canonical local store. Times are UTC ISO 8601 strings; NULL means "not recorded" (never 0).
CREATE TABLE sites (
  id TEXT PRIMARY KEY,               -- e.g. home-backyard
  label TEXT NOT NULL,               -- private label
  public_label TEXT NOT NULL,        -- what the public site may show (region only)
  notes TEXT
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  external_id TEXT UNIQUE,           -- importer key, e.g. moon-mosaic:2026-12-15_20-04
  site_id TEXT REFERENCES sites(id),
  start_utc TEXT NOT NULL,
  end_utc TEXT,
  instrument TEXT,                   -- effort.json method id, e.g. dwarf, evolution-mosaic
  sky TEXT,                          -- clear / thin cloud / ...
  seeing TEXT,                       -- AL scale: E, VG, G, F, P
  transparency INTEGER,              -- AL scale 1 (worst) .. 6 (best)
  notes TEXT,
  details TEXT,                      -- JSON from the importer (moon geometry, run stats)
  source TEXT NOT NULL,              -- moon-mosaic / dwarf / manual
  public_approved_utc TEXT,          -- journal entry published only after explicit approval
  created_utc TEXT NOT NULL
);

CREATE TABLE assets (
  id INTEGER PRIMARY KEY,
  sha256 TEXT NOT NULL UNIQUE,
  session_id INTEGER REFERENCES sessions(id),
  kind TEXT NOT NULL,                -- stack / mosaic / setting / sketch
  original_path TEXT NOT NULL,       -- private, never exported
  capture_utc TEXT,
  width INTEGER, height INTEGER,
  camera TEXT, telescope TEXT,
  exposure_s REAL, gain REAL, iso REAL,
  frames_captured INTEGER, frames_stacked INTEGER,
  focal_length_mm REAL,
  processing TEXT,                   -- JSON
  provenance TEXT NOT NULL,          -- JSON: importer, source files, overrides
  public_approved_utc TEXT,          -- set only by an explicit approve command
  public_path TEXT                   -- path under site/ once exported
);

CREATE TABLE observations (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  time_utc TEXT,
  modality TEXT NOT NULL CHECK (modality IN ('eye','binocular','telescope','imaging')),
  method TEXT,                       -- effort.json method id
  description TEXT,
  epoch_estimate TEXT, epoch_actual TEXT, epoch_reasoning TEXT,
  notes TEXT,
  created_utc TEXT NOT NULL
);
CREATE TABLE observation_features (observation_id INTEGER REFERENCES observations(id), feature TEXT NOT NULL, PRIMARY KEY (observation_id, feature));
CREATE TABLE observation_assets (observation_id INTEGER REFERENCES observations(id), asset_id INTEGER REFERENCES assets(id), PRIMARY KEY (observation_id, asset_id));

CREATE TABLE annotations (
  id INTEGER PRIMARY KEY,
  asset_id INTEGER NOT NULL REFERENCES assets(id),
  feature TEXT,
  x REAL NOT NULL, y REAL NOT NULL,  -- normalized 0..1 in the displayed (orientation-corrected) image
  label TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  note TEXT
);

-- Evidence never appears by inference: each row is made by hand and reviewed.
CREATE TABLE evidence (
  id INTEGER PRIMARY KEY,
  requirement_id TEXT NOT NULL,
  path_id TEXT NOT NULL,
  observation_id INTEGER NOT NULL REFERENCES observations(id),
  asset_id INTEGER REFERENCES assets(id),
  state TEXT NOT NULL DEFAULT 'captured' CHECK (state IN ('captured','insufficient','verified','submitted','accepted')),
  review_note TEXT,
  reviewed_utc TEXT,
  created_utc TEXT NOT NULL,
  UNIQUE (requirement_id, path_id, observation_id)
);

CREATE TABLE certifications (
  path_id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('in-progress','submitted','awarded')),
  submitted_utc TEXT, awarded_utc TEXT, certificate_no TEXT, notes TEXT
);
