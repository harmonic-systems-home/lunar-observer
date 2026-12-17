-- An image's public key (journal.json "key"; markers, evidence and removals online refer to it) stays
-- the same when a re-finished image replaces it: set to the first image's sha256[:16] on replacement.
ALTER TABLE assets ADD COLUMN public_key TEXT;
