import {useCataloguePages} from './useCataloguePages';
import {catalogueBatchSize} from './catalogue-pages';
import {CatalogueListFooter} from './CatalogueListFooter';
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {ArrowRight, Search, Boxes, Cable, Lightbulb, Microphone, MicrophoneActive, Plug, Store, Wrench} from './icons';
import type {ApiClient, Brand, CatalogueBusinessType, Page} from './api';
import {Button} from './Button';
import {CatalogueGrid} from './CatalogueBrowseCards';
import {type CatalogueItem, estimatePage} from './dealer-estimates';
import {HistoryPager} from './HistoryPager';
import {useHistoryPage} from './useHistoryPage';
import {useDebouncedSearch} from './useDebouncedSearch';
import {useVoiceSearch} from './useVoiceSearch';
import {DealerPromotions} from './DealerPromotions';
import type {DealerBanner} from './DealerBannerCarousel';
import {useResource} from './useResource';
import {useScrollToTop, type ScreenScrollRef} from './useScrollToTop';
import {JumpScrollView} from './JumpScrollView';
import {font, cardElevation, trade, tradeType} from './trade-theme';

type Choice = {id: string; name: string; categories?: Brand['categories']; distributors?: Brand['distributors']};
type Facets = {count: number; sub_categories: {id: string; name: string; count: number}[]};
const emptyFacets: Facets = {count: 0, sub_categories: []};
const businessTypes = [
  {id: 'ELECTRICAL', name: 'Electrical', icon: Plug},
  {id: 'PLUMBING', name: 'Plumbing', icon: Wrench},
] as const;
type BusinessCounts = {id: CatalogueBusinessType; item_count: number; brand_count: number};
const emptyPage: Page<never> = {count: 0, results: [], next: null, previous: null};

function categoryIcon(name: string) {
  if (/light/i.test(name)) return Lightbulb;
  if (/wire|cable/i.test(name)) return Cable;
  if (/switch|socket|distribution/i.test(name)) return Plug;
  if (/pipe|conduit|fitting/i.test(name)) return Wrench;
  return Boxes;
}

