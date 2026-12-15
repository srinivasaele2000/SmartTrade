import {theme, typography} from './theme.ts';

export {font, typography, cardElevation} from './theme.ts';
export const trade = {...theme, heading: theme.ink} as const;

export const tradeType = {
  title: {...typography.headingLg, color: trade.ink},
  section: {...typography.headingMd, color: trade.heading},
  row: {...typography.titleSm, color: trade.ink},
  meta: {...typography.caption, color: trade.secondary},
  price: {...typography.priceTag, color: trade.ink},
} satisfies Record<string, import('react-native').TextStyle>;
