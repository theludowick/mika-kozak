-- 029_menu_photo_dimensions.sql
--
-- Menu list grid/list thumbnails force photos into a square tile via
-- contentFit="cover", which crops evenly on whichever axis has excess after
-- scaling to cover — fine for landscape photos (crops left/right), but crops
-- top/bottom for portrait photos, cutting off real content. Fixing this
-- properly requires knowing each photo's real aspect ratio ahead of render
-- time (a runtime onLoad-based guess was tried and reverted — unreliable
-- across platforms), so it's stored once, at upload time, instead.
--
-- Nullable + additive: existing rows get these backfilled by
-- scripts/backfill-photo-dimensions.mjs; new uploads populate them directly
-- in photoService.ts's uploadMenuPhoto (the ImageManipulator resize step
-- already returns final width/height for free). Any row where these are
-- still null falls back to the original "always cover" behavior.

ALTER TABLE menu_item_photos
  ADD COLUMN width  integer,
  ADD COLUMN height integer;
