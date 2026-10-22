import React from 'react';
import { Platform } from 'react-native';
import Svg, { Path } from 'react-native-svg';

export interface IconSpec {
  viewBox: string;
  d: string[];
}

// Inline DOM <svg> on web (crisp at any size, no asset loading); native uses
// react-native-svg so the tab bar and other icon-only controls render real
// vector icons instead of falling back to a text glyph.
export function renderSvgIcon(spec: IconSpec, size: number, color: string): React.ReactNode {
  if (Platform.OS === 'web') {
    return React.createElement(
      'svg',
      { width: size, height: size, viewBox: spec.viewBox, style: { display: 'block' } },
      ...spec.d.map((path, i) => React.createElement('path', { key: i, d: path, fill: color })),
    );
  }
  return (
    <Svg width={size} height={size} viewBox={spec.viewBox}>
      {spec.d.map((path, i) => (
        <Path key={i} d={path} fill={color} />
      ))}
    </Svg>
  );
}
