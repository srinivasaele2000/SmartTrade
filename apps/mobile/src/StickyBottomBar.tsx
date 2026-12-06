import type {ReactNode} from 'react';
import {StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

export function StickyBottomBar({children, clearance, aboveTabs = false, contrast = false}: {children: ReactNode; clearance?: number; aboveTabs?: boolean; contrast?: boolean}) {
  const {bottom} = useSafeAreaInsets();
  return <View style={[styles.bar, {paddingBottom: aboveTabs ? 6 : clearance === undefined ? (bottom > 0 ? bottom + 8 : 16) : bottom + clearance}, contrast && styles.contrast]}>{children}</View>;
}

const styles = StyleSheet.create({
  contrast: {backgroundColor: '#1B2129', borderColor: '#2A323E'},
  bar: {backgroundColor: "#FFFFFF", borderTopWidth: 1, borderColor: "rgba(148, 163, 184, 0.20)", paddingHorizontal: 14, paddingTop: 8},
});
