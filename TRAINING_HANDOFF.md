# Training Center — Handoff (2026-11-27)

The Quiz section is being rebuilt as an adaptive **Training Center** in 5 phases. The full approved plan is in `~/.claude/plans/1-sorry-bad-explanation-cuddly-squid.md`.

**State:** Phases 1, 2, 2b, **3** and **4a** (XP, levels, weekly streak, achievements) are built, merged to `main` (`3f13df5`) and pushed on 2026-11-27. Migrations 042 and 043 and the `training` function are live. The old quiz code was removed on 2026-12-01. **Phase 4b** (weekly challenges, professional ranks, retiring the old tables; migrations 044 and 045 and `training`/`chat` are live) was built 2026-12-02, with the app code **uncommitted**. Push notifications are deferred until a native app exists. **Next: Phase 5 (managers).**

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
- ~~Old quiz code~~: removed 2026-12-01:
  - `src/features/quiz/` (hub, player, admin screens);
  - the quiz, hub, quiz-of-day, gamification, missed, quiz-admin, guest-tags and open-answer services;
  - `types/quiz.ts`, `quizNormalizer`, and `saveQuizAttempt` in `supabaseService`;
  - the `quiz/results` route and the old query keys;
  - the dead "Quiz" buttons on the SOP viewer and the dish edit panel.
- ~~Old edge functions and empty tables~~: removed in 4b (migration 044).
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

**4b BUILT 2026-12-02 (live on the backend, app code uncommitted):**
- **Migration 044 `retire_old_quiz`** (applied):
  - dropped the old gamification tables (`points_ledger`, `user_stats` and its view, quests, `achievements`/`user_achievements`, `record_quiz_gamification`);
  - dropped the empty old question tables and the `quiz_admin_queue` view;
  - dropped the 3 `flag_stale_*` triggers;
  - kept `quiz_attempts`/`quiz_responses` as the history archive.
  - `chat` was redeployed first without its "quiz reference" section, since it read two of these tables.
  - Deleted the `generate-quiz-questions`, `grade-open-answer` and `suggest-guest-tags` functions, in production and in the repo.
- **Migration 045 `weekly_challenges`** (applied): stores only each person's chosen challenges for the week. Progress is counted from that week's `xp_ledger` rows and streak credits.
- **Weekly challenges** (`pickChallenges` / `challengeProgress` in `engagement.ts`):
  - **Choice:** 2–3 per week, picked on the week's first home load, in this order: fix weak spots (≤3), due reviews (≤5), new facts (≤5), then a challenge question (only once the planner gives them, ≥30% coverage). "Train on 3 days this week" fills a short list.
  - **Payment:** +40 XP each (`XP.weekly_challenge`), paid in `complete` through `finish_session`, with award key `challenge:<user>:<company>:<week>:<code>`.
  - `learning.ts` now exports `isWeak`, `isChallengeCandidate` and `CHALLENGE_MIN_COVERAGE`, so challenges and the planner use the same rules.
- **Professional ranks** (`professionalRank`): Beginner → Developing (30% coverage, 70% recall) → Proficient (60%, 80%) → Expert (85%, 90%), over all areas, with recall weighted by how much of each area is assessed. Shown as "Eligible"; a manager confirms in Phase 5. Critical units aren't checked yet.
- **App:**
  - Train home has a "This week's challenges" card and a rank card at the top of "Your knowledge";
  - Mission complete shows "Challenge complete" with +40 XP.
- **Verified:** home renders challenges and rank for Alex (Beginner, reviews/new/weekly goal), with no console errors. **Not yet tested:** challenge payment at the end of a real session.

**Still to do:**
- **Notifications:** deferred. There's no native app build yet, so it's web only for now. The Train home nudge line is the in-app nudge.

### 4. Phase 5 — Managers

**Dashboard BUILT 2026-12-02** (`training` and `manager` deployed; app code uncommitted). Spec: `~/Downloads/mika-manager-dashboard-plan.md`, MVP read-only.
- **Shared maths:**
  - `_shared/knowledgeStats.ts` holds the per-person maths moved out of `training`: `loadUnits`/`unitsFor`/`loadKnowledge(For)`/`summarize`/`sourceRefs`/`recallOf`. `training` behaves the same (checked on Train home).
  - `_shared/progress.ts` holds readiness (60% coverage, 80% recall, ≥80% of critical facts met with none weak or overdue; under 10% met = not yet assessed; `companies.settings.readiness` can override) and attention ranking. Tested in `__tests__/progress.test.ts`.
- **New `manager` function:** actions `scope`, `overview`, `team`, `person`, `knowledge` (area → source → fact → question), `issues` and `resolveIssue`.
  - Admins see every location; managers see their `manager_locations`; others get 403.
  - No migration and no RLS changes, since it reads with the service role.
  - The role filter works by position *name* across locations.
  - Members with no assignment who have trained are counted at their last session's location (`inferred`).
  - Invited-but-never-signed-in people are left out of the totals.
- **App:**
  - Home has a [Team | Ask] switch for `can('view_team')`; Team is `src/features/manager/ManagerOverview`.
  - New routes `app/manage/{team,person/[userId],knowledge,issues}`, with a stack guard.
  - Train home has one transparency line.
- **Verified with Alex's data:** the overview, team, person (missed questions, critical facts), the knowledge drill to question accuracy and issues all match SQL. No console errors.
- **Not tested:**
  - a real manager account (scope limited to one location, and the 403s);
  - people with real location assignments (there are **0** `user_location_assignments` in prod right now).

