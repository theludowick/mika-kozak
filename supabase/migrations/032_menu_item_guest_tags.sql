-- 032_menu_item_guest_tags.sql
-- Structured "guest needs" facts per menu item (vegetarian, vegan, contains
-- nuts/dairy/gluten/…, spicy/light/hearty), so the quiz can build
-- "A guest is vegetarian with a nut allergy — what do you recommend?"
-- questions deterministically (src/features/quiz/guestQuestions.ts).
--
-- Menu fields are free text, so tags start as AI suggestions
-- (suggest-guest-tags edge function) and only count once an admin confirms
-- them. Allergy facts taught wrong are a guest-safety problem, so
-- 'suggested' rows are never used for questions. Editing an item's content
-- sends a confirmed row back to 'suggested' for another look.
--
-- Vocabulary (kept in sync with src/features/quiz/guestTags.ts):
--   diet:     vegetarian, vegan
--   contains: contains:gluten, contains:dairy, contains:egg, contains:nuts,
--             contains:pork, contains:fish
--   style:    spicy, light, hearty

CREATE TABLE menu_item_guest_tags (
  menu_item_id            uuid PRIMARY KEY REFERENCES menu_items(id) ON DELETE CASCADE,
  tags                    text[] NOT NULL DEFAULT '{}',
  -- What the AI proposed, kept so the review screen can show what an admin changed.
  suggested_tags          text[],
  status                  text NOT NULL DEFAULT 'suggested',
  confirmed_by            uuid REFERENCES profiles(id) ON DELETE SET NULL,
  confirmed_at            timestamptz,
  menu_item_content_hash  text,
  updated_at              timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT guest_tag_status_values CHECK (status IN ('suggested', 'confirmed'))
);

CREATE INDEX ON menu_item_guest_tags (status);

ALTER TABLE menu_item_guest_tags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read guest tags"
  ON menu_item_guest_tags FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "Admins can manage guest tags"
  ON menu_item_guest_tags FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- Content changed since confirmation → needs another look. Mirrors
-- flag_stale_menu_item_questions (013).
CREATE OR REPLACE FUNCTION flag_stale_menu_item_guest_tags()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.content_hash IS DISTINCT FROM OLD.content_hash AND NEW.content_hash IS NOT NULL THEN
    UPDATE menu_item_guest_tags
    SET status = 'suggested', updated_at = now()
    WHERE menu_item_id = NEW.id
      AND status = 'confirmed'
      AND (menu_item_content_hash IS NULL OR menu_item_content_hash != NEW.content_hash);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER menu_item_guest_tags_stale
  AFTER UPDATE ON menu_items
  FOR EACH ROW EXECUTE FUNCTION flag_stale_menu_item_guest_tags();

-- Guest-recommendation questions are generated live like the photo ones
-- (031); question_id is the recommended item's id.
ALTER TABLE quiz_responses DROP CONSTRAINT question_source_values;
ALTER TABLE quiz_responses ADD CONSTRAINT question_source_values CHECK (
  question_source IN (
    'sop', 'menu_item', 'general',
    'menu_photo', 'menu_photo_pick', 'menu_match', 'menu_guest'
  )
);
