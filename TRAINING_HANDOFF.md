# Training Center — Handoff (2026-11-27)

The Quiz section is being rebuilt as an adaptive **Training Center** in 5 phases. The full approved plan is in `~/.claude/plans/1-sorry-bad-explanation-cuddly-squid.md`.

**State:** Phases 1, 2, 2b and **3** are built, and **Phase 4a** (XP, levels, weekly streak, achievements) too. Phases 1–2b are on `main` (`a0a3aab`). Phase 3 is committed on branch `phase3-train` (`cc0087b`). Phase 4a is on the same branch but **not committed yet**. Nothing has been merged or pushed, so Netlify still serves the empty Quiz tab. Migrations 042 and 043 and the `training` function are already live. **Next: Phase 4b** (notifications, weekly challenges, professional ranks).

---

## Hard rules for this project

- **Shared Supabase project** `auimzgxhyuazjxusmene` also hosts an unrelated investment/TimesFM app, and Mika's migrations are not in its history.
  - **Never run `supabase db push`.**
  - Apply each migration as direct SQL (one transaction), **with the user's explicit OK per migration**.
- **Deploy edge functions by name** with the Homebrew CLI v2.107: `supabase functions deploy <name> --project-ref auimzgxhyuazjxusmene`. `npx supabase` pulls v3.x, which breaks on config.toml.
- **Before deploying `training-content`, diff it against what's deployed.** The user has edited the rules and deployed from elsewhere before.
  ```
  supabase functions download training-content --project-ref auimzgxhyuazjxusmene --workdir <scratch dir>
  ```
  Then compare `_shared/questionRules.ts` (and the other files) with local, and sync before deploying.
- **Deno typecheck**, run from `supabase/functions`:
  ```
  DENO_NO_PACKAGE_JSON=1 npx -y deno@2.5.6 check --node-modules-dir=none training-content/index.ts
  ```
- **Git:** never push without the user's explicit approval (Netlify deploys cost credits).
- **Kozak company id:** `c053a789-311b-4bdc-a121-8ec44f0de869`. Locations: GT, NW, VD, LG, NT.
- **Source ids:** a SOP source is a **`sop_versions.id`**, not a `sops.id`. A menu source is a `menu_items.id`.

---

## What exists now

### Phase 1 — Company layer, roles, security (migrations 033–037)
- **Tables:** `companies`, `locations`, `company_members` (roles company_admin / manager / user), `manager_locations`, `platform_admins` (super_admin).
- **RLS helpers:** `is_super_admin`, `has_company_role`, `is_company_member`, `manages_location`, `current_company_id`, `user_can_access_sop`, `sop_company_id`.
- **`x-company-id` header:** the app sends it (`src/lib/supabase.ts` fetch wrapper), and `active_company_header()` scopes RLS to that company.
- **App side:**
  - `AuthContext` exposes `role`, `company` and `can()`.
  - People and Companies admin screens live in Profile.
  - Email invites go through the `invite-member` edge function and the `app/(auth)/set-password.tsx` screen.

### Phase 2 / 2b — Content engine (migrations 038–041)
- **Tables:** `knowledge_units` (kind generated | photo | custom, importance critical | core | background), `lessons`, `questions`, `question_versions` (immutable), `question_answer_keys` (admin-only), `generation_jobs`.
  - **The answer keys never reach staff.**
- **Edge function `training-content`:**
  - **Actions:** `enqueue` (sources[]), `refresh`, `work`.
  - **`work`** claims a job and keeps draining the queue in the background (`EdgeRuntime.waitUntil`, 150s claim budget).
- **Rules file: `supabase/functions/_shared/questionRules.ts`, `RULES_VERSION = '2026-11-27.6'`.** This is the single place to edit generation rules, and bumping the version marks every source as out of date. Pipeline:
  1. **Extract:** source → knowledge units, budgeted by length, capped at **100 questions per source**.
  2. **Generate:** a lesson plus 2–3 question variants per unit, written from a guest's perspective.
  3. **Validate:** an AI checker reviews each question against the source. Questions are tagged `fact="N"` so variants of the same fact aren't flagged as duplicates.
  4. **Revise loop:** rejected questions are rewritten using the checker's reasons, up to `MAX_REVISION_ROUNDS = 3`, and re-checked against the already-approved ones.
  5. **Code guardrails** in `_shared/trainingGenerator.ts` `shapeQuestion`:
     - choose-multiple: 4–5 options, 2–3 correct, and the prompt must say how many to pick;
     - true/false: no negations, and at most ~25% of a source's questions;
     - no open-answer, fill-in-the-blank or spot-the-mistake. The database CHECK constraint also blocks open and fill_blank.
