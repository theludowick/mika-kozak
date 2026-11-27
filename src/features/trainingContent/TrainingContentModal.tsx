import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal, View, Text, StyleSheet, ScrollView, ActivityIndicator, TextInput,
} from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { useAuth } from '../auth/AuthContext';
import { useCompanyLocations } from '../company/useCompanyLocations';
import {
  useGenerationJobs, useEnqueueGeneration, useSourceUnits, startGenerationWorker,
  useContentGuidelines, useSaveContentGuidelines,
  useSetQuestionStatus, useReviewQueue, useCustomQuestions, useSyncPhotoQuestions,
  refreshTrainingContent,
  type GenerationJob, type ContentQuestion, type EnqueueResult,
} from '../../services/trainingContentService';
import { QuestionEditor } from './QuestionEditor';
import { CustomQuestionBuilder } from './CustomQuestionBuilder';
import { C, FONT } from '../../constants/theme';

// Admin view of the content engine: run the pilot or a full generation,
// watch jobs, and read every fact, lesson and question that came out —
// answers and validator verdicts included.

/** Jobs processed at once. Each is a few minutes of model calls server-side. */
const PARALLEL_WORKERS = 3;
const PUMP_INTERVAL_MS = 4000;

const TYPE_LABELS: Record<ContentQuestion['type'], string> = {
  single: 'Choose one',
  multi: 'Choose multiple',
  true_false: 'True / false',
  fill_blank: 'Fill in the blank',
  order: 'Put in order',
  scenario: 'Scenario',
  open: 'Open answer',
  image_single: 'Photo',
};

const STATUS_COLORS: Record<GenerationJob['status'], { bg: string; fg: string }> = {
  queued: { bg: C.surfaceHigh, fg: C.textSub },
  running: { bg: C.goldMuted, fg: C.goldText },
  done: { bg: C.primaryMuted, fg: C.primary },
  failed: { bg: C.errorMuted, fg: C.error },
};

interface TrainingContentModalProps {
  visible: boolean;
  onClose: () => void;
}

