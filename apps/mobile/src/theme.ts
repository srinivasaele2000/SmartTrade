export const theme = {
  screen: '#F6F7F9', surface: '#FFFFFF', input: '#F8FAFC',
  chrome: '#1B2129', chromeActive: '#2A323E', onChrome: '#FFFFFF', chromeMuted: '#B1BECE',
  mobileBar: '#991B1B', border: '#EAECEF', ink: '#0F172A', secondary: '#475569', muted: '#5D6D81',
  accent: '#DC2626', accentStrong: '#991B1B', accentTint: '#FEF2F2', info: '#1D4ED8', infoTint: '#EFF6FF',
  success: '#047857', successTint: '#ECFDF5', danger: '#991B1B', dangerTint: '#FEE2E2',
  imageStage: '#F3F4F6', gutter: 14, radius: 12, cardRadius: 18, pillRadius: 999,
} as const;


export const font = {
  displayMedium: 'PlusJakartaSans_600SemiBold',
  displayBold: 'PlusJakartaSans_700Bold',
  displayHeavy: 'PlusJakartaSans_800ExtraBold',
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  bold: 'DMSans_700Bold',
} as const;

export const typography = {
  headingXl: {fontFamily: font.displayHeavy, fontSize: 24, lineHeight: 31, letterSpacing: -0.4},
  headingLg: {fontFamily: font.displayBold, fontSize: 20, lineHeight: 26, letterSpacing: -0.4},
  headingMd: {fontFamily: font.displayBold, fontSize: 16, lineHeight: 22, letterSpacing: -0.4},
  titleSm: {fontFamily: font.displayMedium, fontSize: 13, lineHeight: 18, letterSpacing: -0.2},
  body: {fontFamily: font.regular, fontSize: 14, lineHeight: 20},
  caption: {fontFamily: font.medium, fontSize: 11, lineHeight: 15},
  priceTag: {fontFamily: font.displayHeavy, fontSize: 14, lineHeight: 19, fontVariant: ['tabular-nums']},
  badgeText: {fontFamily: font.bold, fontSize: 11, lineHeight: 15},
} satisfies Record<string, import('react-native').TextStyle>;

export const cardElevation = {
  elevation: 2,
  shadowColor: theme.ink,
  shadowOpacity: 0.07,
  shadowRadius: 9,
  shadowOffset: {width: 0, height: 3},
} as const;