- **Model:** `claude-sonnet-5-5`. Cost is about $0.20 per source.
- **Company guidelines:** editable only by company admins, appended to every prompt, and they never override the global rules. Kozak's includes Ukrainian spellings (Lviv, not Lvov).
- **Admin UI:** Profile → Training → **Training content** (`src/features/trainingContent/`), with three tabs:
  - Sources (Check for changes, per-source status);
  - Review queue (Pull / Restore / Edit; an edit creates a new version);
  - Photos & custom ("Update photo questions", custom photo question builder).
  - Saving a dish or SOP triggers `refreshTrainingContent`.
- **Legacy:** the `generate-quiz-questions` edge function now just returns 410 Gone, and the old banks are empty. Archive copies are in schema `archive` (`*_20261127`, `run1_*`, `run2_*`).

### Delivery policy (for the players)
**`src/features/training/deliveryPolicy.ts`** (tested in `__tests__/deliveryPolicy.test.ts`) is the single source of truth for what staff see.
- **Retired types are never shown:** `isDeliverableType`, `isDeliverableLegacyFormat`.
- **"Show answer options"** (delayed reveal):
  - **Share:** applies to `DELAYED_REVEAL_ELIGIBLE_FRACTION = 1/3` of questions, using a deterministic hash seeded per session.
  - **Who qualifies:** single/scenario questions whose wording doesn't refer to the options (`isDelayedRevealEligible`, `shouldDelayReveal`).
  - **Display only:** it never affects scoring, XP, mastery or spaced repetition.
- The current Quiz player (`QuizQuestionScreen.tsx`) already uses it. **The Phase 3 player must reuse it.**

### Current content (run 3, rules .6)
- **335 live questions** and 23 rejected, from 17 sources. It cost $3.23, and 97 questions passed only after a rewrite.
- **Dishes (9):** Shashlyk, Kozak Board, Chicken Kyiv, Bacon & Potato Varenyky, Glechyk, Bograch, Babich, Pheasant's Tears Mtsvane, La Femme.
- **SOP versions (8):** FOH Handbook, History of Cordova & Carrall, Clock In/Out, Food Safety (FOH), Gluten-Free & Vegan (GT & NT and NW & VD), Sourdough, Phone etiquette.
- **Photo questions restored:** 108 dishes, 2 questions each.
- **Kozak's critical-review setting is off**, so critical items publish without approval. This was the user's choice for the pilot.

---

## Next steps (in order)

### 1. User review of the generated set (user)
- Review the 335 questions in Training content and note any patterns to fix.
- Fixes go into `questionRules.ts`: bump `RULES_VERSION`, check against what's deployed, then deploy.
- **Optional tweak:** tell the generator to keep the correct option the same length and tone as the distractors. That was the biggest remaining reason for rejections.

### 2. Phase 3 — Learning engine + Train player (BUILT 2026-11-27)

**Built:**
- **Migration 042**, `learning_engine`:
  - `employee_knowledge`: FSRS card per user × unit;
  - `training_sessions`: the items, plus `answer_keys` that clients can never read;
  - `answer_attempts`: unique per session item and per idempotency key;
  - `learning_events`;
  - `apply_answer()`.
- **Edge function `training`:**
  - `home`: knowledge by area, what's due, today's open session;
  - `start`: resumes today's session or plans a new one;
  - `answer`: grades on the server, then `ts-fsrs@5.4.2` and `apply_answer`;
  - `complete`.
  - Photo questions get their distractors at session time: same category first, then the same kind (dish/drink), never "– FP" variants.
- **`_shared/learning.ts`:** grading, answer → rating, `planSession`, `areaOf`. Tested in `__tests__/learning.test.ts`.
- **App:**
  - `src/services/trainingService.ts`;
  - `src/features/training/TrainSessionScreen.tsx`: lesson cards and every question type, plus delayed reveal from deliveryPolicy;
  - `TrainHomeScreen.tsx`: home and Mission complete;
  - `app/(tabs)/quiz.tsx` is now the Train tab. The route stays `/quiz`, and `?mode=qotd` auto-starts a session.

