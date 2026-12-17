import {JumpScrollView} from './JumpScrollView';
import {useCallback} from 'react';
import {ActivityIndicator, StyleSheet, Text, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {ApiClient} from './api';
import {Button} from './Button';
import {CatalogueListFooter} from './CatalogueListFooter';
import {DistributorCard} from './DistributorContact';
import {Search} from './icons';
import {font, trade, tradeType} from './trade-theme';
import {useCataloguePages} from './useCataloguePages';
import {useDebouncedSearch} from './useDebouncedSearch';

export default function DealerDistributorsScreen({api, token}: {api: ApiClient; token: string}) {
  const {bottom} = useSafeAreaInsets();
  const search = useDebouncedSearch();
  const load = useCallback((page: number, signal: AbortSignal) => api.distributors(search.query, page, signal, token),
    [api, search.query, token]);
  const list = useCataloguePages(load, !search.pending);
  return <JumpScrollView keyboardShouldPersistTaps="handled" onScroll={list.onScroll} scrollEventThrottle={32}
    contentContainerStyle={[styles.content, {paddingBottom: Math.max(20, bottom + 8)}]}>
    <Text accessibilityRole="header" style={tradeType.title}>Distributors</Text>
    <View style={styles.search}><Search size={18} color={trade.accent} />
      <TextInput value={search.text} onChangeText={search.change} onSubmitEditing={search.submit} returnKeyType="search"
        accessibilityLabel="Search distributors" placeholder="Search firm, brand, city or PIN code" placeholderTextColor={trade.secondary}
        style={styles.input} />
      {!!search.text && <Button variant="tertiary" compact icon="close" gridIconOnly title="Clear search" onPress={() => search.change('')} />}
    </View>
    {search.pending || list.state.status === 'loading' ? <ActivityIndicator accessibilityLabel="Loading distributors" />
      : list.state.status === 'error' ? <>
        <Text accessibilityRole="alert" style={tradeType.meta}>{list.state.message}</Text>
        <Button variant="secondary" title="Retry distributors" onPress={list.retry} />
      </> : !list.state.data.results.length ? <Text style={tradeType.meta}>No distributors match this search.</Text>
      : list.state.data.results.map(row => <DistributorCard key={row.id} contact={row} brands={row.brands} />)}
    {!search.pending && <CatalogueListFooter list={list} />}
  </JumpScrollView>;
}

const styles = StyleSheet.create({
  content: {width: '100%', maxWidth: 860, alignSelf: 'center', gap: 10, padding: trade.gutter},
  search: {flexDirection: 'row', alignItems: 'center', gap: 8, borderColor: trade.border, borderWidth: 1,
    paddingHorizontal: 10, borderRadius: 14, backgroundColor: trade.surface},
  input: {flex: 1, minWidth: 0, minHeight: 44, fontFamily: font.regular, color: trade.ink},
});
