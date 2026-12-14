CREATE TABLE IF NOT EXISTS scrapbook_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  kind text NOT NULL,
  item_json jsonb NOT NULL,
  photo_data text,
  photo_mime text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS scrapbook_items_user_day_idx
  ON scrapbook_items (user_id, day);
