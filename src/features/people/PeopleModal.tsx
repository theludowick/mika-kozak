import React, { useMemo, useState } from 'react';
import { Modal, View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { useAuth } from '../auth/AuthContext';
import { useCompanyLocations } from '../company/useCompanyLocations';
import { usePositions } from '../../services/positionService';
import {
  useCompanyMembers,
  useSaveMember,
  useRemoveMember,
  type CompanyMember,
  type MemberAssignment,
} from '../../services/peopleService';
import { ROLE_LABELS, type CompanyRole } from '../../types/company';
import type { LocationCode } from '../../types/menu';
import { C, FONT } from '../../constants/theme';

const ROLE_ORDER: CompanyRole[] = ['user', 'manager', 'company_admin'];

const ROLE_HINTS: Record<CompanyRole, string> = {
  user: 'Trains and sees content for their locations and positions.',
  manager: 'Also sees team progress for the locations they run.',
  company_admin: 'Manages content, people and settings for the whole company.',
};

interface PeopleModalProps {
  visible: boolean;
  onClose: () => void;
}

// Form state: null = list view, 'new' = inviting, a member = editing them.
type Editing = 'new' | CompanyMember | null;

export function PeopleModal({ visible, onClose }: PeopleModalProps) {
  const { company } = useAuth();
  const { data: members = [], isLoading } = useCompanyMembers();
  const { nameOf } = useCompanyLocations();
  const [editing, setEditing] = useState<Editing>(null);

  const close = () => {
    setEditing(null);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <View style={styles.root}>
        <View style={styles.header}>
          {editing ? (
            <Touchable feedback="tint" onPress={() => setEditing(null)}>
              <Text style={styles.backText}>‹ People</Text>
            </Touchable>
          ) : (
            <Text style={styles.headerTitle}>People · {company?.name}</Text>
          )}
          <Touchable feedback="tint" onPress={close} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </Touchable>
        </View>

        {editing ? (
          <MemberForm
            key={editing === 'new' ? 'new' : editing.userId}
            member={editing === 'new' ? null : editing}
            onDone={() => setEditing(null)}
          />
        ) : isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={C.primary} />
          </View>
        ) : (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <Button
              label="+ Invite person"
              onPress={() => setEditing('new')}
              style={styles.inviteBtn}
            />
            {members.map((m) => (
              <Touchable
                key={m.userId}
                feedback="tint"
                style={styles.memberRow}
                onPress={() => setEditing(m)}
              >
                <View style={styles.memberMain}>
                  <Text style={styles.memberName}>{m.fullName || m.email}</Text>
                  <Text style={styles.memberSub} numberOfLines={1}>
                    {m.fullName ? `${m.email} · ` : ''}
                    {summarizeLocations(m.assignments, nameOf) || 'All locations'}
                  </Text>
                </View>
                <View style={styles.memberRight}>
                  {m.pending && <Text style={styles.pendingBadge}>Invited</Text>}
                  <Text style={styles.roleBadge}>{ROLE_LABELS[m.role]}</Text>
                  <Text style={styles.chevron}>›</Text>
                </View>
              </Touchable>
            ))}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

function summarizeLocations(
  assignments: MemberAssignment[],
  nameOf: (code: string) => string,
): string {
  return [...new Set(assignments.map((a) => a.location))].map(nameOf).join(', ');
}

// ── Invite / edit form ───────────────────────────────────────────────────────

function MemberForm({ member, onDone }: { member: CompanyMember | null; onDone: () => void }) {
  const { user } = useAuth();
  const { locations } = useCompanyLocations();
  const { data: positions = [] } = usePositions();
  const saveMember = useSaveMember();
  const removeMember = useRemoveMember();

  const [fullName, setFullName] = useState(member?.fullName ?? '');
  const [email, setEmail] = useState(member?.email ?? '');
  const [role, setRole] = useState<CompanyRole>(member?.role ?? 'user');
  // Assignment keys are `${location}:${position}`.
  const [assigned, setAssigned] = useState<Set<string>>(
    () => new Set((member?.assignments ?? []).map((a) => `${a.location}:${a.position}`)),
  );
  const [managed, setManaged] = useState<Set<LocationCode>>(
    () => new Set(member?.managedLocations ?? []),
  );
  const isSelf = member?.userId === user?.id;

  const positionsByLocation = useMemo(() => {
    const map = new Map<string, { code: string; name: string }[]>();
    for (const p of positions) {
      const list = map.get(p.location) ?? [];
      list.push({ code: p.code, name: p.name });
      map.set(p.location, list);
    }
    return map;
  }, [positions]);

  const toggleAssignment = (loc: LocationCode, pos: string) => {
    setAssigned((prev) => {
      const next = new Set(prev);
      const key = `${loc}:${pos}`;
      if (next.has(key)) {
        next.delete(key);
      } else {
        // 'All positions' and specific positions at one location are exclusive.
        for (const k of [...next]) {
          if (!k.startsWith(`${loc}:`)) continue;
          if (pos === 'all' || k === `${loc}:all`) next.delete(k);
        }
        next.add(key);
      }
      return next;
    });
  };

  const toggleManaged = (loc: LocationCode) => {
    setManaged((prev) => {
      const next = new Set(prev);
      if (next.has(loc)) next.delete(loc);
      else next.add(loc);
      return next;
    });
  };

  const handleSave = async () => {
    const assignments = [...assigned].map((k) => {
      const [location, position] = k.split(':') as [string, string];
      return { location, position };
    });
    try {
      const { invited } = await saveMember.mutateAsync({
        email: email.trim(),
        fullName: fullName.trim(),
        role,
        assignments,
        managedLocations: role === 'manager' ? [...managed] : [],
      });
      showAppAlert(
        invited ? 'Invite sent' : member ? 'Saved' : 'Added',
        invited
          ? `${email.trim()} will get an email with a link to set their password.`
          : member
            ? undefined
            : 'They already had a Mika account, so they can sign in right away.',
      );
      onDone();
    } catch (e) {
      showAppAlert('Could not save', (e as Error).message);
    }
  };

  const handleRemove = () => {
    if (!member) return;
    showAppAlert(
      'Remove from company',
      `Remove ${member.fullName || member.email}? Their account stays, but they lose access to this company.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            removeMember.mutate(member, {
              onSuccess: onDone,
              onError: (e) => showAppAlert('Could not remove', (e as Error).message),
            });
          },
        },
      ],
    );
  };

  const needsAssignment = role !== 'company_admin' && assigned.size === 0;
  const canSave = !!email.trim() && !needsAssignment && !saveMember.isPending;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.formTitle}>{member ? 'Edit person' : 'Invite person'}</Text>

      <Input
        label="Full name"
        value={fullName}
        onChangeText={setFullName}
        placeholder="First Last"
      />
      <Input
        label="Email"
        value={email}
        onChangeText={setEmail}
        placeholder="name@company.com"
        autoCapitalize="none"
        keyboardType="email-address"
        editable={!member}
      />

      <Text style={styles.sectionLabel}>ROLE</Text>
      <View style={styles.chipRow}>
        {ROLE_ORDER.map((r) => (
          <Touchable
            key={r}
            feedback="tint"
            style={[styles.chip, role === r && styles.chipActive]}
            onPress={() => setRole(r)}
            disabled={isSelf}
          >
            <Text style={[styles.chipText, role === r && styles.chipTextActive]}>
              {ROLE_LABELS[r]}
            </Text>
          </Touchable>
        ))}
      </View>
      <Text style={styles.hint}>
        {isSelf ? 'You can’t change your own role.' : ROLE_HINTS[role]}
      </Text>

      <Text style={styles.sectionLabel}>LOCATIONS & POSITIONS</Text>
      {role === 'company_admin' && (
        <Text style={styles.hint}>Optional for admins — they see every location.</Text>
      )}
      {locations.map((loc) => {
        const locPositions = positionsByLocation.get(loc.code) ?? [];
        return (
          <View key={loc.code} style={styles.locCard}>
            <Text style={styles.locTitle}>{loc.name}</Text>
            <View style={styles.chipRow}>
              {[{ code: 'all', name: 'All positions' }, ...locPositions].map((p) => {
                const active = assigned.has(`${loc.code}:${p.code}`);
                return (
                  <Touchable
                    key={p.code}
                    feedback="tint"
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => toggleAssignment(loc.code, p.code)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{p.name}</Text>
                  </Touchable>
                );
              })}
            </View>
          </View>
        );
      })}

      {role === 'manager' && (
        <>
          <Text style={styles.sectionLabel}>RUNS THESE LOCATIONS</Text>
          <View style={styles.chipRow}>
            {locations.map((loc) => {
              const active = managed.has(loc.code);
              return (
                <Touchable
                  key={loc.code}
                  feedback="tint"
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => toggleManaged(loc.code)}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{loc.name}</Text>
                </Touchable>
              );
            })}
          </View>
        </>
      )}

      {needsAssignment && <Text style={styles.warn}>Pick at least one location and position.</Text>}

      <Button
        label={member ? 'Save changes' : 'Send invite'}
        onPress={() => void handleSave()}
        loading={saveMember.isPending}
        disabled={!canSave}
        style={styles.saveBtn}
      />
      {member && !isSelf && (
        <Button
          label="Remove from company"
          variant="danger"
          onPress={handleRemove}
          loading={removeMember.isPending}
          style={styles.removeBtn}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  headerTitle: { fontSize: 17, fontFamily: FONT.semiBold, color: C.text },
  backText: { fontSize: 15, fontFamily: FONT.medium, color: C.primary },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },

  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },

  inviteBtn: { marginBottom: 16 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 8,
  },
  memberMain: { flex: 1, marginRight: 8 },
  memberName: { fontSize: 15, fontFamily: FONT.semiBold, color: C.text },
  memberSub: { fontSize: 13, fontFamily: FONT.regular, color: C.textMuted, marginTop: 2 },
  memberRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  roleBadge: {
    fontSize: 12,
    fontFamily: FONT.medium,
    color: C.primary,
    backgroundColor: C.primaryMuted,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  pendingBadge: {
    fontSize: 12,
    fontFamily: FONT.medium,
    color: C.goldText,
    backgroundColor: C.goldMuted,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  chevron: { fontSize: 18, color: C.chevron },

  formTitle: { fontSize: 20, fontFamily: FONT.bold, color: C.text, marginBottom: 16 },
  sectionLabel: {
    fontSize: 11,
    fontFamily: FONT.bold,
    color: C.greenLabel,
    letterSpacing: 1.5,
    marginTop: 8,
    marginBottom: 8,
  },
  hint: {
    fontSize: 13,
    color: C.textMuted,
    fontFamily: FONT.regular,
    lineHeight: 19,
    marginTop: 6,
    marginBottom: 12,
  },
  warn: { fontSize: 13, color: C.error, fontFamily: FONT.medium, marginTop: 4 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  chipActive: { backgroundColor: C.primary, borderColor: C.primary },
  chipText: { fontSize: 13, fontFamily: FONT.medium, color: C.textBody },
  chipTextActive: { color: C.bg },

  locCard: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    marginBottom: 10,
  },
  locTitle: { fontSize: 15, fontFamily: FONT.semiBold, color: C.text, marginBottom: 10 },

  saveBtn: { marginTop: 20 },
  removeBtn: { marginTop: 10 },
});
