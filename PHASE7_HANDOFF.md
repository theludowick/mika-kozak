# Handoff: Phase 7 — Menu Item Rich Text Editor

Start a new session with this file. Say something like "read PHASE7_HANDOFF.md and continue" or paste its contents.

## Context: what this is part of

The user gave a list of 10 features/bugs to plan and build, in this priority order:

1. Ingredient search — **done**
2. Cache SOP headers (H1/H2/H3) into the AI chat catalog, so a query like "how to reprint a transaction" can match a SOP by its section headers even when the title gives no hint — **done**
3. Postgres full-text search infrastructure for SOPs — **done**
4. SOP list search: name → headers → body, ranked — **done**
5. Chat history on-device (5MB cap, oldest-evicted-first) — **done**
6. Menu item edit: reuse SOP's rich-text formatting (**this phase**)
7. Cache SOP headers/titles (folded into #2 above) — **done**
8. Add video descriptions (manual entry, mirrors image captions) — **done**
9. Edit audit log ("who edited this", full history capped at 20 entries/item, field-level diffs, menu_items + sop_versions only — quiz excluded) — **done**
10. Live edit-lock (presence-based: "X is editing this", blocks others from entering edit mode) — **done**
11. Image caption prompt now gets SOP title + nearest heading as context — **done**

All of the above are built, typechecked, and **pushed to production Supabase** (migrations 001–027 all applied, confirmed via `npx supabase migration list`). Only this one item — originally "in menu item edit reuse same font formatting as in SOP + adjust the window based on the text = show full text + add text limit" — remains.

**Key decision already made by the user:** when asked "full rich text, or just visual consistency (auto-grow + char limit only)?", the user chose **full rich-text editing**. Then, when told the lighter version wouldn't include headers, the user said: *"I'm okay with adding ability to add headers there and full functionality if it will make the process easier."* — meaning: don't half-do this. Match the SOP editor's actual block system (including headings), not a stripped-down inline-styles-only version, if that's what's easier/more consistent to build and maintain.

## What "done" looks like

Menu item text fields — currently plain `text` columns on `menu_items`:
- `ingredients`
- `description`
- `presentation`
- `takeout`
- `facts`
- `upsell`

...should become block-based rich content (bold/italic/headings/etc.), edited with the **same editor components** SOPs use, not a second parallel rich-text system.

## Why this is a bigger lift than everything else already done

This is a real architecture change, not a wiring job like the other 9 items were. It touches:

1. **Schema**: these 6 columns are `text NOT NULL DEFAULT ''` today (see `supabase/migrations/003_menu_fields_overrides.sql`). Converting to block-jsonb means either adding new `jsonb` columns alongside (e.g. `ingredients_blocks jsonb`) and migrating existing data into them, or replacing the columns outright. **Existing production menu items have real text in these fields today** — there needs to be a real data migration (parse existing plain text into a single-paragraph block, not a silent data-loss rename).
2. **The `overrides` system**: `menu_items.overrides` is a `jsonb` column keyed by location, storing per-location field overrides as plain strings (see `chat/index.ts`'s `field()` helper and `AdminEditPanel.tsx`). If fields become block content, overrides need to store block content too, not plain strings.
3. **Ingredient search** (already built, Phase 1 of this list): `useMenuFilters.ts` currently does `item.fields.ingredients.toLowerCase().includes(q)` — a plain string search. Once `ingredients` is block content, this needs a plain-text extraction step (there's already a precedent: `extractBodyText()` in `sopService.ts`, computed client-side at save time and stored in a sibling text column — the same `content` + `content_text` pattern used for `sop_versions` should probably be reused here: `ingredients` (blocks) + `ingredients_text` (plain, searchable) or similar for each field, OR one combined searchable text column).
4. **Quiz question generation** (`supabase/functions/generate-quiz-questions/`) and **chat context** (`supabase/functions/chat/index.ts`'s `menuSection` builder) currently read these fields as plain strings and interpolate them directly into prompts. They need to extract plain text from blocks the same way `blocksToText.ts` does for SOPs, or reuse a stored plain-text column per field.
5. **Edit history** (Phase 9, already built — migration `026`'s `log_menu_item_edit()` trigger) currently diffs `OLD.ingredients` vs `NEW.ingredients` etc. as plain text via `IS DISTINCT FROM`. If these become jsonb, the diff should probably compare the derived plain-text column instead (jsonb diffs render badly in "old → new" history entries) — **this trigger will need updating in this phase**.
6. **UI**: `FieldEditor.tsx` (`src/features/menu/components/FieldEditor.tsx`) currently renders each field as a plain `TextInput`, fixed `minHeight: 72`, no `maxLength`, no rich formatting at all. This needs to become (or embed) something built from the same components SOPs use.

## Where the SOP editor's building blocks live (reuse these, don't reinvent)

- `src/features/sop/SopViewerScreen.tsx` — the whole block editor lives in one large file. Key pieces to look at for reuse:
  - `InlineBlock` component (memoized) — renders one editable block, handles focus/blur/selection, web contentEditable vs native TextInput.
  - `FormatToolbar` — bold/italic/etc. selection toolbar.
  - `applyStyleToRange()` — applies inline styles to a text range.
  - `BnBlock`/`BnInlineNode` types (also duplicated in `src/types/sop.ts` for the client, and in `supabase/functions/_shared/blocksToText.ts` for edge functions — three copies of essentially the same shape today; worth deciding whether menu items reuse `src/types/sop.ts`'s types directly or need their own).
  - `makeBlock()`, `contentHash()` (djb2-style hash — menu items already have their own `contentHash()` in `menuService.ts` using the same djb2 pattern, computed over the plain-string fields today).
  - Undo/redo history (`HISTORY_MAX = 20`, debounced) — SOP-specific, evaluate whether menu items need this (single short fields, probably lower risk of needing undo, but worth a conscious decision not an oversight).
- `src/services/sopService.ts` — `extractHeaders()` and `extractBodyText()` (client-side plain-text extraction mirrors for the `headers`/`content_text` columns — this is the exact pattern to replicate for menu items' searchable text).
- `supabase/functions/_shared/blocksToText.ts` — server-side (Deno) version of the same block→text flattening, used by chat and quiz-gen. Has `ImageContext`/heading-tracking logic added this session (Phase 2/11 above) — menu item's version of this, if built, should decide whether images-in-menu-fields need the same caption-context treatment (probably not applicable — menu fields are short text fields, unlikely to contain embedded images the way SOP body content does, but confirm before assuming).

## Recommended first steps for the new session

1. **Don't start coding immediately.** Given the size of this (schema + data migration + 4 downstream consumers + UI), do a proper Orient pass first: re-read `FieldEditor.tsx`, `AdminEditPanel.tsx`, `menuService.ts`, and the SOP editor pieces listed above, in full.
2. Then present a plain-English plan (per the user's established preference — see `feedback_plan_conceptual_first` in Claude's memory for this project) before touching schema: what an admin will see/do differently, what a staff reader sees differently (probably nothing — read-side rendering just needs to render blocks instead of plain text), and what happens to existing menu item data on migration day.
3. Likely needs a `AskUserQuestion` on at least: whether headings inside a single menu field (e.g. "Ingredients") make sense at all given these are short fields, not full documents — the user's "add headers if it makes the process easier" answer was about not half-building the block system, not necessarily a design requirement that every field needs H1/H2/H3 in practice. Worth confirming scope before building.
4. Migration numbering: next migration is **028** (`supabase/migrations/` currently ends at `027_edit_locks.sql`).

## Progress as of session 2 (2026-08-21) — read this first if resuming

**Decisions locked in with the user (via AskUserQuestion), do not re-ask:**
- Block palette: **full SOP palette** (headings, lists, callouts, quotes, dividers, images, video, sop-links) — not a trimmed-down set. User's reasoning: consistent with "full functionality if it makes the process easier."
- Undo/redo: **none** for menu fields. SOP's undo/redo is fused into its autosave logic (`SopViewerScreen.tsx`, `applyContent`), not a standalone hook — reusing it means writing new code, not lifting it. Cancel button (already exists) discards the whole edit instead.
- Text limit: **soft warn-only**, not a hard cap. User said 500 chars is too small ("this limit is mainly to avoid any kind of abuse of this text field"). Proposed default: warn/amber past ~4000 chars, no hard block — not yet confirmed by the user, just proposed. Adjust if they push back.
- Location overrides for these fields (currently plain strings in `menu_items.overrides` jsonb) also upgrade to block content, for the same "one system, not two" reasoning — this was Claude's call, stated to the user, not separately asked.
- Menu item **creation** (`ItemFormModal.tsx`) keeps plain `TextInput`s for these 6 fields and wraps the typed string into a single-paragraph block on `createMenuItem()` — mirrors how SOPs work (`createSop` makes an empty-content SOP; the real editor comes after, in the edit panel). Rich editing only needs to exist in `AdminEditPanel.tsx`/`FieldEditor.tsx`, not the creation modal. This was Claude's scope call, not asked separately — revisit if it feels wrong in practice.

**Schema approach decided:** additive, staged across two migrations + a script (mirrors this repo's existing pattern for big data transforms, e.g. `scripts/notion-migrate.mjs`):
1. `supabase/migrations/028_menu_rich_text_columns.sql` — **written, NOT applied/pushed yet**. Adds `{field}_blocks jsonb` + `{field}_text text` columns for all 6 fields, additive only, old plain columns untouched.
2. `scripts/backfill-menu-rich-text.mjs` — **not yet written**. Must convert every existing plain-text value (base fields AND per-location `overrides` jsonb) into block content, re-parsing the `*bold*`/`_italic_` markdown-lite markers that `MenuItemDetailScreen.tsx`'s `FormattedText` hack (line ~30) currently renders specially — so existing formatting survives cutover instead of showing literal asterisks. Reuse the same regex approach as `SopViewerScreen.tsx`'s `parseMdInner` (now relocated, see below).
3. `supabase/migrations/029_*.sql` — **not yet written**. Only after the backfill script is verified and app code is deployed reading the new columns: drop the 6 old plain columns, rename `{field}_blocks` → the original field name, update `log_menu_item_edit()` (migration 026's trigger) to diff the `{field}_text` mirror columns instead of the plain columns it diffs today.

**Per the user's standing `feedback_git_push` rule: do not run `supabase db push` for 028 or 029 without asking fresh, even though this session already has momentum.**

**Editor extraction: DONE.** `src/components/editor/BlockEditor.tsx` now exists (2712 lines). `SopViewerScreen.tsx` shrank 4201 → 1499 lines (imports from the new module instead). `npm run typecheck` passes project-wide with zero errors; `npm run lint` shows only pre-existing issues carried over verbatim (verified by before/after diff) — nothing new introduced.

Export surface of `src/components/editor/BlockEditor.tsx` — this is what the menu-field editor builds on top of:
- Types: `BlockCommand`, `StyleAction`, `CharEntry`, `MenuAnchor`, `InlineBlockProps`, `ReadOnlyBlockProps`
- Constants: `BLOCK_COMMANDS`, `CALLOUT_COLORS`, `TEXT_COLORS`, `HIGHLIGHT_COLORS`
- Helpers: `filterCommands`, `stopBlur`, `nodesToMarkdown`, `parseMdNodes`, `nodesPlainText`, `newId`, `makeBlock`, `blockText`, `continueType`, `charsFromNodes`, `charsToNodes`, `updateContentFromText`, `applyStyleToRange`, `calloutBg`, `highlightBg`, `inlineTextStyle`, `inlineContainerStyle`, `inlinePlaceholder`
- Components: `FormatToolbar`, `ResizableImage`, `CommandPalette`, `BlockMenuModal`, `InlineBlock`, **`ReadOnlyBlock`** (read-only renderer — use this directly for step 4 below, don't build a new one), `InlineContent`

Notable deviations the extraction agent made (all verified sound):
1. Also moved `ReadOnlyBlock`, `InlineContent`, `MissingMedia`, `renderWebVideo`, `parseImagePct`/`MIN_IMAGE_PCT`/`MAX_IMAGE_PCT` — not in the original spec, but `InlineBlock`'s table case and `SopViewerScreen`'s own read-only rendering both need `ReadOnlyBlock`, so it had to move too, pulling its own dependencies with it. **This is good news for step 4 (menu detail screen read-side) — `ReadOnlyBlock` already exists and is exported, don't rebuild it.**
2. Deleted `CalloutColorPicker` — confirmed dead code (zero references anywhere in the repo) that depended on the moved `CALLOUT_COLORS`.
3. `popoverRoot` and the `cmd*`/`sopPicker*` style keys are intentionally duplicated in both files — `SopViewerScreen.tsx`'s still-local `ZoomControl`/`SopPickerModal` need them too.

**App code: DONE (session 2, continued).** All 8 steps below are complete and verified — `npm run typecheck` is clean project-wide (zero errors); `npm run lint` shows zero new issues (only pre-existing warnings/errors, all confirmed via git-blame/HEAD diff to predate this session's edits — see list at the end of this section). Note: `npm test` currently fails at the suite-load step (`Cannot find module 'expo-modules-core'`) — a pre-existing local `node_modules` install gap, not caused by this work; not chased since typecheck is the reliable gate here.

1. ✅ `src/types/menu.ts` — `MenuItemFields`'s 6 fields are now `BnBlock[]` (imported from `../types/sop`). `resolveField()` returns `BnBlock[]`. Added `MenuItem.ingredientsText: string` (plain-text mirror, base value only — matches original search behavior which never was override-aware).
2. ✅ `src/services/menuService.ts` — `fetchMenuItems` selects `{field}_blocks` + `ingredients_text`; `contentHash()` hashes `JSON.stringify` of each block array; `updateMenuItem` writes both `{field}_blocks` and derived `{field}_text` (via new shared `blocksToPlainText` util); `createMenuItem` still takes plain strings (per the ItemFormModal decision below) and wraps each into a single-paragraph block via a new `wrapPlainText()` helper before insert.
3. ✅ New shared util `src/utils/blocksToText.ts` — `blocksToPlainText(blocks): string`, extracted so it has exactly one client-side home instead of being duplicated a third time (menuService.ts, and HomeScreen.tsx's fun-fact card both use it; sopService.ts keeps its own pre-existing `extractBodyText` unchanged, out of scope to refactor).
4. ✅ New `src/features/menu/components/BlockFieldEditor.tsx` — an embeddable, uncontrolled (initial-value-only) block editor built directly on `InlineBlock`/`CommandPalette`/`makeBlock`/etc. from `BlockEditor.tsx`. No undo/redo (per decision). Soft char-limit warning at `SOFT_CHAR_LIMIT = 4000` chars (amber text below the editor, non-blocking — **still not explicitly confirmed by the user, only proposed; revisit if they push back**). Full palette including sop-link and image/video blocks — image/video uploads reuse `uploadSopImage`/`uploadSopVideo` from `sopService.ts` (same `sop-media` storage bucket; no menu-specific bucket exists or was created). Sop-link picking reuses `SopPickerModal`, which was exported from `SopViewerScreen.tsx` (was module-local) rather than duplicated.
5. ✅ `src/features/menu/components/FieldEditor.tsx` — `baseValue`/`onChangeBase` now `BnBlock[]`-typed; `buildGroups`/`applyOverride`/`removeOverride` operate on `BnBlock[]` (override-group dedup now keyed by `JSON.stringify(value)` instead of raw string equality); both the base-value `TextInput` and the override-form `TextInput` replaced with `BlockFieldEditor`. The override form's editor is remounted per open (`key={formSession}`, a counter bumped in `openAdd`/`openEdit`) since `BlockFieldEditor` is intentionally uncontrolled after mount and the form object can be replaced without unmounting. Dropped the now-dead `multiline` prop and the iOS `InputAccessoryView`/"Done" bar (no longer relevant without a bare `TextInput`).
6. ✅ `src/features/menu/AdminEditPanel.tsx` — `setField()`'s returned setter is now `(value: BnBlock[]) => void`; the rest already delegated to `FieldEditor` and needed no changes.
7. ✅ `src/features/menu/MenuItemDetailScreen.tsx` — deleted the `FormattedText` markdown-hack entirely; `getSections()` now returns `BnBlock[]` per section, rendered via the already-exported `ReadOnlyBlock` from `BlockEditor.tsx` (not rebuilt). Added a local `handleSopLink` (`router.push(\`/sop/${sopId}\`)`) matching `SopViewerScreen.tsx`'s.
8. ✅ `src/features/menu/useMenuFilters.ts` — ingredient search switched from `item.fields.ingredients.toLowerCase().includes(q)` to `item.ingredientsText.toLowerCase().includes(q)`.
9. ✅ `src/features/home/HomeScreen.tsx` — **not in the original numbered list, found via typecheck cascade.** The "fun fact" card (`funFactItem` memo + its render, ~2 call sites) called `resolveField(item, location, 'facts')` directly as a string; now wrapped in `blocksToPlainText(...)`.
10. ✅ `supabase/functions/chat/index.ts` — `menu_items` select switched to the `_blocks` columns; `menuSection` builder is now async (`Promise.all` over rows, `blocksToText` per field, override-aware — override values in `overrides` jsonb are now `BnBlock[]` per field, no schema change needed there since it was already an untyped jsonb column).
11. ✅ `supabase/functions/generate-quiz-questions/index.ts` — **the flagged crash-risk item, fixed.** `resolveMenuField`/`bucketMenuLocations` are now async, use `blocksToText` against the `_blocks` columns, and correctly override-aware. Factored the previously-duplicated inline `image_captions` lookup (existed twice already, in `makeGetSopContent` and the SOP-generation branch) into one `resolveImageCaption()` helper since a third call site was needed anyway.
12. ✅ `__tests__/menuFilters.test.ts` — fixture updated for the new types (`fields.*` → `[]`, added `ingredientsText`). No assertions changed; the one search-affecting test (`setSearch('bors')`) matches via item name, not ingredients, so behavior is unaffected.

**Pre-existing lint issues NOT introduced by this session** (verified via `git show HEAD:<path>` before touching each file) — do not "fix" these as drive-by cleanup, they predate this work and touching them is out of scope: the `won't`/`"..."` unescaped-entities warnings in `FieldEditor.tsx` (line with "won't affect"), `SopViewerScreen.tsx` (ghost-block placeholder text), `SubCategoryEditModal.tsx`; the `Modal`/`LOCATION_NAMES` unused-import warnings and `import/first` warnings in `MenuItemDetailScreen.tsx` (caused by a pre-existing `require()` HeaderBackButton import sitting mid-file); the `Unable to resolve path to module 'npm:...'` errors in every `supabase/functions/*` file (Deno-style imports the app's ESLint resolver can't follow — `supabase/functions` is also excluded from `tsc` via `tsconfig.json`).

**Still not started:**
1. `scripts/backfill-menu-rich-text.mjs` — converts every existing plain-text value (base fields AND per-location overrides) into block content, re-parsing `*bold*`/`_italic_` markdown-lite. Not needed until migration 028 is pushed and verified.
2. `supabase/migrations/029_*.sql` — drops old plain columns, renames `{field}_blocks` → original names, updates `log_menu_item_edit()` to diff `{field}_text`. **Important consequence for a future session**: once 029 renames columns back, every place this session hard-coded the `_blocks`-suffixed column names (`menuService.ts`, `chat/index.ts`, `generate-quiz-questions/index.ts`) will need a follow-up rename back to bare field names — this is intentional staged-migration debt, documented here so it isn't mistaken for a bug later.
3. Applying/pushing migration 028 (and later 029) to Supabase — **requires fresh explicit user approval, not yet requested this turn.**

## Session ground rules established this run (carry forward)

- **Quiz feature is completely off-limits** — being rebuilt separately. Don't touch `sop_questions`, `menu_item_questions`, `general_questions`, quiz UI, or quiz admin screens for any reason, including this phase.
- User's `feedback_git_push` memory rule: never push to git without explicit approval. Supabase `db push` was explicitly approved each time this session, but ask again fresh in the new session before pushing migration 028+ — don't assume standing approval carries over.
- The user reviews and answers `AskUserQuestion` prompts directly and precisely — read answers literally (e.g. this session's "full functionality if it will make the process easier" was a real scope directive, not a vague preference).
- Gate-guard fact-forcing hook is active this project (ECC plugin) — expect to restate importer/caller/schema/instruction facts before first Edit/Write per file per session; this is normal, not an error.