**Verified on prod:**
- a full session, with answers graded against the server key;
- no answer keys in `start`;
- a duplicate answer is recorded once;
- resume, the summary and knowledge updates;
- photo questions.

Test data was deleted afterwards.

**Phase 3 leftovers:**
- **Old quiz code:** remove `src/features/quiz/*` (hub, useQuizSession, quizOfDaySeed, streamFeed…), `quizService`, `missedQuestionsService`, `quizOfDayService` and the old admin modals.
- ~~Home cards~~: done in Phase 4a. Home now shows Today's training, Level and Weekly streak from `useTrainHome`.
- **Report a problem:** no "report a problem" button in the player yet.

### 3. Phase 4 — Engagement

**4a BUILT 2026-11-27 (live on the backend, app code uncommitted):**
- **Migration 043**, `engagement`:
  - `xp_ledger`: append-only, `award_key` UNIQUE;
  - `streak_credits`: one per local day;
  - `achievement_unlocks`.
  - `apply_answer(p_attempt, p_knowledge, p_xp)` now writes the answer's XP in the same transaction.
  - New `finish_session(...)` closes the session and writes the daily XP, the streak credit and unlocks atomically.
  - The two users' coins were converted 1:1 (`coins_conversion` rows: 700 and 80).
- **Rules in `_shared/engagement.ts`** (tested in `__tests__/engagement.test.ts`, `ENGAGEMENT_RULES_VERSION = 1`):
  - **Answer XP, highest rule only:** new +10, due review +15, weak spot recalled after ≥1 day +25, challenge +30. Nothing for wrong answers or for facts that aren't new or due.
  - **Today's training:** +20 once a day.
  - **Levels:** `floor(sqrt(xp/50)) + 1`, one title per 3 levels.
  - **Weekly streak:** derived from the credits. 3 per week, weeks start Monday, a session counts when it has ≥5 answers (or all of a shorter one), and one recovery is allowed per 8 weeks.
  - **Achievements:** 8, with definitions in code.
- **`training`:**
  - `home` adds `progress`, `streak` and `achievements`;
  - `answer` returns `xp`;
  - `complete` returns `{summary (with rewards), progress, levelBefore, streak, unlocked}`.
- **App:**
  - Train home has a Level/XP/weekly-dots card and the achievements grid;
  - feedback shows "+N XP";
  - Mission complete shows XP, level-up, streak credit and unlocks;
  - the Home tab cards now read `useTrainHome`;
  - the new fields are optional in the types, so a mismatched deploy can't crash the screen.
- **Verified on prod:**
  - answer XP;
  - a duplicate answer pays nothing;
  - the daily +20;
  - a double `complete` pays once;
  - the streak credit.
  - The test data was removed afterwards.
- **Not yet seen on screen:** Mission complete and "+XP" feedback.

**4b still to do:**
- **Weekly challenges:** generated from each person's actual gaps.
- **Professional ranks:** Beginner → Expert eligibility from coverage plus recall.
- **Notifications:** `expo-notifications` push for app users (9:00–20:00 in the location's timezone, max 1/day) and an in-app banner for web users (the Train home nudge line covers part of this). Native builds go through EAS, and it needs the user's decisions.
- **Retire the old gamification tables** (`points_ledger`, `user_stats`, quests, old `achievements`) together with the old quiz code.

### 4. Phase 5 — Managers
- Training assignments with a default 7-day deadline.
- Practical skill sign-offs.
- A manager dashboard per location: gaps, overdue items, participation. Aggregates only, no leaderboards.

### 5. Full content run (user approval needed, ~$30–35)
- Generate every eligible dish and SOP at the ~$0.20/source seen in run 3. Thin items are skipped automatically, and kitchen is excluded.

### Loose ends
- **Untested:** custom photo question upload, edit-triggered regeneration in real use, and a real invite email.
- **Leftover open-answer editing:** `QuestionEditor.tsx` can still edit `open` questions. None can exist any more, so this is cleanup only.
- **Admin invite UI, CSV re-import, trash recovery UI, SOP auto-review:** still open from the older backlog.
- **TimesFM:** move it out of the shared Supabase project before go-live (user task).
