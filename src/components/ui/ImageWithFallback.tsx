import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { C, FONT } from '../../constants/theme';

interface ImageWithFallbackProps {
  uri: string | null;
  style?: object;
  aspectRatio?: number;
  contentFit?: 'contain' | 'cover' | 'fill' | 'none' | 'scale-down';
  accessibilityLabel?: string;
  /**
   * Natural pixel dimensions of the photo, if known (captured at upload
   * time). When both are given, the image is scaled to fill by its short
   * axis — landscape photos always show full height (cropped left/right)
   * and portrait photos always show full width (cropped top/bottom) —
   * rather than cropping whichever axis the container's own aspect ratio
   * happens to exceed.
   */
  photoWidth?: number | null;
  photoHeight?: number | null;
}

export function ImageWithFallback({
  uri,
  style,
  aspectRatio = 16 / 9,
  contentFit = 'contain',
  accessibilityLabel = 'Question image',
  photoWidth,
  photoHeight,
}: ImageWithFallbackProps) {
  const [errored, setErrored] = useState(false);

  if (!uri || errored) {
    return (
      <View style={[styles.placeholder, { aspectRatio }, style]}>
        <Text style={styles.placeholderText}>No image</Text>
      </View>
    );
  }

  if (photoWidth && photoHeight) {
    const isLandscape = photoWidth >= photoHeight;
    return (
      <View style={[styles.image, styles.clip, { aspectRatio }, style]}>
        <Image
          source={{ uri }}
          style={
            isLandscape
              ? { height: '100%', aspectRatio: photoWidth / photoHeight }
              : { width: '100%', aspectRatio: photoWidth / photoHeight }
          }
          contentFit="cover"
          transition={200}
          onError={() => setErrored(true)}
          accessibilityLabel={accessibilityLabel}
        />
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      style={[styles.image, { aspectRatio }, style]}
      contentFit={contentFit}
      transition={200}
      onError={() => setErrored(true)}
      accessibilityLabel={accessibilityLabel}
    />
  );
}

const styles = StyleSheet.create({
  image: {
    width: '100%',
    backgroundColor: C.track,
    borderRadius: 8,
  },
  clip: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholder: {
    width: '100%',
    backgroundColor: C.track,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderText: {
    color: C.textMuted,
    fontSize: 12,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
  },
});
