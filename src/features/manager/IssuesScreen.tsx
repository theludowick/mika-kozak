import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { useAuth } from '../auth/AuthContext';
import { TrainingContentModal } from '../trainingContent/TrainingContentModal';
import { useIssuesView, useResolveIssue } from '../../services/managerService';
import { LinkText, Loading, Notice, Section, ui } from './ui';

// What staff have flagged as wrong or missing, and (for admins) critical
// questions waiting for approval. Resolving goes through the manager
// function, so managers can act on issues without admin access.

function when(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function IssuesScreen() {
  const router = useRouter();
  const { isAdmin } = useAuth();
  const [contentOpen, setContentOpen] = useState(false);
  const { data, isLoading, error } = useIssuesView();
  const resolve = useResolveIssue();

  const confirmResolve = (id: string, name: string) =>
    showAppAlert('Mark as done?', `The issue on “${name}” moves to Resolved.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Mark as done',
        onPress: () =>
          resolve.mutate(id, {
            onError: (e) => showAppAlert('Couldn’t update the issue', (e as Error).message),
          }),
      },
    ]);

  if (error) {
    return (
      <View style={ui.page}>
        <Notice title="Issues aren’t available right now" text={(error as Error).message} />
      </View>
    );
  }
  if (isLoading || !data) return <Loading />;

  const open = data.issues.filter((i) => !i.resolved);
  const resolved = data.issues.filter((i) => i.resolved).slice(0, 10);

  return (
    <ScrollView contentContainerStyle={ui.page}>
      <Section title={`Reported issues · ${open.length} open`}>
        <View style={ui.card}>
          {open.length === 0 ? (
            <Text style={ui.cardText}>Nothing open. ✓</Text>
          ) : (
            open.map((issue, i) => (
              <View key={issue.id} style={[styles.issue, i > 0 && ui.rowDivider]}>
                <Text style={ui.cardTitle}>
                  {issue.item_type === 'question' ? 'Training question: ' : ''}
                  {issue.item_name}
                </Text>
                <Text style={ui.cardText}>{issue.message}</Text>
                <Text style={ui.hint}>
                  {issue.submitted_by_name ?? 'Someone'} · {when(issue.created_at)}
                </Text>
                <View style={styles.actions}>
                  {issue.item_type === 'question' ? (
                    issue.unitId ? (
                      <LinkText
                        label="Open the question →"
                        onPress={() =>
                          router.push({
                            pathname: '/manage/knowledge' as never,
                            params: { unitId: issue.unitId! },
                          })
                        }
                      />
                    ) : (
                      <View />
                    )
                  ) : (
                    <LinkText
                      label="Go to item →"
                      onPress={() =>
                        router.push(
                          (issue.item_type === 'sop'
                            ? `/sop/${issue.item_id}`
                            : `/menu/${issue.item_id}`) as never,
                        )
                      }
                    />
                  )}
                  <Button
                    label="Mark as done"
                    variant="secondary"
                    onPress={() => confirmResolve(issue.id, issue.item_name)}
                    loading={resolve.isPending && resolve.variables === issue.id}
                    style={styles.done}
                  />
                </View>
              </View>
            ))
          )}
        </View>
      </Section>

      {data.canReview && (
        <Section title={`Critical questions awaiting review · ${data.review.length}`}>
          <View style={ui.card}>
            {data.review.length === 0 ? (
              <Text style={ui.cardText}>Nothing waiting. ✓</Text>
            ) : (
              data.review.map((q, i) => (
                <View key={q.questionId} style={[styles.issue, i > 0 && ui.rowDivider]}>
                  <Text style={ui.cardText}>{q.prompt}</Text>
                  {!!q.statement && <Text style={ui.hint}>Fact: {q.statement}</Text>}
                </View>
              ))
            )}
            {data.review.length > 0 && (
              <LinkText label="Review in Training content →" onPress={() => setContentOpen(true)} />
            )}
          </View>
        </Section>
      )}

      {resolved.length > 0 && (
        <Section title="Recently resolved">
          <View style={ui.card}>
            {resolved.map((issue, i) => (
              <View key={issue.id} style={[styles.issue, i > 0 && ui.rowDivider]}>
                <Text style={ui.cardText}>
                  {issue.item_name} — {issue.message}
                </Text>
                <Text style={ui.hint}>
                  Resolved{issue.resolved_by_name ? ` by ${issue.resolved_by_name}` : ''}
                  {issue.resolved_at ? ` · ${when(issue.resolved_at)}` : ''}
                </Text>
              </View>
            ))}
          </View>
        </Section>
      )}

      {isAdmin && (
        <TrainingContentModal visible={contentOpen} onClose={() => setContentOpen(false)} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  issue: { gap: 4 },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 4,
  },
  done: { paddingHorizontal: 14, minHeight: 36 },
});
