import {useLayoutEffect, type ComponentRef, type RefObject} from 'react';
import {Platform} from 'react-native';
import type {ScrollView} from 'react-native';

export type ScreenScrollRef = RefObject<ComponentRef<typeof ScrollView> | null>;

export function useScrollToTop(route: string, ref?: ScreenScrollRef, active = true) {
  useLayoutEffect(() => {
    if (!active) return;
    ref?.current?.scrollTo({x: 0, y: 0, animated: false});
    if (Platform.OS === 'web' && typeof window !== 'undefined' && (window.scrollX || window.scrollY)) {
      window.scrollTo({top: 0, left: 0, behavior: 'auto'});
    }
  }, [route, ref, active]);
}
