import {useCallback, useRef, type ComponentRef} from 'react';
import {ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import type {ApiClient} from './api';
import {Button} from './Button';
import {ProductBillingRow} from './CatalogueBrowseCards';
import {CatalogueListFooter} from './CatalogueListFooter';
import {catalogueBatchSize} from './catalogue-pages';
import {estimatePage, type CatalogueItem, type EstimateLine} from './dealer-estimates';
import {inr} from './india';
import {font, trade, tradeType} from './trade-theme';
import {useCataloguePages} from './useCataloguePages';
import {useDebouncedSearch} from './useDebouncedSearch';

export default function EstimateCataloguePicker({api, token, items, onAdjust, onClose}: {
  api: ApiClient; token: string; items: EstimateLine[];
  onAdjust: (item: CatalogueItem, delta: 1 | -1) => void; onClose: () => void;
}) {
  const search = useDebouncedSearch();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const load = useCallback((page: number, signal: AbortSignal) => {
    const params = new URLSearchParams({scope: 'dealer_priced', page_size: String(catalogueBatchSize), search: search.query});
    return estimatePage<CatalogueItem>(api, '/catalogue/items/?' + params, page, token, signal);
  }, [api, token, search.query]);
  const list = useCataloguePages(load, !search.pending);
  const quantities = new Map(items.map(line => [line.product, line.quantity]));

  return <Modal visible transparent animationType="fade" onRequestClose={onClose}
    onShow={() => {requestAnimationFrame(() => input.current?.focus());}}>
    <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View accessibilityViewIsModal style={styles.panel}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[tradeType.title, styles.title]}>Add catalogue items</Text>
          <Button variant="secondary" compact title="Done" onPress={onClose} />
        </View>
        <TextInput ref={input} autoFocus accessibilityLabel="Search catalogue items"
          placeholder="Search items by name, code, HSN or brand…" placeholderTextColor={trade.secondary}
          style={styles.input} value={search.text} onChangeText={search.change} onSubmitEditing={search.submit}
          autoCorrect={false} returnKeyType="search" />
        {items.length >= 100 && <Text style={tradeType.meta}>This estimate has reached the 100-item limit.</Text>}
        <ScrollView keyboardShouldPersistTaps="handled" onScroll={list.onScroll} scrollEventThrottle={32}>
          {search.pending || list.state.status === 'loading' ? <ActivityIndicator accessibilityLabel="Loading catalogue items" />
            : list.state.status === 'error' ? <View style={styles.feedback}>
              <Text style={tradeType.meta}>{list.state.message}</Text>
              <Button variant="secondary" compact title="Retry search" onPress={list.retry} />
            </View> : <>
              {!list.state.data.results.length && <Text style={tradeType.meta}>No catalogue items found.</Text>}
              {list.state.data.results.map(item => {
                const quantity = quantities.get(item.id);
                return <ProductBillingRow key={item.id} name={item.name} brand={item.brand_name} brandBadge
                  code={item.product_code} hsn={item.hsn_sac_code} price={inr(item.price_per_unit)} apiBase={api.base} image={item.image_url}>
                  {quantity !== undefined ? <View style={styles.stepper}>
                    <Button variant="tertiary" gridIconOnly icon="minus" title="Decrease quantity"
                      accessibilityLabel={`Decrease quantity of ${item.name}`} onPress={() => onAdjust(item, -1)} />
                    <Text style={tradeType.price}>{quantity}</Text>
                    <Button variant="tertiary" gridIconOnly icon="plus" title="Increase quantity"
                      accessibilityLabel={`Increase quantity of ${item.name}`} onPress={() => onAdjust(item, 1)} />
                  </View> : <Button variant="primary" compact title="+ Add" disabled={items.length >= 100}
                    accessibilityLabel={`Add ${item.name} to estimate`} onPress={() => onAdjust(item, 1)} />}
                </ProductBillingRow>;
              })}
              <CatalogueListFooter list={list} />
            </>}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#1B2129AA', padding: 12},
  panel: {backgroundColor: trade.surface, borderColor: trade.border, borderWidth: 1, borderRadius: 16,
    width: '100%', maxWidth: 640, flex: 1, maxHeight: '88%', padding: 12, gap: 10},
  header: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8},
  title: {flexShrink: 1},
  input: {backgroundColor: trade.input, borderColor: trade.border, borderWidth: 1, borderRadius: 14,
    paddingHorizontal: 10, minHeight: 44, fontFamily: font.regular, color: trade.ink},
  feedback: {gap: 8, alignItems: 'flex-start'},
  stepper: {flexDirection: 'row', alignItems: 'center', backgroundColor: trade.accentTint, borderRadius: 12},
});