function ChoiceCard({api, token, kind, choice, businessType, onPress}: {
  api: ApiClient; token: string; kind: 'brand' | 'category'; choice: Choice;
  businessType: CatalogueBusinessType;
  onPress: () => void;
}) {
  const count = useResource(useCallback(async signal => {
    const params = new URLSearchParams({[kind]: choice.id, page_size: '1', scope: 'dealer_priced', business_type: businessType});
    const page = await api.get('/catalogue/items/?' + params, signal, token) as {count: number};
    return page.count;
  }, [api, token, kind, choice.id, businessType]));
  const Icon = kind === 'brand' ? Store : categoryIcon(choice.name);
  return <Pressable accessibilityRole="button" accessibilityLabel={`Browse ${choice.name}`}
    onPress={onPress} style={({pressed}) => [styles.card, pressed && styles.pressed]}>
    <View style={styles.cardTop}><View style={styles.badge}>{kind === 'brand'
      ? <Text style={styles.initials}>{choice.name.replace(/[^a-z0-9 ]/gi, '').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</Text>
      : <Icon size={14} color={trade.accent} />}</View><ArrowRight size={16} color={trade.secondary} /></View>
    <Text numberOfLines={2} style={styles.choiceTitle}>{choice.name}</Text>
    {count.state.status === 'ready' ? <Text style={styles.count} numberOfLines={1}>{count.state.data}</Text>
      : count.state.status === 'error' ? <Text style={styles.count} numberOfLines={1}>—</Text>
      : <Text style={styles.count} numberOfLines={1}>…</Text>}
  </Pressable>;
}

export default function DealerCatalogueBrowser({api, token, renderItems, screenScroll, intro, active = true, searchRequest, onSearchHandled, onOpenSupport}: {
  api: ApiClient; token: string; renderItems: (items: CatalogueItem[], layout: 'billing' | 'grid') => ReactNode;
  screenScroll?: ScreenScrollRef;
  intro?: ReactNode;
  active?: boolean; searchRequest?: {text: string}; onSearchHandled?: () => void;
  onOpenSupport?: () => void;
}) {
  const search = useDebouncedSearch();
  const voice = useVoiceSearch(query => {setPromotionItem(undefined); search.commit(query);}, active);
  const VoiceIcon = voice.listening ? MicrophoneActive : Microphone;
  const [businessType, setBusinessType] = useState<CatalogueBusinessType>();
  const business = businessTypes.find(type => type.id === businessType);
  const businessCounts = useResource(useCallback(async signal => {
    const result = await api.get('/catalogue/items/?scope=dealer_priced&facets=business_types', signal, token) as {business_types: BusinessCounts[]};
    return result.business_types;
  }, [api, token]));
  const [layout, setLayout] = useState<'grid' | 'billing'>('grid');
  const [brand, setBrand] = useState<Choice>();
  const [category, setCategory] = useState<Choice>();
  const [promotionItem, setPromotionItem] = useState<{id: number; title: string}>();
  const [browseAll, setBrowseAll] = useState(false);
  const [root, setRoot] = useState<{kind: 'brand' | 'category'; choice: Choice}>();
  const [series, setSeries] = useState<string>();
  const [showProducts, setShowProducts] = useState(false);
  const facets = useResource(useCallback(async signal => {
    if (!root) return emptyFacets;
    const params = new URLSearchParams({[root.kind]: root.choice.id, facets: 'sub_categories', scope: 'dealer_priced'});
    if (businessType) params.set('business_type', businessType);
    return await api.get('/catalogue/items/?' + params, signal, token) as Facets;
  }, [api, token, root, businessType]));
  const groups = facets.state.status === 'ready' ? facets.state.data.sub_categories ?? [] : [];
  const hasHierarchy = groups.length > 0;
  const showSubCategories = Boolean(root && hasHierarchy && !showProducts && !search.text.trim());
  const waitingForFacets = Boolean(root && facets.state.status !== 'ready');
  const inResults = Boolean(browseAll || brand || category || promotionItem || search.text.trim());
  const marker = useRef('smarttrade-catalogue-' + Math.random().toString(36).slice(2));
  const historyTarget = useRef<number | null>(null);
  const reset = useCallback(() => {
    setBrand(undefined); setCategory(undefined); setBrowseAll(false); setRoot(undefined);
    setSeries(undefined); setPromotionItem(undefined); setShowProducts(false); search.change('');
  }, [search.change]);
  function selectRoot(kind: 'brand' | 'category', choice: Choice) {
    setRoot({kind, choice});
    if (kind === 'brand') setBrand(choice);
    else setCategory(choice);
  }
  function openPromotion(banner: DealerBanner) {
    if (banner.target_type === 'support_chat') onOpenSupport?.();
    if (banner.target_type === 'item' && banner.target_item_id) {
      reset(); setBusinessType(undefined);
      setPromotionItem({id: banner.target_item_id, title: banner.title});
    }
    if (banner.target_type === 'brand' && banner.target_brand_id) {
      reset(); setBusinessType(undefined);
      setBrand({id: String(banner.target_brand_id), name: banner.target_brand_name || 'Brand items'});
    }
    if (banner.target_type === 'category' && banner.target_category_id) {
      reset(); setBusinessType(undefined);
      setCategory({id: String(banner.target_category_id), name: banner.target_category_name || 'Category items'});
    }
  }
  function stepBack() {
    if (root && hasHierarchy && showProducts) {
      setBrand(root.kind === 'brand' ? root.choice : undefined);
      setCategory(root.kind === 'category' ? root.choice : undefined);
      setSeries(undefined); setShowProducts(false); search.change('');
    } else if (inResults) reset();
    else setBusinessType(undefined);
  }
  const backRef = useRef(stepBack);
  backRef.current = stepBack;
  const resultDepth = inResults ? (hasHierarchy && showProducts ? 2 : 1) : 0;
  const depth = Number(Boolean(businessType)) + resultDepth;
  useScrollToTop([businessType, root?.kind, root?.choice.id, resultDepth, series, brand?.id, category?.id].join(':'),
    screenScroll, active);
  const canGoBack = depth > 0;
  useEffect(() => {
    if (!active || !canGoBack) return;
    if (Platform.OS !== 'web') {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {backRef.current(); return true;});
      return () => subscription.remove();
    }
    const previous = window.history.state;
    window.history.pushState({...previous, dealerCatalogue: marker.current, catalogueDepth: 1}, '');
    const back = () => {
      const target = historyTarget.current;
      historyTarget.current = null;
      if (target !== window.history.state?.catalogueDepth) backRef.current();
    };
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      historyTarget.current = null;
      const state = window.history.state;
      if (state?.dealerCatalogue === marker.current) window.history.go(-state.catalogueDepth);
    };
  }, [active, canGoBack, marker]);
  useEffect(() => {
    if (active && Platform.OS === 'web' && depth > 0 && window.history.state?.dealerCatalogue === marker.current) {
      const current = window.history.state.catalogueDepth;
      if (current > depth) {
        historyTarget.current = depth;
        window.history.go(depth - current);
      }
      for (let next = current + 1; next <= depth; next++) {
        window.history.pushState({...window.history.state, catalogueDepth: next}, '');
      }
    }
  }, [active, depth, marker]);
  useEffect(() => {
    if (!active || !searchRequest) return;
    reset(); setBusinessType(undefined);
    search.commit(searchRequest.text);
    onSearchHandled?.();
  }, [active, searchRequest, onSearchHandled]);

  const back = () => {
    if (Platform.OS === 'web' && window.history.state?.dealerCatalogue === marker.current) window.history.back();
    else stepBack();
  };
  const params = new URLSearchParams({
    scope: 'dealer_priced', page_size: String(catalogueBatchSize), search: search.query, brand: brand?.id ?? '', category: category?.id ?? '',
  });
  if (series) params.set('sub_category', series);
  if (promotionItem) params.set('item', String(promotionItem.id));
  if (businessType) params.set('business_type', businessType);
  const itemQuery = params.toString();
  const showGrid = inResults && (!waitingForFacets || Boolean(search.text.trim())) && !showSubCategories;
  const loadItems = useCallback((page: number, signal: AbortSignal) =>
    estimatePage<CatalogueItem>(api, '/catalogue/items/?' + itemQuery, page, token, signal),
  [api, token, itemQuery]);
  const products = useCataloguePages(loadItems, active && showGrid && !search.pending);
  const loadBrands = useCallback(async (page: number, signal: AbortSignal) => ({
    ...(businessType ? await api.brands({scope: 'dealer_priced', category: category?.id, business_type: businessType}, page, signal, token) : emptyPage),
    businessType,
  }), [api, category?.id, businessType, token]);
  const loadCategories = useCallback(async (page: number, signal: AbortSignal) => ({
    ...(businessType ? await api.categories(page, signal, 'dealer_priced', businessType) : emptyPage),
    businessType,
  }), [api, businessType]);
  const brands = useHistoryPage(loadBrands, `${businessType}:${category?.id}`);
  const categories = useHistoryPage(loadCategories, businessType);
  const brandPage = brands.state.status === 'ready' ? brands.state.data : undefined;
  const categoryPage = categories.state.status === 'ready' ? categories.state.data : undefined;
  const scopedBrands = brandPage && 'businessType' in brandPage && brandPage.businessType === businessType ? brandPage : undefined;
  const scopedCategories = categoryPage && 'businessType' in categoryPage && categoryPage.businessType === businessType ? categoryPage : undefined;
  const brandChoices = scopedBrands?.results ?? [];
  const categoryChoices = brand?.categories ?? scopedCategories?.results.filter(value => value.active) ?? [];
  const heading = promotionItem ? promotionItem.title || 'Promoted product'
    : [brand?.name, category?.name, groups.find(group => group.id === series)?.name].filter(Boolean).join(' · ') || (search.text.trim() ? 'Search results' : 'All catalog items');

  return <View style={styles.viewport}>
    <View style={styles.searchHeader}><View style={styles.search}><Search size={18} color={trade.accent} />
      <TextInput placeholderTextColor={trade.secondary} accessibilityLabel="Search catalogue items" placeholder={series ? 'Search this sub-category' : brand ? 'Search this brand by name, code or HSN' : category ? 'Search this category' : 'Search all items by name, code, HSN or brand'}
        style={styles.input} value={search.text} onChangeText={value => {setPromotionItem(undefined); search.change(value);}}
        autoCorrect={false} returnKeyType="search" onSubmitEditing={search.submit} />
      {voice.available && <Pressable accessibilityRole="button"
        accessibilityLabel={voice.listening ? 'Stop voice search' : 'Start voice search'}
        accessibilityState={{selected: voice.listening}}
        style={[styles.voiceButton, voice.listening && styles.voiceListening]} onPress={() => void voice.toggle()}>
        <VoiceIcon size={20} color={voice.listening ? '#fff' : trade.accent} />
      </Pressable>}
      {!!search.text && <Button variant="tertiary" compact icon="close" gridIconOnly title="×" accessibilityLabel="Clear item search" onPress={() => search.change('')} />}
      <Button variant="primary" compact title="Search" onPress={search.submit} />
    </View></View>
    <JumpScrollView scrollRef={screenScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      onScroll={active && showGrid && !search.pending ? products.onScroll : undefined}
      contentContainerStyle={styles.container}>
    {intro}
    {active && !businessType && !inResults && <DealerPromotions api={api} token={token} onOpen={openPromotion} />}
    {inResults && <View style={[styles.heading, styles.resultHeading]}>
      <Button variant="tertiary" icon="back" title={resultDepth === 2 ? `Back to ${root?.choice.name} Sub-Categories` : business ? 'Back to Brands & Categories' : 'All Business Types'} onPress={back} />
      <Text style={tradeType.meta}>{['Catalog', business?.name, root?.choice.name, series && groups.find(group => group.id === series)?.name].filter(Boolean).join(' › ')}</Text>
      <Text accessibilityRole="header" style={tradeType.title}>{heading}</Text>
      {showGrid && !search.pending && products.state.status === 'ready' && <Text style={tradeType.meta} accessibilityLiveRegion="polite">
        {products.state.data.count} matching items
      </Text>}
    </View>}
    {!inResults && !business ? <>
      <Text accessibilityRole="header" style={tradeType.section}>Business Types</Text>
      <View style={styles.businessCards}>{businessTypes.map(({id, name, icon: Icon}) => {
        const count = businessCounts.state.status === 'ready' ? businessCounts.state.data?.find(type => type.id === id) : undefined;
        return <Pressable key={id} accessibilityRole="button" accessibilityLabel={`Browse ${name}`}
          onPress={() => setBusinessType(id)} style={({pressed}) => [styles.card, styles.businessCard, pressed && styles.pressed]}>
          <View style={styles.cardTop}><View style={styles.badge}><Icon size={20} color={trade.accent} /></View><ArrowRight size={18} color={trade.secondary} /></View>
          <Text style={tradeType.section}>{name}</Text>
          {businessCounts.state.status === 'ready' && <Text style={tradeType.meta}>
            {count?.brand_count ?? 0} brands · {count?.item_count ?? 0} items
          </Text>}
        </Pressable>;
      })}</View>
    </> : !inResults && business ? <>
      <View style={[styles.heading, styles.resultHeading]}>
        <Button variant="tertiary" icon="back" title="All Business Types" onPress={back} />
        <Text accessibilityRole="header" style={tradeType.title}>{business.name}</Text>
      </View>
      <View style={styles.heading}><Text accessibilityRole="header" style={tradeType.section}>Shop by brand</Text>
        <Button variant="secondary" compact title="Browse All Items" onPress={() => setBrowseAll(true)} /></View>
      {brands.state.status === 'loading' && <ActivityIndicator accessibilityLabel="Loading brands" />}
      {brands.state.status === 'error' && <><Text style={{color: trade.ink}}>{brands.state.message}</Text><Button variant="secondary" title="Retry brands" onPress={brands.retry} /></>}
      {scopedBrands && !brandChoices.length && <Text style={{color: trade.ink}}>No priced catalogue brands are available yet.</Text>}
      <CatalogueGrid label="Shop by brand" items={brandChoices} render={value => {
        const choice = {...value, id: String(value.id)};
        return <ChoiceCard api={api} token={token} kind="brand" choice={choice} businessType={business.id} onPress={() => selectRoot('brand', choice)} />;
      }} />
      <HistoryPager {...brands} />
      <Text accessibilityRole="header" style={tradeType.section}>Shop by category</Text>
      {categories.state.status === 'loading' && <ActivityIndicator accessibilityLabel="Loading categories" />}
      {categories.state.status === 'error' && <><Text style={{color: trade.ink}}>{categories.state.message}</Text><Button variant="secondary" title="Retry categories" onPress={categories.retry} /></>}
      <CatalogueGrid label="Shop by category" items={[
        ...categoryChoices,
        ...(scopedCategories?.has_uncategorized
          ? [{id: 'uncategorized', name: 'Uncategorized'}] : []),
      ]} render={value => {
        const choice = {id: String(value.id), name: value.name};
        return <ChoiceCard api={api} token={token} kind="category" choice={choice} businessType={business.id} onPress={() => selectRoot('category', choice)} />;
      }} />
      <HistoryPager {...categories} />
    </> : waitingForFacets && !showGrid ? (facets.state.status === 'error'
      ? <><Text style={{color: trade.ink}} accessibilityRole="alert">{facets.state.message}</Text><Button variant="secondary" title="Retry sub-categories" onPress={facets.retry} /></>
      : <ActivityIndicator accessibilityLabel="Loading sub-categories" />)
    : showSubCategories && facets.state.status === 'ready' ? <>
      <Text accessibilityRole="header" style={tradeType.section}>Sub-Categories</Text>
      <Text style={tradeType.meta}>{facets.state.data.count} items</Text>
      <Button variant="secondary" title={`View All ${root?.choice.name} Items (${facets.state.data.count})`}
        onPress={() => setShowProducts(true)} />
      <CatalogueGrid label="Sub-Categories" items={groups} render={group => {
        const label = group.name;
        const Icon = categoryIcon(label);
        return <Pressable key={group.id} accessibilityRole="button" accessibilityLabel={`Browse ${label}`}
          style={({pressed}) => [styles.card, pressed && styles.pressed]}
          onPress={() => {setSeries(group.id); setShowProducts(true);}}>
          <View style={styles.cardTop}><View style={styles.badge}><Icon size={16} color={trade.accent} /></View><ArrowRight size={16} color={trade.secondary} /></View>
          <Text numberOfLines={2} style={styles.choiceTitle}>{label}</Text><Text numberOfLines={1} style={styles.count}>{group.count}</Text>
        </Pressable>;
      }} />
    </> : <>
      {brands.state.status === 'error' && <Button variant="secondary" title="Retry brands" onPress={brands.retry} />}
      {categories.state.status === 'error' && <Button variant="secondary" title="Retry categories" onPress={categories.retry} />}
      {business && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {root?.kind !== 'category' && <Button variant="navigation" compact icon="grid" title="All categories" selected={!category} onPress={() => setCategory(undefined)} />}
        {root?.kind !== 'category' && categoryChoices.map(value => <Button key={value.id} variant="navigation" compact icon="layers" title={value.name}
          selected={category?.id === String(value.id)} onPress={() => setCategory({id: String(value.id), name: value.name})} />)}
        {!brand && root?.kind !== 'category' && <HistoryPager {...categories} />}
      </ScrollView>}
      {brand && root?.kind !== 'brand' && <Button variant="tertiary" compact title="All brands" onPress={() => {
        setBrand(undefined); setBrowseAll(true);
      }} />}
      {business && !brand && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        <Button variant="navigation" compact title="All brands" selected={!brand} onPress={() => setBrand(undefined)} />
        {brandChoices.map(value => <Button key={value.id} variant="navigation" compact title={value.name}
          onPress={() => setBrand({...value, id: String(value.id)})} />)}
        <HistoryPager {...brands} />
      </ScrollView>}
      <View style={styles.viewToggle}>
        <Button compact variant="navigation" icon="list" title="Billing View" selected={layout === 'billing'} onPress={() => setLayout('billing')} />
        <Button compact variant="navigation" icon="grid" title="Grid View" selected={layout === 'grid'} onPress={() => setLayout('grid')} />
      </View>
      {search.pending || products.state.status === 'loading' ? <ActivityIndicator accessibilityLabel="Loading catalogue items" />
        : products.state.status === 'error' ? <><Text style={{color: trade.ink}} accessibilityRole="alert">{products.state.message}</Text>
          <Button variant="secondary" title="Retry items" onPress={products.retry} /></>
        : products.state.data.results.length ? renderItems(products.state.data.results, layout)
        : <Text style={{color: trade.ink}}>No catalogue items match these filters. Try another search or clear the category.</Text>}
      {!search.pending && <CatalogueListFooter list={products} />}
    </>}
    </JumpScrollView>
  </View>;
}

