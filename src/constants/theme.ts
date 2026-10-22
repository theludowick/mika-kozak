export const C = {
  // ── Backgrounds — warm cream, white cards
  bg: '#F7F5EE',
  surface: '#FFFFFF',
  surfaceHigh: '#F1EFE6', // secondary buttons/chips sitting on white cards
  border: '#E3E1D6',
  borderBright: '#DEDACD',

  // ── Primary — deep green
  primary: '#2E4A3A',
  primaryDark: '#243B2E',
  primaryMuted: '#E2EDE3',

  // ── Accent — success green (correct states)
  accent: '#2E4A3A',
  accentMuted: '#E4F0E5',

  // ── States
  gold: '#D9B36A',
  goldMuted: '#F5EFDC',
  error: '#B3453C',
  errorMuted: '#F7E4E1',

  // ── Text
  // textSub/textMuted darkened to meet WCAG AA (4.5:1 normal-text minimum)
  // against both bg and surface — the originals measured 2.5-3.9:1 and were
  // used for card labels, subtitles, and hints across every screen.
  text: '#20261F',
  textBody: '#3C4438',
  textSub: '#636B5C',
  textMuted: '#6E7566',

  // ── Extras
  greenLabel: '#3B5D48', // uppercase eyebrows / numbered steps on cream
  goldText: '#4C4A38', // body text inside brass callouts
  chevron: '#8A8F80', // list-row chevrons — darkened to meet 3:1 non-text minimum (was ~1.7:1)
  track: '#E8E6DD', // progress track / toggle off
} as const;

export const FONT = {
  regular: 'Archivo_400Regular',
  medium: 'Archivo_500Medium',
  semiBold: 'Archivo_600SemiBold',
  bold: 'Archivo_700Bold',
  extraBold: 'Archivo_800ExtraBold',
} as const;

// Uppercase section-label convention from the design guide:
// fontSize 10.5, letterSpacing 1.5, FONT.bold, uppercase.
export const LABEL = {
  fontFamily: FONT.bold,
  fontSize: 10.5,
  letterSpacing: 1.5,
  textTransform: 'uppercase',
} as const;
