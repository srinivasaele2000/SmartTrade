import {counterDraftLabel, hasCounterDetails, type CounterDraft} from './counter-drafts';
import {readCounterDrafts, writeCounterDrafts} from './counter-draft-storage';
import {showAlert} from './platform-alert';
import {useCallback, useEffect, useRef, useState, type ComponentRef} from 'react';
import {ActivityIndicator, KeyboardAvoidingView, Platform, Share, Modal, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type TextInputFocusEvent} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import * as Sharing from 'expo-sharing';
import * as Clipboard from 'expo-clipboard';
import * as Print from 'expo-print';
import {printBrowserHtml} from './print-browser-html';
import {printSavedPdf} from './print-document';
import {DocumentHeader, DocumentLedgerRow, DocumentTable, DocumentTotals} from './TradeDocument';
import {Button} from './Button';
import {CatalogueGrid, ProductBillingRow, ProductGridCard} from './CatalogueBrowseCards';
import {onboardingStyles as s} from './DealerWorkerContactsScreen';
import {JumpScrollView} from './JumpScrollView';
import {StickyBottomBar} from './StickyBottomBar';
import {type ApiClient} from './api';
import {inr, istDateTime, indianMobileDigits, displayIndianMobile} from './india';
import {useHistoryPage} from './useHistoryPage';
import {HistoryPager} from './HistoryPager';
import {downloadLocalFile, saveOfflineEstimate} from './local-files';
import {openLocalPdf} from './open-local-pdf';
import {clampedItemDiscount, rounded, rupees, scaled, estimateLineKey, estimateNetRate, estimatePage, estimateTotals, generalItemPrice, validItemDiscount, withNetRate, netRatePattern, type Bill, type CatalogueItem, type Estimate, type EstimateLine, type GeneralItem} from './dealer-estimates';
import GeneralItems from './GeneralItems';
import {customerEstimatePdfHtml, customerPdfHtml} from './customer-estimate-pdf';
import {font, trade, tradeType} from './trade-theme';
import DealerCatalogueBrowser from './DealerCatalogueBrowser';
import EstimateCataloguePicker from './EstimateCataloguePicker';
import {useScrollToTop} from './useScrollToTop';

const estimatesPath = '/dealers/estimates/';
const billsPath = '/dealers/bills/';
const quantityPattern = /^\d{1,6}(?:\.\d{1,3})?$/;
const ratePattern = /^\d{1,3}(?:\.\d{1,2})?$/;
export type DealerTab = 'Items' | 'General Items' | 'Estimate' | 'Bills';

const estimateStatus = (status: string) => ({
  DRAFT: 'Draft', SHARED: 'Confirmed', CONVERTED_TO_BILL: 'Converted', CANCELLED: 'Cancelled',
}[status] ?? status);

function financialFields(totals: Estimate['totals'], mode: Estimate['gst_type'], itemDiscount = 0n): [string, string | undefined][] {
  return [
    ['Item Subtotal', totals.sub_total],
    ['Item discounts included', itemDiscount > 0n ? rupees(itemDiscount) : undefined],
    ['Estimate discount', totals.discount_amount], ['Taxable Amount', totals.taxable_amount],
    ...(mode === 'IGST' ? [['IGST', totals.igst_amount]] : [['CGST', totals.cgst_amount], ['SGST', totals.sgst_amount]]) as [string, string | undefined][],
  ];
}

function documentLines(items: EstimateLine[], amounts: string[], rate: string) {
  return items.map((line, index) => ({
    id: estimateLineKey(line), name: line.product_name, code: line.product_code, hsn: line.hsn_sac_code, general: Boolean(line.dealer_custom_item),
    quantity: line.quantity, rate: estimateNetRate(line), baseRate: line.unit_price, discount: line.discount_mode === 'AMOUNT'
      ? inr(line.discount_value ?? '0') + ' / unit' : (line.discount_value || '0') + '%', gst: rate, amount: amounts[index],
  }));
}

