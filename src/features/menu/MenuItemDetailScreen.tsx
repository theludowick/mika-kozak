import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Modal } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { useRouter, Stack, useNavigation } from 'expo-router';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { HeaderBackButton } =
  require('expo-router/build/react-navigation/elements/index') as typeof import('expo-router/build/react-navigation/elements/index');
import type { MenuItem, LocationCode } from '../../types/menu';
import { resolveField, resolveRelatedIds, LOCATION_NAMES } from '../../types/menu';
import type { BnBlock } from '../../types/sop';
import { ReadOnlyBlock } from '../../components/editor/BlockEditor';
import { ImageWithFallback } from '../../components/ui/ImageWithFallback';
import { PhotoCarousel } from './components/PhotoCarousel';
import { AdminEditPanel } from './AdminEditPanel';
import { ReportIssueModal } from './components/ReportIssueModal';
import { useAuth } from '../auth/AuthContext';
import { LocationHeaderButton } from '../../contexts/LocationContext';
import { C, FONT } from '../../constants/theme';

interface MenuItemDetailScreenProps {
  item: MenuItem;
  selectedLocation: LocationCode;
  allItems: MenuItem[];
  autoEdit?: boolean;
}

interface Section {
  label: string;
  value: BnBlock[];
}

function getSections(item: MenuItem, location: LocationCode): Section[] {
  return [
    { label: 'Ingredients', value: resolveField(item, location, 'ingredients') },
    { label: 'Description', value: resolveField(item, location, 'description') },
    { label: 'Presentation', value: resolveField(item, location, 'presentation') },
    { label: 'Takeout', value: resolveField(item, location, 'takeout') },
    { label: 'Facts', value: resolveField(item, location, 'facts') },
    { label: 'Upsell', value: resolveField(item, location, 'upsell') },
  ].filter((s) => s.value.length > 0);
}

