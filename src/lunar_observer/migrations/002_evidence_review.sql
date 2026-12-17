-- Phase 2: what an observation records for requirements that ask for a site rationale,
-- and when an annotation was made.
ALTER TABLE observations ADD COLUMN site_rationale TEXT;
ALTER TABLE annotations ADD COLUMN created_utc TEXT;
CREATE INDEX IF NOT EXISTS annotations_asset ON annotations(asset_id);
CREATE INDEX IF NOT EXISTS evidence_observation ON evidence(observation_id);