const styles = StyleSheet.create({
  businessCards: {flexDirection: 'row', gap: 12, width: '100%', maxWidth: 680},
  businessCard: {minWidth: 0, minHeight: 128, padding: 14, gap: 10},
  viewport: {flex: 1, minHeight: 0},
  searchHeader: {backgroundColor: trade.surface, borderBottomWidth: 1, borderColor: trade.border, padding: trade.gutter},
  container: {padding: trade.gutter, gap: 12, maxWidth: 1440, width: '100%', alignSelf: 'center'},
  heading: {gap: 8, alignItems: 'flex-start'},
  resultHeading: {backgroundColor: trade.surface, padding: 12, borderRadius: 14, borderLeftWidth: 3, borderLeftColor: trade.accent},
  search: {flexDirection: 'row', alignItems: 'center', gap: 8, padding: 7, paddingLeft: 12,
    borderRadius: trade.pillRadius, borderWidth: 1, borderColor: trade.border, backgroundColor: trade.input},
  input: {fontFamily: font.regular, flex: 1, minWidth: 0, minHeight: 40, paddingHorizontal: 4, paddingVertical: 6, fontSize: 14, color: trade.ink},
  voiceButton: {width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center'},
  voiceListening: {backgroundColor: trade.accent},
  card: {flex: 1, minHeight: 100, padding: 10, gap: 6, borderWidth: 1, borderColor: trade.border,
    borderRadius: trade.cardRadius, backgroundColor: trade.surface, ...cardElevation},
  cardTop: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  pressed: {backgroundColor: trade.accentTint, borderColor: trade.accent},
  badge: {width: 34, height: 34, borderRadius: 9, backgroundColor: trade.accentTint, alignItems: 'center', justifyContent: 'center'},
  initials: {fontFamily: font.bold, fontSize: 12, color: trade.accent},
  choiceTitle: {fontFamily: font.displayBold, fontSize: 13, lineHeight: 17, color: trade.ink},
  count: {fontFamily: font.medium, alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 9,
    backgroundColor: trade.input, fontSize: 11, color: trade.info, fontVariant: ['tabular-nums']},
  viewToggle: {flexDirection: 'row', gap: 8},
  filters: {alignItems: 'center', gap: 8, paddingVertical: 4},
});