export function MenuItemDetailScreen({
  item,
  selectedLocation,
  allItems,
  autoEdit,
}: MenuItemDetailScreenProps) {
  const router = useRouter();
  const navigation = useNavigation();
  const { isAdmin } = useAuth();
  const [isEditing, setIsEditing] = useState(autoEdit ?? false);
  const [showReport, setShowReport] = useState(false);
  const handleSopLink = (sopId: string) => router.push(`/sop/${sopId}` as never);

  // Admin edit mode — full-screen panel
  if (isEditing && isAdmin) {
    return (
      <AdminEditPanel
        item={item}
        selectedLocation={selectedLocation}
        allItems={allItems}
        onSave={() => setIsEditing(false)}
        onCancel={() => setIsEditing(false)}
      />
    );
  }

  // ── View mode (same for admin and staff) ──────────────────────────────────

  const sections = getSections(item, selectedLocation);
  const relatedItems = resolveRelatedIds(item, selectedLocation)
    .map((csvId) => allItems.find((i) => i.csvId === csvId))
    .filter((i): i is MenuItem => i !== undefined);

  return (
    <View style={styles.root}>
      {/* Restore default header when not in edit mode */}
      <Stack.Screen
        options={{
          headerLeft: navigation.canGoBack()
            ? undefined
            : () => (
                <HeaderBackButton
                  onPress={() => router.replace('/(tabs)/learning-menu')}
                  tintColor={C.text}
                />
              ),
          headerTitle: '',
          headerRight: () => <LocationHeaderButton />,
          gestureEnabled: true,
        }}
      />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <View style={styles.carouselWrap}>
          <PhotoCarousel
            photos={item.photos}
            fallbackUrl={item.imageUrl}
            location={selectedLocation}
          />
        </View>

        <View style={styles.header}>
          <View style={styles.breadcrumb}>
            {item.category ? <Text style={styles.breadcrumbCategory}>{item.category}</Text> : null}
            {item.category && item.subCategory ? (
              <Text style={styles.breadcrumbSep}> › </Text>
            ) : null}
            {item.subCategory ? <Text style={styles.breadcrumbSub}>{item.subCategory}</Text> : null}
          </View>
          <Text style={styles.name}>{item.name}</Text>
        </View>

        {sections.length > 0 ? (
          sections.map((sec) => (
            <View key={sec.label} style={styles.section}>
              <Text style={styles.sectionLabel}>{sec.label}</Text>
              {sec.value.map((block, idx) => (
                <ReadOnlyBlock
                  key={block.id}
                  block={block}
                  index={idx}
                  blocks={sec.value}
                  onSopLink={handleSopLink}
                />
              ))}
            </View>
          ))
        ) : (
          <Text style={styles.emptyNote}>
            No details available for this item at the selected location.
          </Text>
        )}

        {relatedItems.length > 0 && (
          <View style={styles.relatedSection}>
            <Text style={styles.relatedHeader}>Related Items</Text>
            {relatedItems.map((rel) => (
              <Touchable
                key={rel.id}
                style={styles.relatedCard}
                onPress={() => router.push(`/menu/${rel.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`View ${rel.name}`}
              >
                {rel.imageUrl ? (
                  <View style={styles.relatedThumb}>
                    <ImageWithFallback
                      uri={rel.imageUrl}
                      aspectRatio={1}
                      contentFit="cover"
                      photoWidth={rel.photos[0]?.width}
                      photoHeight={rel.photos[0]?.height}
                      accessibilityLabel={`Photo of ${rel.name}`}
                    />
                  </View>
                ) : (
                  <View style={[styles.relatedThumb, styles.relatedThumbPlaceholder]} />
                )}
                <View style={styles.relatedInfo}>
                  <Text style={styles.relatedName}>{rel.name}</Text>
                  {rel.subCategory ? (
                    <Text style={styles.relatedSub}>{rel.subCategory}</Text>
                  ) : rel.category ? (
                    <Text style={styles.relatedSub}>{rel.category}</Text>
                  ) : null}
                </View>
                <Text style={styles.relatedArrow}>›</Text>
              </Touchable>
            ))}
          </View>
        )}
        <Touchable style={styles.reportBtn} onPress={() => setShowReport(true)}>
          <Text style={styles.reportBtnText}>⚑ Report incorrect information</Text>
        </Touchable>
      </ScrollView>

      {/* Floating edit button — admin only */}
      {isAdmin && (
        <Touchable
          style={styles.floatingEditBtn}
          onPress={() => setIsEditing(true)}
          accessibilityRole="button"
          accessibilityLabel="Edit item"
        >
          <Text style={styles.floatingEditIcon}>✎</Text>
        </Touchable>
      )}

      <ReportIssueModal
        visible={showReport}
        itemId={item.id}
        itemName={item.name}
        onClose={() => setShowReport(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 48, maxWidth: 820, width: '100%', alignSelf: 'center' },

  carouselWrap: {
    width: '65%',
    alignSelf: 'center',
  },

  floatingEditBtn: {
    position: 'absolute',
    top: 10,
    right: 14,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderBright,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  floatingEditIcon: { fontSize: 17, color: C.textSub },

  header: { marginBottom: 20 },
  breadcrumb: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  breadcrumbCategory: {
    fontSize: 10.5,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: C.greenLabel,
    fontFamily: FONT.bold,
  },
  breadcrumbSep: { fontSize: 10.5, color: C.greenLabel, fontFamily: FONT.bold },
  breadcrumbSub: {
    fontSize: 10.5,
    color: C.greenLabel,
    fontFamily: FONT.bold,
    textTransform: 'uppercase',
    letterSpacing: 1.5,
  },
  name: {
    fontSize: 24,
    fontFamily: FONT.extraBold,
    color: C.text,
    letterSpacing: -0.3,
    marginBottom: 6,
    lineHeight: 30,
  },

  section: {
    marginBottom: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  sectionLabel: {
    fontSize: 10.5,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.bold,
    marginBottom: 6,
  },
  sectionText: {
    fontSize: 14,
    color: C.textBody,
    fontFamily: FONT.regular,
    lineHeight: 21,
  },
  emptyNote: {
    color: C.textMuted,
    fontStyle: 'italic',
    fontSize: 14,
    fontFamily: FONT.regular,
    textAlign: 'center',
    marginTop: 40,
  },

  relatedSection: {
    marginTop: 8,
    paddingTop: 22,
  },
  relatedHeader: {
    fontSize: 10.5,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.bold,
    marginBottom: 8,
  },
  relatedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 8,
    marginBottom: 8,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
  },
  relatedThumb: {
    width: 44,
    height: 44,
    borderRadius: 7,
    overflow: 'hidden',
  },
  relatedThumbPlaceholder: { backgroundColor: C.track },
  relatedInfo: { flex: 1 },
  relatedName: { fontSize: 13.5, color: C.text, fontFamily: FONT.bold },
  relatedSub: { fontSize: 11, color: C.textSub, fontFamily: FONT.regular, marginTop: 2 },
  relatedArrow: { fontSize: 17, color: C.chevron, paddingRight: 8 },

  reportBtn: {
    marginTop: 32,
    paddingVertical: 12,
    alignItems: 'center',
  },
  reportBtnText: { fontSize: 13, color: C.textMuted, fontFamily: FONT.regular },
});