**Follow-ups BUILT 2026-12-02** (migration 047 applied; `training` v7 and `manager` deployed):
- **047 tables:** `training_assignments` + `assignment_members`, `practical_skills` + `practical_signoffs`, `rank_awards`, `inbox_item_states`, and `reported_issues.item_type` (`menu_item`/`sop`/`question`). The functions write them with the service role; people read their own rows and admins read all.
- **Assign training:** pick an area, topic, dish/SOP or specific facts, then people (everyone in the filter, or picked), due in 3/7/14 days. `unit_ids` are frozen when the assignment is made. A person is done once every assigned fact they train on has been answered correctly since the assignment (`_shared/assignments.ts`).
  - **Planner:** `planSession({priority})` puts the remaining assigned facts first in today's session, up to half of it.
  - **Staff:** an "Assigned training" card on Train (red when overdue) and a nudge on Home.
  - **Managers:** overdue assignments appear in "Needs your attention", plus `/manage/training` and `/manage/assign`.
- **Emails (Resend):** one each for assigned, due tomorrow and overdue; `reminded_*` stamps make each go out at most once. Needs the `RESEND_API_KEY` and `MIKA_EMAIL_FROM` secrets (optionally `MIKA_APP_URL`). With no key, nothing is sent and nothing is marked. The daily cron (`manager {action:'reminders'}` with the service key as Bearer) is **not set up** yet; it needs a vault secret the user creates.
- **Practical skills:** managers and admins define skills per role (`/manage/skills`; empty roles = everyone). Pass / Needs work / note go on the person page. The first pass gives +50 XP (`signoff:<user>:<skill>`).
- **Rank confirmation:** a person can be confirmed once they are eligible for a rank above Beginner and have passed every skill for their role. It's stored in `rank_awards`; staff see "Confirmed ✓".
- **Snooze/dismiss:** 7-day snooze; a dismissal is tied to the item's count, so the item returns if the count changes. Critical gaps can only be snoozed, and stay visible marked "snoozed".
- **Question reports:** staff use "Report a problem with this question" in a session. The report lands on Issues with "Open the question →", which goes to Knowledge by `unitId`.
- **Verified in prod with Alex:**
  - assign → 12 facts on both the manager and staff side;
  - a fresh today session put 2 assigned facts (with lessons) first;
  - answering them took progress to 2/12 on both sides;
  - a backdated due date showed overdue on the staff card and in attention, and snooze → dismiss → clear behaved as expected;
  - skill add → needs work (0 XP) → pass (+50) → pass again (0);
  - confirm was refused for a Beginner;
  - a question report reached Issues and the question link opened Knowledge.
  - An old unfinished test session was set to `abandoned` so a new one could be planned.
- **Not tested:** the emails (no Resend key yet), confirming an actual rank (Alex is a Beginner), and a manager-only account.

### 5. Full content run (user approval needed, ~$30–35)
- Generate every eligible dish and SOP at the ~$0.20/source seen in run 3. Thin items are skipped automatically, and kitchen is excluded.

### Loose ends
- **Untested:** custom photo question upload, edit-triggered regeneration in real use, and a real invite email.
- **Leftover open-answer editing:** `QuestionEditor.tsx` can still edit `open` questions. None can exist any more, so this is cleanup only.
- **Admin invite UI, CSV re-import, trash recovery UI, SOP auto-review:** still open from the older backlog.
- **TimesFM:** move it out of the shared Supabase project before go-live (user task).

### 2026-12-02 — cleanups, trash, end-to-end tests
- **Trash (046, applied):** menu items are soft-deleted (`deleted_at`/`deleted_by`).
  - `trash_menu_items` retires the dish's facts; `restore_menu_items` brings back those with `retired_at = deleted_at`; `purge_menu_items` deletes for good.
  - pg_cron `mika-purge-menu-trash` (daily 10:17 UTC) removes dishes trashed more than 30 days ago.
  - The member read policy hides trashed dishes from non-admins; `menuService`, `chat`, `training`, `training-content` and `trainingSources` filter them; `sync_photo_questions` skips them.
  - Profile → Trash lists items, with Restore and Delete forever; the 3 pre-046 entries can be "restored as text".
  - Tested in a rolled-back transaction: trash → 18 facts retired → photo sync adds nothing → restore → 18 back, photo intact → purge.
- **SOP auto-review on edit:** already covered by the content engine (save → refresh → diff). Skipped with the user's OK.
- **End-to-end tests:**
  - **Edit-triggered regeneration (La Femme):** save → refresh → job done in seconds, 8 facts kept, ~$0.01. The test line was labelled "ignore", so no fact was added, and the "new fact" branch is still not exercised. Reverted.
  - **Custom photo question:** the real upload through Training content → Photos & custom worked (storage, question, key). Pulled and cleaned up. The player code supports it; not played in a session.
  - **Invite:** sent to theludowick+invitetest@gmail.com (Staff, GT/server). Awaiting the user's confirmation that the email arrived; then remove the test member.
- **Cleanups:**
  - the open-answer and fill-blank types are removed from the editor;
  - lint is at 0 errors (the ESLint config ignores `npm:`/`jsr:` in Deno functions and gives the scripts Node globals);
  - `graphify-out/` is untracked and ignored.
