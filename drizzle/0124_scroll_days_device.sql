ALTER TABLE scroll_days
  ADD COLUMN IF NOT EXISTS device_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS device_name text;

-- The day row is per device now — a second phone must upsert alongside,
-- not overwrite, the first one's numbers.
DROP INDEX IF EXISTS scroll_days_user_date_idx;
CREATE UNIQUE INDEX IF NOT EXISTS scroll_days_user_date_device_idx
  ON scroll_days (user_id, date, device_id);
