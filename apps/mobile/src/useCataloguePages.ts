import {useEffect, useMemo, useState} from 'react';
import type {NativeScrollEvent, NativeSyntheticEvent} from 'react-native';
import type {Page} from './api';
import {CataloguePages, nearCatalogueEnd} from './catalogue-pages';

export function useCataloguePages<T extends {id: number}>(load: (page: number, signal: AbortSignal) => Promise<Page<T>>, enabled: boolean) {
  const controller = useMemo(() => new CataloguePages<T>(), [load, enabled]);
  const [rendered, setRendered] = useState<{controller: CataloguePages<T>; snapshot: CataloguePages<T>['snapshot']}>();
  useEffect(() => {
    if (!enabled) return;
    void controller.start(load, snapshot => setRendered({controller, snapshot}));
    return () => controller.dispose();
  }, [controller, load, enabled]);
  const snapshot = rendered?.controller === controller ? rendered.snapshot : controller.snapshot;
  const data = snapshot.state.status === 'ready' ? snapshot.state.data : undefined;
  return {...snapshot, retry: controller.retry, more: controller.more,
    hasMore: Boolean(data?.next && data.results.length < data.count),
    onScroll: ({nativeEvent}: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!enabled || controller.snapshot.moreFailed) return;
      const {contentOffset, layoutMeasurement, contentSize} = nativeEvent;
      if (nearCatalogueEnd(contentOffset.y, layoutMeasurement.height, contentSize.height)) void controller.more();
    },
  };
}
