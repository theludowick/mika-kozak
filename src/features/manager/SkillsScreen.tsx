import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView } from 'react-native';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/FilterChip';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';
import {
  useManagerScope,
  useSaveSkill,
  useSkills,
  type Skill,
} from '../../services/managerService';
import { LinkText, Loading, Notice, Section, ui } from './ui';

// Practical skills — hands-on things a quiz can't check ("Opens the bar",
// "Carves the duck"), per role. Managers sign them off on a person's page;
// a pass pays +50 XP, and every skill for someone's role must be passed
// before their professional rank can be confirmed.

interface Draft {
  id?: string;
  name: string;
  description: string;
  roles: string[];
}

const EMPTY: Draft = { name: '', description: '', roles: [] };

export function SkillsScreen() {
  const { data: scope } = useManagerScope();
  const { data, isLoading, error } = useSkills();
  const save = useSaveSkill();
  const [draft, setDraft] = useState<Draft | null>(null);
  const roles = (scope?.positions ?? []).map((p) => p.name);

  const submit = () => {
    if (!draft?.name.trim()) {
      showAppAlert('Give the skill a name');
      return;
    }
    save.mutate(
      { skill: { ...draft, isActive: true } },
      {
        onSuccess: () => setDraft(null),
        onError: (e) => showAppAlert('Couldn’t save', (e as Error).message),
      },
    );
  };

  const setActive = (k: Skill, isActive: boolean) =>
    save.mutate(
      { skill: { id: k.id, name: k.name, description: k.description, roles: k.roles, isActive } },
      { onError: (e) => showAppAlert('Couldn’t save', (e as Error).message) },
    );

  const active = (data?.skills ?? []).filter((k) => k.is_active);
  const retired = (data?.skills ?? []).filter((k) => !k.is_active);

  return (
    <ScrollView contentContainerStyle={ui.page}>
      {draft ? (
        <View style={ui.card}>
          <Text style={ui.cardTitle}>{draft.id ? 'Edit skill' : 'New skill'}</Text>
          <TextInput
            value={draft.name}
            onChangeText={(name) => setDraft({ ...draft, name })}
            placeholder="e.g. Opens the bar"
            placeholderTextColor={C.textMuted}
            style={styles.input}
          />
          <TextInput
            value={draft.description}
            onChangeText={(description) => setDraft({ ...draft, description })}
            placeholder="What passing looks like (optional)"
            placeholderTextColor={C.textMuted}
            style={[styles.input, styles.multiline]}
            multiline
          />
          <Text style={ui.hint}>For which roles? None picked = everyone.</Text>
          <View style={styles.chips}>
            {roles.map((r) => {
              const on = draft.roles.some((x) => x.toLowerCase() === r.toLowerCase());
              return (
                <FilterChip
                  key={r}
                  label={r}
                  selected={on}
                  onPress={() =>
                    setDraft({
                      ...draft,
                      roles: on
                        ? draft.roles.filter((x) => x.toLowerCase() !== r.toLowerCase())
                        : [...draft.roles, r],
                    })
                  }
                />
              );
            })}
          </View>
          <View style={styles.actions}>
            <Button
              label="Save skill"
              onPress={submit}
              loading={save.isPending}
              style={styles.flex}
            />
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => setDraft(null)}
              style={styles.flex}
            />
          </View>
        </View>
      ) : (
        <Button label="Add a skill" onPress={() => setDraft(EMPTY)} />
      )}

      {error ? (
        <Notice title="Skills aren’t available right now" text={(error as Error).message} />
      ) : isLoading ? (
        <Loading />
      ) : active.length === 0 ? (
        <Notice
          title="No practical skills yet"
          text="Add the hands-on skills each role needs. Managers sign them off on a person’s page."
        />
      ) : (
        <Section title={`Skills · ${active.length}`}>
          <View style={ui.card}>
            {active.map((k, i) => (
              <View key={k.id} style={[styles.skill, i > 0 && ui.rowDivider]}>
                <Text style={ui.cardTitle}>{k.name}</Text>
                {!!k.description && <Text style={ui.cardText}>{k.description}</Text>}
                <Text style={ui.hint}>{k.roles.length ? k.roles.join(', ') : 'Every role'}</Text>
                <View style={styles.links}>
                  <LinkText
                    label="Edit"
                    onPress={() =>
                      setDraft({
                        id: k.id,
                        name: k.name,
                        description: k.description,
                        roles: k.roles,
                      })
                    }
                  />
                  <LinkText label="Retire" onPress={() => setActive(k, false)} />
                </View>
              </View>
            ))}
          </View>
        </Section>
      )}

      {retired.length > 0 && (
        <Section title="Retired">
          <View style={ui.card}>
            {retired.map((k, i) => (
              <View key={k.id} style={[ui.row, i > 0 && ui.rowDivider]}>
                <Text style={[ui.cardText, ui.grow]}>{k.name}</Text>
                <LinkText label="Restore" onPress={() => setActive(k, true)} />
              </View>
            ))}
          </View>
        </Section>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  input: {
    backgroundColor: C.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 15,
    fontFamily: FONT.regular,
    color: C.text,
  },
  multiline: { minHeight: 64, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actions: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  skill: { gap: 4 },
  links: { flexDirection: 'row', gap: 18 },
});