export default function DealerEstimateScreen({api, token, accountId, initialTab = 'Items', active = true, desktop = false, tabRequest, onWorkspaceChange, searchRequest, onSearchHandled, onOfflineFilesChanged, onOpenProduct, onOpenSupport}: {
  api: ApiClient; token: string; accountId: number; initialTab?: DealerTab; active?: boolean; desktop?: boolean;
  tabRequest?: {tab: DealerTab; add?: boolean};
  onWorkspaceChange?: (value: {tab: DealerTab; count: number}) => void;
  searchRequest?: {text: string}; onSearchHandled?: () => void;
  onOfflineFilesChanged?: () => void;
  onOpenProduct?: (id: number) => void;
  onOpenSupport?: () => void;
}) {
  const {width} = useWindowDimensions();
  const compact = width < 700;
  const {bottom} = useSafeAreaInsets();
  const [tab, setTab] = useState<DealerTab>(initialTab);
  const [addingGeneral, setAddingGeneral] = useState(false);
  const [items, setItems] = useState<EstimateLine[]>([]);
  const [customer, setCustomer] = useState(''), [mobile, setMobile] = useState('');
  const [discount, setDiscount] = useState('0'), [rate, setRate] = useState('0');
  const [mode, setMode] = useState<Estimate['gst_type']>('CGST_SGST');
  const [saved, setSaved] = useState<Estimate>();
  const [selectedBill, setSelectedBill] = useState<Bill>();
  const [estimateListOnly, setEstimateListOnly] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<CatalogueItem>();
  const [quantity, setQuantity] = useState('');
  const [cataloguePicker, setCataloguePicker] = useState<'open' | 'changed'>();
  const estimateScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const quantityInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [savingEstimate, setSavingEstimate] = useState(false);
  const loadBills = useCallback((page: number, signal: AbortSignal) => estimatePage<Bill>(api, billsPath, page, token, signal), [api, token]);
  const loadEstimates = useCallback((page: number, signal: AbortSignal) => estimatePage<Estimate>(api, estimatesPath, page, token, signal), [api, token]);
  const [held, setHeld] = useState<CounterDraft[]>([]);
  const [cartId, setCartId] = useState(1);
  const [netRateDraft, setNetRateDraft] = useState<{id: number; text: string}>();
  const scrollRoute = tab === 'Estimate' ? `Estimate:${estimateListOnly ? 'list' : cartId}`
    : tab === 'Bills' ? `Bills:${selectedBill?.id ?? 'list'}` : tab;
  useScrollToTop(scrollRoute, estimateScroll, active);
  const nextCartId = useRef(2);
  const pendingDraftWrite = useRef(Promise.resolve());
  const draftStorageReady = useRef(false);
  const changedDuringRead = useRef(false);

  useEffect(() => {
    let active = true;
    void readCounterDrafts(accountId).then(drafts => {
      if (!active) return;
      draftStorageReady.current = true;
      if (changedDuringRead.current) {
        const recovered = drafts.map(draft => ({...draft, id: nextCartId.current++}));
        setHeld(current => [...current, ...recovered]);
      } else if (drafts.length) {
        nextCartId.current = Math.max(1, ...drafts.map(draft => draft.id)) + 2;
        setCartId(nextCartId.current - 1);
        setHeld(drafts);
      }
    }).catch(() => {if (active) setMessage('Could not read held carts from this device.');});
    return () => {active = false;};
  }, [accountId]);

  useEffect(() => {
    if (!draftStorageReady.current) return;
    pendingDraftWrite.current = pendingDraftWrite.current
      .then(() => writeCounterDrafts(accountId, held))
      .catch(() => {setMessage('Held carts are available for this session. Could not save them on this device.');});
  }, [accountId, held]);
  const bills = useHistoryPage(loadBills);
  const estimates = useHistoryPage(loadEstimates);
  const totals = estimateTotals(items, discount, mode, rate);
  const itemDiscount = items.reduce((sum, line, index) => {
    const base = rounded(scaled(line.unit_price, 4) * scaled(line.quantity, 3), 100000n);
    const savings = base - scaled(totals.lines[index], 2);
    return sum + (savings > 0n ? savings : 0n);
  }, 0n);
  const finalized = saved?.status === 'CONVERTED_TO_BILL' || saved?.status === 'CANCELLED';
  const editable = !finalized && (saved?.status !== 'SHARED' || dirty);
  const estimateNumber = saved ? 'EST-' + saved.id : 'New estimate';
  const estimateDate = saved?.created_at ? istDateTime(saved.created_at) : undefined;
  const estimateAmounts = saved && !dirty ? saved.totals : {
    total_amount: totals.total, sub_total: totals.subtotal, discount_amount: totals.discount,
    taxable_amount: totals.taxable, cgst_amount: totals.cgst, sgst_amount: totals.sgst, igst_amount: totals.igst,
  };

  const currentCart: CounterDraft = {id: cartId, items, customer, mobile, discount, rate, mode, saved, dirty, total: estimateAmounts.total_amount};
  const occupied = hasCounterDetails(currentCart);
  const openCart = occupied && !finalized && (saved?.status !== 'SHARED' || dirty);

  function openCounterDraft(draft: CounterDraft) {
    setNetRateDraft(undefined);
    setCartId(draft.id);
    setItems(draft.items); setCustomer(draft.customer); setMobile(draft.mobile);
    setDiscount(draft.discount); setRate(draft.rate); setMode(draft.mode);
    setSaved(draft.saved); setDirty(draft.dirty);
    setPending(undefined); setCataloguePicker(undefined); setEstimateListOnly(false); setError(''); setMessage('');
  }

  function freshCounterCart() {
    resetEstimate();
    setCartId(nextCartId.current++);
  }

  function holdCurrentCart() {
    if (!openCart || busy) return;
    changedDuringRead.current = true;
    setHeld(current => [...current, currentCart]);
    freshCounterCart();
    setMessage(`Cart held · ${counterDraftLabel(currentCart)}. Ready for the next customer.`);
  }

  function switchCounterCart(target: CounterDraft) {
    if (target.id === cartId || busy) return;
    changedDuringRead.current = true;
    setHeld(current => {
      const remaining = current.filter(item => item.id !== target.id);
      return openCart ? [...remaining, currentCart] : remaining;
    });
    openCounterDraft(target);
  }

  function finishCounterCart(message: string) {
    const [next, ...remaining] = held;
    changedDuringRead.current = true;
    if (next) {
      setHeld(remaining);
      openCounterDraft(next);
    } else {
      freshCounterCart();
    }
    setMessage(message);
  }

  function discardCounterCart() {
    showAlert('Discard this cart?', 'This clears the current cart from the switcher.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Discard cart', style: 'destructive', onPress: () => {
        if (!saved || saved.status !== 'DRAFT') {
          finishCounterCart('Cart discarded.');
          return;
        }
        void perform(async () => {
          await api.get(estimatesPath + saved.id + '/', undefined, token, {method: 'PATCH', body: JSON.stringify({status: 'CANCELLED'})});
          estimates.refresh();
          finishCounterCart('Cart discarded.');
        }, 'Could not discard the draft');
      }},
    ]);
  }

  function renderDraftSwitcher(dark = false) {
    return held.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled" accessibilityLabel="Open estimate carts" contentContainerStyle={itemStyles.draftStrip}>
      <Button variant="navigation" chrome={dark} compact selected title={counterDraftLabel(currentCart)} onPress={() => {}} />
      {held.map(draft => <Button key={draft.id} variant="navigation" chrome={dark} compact
        title={counterDraftLabel(draft)} disabled={busy} onPress={() => switchCounterCart(draft)} />)}
    </ScrollView>;
  }

  async function perform(action: () => Promise<void>, alertTitle?: string) {
    setBusy(true); setError(''); setMessage('');
    try {await action();}
    catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Could not complete this action.';
      setError(message);
      if (alertTitle) showAlert(alertTitle, message);
    }
    finally {setBusy(false);}
  }

  function changeTab(value: DealerTab) {
    setNetRateDraft(undefined);
    setAddingGeneral(false);
    setCataloguePicker(undefined);
    setTab(value); setError(''); setMessage(''); setPending(undefined); setSelectedBill(undefined); setEstimateListOnly(false);
  }

  useEffect(() => {
    if (!tabRequest) return;
    changeTab(tabRequest.tab);
    setAddingGeneral(Boolean(tabRequest.add));
  }, [tabRequest]);
  useEffect(() => {onWorkspaceChange?.({tab, count: items.length});}, [onWorkspaceChange, tab, items.length]);

  function setGeneralQuantity(item: GeneralItem, amount: number) {
    const value = String(Math.round(amount * 1000) / 1000);
    if (finalized || !quantityPattern.test(value) || Number(value) < 0) return;
    if (items.length >= 100 && !items.some(row => row.dealer_custom_item === item.id)) {
      setError('An estimate can contain up to 100 items.'); return;
    }
    setItems(current => {
      const line = current.find(row => row.dealer_custom_item === item.id);
      if (amount === 0) return current.filter(row => row.dealer_custom_item !== item.id);
      if (line) return current.map(row => row === line ? {...row, quantity: value} : row);
      return [...current, {product: null, dealer_custom_item: item.id, product_name: item.product_name,
        product_code: item.product_code, hsn_sac_code: item.hsn_sac_code,
        list_price_per_unit: item.list_price_per_unit, unit_price: item.list_price_per_unit, quantity: value}];
    });
    setDirty(true);
  }

  function addItem() {
    if (finalized || !pending || !quantityPattern.test(quantity) || Number(quantity) <= 0) return;
    if (items.length >= 100 && !items.some(row => row.product === pending.id)) return;
    const line: EstimateLine = {product: pending.id, product_name: pending.name, product_code: pending.product_code, hsn_sac_code: pending.hsn_sac_code,
      unit_price: pending.price_per_unit, quantity};
    setItems(current => current.some(row => row.product === line.product)
      ? current.map(row => row.product === line.product ? {...row, quantity} : row)
      : [...current, line]);
    setDirty(true);
    setPending(undefined);
  }

  function adjustPickerItem(item: CatalogueItem, delta: 1 | -1) {
    if (!cataloguePicker || busy || finalized) return;
    const existing = items.find(line => line.product === item.id);
    if (!existing && (delta < 0 || items.length >= 100)) return;
    setItems(current => {
      const line = current.find(row => row.product === item.id);
      const quantity = String(Math.max(0, Math.round((Number(line?.quantity ?? 0) + delta) * 1000) / 1000));
      if (!quantityPattern.test(quantity)) return current;
      if (quantity === '0') return current.filter(row => row.product !== item.id);
      if (line) return current.map(row => row === line ? {...row, quantity} : row);
      if (current.length >= 100) return current;
      return [...current, {product: item.id, product_name: item.name, product_code: item.product_code,
        hsn_sac_code: item.hsn_sac_code, unit_price: item.price_per_unit, quantity}];
    });
    setCataloguePicker('changed');
    setDirty(true);
  }

  function closeCataloguePicker() {
    setCataloguePicker(undefined);
    if (cataloguePicker === 'changed' && (items.length || customer.trim() || mobile)) {
      return perform(async () => {await save('DRAFT'); setMessage('Draft saved.');});
    }
  }

  function restore(estimate: Estimate) {
    setNetRateDraft(undefined);
    setEstimateListOnly(false); setSaved(estimate);
    setItems(estimate.items.map(line => line.dealer_custom_item
      ? {...line, unit_price: line.unit_price.replace(/(\.\d{2})00$/, '$1')} : line));
    setCustomer(estimate.customer_name);
    setMobile(indianMobileDigits(estimate.customer_mobile)); setDiscount(estimate.discount_percentage);
    setRate(estimate.gst_rate_percentage); setMode(estimate.gst_type); setDirty(false);
  }

  function resetEstimate() {
    setNetRateDraft(undefined);
    setItems([]); setSaved(undefined); setDirty(false); setCustomer(''); setMobile('');
    setDiscount('0'); setRate('0'); setMode('CGST_SGST');
    setEstimateListOnly(false); setPending(undefined); setError(''); setMessage('');
  }

  function startNewEstimate() {
    if (!dirty || finalized || (!items.length && !customer.trim() && !mobile)) {
      resetEstimate();
      return;
    }
    return perform(async () => {
      await save('DRAFT');
      resetEstimate();
      setMessage('Previous estimate saved as a draft.');
    }, 'Could not save the current draft');
  }

  async function save(status: 'DRAFT' | 'SHARED') {
    if (items.some(line => line.dealer_custom_item && !generalItemPrice.test(line.unit_price))) {
      throw new Error('Enter a valid unit price for every General Item.');
    }
    if (items.some(line => !quantityPattern.test(line.quantity) || Number(line.quantity) <= 0)) {
      throw new Error('Enter a positive quantity for every item.');
    }
    if (![discount, rate].every(value => ratePattern.test(value) && Number(value) <= 100)) {
      throw new Error('Enter discount and GST percentages between 0 and 100.');
    }
    if (items.some(line => line.net_rate_override != null && !netRatePattern.test(line.net_rate_override))) {
      throw new Error('Enter a valid Net Rate with up to two decimal places.');
    }
    if (items.some(line => !validItemDiscount(line))) {
      throw new Error('Enter an item discount up to 100% or up to its unit price, with at most two decimal places.');
    }
    if (Number(discount) && items.some(line => Number(line.discount_value))) {
      throw new Error('Use either item discounts or an estimate-wide discount.');
    }
    const body = {customer_name: customer.trim(), customer_mobile: mobile ? '+91' + mobile : '',
      discount_percentage: discount, gst_type: mode, gst_rate_percentage: rate,
      status, items: items.map(({product, dealer_custom_item, unit_price, quantity, discount_mode, discount_value, net_rate_override}) =>
        ({...(dealer_custom_item ? {dealer_custom_item, unit_price} : {product}),
          quantity, net_rate_override: net_rate_override ?? null, discount_mode: discount_mode ?? 'PERCENT', discount_value: discount_value ?? '0'}))};
    const result = (saved
      ? await api.get(estimatesPath + saved.id + '/', undefined, token, {method: 'PATCH', body: JSON.stringify(body)})
      : await api.post(estimatesPath, body, token)) as Estimate;
    restore(result);
    estimates.refresh();
    return result;
  }

  async function cacheEstimatePdf(estimate: Estimate) {
    const metadata = {accountId, estimateId: estimate.id, customer: estimate.customer_name};
    const file = Platform.OS === 'web'
      ? await api.withSession(token, access => saveOfflineEstimate({...metadata,
        uri: api.base + estimatesPath + estimate.id + '/pdf/', headers: {Authorization: 'Bearer ' + access}}))
      : await saveOfflineEstimate({...metadata, uri: (await Print.printToFileAsync({
        html: customerEstimatePdfHtml(estimate), width: 595, height: 842,
      })).uri});
    onOfflineFilesChanged?.();
    return file;
  }

  async function estimatePdf() {
    const estimate = saved && !dirty ? saved : await save('DRAFT');
    return cacheEstimatePdf(estimate);
  }

  function billPdf(bill: Bill) {
    return api.withSession(token, access => downloadLocalFile(api.base + billsPath + bill.id + '/pdf/',
      {Authorization: 'Bearer ' + access}, bill.bill_number + '.pdf', 'invoice',
      `account-${accountId}-invoice-dealer-bill-${bill.id}`, 'application/pdf',
      undefined, undefined, {customer: bill.snapshot.customer_name, documentNumber: bill.bill_number}));
  }

  async function shareCustomerPdf(estimate: Estimate, bill?: Bill) {
    const html = bill ? customerPdfHtml(estimate, bill.bill_number, 'INVOICE', bill.issued_at,
      bill.snapshot.dealer_name, bill.snapshot.dealer_gstin) : customerEstimatePdfHtml(estimate);
    if (Platform.OS === 'web') return printBrowserHtml(html);
    if (!await Sharing.isAvailableAsync()) {
      await Print.printAsync({html});
      return;
    }
    const file = await Print.printToFileAsync({html, width: 595, height: 842});
    await Sharing.shareAsync(file.uri, {mimeType: 'application/pdf', UTI: 'com.adobe.pdf'});
  }

  function keepInputVisible(event: TextInputFocusEvent) {
    if (Platform.OS !== 'ios') return;
    const target = event.nativeEvent.target;
    if (typeof target === 'number') estimateScroll.current?.scrollResponderScrollNativeHandleToKeyboard(target, 16, true);
  }

  async function pickCustomerContact() {
    try {
      const contacts = await import('expo-contacts/legacy');
      if (Platform.OS === 'android' && !(await contacts.requestPermissionsAsync()).granted) {
        showAlert('Contacts access unavailable', 'Enter the customer details manually or allow contacts access in Settings.');
        return;
      }
      const contact = await contacts.presentContactPickerAsync();
      if (!contact) return;
      const phone = contact.phoneNumbers?.map(entry => indianMobileDigits(entry.number ?? '')).find(value => /^[6-9]\d{9}$/.test(value));
      if (contact.name?.trim()) setCustomer(contact.name.trim().slice(0, 200));
      if (phone) setMobile(phone);
      else showAlert('No Indian mobile number found', 'Enter the customer mobile number manually.');
      setDirty(true);
    } catch {
      showAlert('Could not open contacts', 'Enter the customer details manually.');
    }
  }

  function convert() {
    if (!saved || dirty || saved.status !== 'SHARED') return;
    showAlert('Convert estimate to bill?', 'This will finalize the bill at the confirmed totals.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Convert', onPress: () => void perform(async () => {
        await api.post(estimatesPath + saved.id + '/convert-to-bill/', {}, token);
        resetEstimate();
        bills.refresh(); estimates.refresh(); setTab('Bills'); setMessage('Bill created.');
      })},
    ]);
  }

  return <View style={s.screen}>
    {tab === 'Items' ? <DealerCatalogueBrowser screenScroll={estimateScroll} onOpenProduct={onOpenProduct} onOpenSupport={onOpenSupport} intro={<>{!desktop && <View style={itemStyles.shortcut}>
      <Button variant="secondary" compact icon="plus" title="General Item" disabled={busy}
        onPress={() => {changeTab('General Items'); setAddingGeneral(true);}} />
    </View>}{error !== '' && <Text style={s.error} accessibilityRole="alert">{error}</Text>}</>} api={api} token={token} searchRequest={searchRequest} onSearchHandled={onSearchHandled} active={active} renderItems={(catalogueItems, layout) => {
        const render = (item: CatalogueItem) => {
          const line = items.find(row => row.product === item.id);
          const step = (delta: number) => {
            setItems(current => current.flatMap(row => {
              if (row.product !== item.id) return [row];
              if (!quantityPattern.test(row.quantity)) return [row];
              const next = Math.round((Number(row.quantity) + delta) * 1000) / 1000;
              if (next <= 0) return [];
              const quantity = String(next);
              return quantityPattern.test(quantity) ? [{...row, quantity}] : [row];
            }));
            setDirty(true);
          };
          const Card = layout === 'billing' ? ProductBillingRow : ProductGridCard;
          return <Card name={item.name} brand={item.brand_name} code={item.product_code} hsn={item.hsn_sac_code}
            price={inr(item.price_per_unit)} apiBase={api.base} image={item.image_url} distributors={item.distributors}
            onOpenDetails={onOpenProduct ? () => onOpenProduct(item.id) : undefined}>
            {line ? <View style={itemStyles.cardStepper}>
              <Button variant="tertiary" gridIconOnly icon="minus" title="Decrease quantity" disabled={busy || finalized}
                accessibilityLabel={`Decrease quantity of ${item.name}`} onPress={() => step(-1)} />
              <Text style={tradeType.price}>{line.quantity}</Text>
              <Button variant="tertiary" gridIconOnly icon="plus" title="Increase quantity" disabled={busy || finalized}
                accessibilityLabel={`Increase quantity of ${item.name}`} onPress={() => step(1)} />
            </View> : <Button variant="primary" compact icon="plus" title="+ Add" displayTitle="Add" disabled={busy || finalized}
              accessibilityLabel={`Add ${item.name} to estimate`} onPress={() => {setPending(item); setQuantity('');}} />}
          </Card>;
        };
        return layout === 'billing'
          ? <View accessibilityLabel="Catalogue billing rows">{catalogueItems.map(item => <View key={item.id}>{render(item)}</View>)}</View>
          : <CatalogueGrid label="Catalogue products" items={catalogueItems} render={render} />;
      }} /> :
    <JumpScrollView scrollRef={estimateScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={[s.content, tab === 'Estimate' && itemStyles.estimateContent]}>
      {error !== '' && <Text style={s.error} accessibilityRole="alert">{error}</Text>}
      {message !== '' && (tab !== 'Estimate' || estimateListOnly) &&
        <Text style={s.body} accessibilityLiveRegion="polite">{message}</Text>}
      {tab === 'General Items' && <GeneralItems api={api} token={token} items={items} initiallyAdding={addingGeneral} addRequest={tabRequest?.add ? tabRequest : undefined}
        screenScroll={estimateScroll}
        disabled={busy} canAdd={!finalized} onQuantity={setGeneralQuantity}
        addAndOpen={item => {changeTab('Estimate'); setGeneralQuantity(item, Number(items.find(row => row.dealer_custom_item === item.id)?.quantity ?? 1));}}
        onArchive={id => {
          if (!saved?.items.some(row => row.dealer_custom_item === id) && items.some(row => row.dealer_custom_item === id)) {
            setItems(current => current.filter(row => row.dealer_custom_item !== id)); setDirty(true);
          }
        }} />}
      {tab === 'Estimate' && <>
        {renderDraftSwitcher()}
        <View style={itemStyles.actions}>
          <Text style={tradeType.section}>Estimate builder · {items.length} items</Text>
          <Button variant="primary" icon="plus" title="+ New Estimate" disabled={busy} onPress={startNewEstimate} />
          {openCart && <Button variant="tertiary" compact title="Discard Cart" disabled={busy} onPress={discardCounterCart} />}
        </View>
        {!estimateListOnly && <>
        <DocumentHeader stacked={width < 600} kind="ESTIMATE / QUOTATION" number={estimateNumber}
          status={editable ? 'Draft' : estimateStatus(saved?.status ?? 'DRAFT')} date={estimateDate}
          party={editable ? [] : [['Customer', customer || 'Walk-in customer'], ['Phone', mobile ? '+91 ' + displayIndianMobile(mobile) : undefined]]}
          meta={[[ 'Date', estimateDate ], ['Reference', saved ? String(saved.id) : undefined]]}>
          {editable && <View style={itemStyles.customerFields}>
            <View style={itemStyles.field}>
              <Text style={tradeType.row}>Customer name</Text>
              <TextInput placeholderTextColor={trade.secondary} style={itemStyles.customerInput} onFocus={keepInputVisible} accessibilityLabel="Customer name"
                placeholder="Walk-in customer" maxLength={200} value={customer}
                editable={!busy} onChangeText={value => {setCustomer(value); setDirty(true);}} />
            </View>
            <View style={itemStyles.field}>
              <Text style={tradeType.row}>Customer mobile</Text>
              <TextInput placeholderTextColor={trade.secondary} style={itemStyles.customerInput} onFocus={keepInputVisible} accessibilityLabel="Customer mobile"
                placeholder="10-digit mobile number" keyboardType="phone-pad" value={mobile} editable={!busy}
                onChangeText={value => {setMobile(indianMobileDigits(value)); setDirty(true);}} />
            </View>
            {Platform.OS !== 'web' && <Button variant="secondary" icon="account" title="Pick Contact" disabled={busy} onPress={pickCustomerContact} />}
          </View>}
        </DocumentHeader>
        {!finalized && <View style={[itemStyles.addItems, width >= 480 && itemStyles.addItemsWide]}>
          <View style={width >= 480 && itemStyles.addItemAction}><Button variant="secondary" title="+ Add Catalogue Item"
            disabled={busy} onPress={() => {setError(''); setMessage(''); setCataloguePicker('open');}} /></View>
          <View style={width >= 480 && itemStyles.addItemAction}><Button variant="secondary" title="+ Add General Item" disabled={busy}
            onPress={() => {changeTab('General Items'); setAddingGeneral(true);}} /></View>
        </View>}
        {!items.length && <Text style={{color: trade.ink}}>Choose catalogue items or General Items to start an estimate.</Text>}
        {!!items.length && <>
          <DocumentTable lines={documentLines(items, items.map((line, index) => saved && !dirty ? line.line_total ?? totals.lines[index] : totals.lines[index]), rate)}
            subtotal={estimateAmounts.sub_total ?? totals.subtotal}
            responsive showDiscount canRemove={!busy}
            onRemove={editable ? line => {
              setNetRateDraft(current => current?.id === line.id ? undefined : current);
              setItems(current => current.filter(row => estimateLineKey(row) !== line.id)); setDirty(true);
            } : undefined}
            editRate={editable ? line => {
              const item = items.find(row => estimateLineKey(row) === line.id);
              if (!item) return null;
              const displayRate = (item.net_rate_override ?? estimateNetRate(item)).replace(/(\.\d{2})0+$/, '$1');
              const inputRate = netRateDraft?.id === line.id ? netRateDraft.text : displayRate;
              return <>
                {item.dealer_custom_item && <TextInput placeholderTextColor={trade.secondary} style={itemStyles.discountInput}
                  onFocus={keepInputVisible} accessibilityLabel={'Unit price for ' + item.product_name} keyboardType="decimal-pad" editable={!busy} value={item.unit_price}
                  onChangeText={value => {
                    if (!/^\d{0,10}(?:\.\d{0,2})?$/.test(value)) return;
                    setNetRateDraft(undefined);
                    setItems(current => current.map(row => estimateLineKey(row) === line.id ? {...row, unit_price: value, net_rate_override: null, net_unit_rate: undefined} : row));
                    setDirty(true);
                  }} />}
                {!item.dealer_custom_item && <Text style={itemStyles.rateValue}>{inr(item.unit_price)}</Text>}
                <Text style={tradeType.meta}>Net Rate (₹)</Text>
                <TextInput style={itemStyles.netRateInput} onFocus={event => {
                  setNetRateDraft({id: line.id, text: displayRate});
                  keepInputVisible(event);
                }}
                  accessibilityLabel={'Net Rate (₹) for ' + item.product_name} keyboardType="decimal-pad" editable={!busy} selectTextOnFocus
                  value={inputRate}
                  onChangeText={value => {
                    const raw = value.replace(/,/g, '');
                    const deletingExtraPrecision = raw.length < inputRate.replace(/,/g, '').length && /^\d{1,14}\.\d{3,4}$/.test(raw);
                    if (!deletingExtraPrecision && !/^\d{0,14}(?:\.\d{0,2})?$/.test(raw)) return;
                    setNetRateDraft({id: line.id, text: value});
                    const rate = raw.replace(/^\.(?=\d)/, '0.').replace(/\.$/, '');
                    if (!netRatePattern.test(rate)) return;
                    setItems(current => current.map(row => estimateLineKey(row) === line.id ? withNetRate(row, rate) : row));
                    setDirty(true);
                  }}
                  onBlur={() => setNetRateDraft(current => current?.id === line.id ? undefined : current)} />

              </>;
            } : undefined}
            editDiscount={editable ? line => {
              const item = items.find(row => estimateLineKey(row) === line.id);
              if (!item) return null;
              const amountMode = item.discount_mode === 'AMOUNT';
              const change = (fields: Partial<EstimateLine>) => {
                setNetRateDraft(current => current?.id === line.id ? undefined : current);
                setItems(current => current.map(row => estimateLineKey(row) === line.id ? {...row, ...fields, net_rate_override: null, net_unit_rate: undefined} : row));
                setDirty(true);
              };
              return <>
                <View style={itemStyles.field}>
                  <Button variant="secondary" compact title={amountMode ? '₹ / unit' : 'Disc %'} disabled={busy}
                    accessibilityLabel={'Change discount type for ' + item.product_name}
                    onPress={() => change({discount_mode: amountMode ? 'PERCENT' : 'AMOUNT', discount_value: '0'})} />
                  <TextInput placeholderTextColor={trade.secondary} style={itemStyles.discountInput} onFocus={keepInputVisible} accessibilityLabel={'Discount for ' + item.product_name}
                    keyboardType="decimal-pad" editable={!busy} value={item.discount_value ?? '0'}
                    onChangeText={value => {if (/^\d{0,14}(?:\.\d{0,2})?$/.test(value)) change({discount_value: value});}}
                    onBlur={() => {
                      if (!validItemDiscount(item)) change({discount_value: rupees(clampedItemDiscount(item))});
                    }} />
                </View>
                {!validItemDiscount(item) && !!item.discount_value && <Text style={s.error}>{amountMode ? 'Enter up to the base rate.' : 'Enter 0 to 100%.'}</Text>}
              </>;
            } : undefined}
            editQuantity={editable ? line => {
              const updateQuantity = (value: string) => {
                if (!/^\d{0,6}(?:\.\d{0,3})?$/.test(value)) return;
                setItems(current => current.map(row => estimateLineKey(row) === line.id ? {...row, quantity: value} : row));
                setDirty(true);
              };
              const step = (delta: number) => {
                const next = Math.round((Number(line.quantity) + delta) * 1000) / 1000;
                if (next > 0) updateQuantity(String(next));
              };
              return <View style={itemStyles.quantityCell}>
                <View style={itemStyles.quantity}>
                  {!compact && <Button variant="tertiary" compact gridIconOnly icon="minus" title="−" accessibilityLabel={`Decrease quantity for ${line.name}`}
                    disabled={busy || Number(line.quantity) <= 1} onPress={() => step(-1)} />}
                  <TextInput placeholderTextColor={trade.secondary} style={compact ? itemStyles.discountInput : itemStyles.quantityInput} onFocus={keepInputVisible} accessibilityLabel={`Quantity for ${line.name}`}
                    keyboardType="decimal-pad" value={line.quantity} editable={!busy} maxLength={10} onChangeText={updateQuantity}
                    onBlur={() => {
                      const value = line.quantity.replace(/^\.(?=\d)/, '0.').replace(/\.$/, '');
                      if (value !== line.quantity) updateQuantity(value);
                    }} />
                  {!compact && <Button variant="tertiary" compact gridIconOnly icon="plus" title="+" accessibilityLabel={`Increase quantity for ${line.name}`}
                    disabled={busy} onPress={() => step(1)} />}
                </View>
              </View>;
            } : undefined} />
          {editable && <View style={s.card}>
            <View style={itemStyles.actions}>
              <View style={itemStyles.details}><Text style={tradeType.meta}>Estimate-wide discount (%)</Text>
                <TextInput placeholderTextColor={trade.secondary} style={s.input} onFocus={keepInputVisible} accessibilityLabel="Discount percentage" keyboardType="decimal-pad" value={discount}
                  editable={!busy} onChangeText={value => {setDiscount(value); setDirty(true);}} /></View>
              <View style={itemStyles.details}><Text style={tradeType.meta}>GST rate (%)</Text>
                <TextInput placeholderTextColor={trade.secondary} style={s.input} onFocus={keepInputVisible} accessibilityLabel="GST rate percentage" keyboardType="decimal-pad" value={rate}
                  editable={!busy} onChangeText={value => {setRate(value); setDirty(true);}} /></View>
            </View>
            <View style={[s.row, {flexWrap: 'wrap'}]}>{(['CGST_SGST', 'IGST'] as const).map(value =>
              <Button key={value} variant="navigation" compact title={value === 'IGST' ? 'IGST (inter-state)' : 'CGST + SGST (intra-state)'}
                selected={mode === value} disabled={busy} onPress={() => {setMode(value); setDirty(true);}} />)}</View>
          </View>}
          <DocumentTotals stacked={compact} amount={estimateAmounts.total_amount} fields={financialFields(estimateAmounts, mode, itemDiscount)}
            notes="Estimate for review. The final invoice is issued separately." />
          <View style={itemStyles.actions}>
            {!finalized && !editable && <Button variant="secondary" title="Edit estimate" disabled={busy} onPress={() => setDirty(true)} />}
            {editable && <Button variant="secondary" title="Save draft" disabled={busy} onPress={() => perform(async () => {
              await save('DRAFT'); setMessage('Draft saved.');
            })} />}
            <Button variant="secondary" icon="download" title="Download PDF" disabled={busy} onPress={() => perform(async () => {
              await openLocalPdf((await estimatePdf()).uri);
            })} />
            <Button variant="tertiary" title="Print" disabled={busy} onPress={() => perform(async () => {
              await printSavedPdf((await estimatePdf()).uri);
            })} />
            <Button variant="tertiary" title="Copy summary" disabled={busy} onPress={() => perform(async () => {
              await Clipboard.setStringAsync(`${estimateNumber} · ${customer || 'Walk-in customer'} · ${inr(estimateAmounts.total_amount)}`);
              setMessage('Estimate summary copied.');
            })} />
          </View>
        </>}
        </>}
        <Text style={s.label}>Saved estimates</Text>
        {estimates.state.status === 'loading' ? <ActivityIndicator accessibilityLabel="Loading saved estimates" />
          : estimates.state.status === 'error' ? <><Text style={s.error}>{estimates.state.message}</Text>
            <Button variant="secondary" title="Retry estimates" onPress={estimates.retry} /></>
          : estimates.state.data.results.map(value =>
            <DocumentLedgerRow key={value.id} disabled={busy} party={value.customer_name || 'Walk-in customer'}
              reference={['EST-' + value.id, value.created_at && istDateTime(value.created_at), value.items.length + ' items'].filter(Boolean).join(' · ')}
              amount={value.totals.total_amount} status={estimateStatus(value.status)}
              onPress={() => {
                if (value.id === saved?.id) {setEstimateListOnly(false); return;}
                const parked = held.find(draft => draft.saved?.id === value.id);
                if (parked) {switchCounterCart(parked); return;}
                if (openCart) {
                  changedDuringRead.current = true;
                  setHeld(current => [...current, currentCart]);
                }
                setCartId(nextCartId.current++);
                restore(value);
              }} />)}
        <HistoryPager {...estimates} disabled={busy} />
      </>}
      {tab === 'Bills' && (selectedBill ? (() => {
        const {snapshot} = selectedBill;
        const billItems = snapshot.items ?? [];
        const billTotals = snapshot.totals;
        return <>
          <DocumentHeader kind="INVOICE" number={selectedBill.bill_number}
            status={selectedBill.payment_status === 'PAID' ? 'Paid' : 'Unpaid'} date={istDateTime(selectedBill.issued_at)}
            party={[[ 'Customer', snapshot.customer_name || 'Walk-in customer' ], ['Phone', snapshot.customer_mobile]]}
            meta={[[ 'Issued', istDateTime(selectedBill.issued_at) ], ['Supplier', snapshot.dealer_name],
              ['Supplier GSTIN', snapshot.dealer_gstin], ['Estimate', snapshot.id ? 'EST-' + snapshot.id : undefined]]} />
          {billItems.length > 0 && <DocumentTable
            lines={documentLines(billItems, billItems.map(line => line.line_total ?? '—'), snapshot.gst_rate_percentage)}
            subtotal={billTotals.sub_total ?? billTotals.total_amount} />}
          <DocumentTotals amount={billTotals.total_amount} fields={financialFields(billTotals, snapshot.gst_type)} />
          <View style={itemStyles.actions}>
            <Button variant="tertiary" title={Platform.OS === 'web' ? 'Save customer PDF' : 'Share PDF'} disabled={busy}
              onPress={() => perform(() => shareCustomerPdf(snapshot, selectedBill))} />
            <Button variant="secondary" icon="download" title="Download Invoice PDF" disabled={busy}
              onPress={() => perform(async () => {await openLocalPdf((await billPdf(selectedBill)).uri);})} />
            <Button variant="tertiary" title="Print" disabled={busy} onPress={() => perform(async () => {
              const file = await billPdf(selectedBill);
              await printSavedPdf(file.uri);
            })} />
            <Button variant="tertiary" title="Copy summary" disabled={busy} onPress={() => perform(async () => {
              await Clipboard.setStringAsync(`${selectedBill.bill_number} · ${snapshot.customer_name || 'Walk-in customer'} · ${inr(billTotals.total_amount)}`);
              setMessage('Invoice summary copied.');
            })} />
          </View>
        </>;
      })() : <>
        <Text style={tradeType.section}>Invoices</Text>
        {bills.state.status === 'loading' ? <ActivityIndicator accessibilityLabel="Loading invoices" />
          : bills.state.status === 'error' ? <><Text style={s.error}>{bills.state.message}</Text>
            <Button variant="secondary" title="Retry invoices" onPress={bills.retry} /></>
          : !bills.state.data.results.length ? <Text style={{color: trade.ink}}>No invoices have been generated yet.</Text>
          : bills.state.data.results.map(bill => <DocumentLedgerRow key={bill.id}
            party={bill.snapshot.customer_name || 'Walk-in customer'}
            reference={`${bill.bill_number} · ${istDateTime(bill.issued_at)} · ${bill.snapshot.items?.length ?? '—'} items`}
            amount={bill.snapshot.totals.total_amount} status={bill.payment_status === 'PAID' ? 'Paid' : 'Unpaid'}
            onPress={() => {setSelectedBill(bill); setError(''); setMessage('');}} />)}
        <HistoryPager {...bills} disabled={busy} />
      </>)}
    </JumpScrollView>}
    {active && tab === 'Estimate' && cataloguePicker && <EstimateCataloguePicker api={api} token={token} items={items}
      onAdjust={adjustPickerItem} onClose={closeCataloguePicker} />}
    {active && pending && <Modal visible transparent animationType="slide" onRequestClose={() => setPending(undefined)}
      onShow={() => {requestAnimationFrame(() => quantityInput.current?.focus());}}>
      <KeyboardAvoidingView style={itemStyles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={itemStyles.modalContent}>
          <View accessibilityViewIsModal style={[s.card, itemStyles.modalCard, {paddingBottom: bottom + 12}]}>
            <Text accessibilityRole="header" style={s.label}>{pending.name}</Text>
            <Text style={tradeType.meta}>{inr(pending.price_per_unit)} per unit</Text>
            <TextInput ref={quantityInput} autoFocus placeholder="Enter qty" placeholderTextColor={trade.secondary}
              style={s.input} accessibilityLabel="Quantity" keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity}
              maxLength={10} onSubmitEditing={addItem} />
            <View style={itemStyles.actions}>
              <Button variant="tertiary" title="Cancel" onPress={() => setPending(undefined)} />
              <Button variant="primary" title="Add to Estimate" onPress={addItem}
                disabled={!quantityPattern.test(quantity) || Number(quantity) <= 0 || (!items.some(row => row.product === pending.id) && items.length >= 100)} />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>}
    {(tab === 'Items' || tab === 'General Items') && (occupied || held.length > 0) && <StickyBottomBar aboveTabs contrast>
      {renderDraftSwitcher(true)}
      {tab === 'Items' && !!message && <Text accessibilityLiveRegion="polite" style={[tradeType.meta, {color: trade.onChrome}]}>{message}</Text>}
      <View style={itemStyles.actions}>
        <Text style={[tradeType.price, {color: trade.onChrome, flexShrink: 1}]}>{items.length} in Estimate · Total {inr(totals.total)}</Text>
        {tab === 'Items' && openCart && <Button variant="secondary" compact title="+ New" disabled={busy} onPress={holdCurrentCart} />}
        <Button variant="primary" compact icon="next" title="View Estimate" onPress={() => changeTab('Estimate')} />
      </View>
    </StickyBottomBar>}
    {tab === 'Estimate' && !estimateListOnly && <StickyBottomBar aboveTabs>
      {!!message && <Text style={tradeType.meta} accessibilityLiveRegion="polite">{message}</Text>}
      <View style={itemStyles.footerTotal}>
        <Text style={tradeType.row}>Grand Total</Text><Text style={tradeType.price}>{inr(estimateAmounts.total_amount)}</Text>
      </View>
      <View style={itemStyles.footerActions}>
      {!!items.length && <Button variant="secondary" icon="send" title="Share PDF" disabled={busy}
        onPress={() => perform(async () => {
          await shareCustomerPdf(saved && !dirty ? saved : await save('DRAFT'));
        }, 'Could not share the estimate PDF')} />}
        {saved && !dirty && !editable
          ? <Button variant="secondary" title="Back to List" disabled={busy} onPress={() => setEstimateListOnly(true)} />
          : <Button variant="secondary" title="+ Add Items" disabled={busy} onPress={() => changeTab('Items')} />}
        {!finalized && !!items.length && (saved?.status === 'SHARED' && !dirty && !savingEstimate
          ? <Button variant="primary" title="Convert to Invoice" loading={busy} onPress={convert} />
          : <Button variant="primary" title={savingEstimate ? 'Saving Estimate…' : 'Save Estimate'} loading={savingEstimate} disabled={busy}
            onPress={() => perform(async () => {
              setSavingEstimate(true);
              try {
                const estimate = await save('SHARED');
                let notice = 'Estimate saved. PDF available in Offline Docs.';
                try {await cacheEstimatePdf(estimate);}
                catch {notice = 'Estimate saved. Could not save the offline PDF. Open this estimate and use Download PDF to retry.';}
                if (held.length) finishCounterCart(notice + ' Next held cart opened.');
                else if (changedDuringRead.current) finishCounterCart(notice + ' Ready for the next customer.');
                else setMessage(notice);
              } finally {setSavingEstimate(false);}
            })} />)}
      </View>
    </StickyBottomBar>}
    {tab === 'Bills' && selectedBill && <StickyBottomBar aboveTabs><View style={itemStyles.actions}>
      <Button variant="secondary" title="Back to List" disabled={busy} onPress={() => setSelectedBill(undefined)} />
      <Button variant="primary" title={Platform.OS === 'web' && typeof navigator.share !== 'function' ? 'Copy Summary' : 'Share Summary'}
        disabled={busy} onPress={() => perform(async () => {
          const message = `${selectedBill.bill_number} · ${selectedBill.snapshot.customer_name || 'Walk-in customer'} · ${inr(selectedBill.snapshot.totals.total_amount)}`;
          if (Platform.OS === 'web' && typeof navigator.share !== 'function') {
            if (!await Clipboard.setStringAsync(message)) throw new Error('Clipboard access is unavailable in this browser.');
            setMessage('Invoice summary copied.');
          } else await Share.share({message});
        })} />
    </View></StickyBottomBar>}
  </View>;
}

