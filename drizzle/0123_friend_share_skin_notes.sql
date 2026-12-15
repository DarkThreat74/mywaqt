ALTER TABLE friend_profile_shares
  ADD COLUMN IF NOT EXISTS skin text,
  ADD COLUMN IF NOT EXISTS include_notes boolean NOT NULL DEFAULT true;
