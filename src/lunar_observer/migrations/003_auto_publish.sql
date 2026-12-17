-- Moon images publish automatically (Rick, 2026-12-16); "removed" keeps one off the site for good.
ALTER TABLE sessions ADD COLUMN public_removed_utc TEXT;
ALTER TABLE sessions ADD COLUMN public_removed_reason TEXT;
ALTER TABLE assets ADD COLUMN public_removed_utc TEXT;
