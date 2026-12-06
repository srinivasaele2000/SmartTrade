import {theme} from './theme.ts';

export const trade = {...theme, heading: theme.ink} as const;

export const tradeType = {
  title: {fontSize: 20, lineHeight: 25, fontWeight: '600', color: trade.ink},
  section: {fontSize: 16, lineHeight: 21, fontWeight: '600', color: trade.heading},
  row: {fontSize: 13, lineHeight: 17, fontWeight: '600', color: trade.ink},
  meta: {fontSize: 11, lineHeight: 14, color: trade.secondary},
  price: {fontSize: 14, lineHeight: 18, fontWeight: '700', color: trade.ink, fontVariant: ['tabular-nums']},
} satisfies Record<string, import('react-native').TextStyle>;