const itemStyles = StyleSheet.create({
  addItems: {gap: 8},
  addItemsWide: {flexDirection: 'row'},
  addItemAction: {flex: 1},
  draftStrip: {gap: 6, paddingVertical: 4},
  netRateInput: {minHeight: 40, width: '100%', paddingHorizontal: 3, borderWidth: 1, borderColor: trade.border, borderRadius: 6, textAlign: 'right', color: trade.ink, fontFamily: font.displayBold, fontSize: 12, fontVariant: ['tabular-nums']},
  rateValue: {...tradeType.meta, fontVariant: ['tabular-nums']},
  estimateContent: {paddingBottom: 18},
  customerFields: {gap: 12, paddingTop: 6},
  field: {width: '100%', gap: 4},
  customerInput: {fontFamily: font.regular, minHeight: 44, borderWidth: 1, borderColor: trade.border, borderRadius: 8,
    paddingHorizontal: 10, color: trade.ink, backgroundColor: trade.input},
  footerTotal: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingBottom: 5},
  footerActions: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 6},
  shortcut: {alignSelf: 'flex-end'},
  modalBackdrop: {flex: 1, backgroundColor: '#0008'},
  modalContent: {flexGrow: 1, justifyContent: 'flex-end', padding: 12},
  modalCard: {width: '100%', maxWidth: 480, alignSelf: 'center'},
  discountInput: {fontFamily: font.regular, width: '100%', minHeight: 44, borderWidth: 1, borderRadius: 6,
    borderColor: trade.border, textAlign: 'right', paddingHorizontal: 4, fontSize: 12, color: trade.ink},
  cardStepper: {flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: trade.accentTint, borderRadius: 12, paddingHorizontal: 2},
  details: {flex: 1, minWidth: 0, gap: 3},
  quantityCell: {width: '100%', alignItems: 'center'},
  quantity: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center'},
  quantityInput: {fontFamily: font.regular, width: 44, minHeight: 40, textAlign: 'center', paddingHorizontal: 0, fontSize: 11, color: trade.ink},
  actions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 6},
});