export function TrainingContentModal({ visible, onClose }: TrainingContentModalProps) {
  const { company } = useAuth();
  const { data: jobs = [], isLoading } = useGenerationJobs();
  const enqueue = useEnqueueGeneration();
  const [pumping, setPumping] = useState(false);
  const [openJob, setOpenJob] = useState<GenerationJob | null>(null);
  const [tab, setTab] = useState<'sources' | 'review' | 'photos'>('sources');
  const [checking, setChecking] = useState(false);

  const checkForChanges = async () => {
    if (!company) return;
    setChecking(true);
    try {
      const { queued } = await refreshTrainingContent(company.id);
      setPumping(queued > 0);
      showAppAlert(
        queued ? 'Updating' : 'All up to date',
        queued
          ? `${queued} edited ${queued === 1 ? 'item is' : 'items are'} being regenerated.`
          : 'No generated dish or SOP has changed since its last run.',
      );
    } catch (e) {
      showAppAlert('Could not check', (e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  // A source re-run under new content or rules gets a new job; show only its
  // latest (jobs arrive newest first). Cost still counts every run.
  const latestJobs = useMemo(() => {
    const seen = new Set<string>();
    return jobs.filter((j) => (seen.has(j.sourceId) ? false : (seen.add(j.sourceId), true)));
  }, [jobs]);

  const totals = useMemo(() => {
    const t = { queued: 0, running: 0, done: 0, failed: 0, facts: 0, active: 0, rejected: 0, pending: 0, cost: 0 };
    for (const j of jobs) t.cost += j.stats.cost_usd ?? 0;
    for (const j of latestJobs) {
      t[j.status]++;
      t.facts += (j.stats.units_added ?? 0) + (j.stats.units_kept ?? 0);
      t.active += j.stats.questions_active ?? 0;
      t.rejected += j.stats.questions_rejected ?? 0;
      t.pending += j.stats.questions_pending ?? 0;
    }
    return t;
  }, [jobs, latestJobs]);

  // Keep PARALLEL_WORKERS jobs running while there's queued work. The server
  // processes each claimed job in the background; we only top up the pool.
  const totalsRef = useRef(totals);
  totalsRef.current = totals;
  useEffect(() => {
    if (!pumping || !company) return;
    let cancelled = false;
    const tick = async () => {
      const { queued, running } = totalsRef.current;
      if (queued === 0 && running === 0) { setPumping(false); return; }
      for (let i = running; i < PARALLEL_WORKERS && i - running < queued; i++) {
        if (cancelled) return;
        try { await startGenerationWorker(company.id); } catch { /* next tick retries */ }
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), PUMP_INTERVAL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [pumping, company]);

  const runEnqueue = async (scope: 'pilot' | 'all') => {
    try {
      const result: EnqueueResult = await enqueue.mutateAsync({ scope });
      setPumping(true);
      const skipped = result.skipped.length ? `\n${result.skipped.length} skipped (kitchen-only, empty or excluded).` : '';
      showAppAlert(
        result.queued ? 'Generation started' : 'Nothing new to generate',
        `${result.queued} queued, ${result.unchanged} already up to date.${skipped}`,
      );
    } catch (e) {
      showAppAlert('Could not start', (e as Error).message);
    }
  };

  const confirmAll = () => {
    const doneJobs = jobs.filter((j) => j.status === 'done' && j.stats.cost_usd);
    const avg = doneJobs.length ? doneJobs.reduce((s, j) => s + (j.stats.cost_usd ?? 0), 0) / doneJobs.length : null;
    showAppAlert(
      'Generate everything?',
      avg
        ? `Every dish (except Merch) and front-of-house SOP. So far each source has cost about $${avg.toFixed(2)}; unchanged ones are skipped.`
        : 'Every dish (except Merch) and front-of-house SOP. Unchanged ones are skipped.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Generate', onPress: () => void runEnqueue('all') },
      ],
    );
  };

  const close = () => { setOpenJob(null); onClose(); };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={styles.root}>
        <View style={styles.header}>
          {openJob ? (
            <Touchable feedback="tint" onPress={() => setOpenJob(null)}>
              <Text style={styles.backText}>‹ Training content</Text>
            </Touchable>
          ) : (
            <Text style={styles.headerTitle}>Training content</Text>
          )}
          <Touchable feedback="tint" onPress={close} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </Touchable>
        </View>

        {!openJob && (
          <View style={styles.tabs}>
            {([['sources', 'Sources'], ['review', 'Review'], ['photos', 'Photos & custom']] as const).map(([key, label]) => (
              <Touchable
                key={key}
                feedback="tint"
                onPress={() => setTab(key)}
                style={[styles.tab, tab === key && styles.tabActive]}
              >
                <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
              </Touchable>
            ))}
          </View>
        )}

        {openJob ? (
          <SourceDetail job={openJob} />
        ) : tab === 'review' ? (
          <ReviewTab />
        ) : tab === 'photos' ? (
          <PhotosTab />
        ) : isLoading ? (
          <View style={styles.loading}><ActivityIndicator color={C.primary} /></View>
        ) : (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <View style={styles.summary}>
              <Summary label="Sources done" value={`${totals.done}`} />
              <Summary label="Facts" value={`${totals.facts}`} />
              <Summary label="Live questions" value={`${totals.active}`} />
              <Summary label="Rejected" value={`${totals.rejected}`} />
              <Summary label="AI cost" value={`$${totals.cost.toFixed(2)}`} />
            </View>
            {(totals.queued > 0 || totals.running > 0) && (
              <View style={styles.progress}>
                <ActivityIndicator color={C.primary} size="small" />
                <Text style={styles.progressText}>
                  {totals.running} running · {totals.queued} queued
                  {pumping ? '' : ' — paused'}
                </Text>
                <Touchable feedback="tint" onPress={() => setPumping((p) => !p)}>
                  <Text style={styles.linkText}>{pumping ? 'Pause' : 'Resume'}</Text>
                </Touchable>
              </View>
            )}

            <Button
              label="Run pilot (15 dishes + 10 SOPs)"
              onPress={() => void runEnqueue('pilot')}
              loading={enqueue.isPending}
              style={styles.actionBtn}
            />
            <Button
              label="Generate everything"
              variant="secondary"
              onPress={confirmAll}
              disabled={enqueue.isPending}
              style={styles.actionBtn}
            />
            <Button
              label="Check for changes"
              variant="ghost"
              onPress={() => void checkForChanges()}
              loading={checking}
              style={styles.actionBtn}
            />

            <GuidelinesEditor />

            <Text style={styles.sectionLabel}>SOURCES</Text>
            {latestJobs.length === 0 && <Text style={styles.hint}>Nothing generated yet. Start with the pilot.</Text>}
            {latestJobs.map((j) => (
              <Touchable
                key={j.id}
                feedback="tint"
                style={styles.jobRow}
                onPress={() => j.status === 'done' && setOpenJob(j)}
                disabled={j.status !== 'done'}
              >
                <View style={styles.jobMain}>
                  <Text style={styles.jobLabel} numberOfLines={1}>{j.label}</Text>
                  <Text style={styles.jobSub} numberOfLines={2}>
                    {j.sourceType === 'menu_item' ? 'Dish' : 'SOP'}
                    {j.status === 'done' && ` · ${(j.stats.units_added ?? 0) + (j.stats.units_kept ?? 0)} facts · ${j.stats.questions_active ?? 0} questions`}
                    {j.status === 'done' && (j.stats.questions_rejected ?? 0) > 0 && ` (${j.stats.questions_rejected} rejected)`}
                    {j.stats.cost_usd != null && ` · $${j.stats.cost_usd.toFixed(2)}`}
                    {j.error && ` · ${j.error}`}
                  </Text>
                </View>
                <Text style={[styles.badge, { backgroundColor: STATUS_COLORS[j.status].bg, color: STATUS_COLORS[j.status].fg }]}>
                  {j.status === 'failed' ? 'Failed' : j.status === 'done' ? 'Done' : j.status === 'running' ? 'Working' : 'Queued'}
                </Text>
              </Touchable>
            ))}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

// Company admins' own house rules for generation (spellings, what matters
// most for this restaurant). Saving changes every source's fingerprint, so
// the next Generate run rebuilds everything under the new guidelines.
function GuidelinesEditor() {
  const { data: saved = '', isLoading } = useContentGuidelines();
  const save = useSaveContentGuidelines();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? saved;
  const dirty = draft !== null && draft.trim() !== saved.trim();

  const handleSave = async () => {
    try {
      await save.mutateAsync(text);
      setDraft(null);
      showAppAlert(
        'Guidelines saved',
        'They apply to the next generation run. Existing content is rebuilt the next time you generate.',
      );
    } catch (e) {
      showAppAlert('Could not save', (e as Error).message);
    }
  };

  if (isLoading) return null;
  return (
    <View style={styles.guidelines}>
      <Text style={styles.sectionLabel}>CONTENT GUIDELINES</Text>
      <Text style={styles.hint}>
        House rules added to every question this company generates — spellings, tone, what matters
        most to your guests.
      </Text>
      <TextInput
        style={styles.guidelinesInput}
        value={text}
        onChangeText={setDraft}
        placeholder="e.g. Use Ukrainian spellings (Lviv, Kyiv). Ingredient detail matters for every dish."
        placeholderTextColor={C.textMuted}
        multiline
        maxLength={4000}
        textAlignVertical="top"
      />
      {dirty && (
        <Button label="Save guidelines" onPress={() => void handleSave()} loading={save.isPending} />
      )}
    </View>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryCell}>
      <Text style={styles.summaryValue}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

// ── One source: facts, lessons, questions ───────────────────────────────────

function SourceDetail({ job }: { job: GenerationJob }) {
  const { data: units = [], isLoading } = useSourceUnits(job.sourceType, job.sourceId, true);
  const { nameOf } = useCompanyLocations();

  if (isLoading) return <View style={styles.loading}><ActivityIndicator color={C.primary} /></View>;

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Text style={styles.formTitle}>{job.label}</Text>
      <Text style={styles.hint}>
        {units.length} facts · {units.reduce((n, u) => n + u.questions.filter((q) => q.status === 'active').length, 0)} live questions
      </Text>
      {units.map((u, i) => (
        <View key={u.id} style={styles.unitCard}>
          <Text style={styles.unitMeta}>
            FACT {i + 1} · {u.topic.replace(/_/g, ' ').toUpperCase()}
            {` · ${u.importance.toUpperCase()}`}
            {u.locations.length ? ` · ${u.locations.map(nameOf).join(', ')}` : ''}
          </Text>
          <Text style={styles.unitStatement}>{u.statement}</Text>
          {u.lesson && (
            <View style={styles.lesson}>
              <Text style={styles.lessonTitle}>{u.lesson.title}</Text>
              <Text style={styles.lessonBody}>{u.lesson.body}</Text>
            </View>
          )}
          {u.questions.map((q) => <QuestionView key={q.id} q={q} />)}
        </View>
      ))}
    </ScrollView>
  );
}

function optionText(o: string | { label: string; image: string | null }): string {
  if (typeof o === 'string') return o;
  return [o.label, o.image ? '(photo)' : ''].filter(Boolean).join(' ');
}

function QuestionView({ q }: { q: ContentQuestion }) {
  const setStatus = useSetQuestionStatus();
  const [editing, setEditing] = useState(false);
  const answer = q.answer ?? {};
  const correctSet = new Set<string>(
    Array.isArray(answer.correct) ? (answer.correct as string[]) : answer.correct ? [answer.correct as string] : [],
  );
  const correctIndex = typeof answer.correct_index === 'number' ? answer.correct_index : -1;
  const rejected = q.status === 'rejected';
  const pulled = q.status === 'retired';
  const pending = q.status === 'pending_review';

  const changeStatus = (status: 'active' | 'retired' | 'rejected') =>
    setStatus.mutate(
      { id: q.id, status },
      { onError: (e) => showAppAlert('Could not update', (e as Error).message) },
    );

  return (
    <View style={[styles.question, (rejected || pulled) && styles.questionRejected]}>
      <Text style={styles.questionMeta}>
        {TYPE_LABELS[q.type]} · level {q.difficulty}
        {rejected ? ' · REJECTED' : pulled ? ' · PULLED' : pending ? ' · NEEDS REVIEW' : ''}
      </Text>
      {editing ? (
        <QuestionEditor q={q} onDone={() => setEditing(false)} />
      ) : (
        <>
          <Text style={styles.questionPrompt}>{q.prompt}</Text>
          {q.content.image && <Text style={styles.option}>(question photo)</Text>}
          {q.content.options?.map((o, i) => {
            const right = typeof o === 'string' ? correctSet.has(o) : i === correctIndex;
            return (
              <Text key={i} style={[styles.option, right && styles.optionCorrect]}>
                {right ? '✓ ' : '· '}{optionText(o)}
              </Text>
            );
          })}
          {q.content.mode && (
            <Text style={styles.option}>
              {q.content.mode === 'identify' ? 'Shows the dish photo; options are other dishes.' : 'Shows photos of similar dishes to pick from.'}
            </Text>
          )}
          {q.type === 'order' && Array.isArray(answer.order) && (answer.order as string[]).map((s, i) => (
            <Text key={s} style={styles.option}>{i + 1}. {s}</Text>
          ))}
          {q.type === 'true_false' && <Text style={styles.optionCorrect}>✓ {answer.value ? 'True' : 'False'}</Text>}
          {q.type === 'open' && typeof answer.model_answer === 'string' && (
            <Text style={styles.option}>Model answer: {answer.model_answer}</Text>
          )}
          {q.explanation ? <Text style={styles.explanation}>{q.explanation}</Text> : null}
          {rejected && q.validation?.issue && <Text style={styles.rejectReason}>Why rejected: {q.validation.issue}</Text>}

          <View style={styles.qActions}>
            {pending && <QAction label="Approve" onPress={() => changeStatus('active')} />}
            {(rejected || pulled) && <QAction label="Restore" onPress={() => changeStatus('active')} />}
            {(q.status === 'active' || pending) && <QAction label="Pull" danger onPress={() => changeStatus('retired')} />}
            <QAction label="Edit" onPress={() => setEditing(true)} />
          </View>
        </>
      )}
    </View>
  );
}

function QAction({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Touchable feedback="tint" onPress={onPress} style={styles.qAction}>
      <Text style={[styles.qActionText, danger && styles.qActionDanger]}>{label}</Text>
    </Touchable>
  );
}

// ── Review: questions waiting for an admin ──────────────────────────────────

function ReviewTab() {
  const { data: questions = [], isLoading } = useReviewQueue();
  if (isLoading) return <View style={styles.loading}><ActivityIndicator color={C.primary} /></View>;
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Text style={styles.hint}>
        Critical questions wait here when the company reviews critical content before it goes live.
        Approve, edit or pull each one. Rejected and pulled questions stay visible on each source.
      </Text>
      {questions.length === 0 && <Text style={styles.hint}>Nothing waiting for review.</Text>}
      {questions.map((q) => (
        <View key={q.id} style={styles.unitCard}>
          <Text style={styles.unitStatement}>{q.statement}</Text>
          <QuestionView q={q} />
        </View>
      ))}
    </ScrollView>
  );
}

// ── Photo and custom questions ──────────────────────────────────────────────

function PhotosTab() {
  const sync = useSyncPhotoQuestions();
  const { data: custom = [], isLoading } = useCustomQuestions();
  const [building, setBuilding] = useState(false);

  const runSync = async () => {
    try {
      const r = await sync.mutateAsync();
      showAppAlert(
        'Photo questions updated',
        `${r.dishes_added} ${r.dishes_added === 1 ? 'dish' : 'dishes'} added, ${r.dishes_retired} removed (no photo any more).`,
      );
    } catch (e) {
      showAppAlert('Could not update', (e as Error).message);
    }
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.sectionLabel}>FROM MENU PHOTOS</Text>
      <Text style={styles.hint}>
        Every photographed dish gets two questions — “Which dish is this?” and “Which photo shows …?”.
        Wrong options are picked from similar dishes each time, so they don’t repeat. No AI cost.
      </Text>
      <Button label="Update photo questions" onPress={() => void runSync()} loading={sync.isPending} style={styles.actionBtn} />

      <Text style={styles.sectionLabel}>CUSTOM PHOTO QUESTIONS</Text>
      {building ? (
        <CustomQuestionBuilder onDone={() => setBuilding(false)} />
      ) : (
        <Button label="+ New photo question" variant="secondary" onPress={() => setBuilding(true)} style={styles.actionBtn} />
      )}
      {isLoading && <ActivityIndicator color={C.primary} />}
      {custom.map((q) => (
        <View key={q.id} style={styles.unitCard}>
          <QuestionView q={q} />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root:   { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  headerTitle:  { fontSize: 17, fontFamily: FONT.semiBold, color: C.text },
  backText:     { fontSize: 15, fontFamily: FONT.medium, color: C.primary },
  closeBtn:     { width: 32, height: 32, borderRadius: 16, backgroundColor: C.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },

  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll:  { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },

  summary: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12,
  },
  summaryCell: {
    flexGrow: 1, minWidth: 90,
    backgroundColor: C.surface, borderRadius: 12, borderWidth: 1, borderColor: C.border,
    paddingVertical: 10, paddingHorizontal: 12,
  },
  summaryValue: { fontSize: 20, fontFamily: FONT.bold, color: C.text },
  summaryLabel: { fontSize: 12, fontFamily: FONT.regular, color: C.textMuted, marginTop: 2 },

  progress: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: C.goldMuted, borderRadius: 12, padding: 12, marginBottom: 12,
  },
  progressText: { flex: 1, fontSize: 14, fontFamily: FONT.medium, color: C.goldText },
  linkText:     { fontSize: 14, fontFamily: FONT.semiBold, color: C.primary },

  actionBtn: { marginBottom: 10 },

  tabs: {
    flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingTop: 12,
  },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: C.surfaceHigh },
  tabActive: { backgroundColor: C.primary },
  tabText: { fontSize: 13, fontFamily: FONT.semiBold, color: C.textSub },
  tabTextActive: { color: C.bg },

  qActions: { flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  qAction: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: C.surfaceHigh },
  qActionText: { fontSize: 12, fontFamily: FONT.semiBold, color: C.primary },
  qActionDanger: { color: C.error },

  guidelines: { marginTop: 8 },
  guidelinesInput: {
    minHeight: 96,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    fontFamily: FONT.regular,
    color: C.text,
    lineHeight: 20,
    marginBottom: 10,
  },

  sectionLabel: {
    fontSize: 11, fontFamily: FONT.bold, color: C.greenLabel,
    letterSpacing: 1.5, marginTop: 16, marginBottom: 8,
  },
  hint: { fontSize: 13, color: C.textMuted, fontFamily: FONT.regular, lineHeight: 19, marginBottom: 12 },

  jobRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: C.surface, borderRadius: 14, borderWidth: 1, borderColor: C.border,
    paddingHorizontal: 14, paddingVertical: 11, marginBottom: 8,
  },
  jobMain:  { flex: 1 },
  jobLabel: { fontSize: 15, fontFamily: FONT.semiBold, color: C.text },
  jobSub:   { fontSize: 12, fontFamily: FONT.regular, color: C.textMuted, marginTop: 2 },
  badge: {
    fontSize: 12, fontFamily: FONT.medium, borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden',
  },

  formTitle: { fontSize: 20, fontFamily: FONT.bold, color: C.text, marginBottom: 4 },

  unitCard: {
    backgroundColor: C.surface, borderRadius: 14, borderWidth: 1, borderColor: C.border,
    padding: 14, marginBottom: 12,
  },
  unitMeta:      { fontSize: 11, fontFamily: FONT.bold, color: C.greenLabel, letterSpacing: 1, marginBottom: 6 },
  unitStatement: { fontSize: 15, fontFamily: FONT.semiBold, color: C.text, lineHeight: 21 },
  lesson: { backgroundColor: C.primaryMuted, borderRadius: 10, padding: 10, marginTop: 10 },
  lessonTitle: { fontSize: 13, fontFamily: FONT.bold, color: C.primary },
  lessonBody:  { fontSize: 13, fontFamily: FONT.regular, color: C.textBody, marginTop: 3, lineHeight: 19 },

  question: { borderTopWidth: 1, borderTopColor: C.border, marginTop: 10, paddingTop: 10 },
  questionRejected: { opacity: 0.6 },
  questionMeta:   { fontSize: 11, fontFamily: FONT.semiBold, color: C.textMuted, marginBottom: 4 },
  questionPrompt: { fontSize: 14, fontFamily: FONT.medium, color: C.text, lineHeight: 20, marginBottom: 4 },
  option:        { fontSize: 13, fontFamily: FONT.regular, color: C.textBody, lineHeight: 19 },
  optionCorrect: { fontSize: 13, fontFamily: FONT.semiBold, color: C.primary, lineHeight: 19 },
  explanation:   { fontSize: 12, fontFamily: FONT.regular, color: C.textSub, marginTop: 6, fontStyle: 'italic', lineHeight: 17 },
  rejectReason:  { fontSize: 12, fontFamily: FONT.medium, color: C.error, marginTop: 4 },
});
