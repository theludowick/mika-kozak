import React, { useState } from 'react';
import { Modal, View, Text, StyleSheet, ScrollView, TextInput } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { Touchable } from '../../components/ui/Touchable';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { C, FONT } from '../../constants/theme';

// Super-admin only: switch between companies and onboard new ones. A new
// company starts empty — switch into it, then invite its first admin from
// People.

interface CompaniesModalProps {
  visible: boolean;
  onClose: () => void;
}

interface DraftLocation {
  code: string;
  name: string;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function CompaniesModal({ visible, onClose }: CompaniesModalProps) {
  const { companies, company, setActiveCompany, refreshAccess } = useAuth();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('America/Vancouver');
  const [locations, setLocations] = useState<DraftLocation[]>([{ code: '', name: '' }]);

  const createCompany = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('create_company', {
        p_name: name.trim(),
        p_slug: slugify(name),
        p_timezone: timezone.trim(),
        p_locations: locations.filter((l) => l.code.trim() && l.name.trim()),
      });
      if (error) throw new Error(error.message);
      return data as string;
    },
  });

  const resetForm = () => {
    setCreating(false);
    setName('');
    setTimezone('America/Vancouver');
    setLocations([{ code: '', name: '' }]);
  };

  const handleCreate = async () => {
    try {
      const newId = await createCompany.mutateAsync();
      await refreshAccess();
      setActiveCompany(newId);
      resetForm();
      onClose();
      showAppAlert(
        'Company created',
        `You're now in ${name.trim()}. Open People to invite its first admin.`,
      );
    } catch (e) {
      showAppAlert('Could not create company', (e as Error).message);
    }
  };

  const updateLocation = (i: number, patch: Partial<DraftLocation>) => {
    setLocations((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  };

  const validLocations = locations.filter((l) => l.code.trim() && l.name.trim());
  const canCreate = !!name.trim() && validLocations.length > 0 && !createCompany.isPending;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <View style={styles.header}>
          {creating ? (
            <Touchable feedback="tint" onPress={resetForm}>
              <Text style={styles.backText}>‹ Companies</Text>
            </Touchable>
          ) : (
            <Text style={styles.headerTitle}>Companies</Text>
          )}
          <Touchable feedback="tint" onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </Touchable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {creating ? (
            <>
              <Text style={styles.formTitle}>New company</Text>
              <Input
                label="Company name"
                value={name}
                onChangeText={setName}
                placeholder="Company name"
              />
              <Input
                label="Timezone"
                value={timezone}
                onChangeText={setTimezone}
                autoCapitalize="none"
                placeholder="America/Vancouver"
              />

              <Text style={styles.sectionLabel}>LOCATIONS</Text>
              <Text style={styles.hint}>
                A short code (e.g. DT) and a display name for each location.
              </Text>
              {locations.map((l, i) => (
                <View key={i} style={styles.locRow}>
                  <TextInput
                    style={[styles.locInput, styles.locCode]}
                    value={l.code}
                    onChangeText={(code) => updateLocation(i, { code: code.toUpperCase() })}
                    placeholder="CODE"
                    placeholderTextColor={C.textMuted}
                    autoCapitalize="characters"
                    maxLength={6}
                  />
                  <TextInput
                    style={[styles.locInput, styles.locName]}
                    value={l.name}
                    onChangeText={(locName) => updateLocation(i, { name: locName })}
                    placeholder="Location name"
                    placeholderTextColor={C.textMuted}
                  />
                </View>
              ))}
              <Touchable
                feedback="tint"
                onPress={() => setLocations((prev) => [...prev, { code: '', name: '' }])}
              >
                <Text style={styles.addLocText}>+ Add location</Text>
              </Touchable>

              <Button
                label="Create company"
                onPress={() => void handleCreate()}
                loading={createCompany.isPending}
                disabled={!canCreate}
                style={styles.saveBtn}
              />
            </>
          ) : (
            <>
              <Button
                label="+ New company"
                onPress={() => setCreating(true)}
                style={styles.newBtn}
              />
              {companies.map((c) => {
                const isActive = c.id === company?.id;
                return (
                  <Touchable
                    key={c.id}
                    feedback="tint"
                    style={[styles.companyRow, isActive && styles.companyRowActive]}
                    onPress={() => {
                      if (!isActive) {
                        setActiveCompany(c.id);
                        onClose();
                      }
                    }}
                  >
                    <View style={styles.companyMain}>
                      <Text style={styles.companyName}>{c.name}</Text>
                      <Text style={styles.companySub}>{c.timezone}</Text>
                    </View>
                    {isActive ? (
                      <Text style={styles.activeBadge}>Current</Text>
                    ) : (
                      <Text style={styles.switchText}>Switch</Text>
                    )}
                  </Touchable>
                );
              })}
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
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

  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },

  newBtn: { marginBottom: 16 },
  companyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 8,
  },
  companyRowActive: { borderColor: C.primary },
  companyMain: { flex: 1 },
  companyName: { fontSize: 15, fontFamily: FONT.semiBold, color: C.text },
  companySub: { fontSize: 13, fontFamily: FONT.regular, color: C.textMuted, marginTop: 2 },
  activeBadge: {
    fontSize: 12,
    fontFamily: FONT.medium,
    color: C.primary,
    backgroundColor: C.primaryMuted,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  switchText: { fontSize: 14, fontFamily: FONT.medium, color: C.primary },

  formTitle: { fontSize: 20, fontFamily: FONT.bold, color: C.text, marginBottom: 16 },
  sectionLabel: {
    fontSize: 11,
    fontFamily: FONT.bold,
    color: C.greenLabel,
    letterSpacing: 1.5,
    marginTop: 8,
    marginBottom: 4,
  },
  hint: {
    fontSize: 13,
    color: C.textMuted,
    fontFamily: FONT.regular,
    lineHeight: 19,
    marginBottom: 10,
  },

  locRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  locInput: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    fontFamily: FONT.regular,
    color: C.text,
  },
  locCode: { width: 90 },
  locName: { flex: 1 },
  addLocText: { fontSize: 14, fontFamily: FONT.medium, color: C.primary, paddingVertical: 8 },

  saveBtn: { marginTop: 20 },
});
