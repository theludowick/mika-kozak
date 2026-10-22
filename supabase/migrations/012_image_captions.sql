-- 012_image_captions.sql
-- Cache of AI-generated image descriptions, used only by the chat Edge
-- Function to ground answers about SOP images the text content alone can't
-- convey. Keyed by the image's public storage URL (stable, unique per
-- upload). No RLS policies are defined — RLS is enabled with an empty policy
-- set, which denies all access to the anon/authenticated roles; only the
-- service-role key (used exclusively server-side by the chat function)
-- bypasses RLS and can read/write this table.

CREATE TABLE image_captions (
  image_url    text PRIMARY KEY,
  caption      text NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE image_captions ENABLE ROW LEVEL SECURITY;
