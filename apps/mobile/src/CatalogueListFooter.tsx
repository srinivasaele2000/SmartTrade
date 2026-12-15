import {ActivityIndicator, Text, View} from 'react-native';
import {Button} from './Button';
import {tradeType} from './trade-theme';
import type {useCataloguePages} from './useCataloguePages';

export function CatalogueListFooter({list}: {list: ReturnType<typeof useCataloguePages>}) {
  if (list.state.status !== 'ready' || !list.state.data.results.length) return null;
  if (list.loadingMore) return <View accessible accessibilityLiveRegion="polite">
    <ActivityIndicator /><Text style={tradeType.meta}>Loading more items…</Text>
  </View>;
  if (list.moreFailed || list.hasMore) return <Button variant="tertiary" compact
    title={list.moreFailed ? 'Retry loading more' : 'Load more'} onPress={list.more} />;
  const {results, count} = list.state.data;
  return <Text style={tradeType.meta}>{results.length >= count
    ? `Showing all ${count} items` : `Showing ${results.length} of ${count} items`}</Text>;
}
