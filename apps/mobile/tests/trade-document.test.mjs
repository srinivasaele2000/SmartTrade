import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as india from '../src/india.ts';
import * as theme from '../src/trade-theme.ts';
import * as estimates from '../src/dealer-estimates.ts';

const jsx = (type, props) => ({type, props});
const native = new Proxy({StyleSheet: {create: styles => styles}, useWindowDimensions: () => ({width: 390})}, {get: (value, name) => value[name] ?? name});
const base = {
  'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'}, 'react-native': native,
  './india': india, './trade-theme': theme, './Button': {Button: props => jsx('Button', props)},
};
function load(file, imports, extension = '.tsx') {
  const source = readFileSync(new URL('../src/' + file + extension, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  }}).outputText;
  const exports = {};
  new Function('require', 'exports', code)(name => imports[name] ?? {}, exports);
  return exports;
}
function flatten(tree) {
  if (Array.isArray(tree)) return tree.flatMap(flatten);
  if (!tree && tree !== 0) return [];
  if (typeof tree !== 'object') return [{type: 'text', props: {value: String(tree)}}];
  if (typeof tree.type === 'function') return flatten(tree.type(tree.props));
  return [tree, ...flatten(tree.props.children)];
}
const text = nodes => nodes.filter(node => node.type === 'text').map(node => node.props.value).join(' ').replace(/\s+/g, ' ');
const documents = load('TradeDocument', base);
const customerPdf = load('customer-estimate-pdf', {
  './dealer-estimates': estimates, './india': india, './TradeDocument': documents,
}, '.ts');
const counters = load('counter-drafts', {'./india': india}, '.ts');
const product = {product: 42, product_name: 'ZIVA 6A Switch', product_code: '68001',
  hsn_sac_code: '8536', unit_price: '100.0000', quantity: '2'};
const catalogueSwitch = {id: 42, name: product.product_name, product_code: product.product_code,
  hsn_sac_code: product.hsn_sac_code, brand_name: 'Anchor', price_per_unit: '100', image_url: null};

function estimateScreen(state, overrides = {}, api = {}) {
  let index = 0;
  const react = {useEffect: () => {}, useRef: current => ({current}), useCallback: callback => callback, useState(initial) {
    const slot = index++;
    if (!(slot in state)) state[slot] = initial;
    return [state[slot], value => {state[slot] = typeof value === 'function' ? value(state[slot]) : value;}];
  }};
  const {default: Screen} = load('DealerEstimateScreen', {
    ...base, react, './counter-drafts': counters,
    './useScrollToTop': {useScrollToTop() {}},
    './JumpScrollView': {JumpScrollView: 'JumpScrollView'},
    './counter-draft-storage': {readCounterDrafts: async () => [], writeCounterDrafts: async () => {}},
    './TradeDocument': documents, './dealer-estimates': estimates, './customer-estimate-pdf': customerPdf,
    './platform-alert': {showAlert: (title, message) => assert.fail(title + ': ' + message)},
    './DealerWorkerContactsScreen': {onboardingStyles: {}},
    './GeneralItems': {default: () => null},
    'react-native-safe-area-context': {useSafeAreaInsets: () => ({bottom: 0})},
    './useDebouncedSearch': {useDebouncedSearch: () => ({text: '', query: ''})},
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}})},
    './CatalogueBrowseCards': {CatalogueGrid: ({items, render}) => items.map(render), ProductGridCard: ({children, name}) => jsx('ProductGridCard', {name, children})},
    './DealerCatalogueBrowser': {default: ({renderItems}) => renderItems([{id: 42, name: 'ZIVA 6A Switch', price_per_unit: '100'}, {id: 43, name: 'Bell push', price_per_unit: '20'}], 'grid')},
    './HistoryPager': {HistoryPager: () => null}, './StickyBottomBar': {StickyBottomBar: ({children}) => children},
    ...overrides,
  });
  return () => {index = 0; return flatten(Screen({api, token: '', accountId: 1}));};
}

test('Catalog Items and Estimate reset their shared scroll position on navigation only', () => {
  let offset = 0, previous;
  const scroll = {current: {scrollTo(options) {
    assert.deepEqual(options, {x: 0, y: 0, animated: false});
    offset = options.y;
  }}};
  const {useScrollToTop} = load('useScrollToTop', {
    'react-native': {Platform: {OS: 'android'}},
    react: {useLayoutEffect(effect, deps) {
      if (!previous || deps.some((value, index) => value !== previous[index])) effect();
      previous = deps;
    }},
  }, '.ts');
  const render = estimateScreen(['Items', false, [product]], {
    './useScrollToTop': {useScrollToTop(route, ref, active) {
      ref.current = scroll.current;
      useScrollToTop(route, scroll, active);
    }},
  });
  render();
  offset = 820;
  const view = render();
  assert.equal(offset, 820);
  view.find(node => node.props.title === 'View Estimate').props.onPress();
  assert.ok(render().some(node => node.props.title === '+ Add Catalogue Item'));
  assert.equal(offset, 0);
  offset = 500;
  const estimate = render();
  assert.equal(offset, 500);
  estimate.find(node => node.props.title === '+ Add Items').props.onPress();
  render();
  assert.equal(offset, 0);
});

test('the route scroll reset also clears the browser viewport and ignores hidden screens', () => {
  const original = globalThis.window;
  const calls = [];
  globalThis.window = {scrollY: 250, scrollX: 0, scrollTo: options => calls.push(options)};
  try {
    const {useScrollToTop} = load('useScrollToTop', {
      'react-native': {Platform: {OS: 'web'}},
      react: {useLayoutEffect: effect => effect()},
    }, '.ts');
    useScrollToTop('Catalog Items', undefined, false);
    assert.deepEqual(calls, []);
    for (const route of ['calculator', 'offline-documents', 'support', 'account', 'detail:42']) useScrollToTop(route);
    assert.deepEqual(calls, Array(5).fill({top: 0, left: 0, behavior: 'auto'}));
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});

test('the catalogue picker adds to the blank estimate, preserves edited net rate, and saves on Done', async () => {
  const posts = [];
  const render = estimateScreen(['Estimate', false, []], {
    './EstimateCataloguePicker': {default: props => jsx('CataloguePicker', props)},
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
  }, {async post(path, body) {
    posts.push({path, body});
    return {...body, id: 1, items: [{...product, ...body.items[0]}], totals: {total_amount: '180.00'}};
  }});
  const button = title => render().find(node => node.type === 'Button' && node.props.title === title);
  const picker = () => render().find(node => node.type === 'CataloguePicker').props;
  const netRate = () => render().find(node => node.props.accessibilityLabel === 'Net Rate (₹) for ZIVA 6A Switch').props;
  assert.ok(button('+ Add General Item'));
  button('+ Add Catalogue Item').props.onPress();
  picker().onAdjust(catalogueSwitch, 1);
  assert.equal(picker().items[0].quantity, '1');
  assert.equal(picker().items[0].unit_price, '100');
  assert.equal(Number(netRate().value), 100);
  netRate().onChangeText('90');
  picker().onAdjust(catalogueSwitch, 1);
  assert.match(text(render()), /Grand Total ₹180\.00/);
  await picker().onClose();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.status, 'DRAFT');
  assert.equal(posts[0].body.items[0].product, 42);
  assert.equal(posts[0].body.items[0].quantity, '2');
  assert.equal(Number(posts[0].body.items[0].net_rate_override), 90);
  assert.ok(button('+ Add Catalogue Item'));
  assert.ok(button('+ Add General Item'));
});

test('Save Estimate finalizes and stores a customer PDF in Offline Docs without opening Share', async () => {
  const actions = [];
  const invoiceLine = {...product, net_rate_override: '90', net_unit_rate: '90.0000'};
  const render = estimateScreen(['Estimate', false, [invoiceLine], 'Ramesh Electricals'], {
    'react-native': new Proxy({Platform: {OS: 'android'}}, {get: (value, key) => value[key] ?? native[key]}),
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
    'expo-print': {async printToFileAsync({html}) {
      actions.push('generate');
      assert.match(html, /EST-42/);
      assert.match(html, /Ramesh Electricals/);
      assert.match(html, /<td>90\.00<\/td>/);
      assert.doesNotMatch(html, /Discount/);
      return {uri: 'file:///cache/estimate.pdf'};
    }},
    './local-files': {async saveOfflineEstimate(pdf) {
      actions.push('cache');
      assert.deepEqual(pdf, {accountId: 1, estimateId: 42, customer: 'Ramesh Electricals', uri: 'file:///cache/estimate.pdf'});
    }},
  }, {async post(_path, body) {
    actions.push('finalize');
    assert.equal(body.status, 'SHARED');
    assert.equal(body.items[0].net_rate_override, '90');
    return {...body, id: 42, items: [invoiceLine], totals: {total_amount: '180.00', taxable_amount: '180.00'}};
  }});
  const view = render();
  assert.ok(!view.some(node => node.props.title === 'Finalize Estimate'));
  await view.find(node => node.props.title === 'Save Estimate').props.onPress();
  assert.deepEqual(actions, ['finalize', 'generate', 'cache']);
  assert.match(text(render()), /PDF available in Offline Docs/);
});

test('web saves from the authenticated PDF endpoint and keeps the estimate when offline storage fails', async () => {
  const estimate = {id: 9, status: 'SHARED', items: [product], customer_name: 'Counter sale', customer_mobile: '',
    discount_percentage: '0', gst_rate_percentage: '0', gst_type: 'CGST_SGST', totals: {total_amount: '200.00'}};
  const render = estimateScreen(['Estimate', false, [product]], {
    'react-native': new Proxy({Platform: {OS: 'web'}}, {get: (value, key) => value[key] ?? native[key]}),
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
    './local-files': {async saveOfflineEstimate(pdf) {
      assert.deepEqual(pdf, {accountId: 1, estimateId: 9, customer: 'Counter sale',
        uri: '/api/v1/dealers/estimates/9/pdf/', headers: {Authorization: 'Bearer current-token'}});
      throw new Error('Storage is full');
    }},
  }, {base: '/api/v1', post: async () => estimate, withSession: (_token, action) => action('current-token')});
  await render().find(node => node.props.title === 'Save Estimate').props.onPress();
  assert.match(text(render()), /Estimate saved\. Could not save the offline PDF/);
  assert.ok(render().some(node => node.props.title === 'Convert to Invoice'));
});

test('the autofocus picker queries the dealer catalogue and renders add and quantity controls', async () => {
  let query = '';
  let pending = false;
  let loadPage;
  let enabled;
  let results = [];
  const {default: Picker} = load('EstimateCataloguePicker', {
    ...base, react: {useRef: () => ({}), useCallback: callback => callback},
    './dealer-estimates': estimates, './catalogue-pages': {catalogueBatchSize: 50},
    './CatalogueBrowseCards': {ProductBillingRow: props => jsx('BillingRow', props)},
    './CatalogueListFooter': {CatalogueListFooter: () => null},
    './useDebouncedSearch': {useDebouncedSearch: () => ({text: query, query, pending, change: value => {query = value;}})},
    './useCataloguePages': {useCataloguePages(loader, active) {
      loadPage = loader;
      enabled = active;
      return {state: {status: 'ready', data: {results}}};
    }},
  });
  const requests = [];
  const api = {get: async (path, signal, token) => {
    requests.push({path, signal, token});
    return {count: 1, results: [catalogueSwitch]};
  }};
  const adjustments = [];
  const render = (items = []) => flatten(Picker({api, token: 'dealer', items, onAdjust: (...args) => adjustments.push(args)}));
  const search = render().find(node => node.props.accessibilityLabel === 'Search catalogue items');
  assert.equal(search.props.autoFocus, true);
  const {signal} = new AbortController();
  await loadPage(1, signal);
  assert.match(requests[0].path, /search=&page=1$/);
  search.props.onChangeText('Anchor 68001');
  pending = true;
  render();
  assert.equal(enabled, false);
  pending = false;
  render();
  ({results} = await loadPage(1, signal));
  assert.deepEqual(requests[1], {path: '/catalogue/items/?scope=dealer_priced&page_size=50&search=Anchor+68001&page=1', signal, token: 'dealer'});
  const nodes = render();
  assert.equal(nodes.find(node => node.type === 'BillingRow').props.price, '₹100.00');
  nodes.find(node => node.props.accessibilityLabel === 'Add ZIVA 6A Switch to estimate').props.onPress();
  assert.deepEqual(adjustments, [[catalogueSwitch, 1]]);
  assert.ok(render([product]).some(node => node.props.accessibilityLabel === 'Increase quantity of ZIVA 6A Switch'));
});

test('estimate builder renders a tax grid and recalculates when draft quantity and item discount change', () => {
  const wide = new Proxy({useWindowDimensions: () => ({width: 700})}, {get: (value, key) => value[key] ?? native[key]});
  const render = estimateScreen(['Estimate', false, [product]], {
    'react-native': wide,
    './TradeDocument': load('TradeDocument', {...base, 'react-native': wide}),
  });
  let view = render();
  assert.match(text(view), /# Item Description & Code Qty Rate \(₹\) Discount Amount \(₹\) Action/);
  assert.match(text(view), /Total Qty \/ Item Subtotal 2 ₹200\.00/);
  view.find(node => node.props.accessibilityLabel === 'GST rate percentage').props.onChangeText('18');
  view = render();
  view.find(node => node.props.accessibilityLabel === 'Increase quantity for ZIVA 6A Switch').props.onPress();
  const updated = text(render());
  assert.match(updated, /Total Qty \/ Item Subtotal 3 ₹300\.00/);
  assert.match(updated, /CGST ₹27\.00 SGST ₹27\.00 Grand Total \(₹\) ₹354\.00/);
  render().find(node => node.props.accessibilityLabel === 'Discount for ZIVA 6A Switch').props.onChangeText('10');
  const discounted = text(render());
  assert.equal(render().find(node => node.props.accessibilityLabel === 'Net Rate (₹) for ZIVA 6A Switch').props.value, '90.00');
  assert.match(discounted, /Item discounts included ₹30\.00/);
  assert.match(discounted, /Grand Total \(₹\) ₹318\.60/);
  assert.equal(documents.amountInWords('1234567.25'), 'Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Twenty Five Paise Only');
});

test('issued tax invoice renders the saved invoice metadata, HSN and tax amounts', () => {
  const {OrderInvoiceDocument} = load('OrderWorkspace', {...base, './TradeDocument': documents});
  const order = {buyer_id: 4, order_number: 'ORDER-1', items: [{id: 5, product_name: 'ZIVA Switch',
    product_code: '68001', quantity: '2', unit_price: '100', line_total: '200'}],
  invoice: {kind: 'TAX_INVOICE', invoice_number: 'INV-2026-8', issued_at: '2026-11-12T10:00:00Z',
    buyer_gstin: '29ABCDE1234F1Z5', supplier_name: 'Fixture Dealer', place_of_supply: 'Karnataka',
    subtotal: '200.00', discount_total: '0.00', taxable_total: '200.00', cgst_total: '18.00',
    sgst_total: '18.00', igst_total: '0.00', grand_total: '236.00',
    items: [{order_item: 5, hsn: '8536', tax_rate: '18', tax_mode: 'CGST_SGST'}]}};
  const result = text(flatten(OrderInvoiceDocument({order})));
  assert.match(result, /TAX INVOICE INV-2026-8.*Issued.*Bill To \/ Party Buyer #4 GSTIN 29ABCDE1234F1Z5/);
  assert.match(result, /Place of supply Karnataka.*Supplier Fixture Dealer/);
  assert.match(result, /Code: 68001 \| HSN: 8536 2 ₹100\.00 18% ₹200\.00/);
  assert.match(result, /CGST ₹18\.00 SGST ₹18\.00 Grand Total \(₹\) ₹236\.00/);
});

test('product grid adapts from two to five columns and preserves the product action', () => {
  const media = [];
  const {catalogueColumns, CatalogueGrid, ProductGridCard, ProductBrowseCard, ProductBillingRow} = load('CatalogueBrowseCards', {
    ...base,
    './CatalogueMedia': {CatalogueImage: props => {media.push(props); return null;}},
  });
  const items = Array.from({length: 9}, (_, id) => ({id}));
  let added;
  const render = item => ProductGridCard({
    name: 'Modular switch', brand: 'Anchor', code: 'SKU-22', hsn: '8536', price: '₹50.00',
    apiBase: '/api/v1', image: item.id ? null : '/media/catalogue/switch',
    children: jsx('Button', {title: '+ Add', onPress: () => {added = item.id;}}),
  });
  const grid = CatalogueGrid({items, render});
  assert.deepEqual([320, 640, 1040, 1440].map(width => catalogueColumns(width)), [2, 3, 4, 5]);
  assert.deepEqual([340, 360, 390, 412, 430].map(width => catalogueColumns(width)), [2, 2, 2, 2, 2]);
  assert.equal(grid.props.children.length, 5);
  assert.deepEqual(grid.props.children.map(row => row.props.children.flat().length), [2, 2, 2, 2, 2]);
  assert.equal(grid.props.children[4].props.children[0].length, 1);
  const nodes = flatten(grid);
  assert.match(text(nodes), /Anchor Modular switch Code SKU-22 HSN 8536 ₹50.00/);
  assert.equal(media[0].reference, '/media/catalogue/switch');
  assert.equal(media[1].reference, null);
  assert.equal(media[1].gridBrand, 'Anchor');
  nodes.find(node => node.props.title === '+ Add').props.onPress();
  assert.equal(added, 0);

  const card = {name: 'Modular switch', brand: 'Anchor', code: 'SKU-22', hsn: '8536', price: '₹50.00',
    apiBase: '/api/v1', children: jsx('Button', {title: '+ Add'})};
  assert.match(text(flatten(ProductBillingRow(card))), /Modular switch Code SKU-22 · HSN 8536 Anchor ₹50.00/);
  const browse = availability => text(flatten(ProductBrowseCard({
    apiBase: '/api/v1', onOpen() {}, availability,
    product: {name: card.name, brand_name: card.brand, code: card.code,
      specifications: {}, catalogue_price: '50', category_name: 'Modular Switchgear & Distribution'},
  })));
  assert.doesNotMatch(browse(undefined), /Modular Switchgear & Distribution/);
  assert.match(browse({inStock: true}), /In stock at a dealer/);
});


test('Add opens a keyboard-aware modal with an empty positive decimal quantity', () => {
  const render = estimateScreen(['Items'], {'react-native': {...native, Platform: {OS: 'android'}, ScrollView: 'ScrollView',
    useWindowDimensions: () => ({width: 390}), Modal: 'Modal', TextInput: 'TextInput', View: 'View', Text: 'Text', KeyboardAvoidingView: 'KeyboardAvoidingView'}});
  render().find(node => node.props.accessibilityLabel === 'Add ZIVA 6A Switch to estimate').props.onPress();
  const nodes = render();
  const input = nodes.find(node => node.props.accessibilityLabel === 'Quantity');
  assert.equal(input.props.value, '');
  assert.equal(input.props.autoFocus, true);
  assert.equal(input.props.keyboardType, 'decimal-pad');
  assert.equal(typeof nodes.find(node => node.type === 'Modal').props.onShow, 'function');
  assert.equal(nodes.find(node => node.type === 'KeyboardAvoidingView').props.behavior, 'height');
  assert.equal(nodes.find(node => node.props.title === 'Add to Estimate').props.disabled, true);
  input.props.onChangeText('2.5');
  assert.equal(render().find(node => node.props.title === 'Add to Estimate').props.disabled, false);
});

test('sticky Share PDF action generates and shares a native customer PDF', async () => {
  const shared = [];
  const statuses = [];
  const fixture = {...product, discount_mode: 'PERCENT', discount_value: '10'};
  const estimate = {id: 12, items: [fixture], totals: {sub_total: '180', taxable_amount: '180', total_amount: '180'},
    customer_name: '', customer_mobile: '', discount_percentage: '0', gst_rate_percentage: '0', gst_type: 'CGST_SGST',
    status: 'DRAFT', created_at: '2026-12-01T00:00:00Z'};
  const render = estimateScreen(['Estimate', false, [fixture]], {
    'react-native': new Proxy({Platform: {OS: 'android'}}, {get: (value, key) => value[key] ?? native[key]}),
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
    './StickyBottomBar': {StickyBottomBar: ({children}) => jsx('Footer', {children})},
    'expo-print': {printToFileAsync: async ({html}) => {
      assert.match(html, /90\.00/);
      assert.doesNotMatch(html, /Discount/);
      return {uri: 'file:///estimate.pdf'};
    }},
    'expo-sharing': {isAvailableAsync: async () => true, shareAsync: async (...args) => {shared.push(args);}},
  }, {post: async (_route, payload) => {
    statuses.push(payload.status);
    return estimate;
  }, get: async (_route, _signal, _token, options) => {
    statuses.push(JSON.parse(options.body).status);
    return estimate;
  }});
  const footer = render().find(node => node.type === 'Footer');
  const share = flatten(footer).find(node => node.props.title === 'Share PDF');
  assert.equal(share.props.disabled, false);
  await share.props.onPress();
  assert.deepEqual(shared, [['file:///estimate.pdf', {mimeType: 'application/pdf', UTI: 'com.adobe.pdf'}]]);
  await flatten(render().find(node => node.type === 'Footer')).find(node => node.props.title === 'Save Estimate').props.onPress();
  assert.deepEqual(statuses, ['DRAFT', 'SHARED']);
});


test('estimate cards have inline metrics and a separate remove action on phone widths', () => {
  for (const width of [360, 390, 412, 430]) {
    const document = load('TradeDocument', {...base, 'react-native': {...native, View: 'View', Text: 'Text',
      useWindowDimensions: () => ({width})}});
    let removed;
    const view = flatten(document.DocumentTable({responsive: true, showDiscount: true,
      lines: [{id: 42, name: product.product_name, code: product.product_code, quantity: '2', rate: '100', amount: '200'}],
      subtotal: '200', editDiscount: () => jsx('DiscountInput', {}), onRemove: line => {removed = line.id;}}));
    assert.ok(view.some(node => node.props.accessibilityLabel === 'Estimate line items'));
    assert.ok(!view.some(node => node.props.horizontal));
    assert.match(text(view), /ZIVA 6A Switch.*Qty.*Rate \(₹\).*Discount.*Amount \(₹\)/);
    assert.ok(view.some(node => node.type === 'DiscountInput'));
    view.find(node => node.props.accessibilityLabel === 'Remove ZIVA 6A Switch').props.onPress();
    assert.equal(removed, 42);
  }
});

test('draft preview tolerates blank and fractional inputs and caps excessive discounts', () => {
  const line = {...product, quantity: '1.25', unit_price: '10.00', discount_mode: 'PERCENT', discount_value: '900'};
  assert.equal(estimates.estimateTotals([line], '0', 'IGST', '18').total, '0.00');
  assert.equal(estimates.validItemDiscount(line), false);
  assert.equal(estimates.estimateTotals([{...line, quantity: '', unit_price: '', discount_value: ''}], '', 'IGST', '').total, '0.00');
  assert.equal(estimates.estimateTotals([{...line, quantity: '0'}], '', 'IGST', '').total, '0.00');
  assert.equal(estimates.estimateTotals([{...line, discount_value: '10.5'}], '0', 'IGST', '0').total, '11.19');
});

test('+ New Estimate saves the current counter draft before clearing it and also starts immediately when empty', async () => {
  const requests = [];
  const render = estimateScreen(['Estimate', false, [product]], {
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
  }, {post: async (_path, body) => {
    requests.push(body);
    return {...body, id: 22, items: [product], totals: {total_amount: '200'}};
  }});
  render().find(node => node.props.accessibilityLabel === 'Customer name').props.onChangeText('Counter customer');
  const start = () => render().find(node => node.props.title === '+ New Estimate').props.onPress();
  await start();
  assert.equal(requests[0].status, 'DRAFT');
  assert.equal(requests[0].customer_name, 'Counter customer');
  assert.equal(requests[0].items[0].product, product.product);
  assert.match(text(render()), /Estimate builder · 0 items/);
  assert.equal(render().find(node => node.props.accessibilityLabel === 'Customer name').props.value, '');
  await start();
  assert.equal(requests.length, 1);
});

test('Net Rate can be cleared and retyped from a four-decimal catalogue price', async () => {
  const line = {...product, unit_price: '31.0000', quantity: '5.000'};
  let payload;
  const render = estimateScreen(['Estimate', false, [line]], {
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
    'expo-print': {printToFileAsync: async () => ({uri: 'file:///estimate.pdf'})},
    './local-files': {saveOfflineEstimate: async () => {}},
  }, {post: async (_path, body) => {
    payload = body;
    return {...body, id: 31, items: [{...line, ...body.items[0], net_unit_rate: '25.5000', line_total: '127.50'}],
      totals: {total_amount: '127.50', taxable_amount: '127.50'}};
  }});
  const input = label => render().find(node => node.props.accessibilityLabel === label + ' for ' + line.product_name).props;
  assert.equal(input('Net Rate (₹)').value, '31.00');
  assert.equal(input('Net Rate (₹)').editable, true);
  input('Net Rate (₹)').onFocus({nativeEvent: {}});
  for (const value of ['31.0', '31.', '3', '', '2', '25', '25.', '25.5', '25.50']) {
    input('Net Rate (₹)').onChangeText(value);
    assert.equal(input('Net Rate (₹)').value, value);
  }
  assert.equal(input('Discount').value, '5.50');
  assert.match(text(render()), /Grand Total ₹127\.50/);
  assert.ok(text(render()).split('₹127.50').length >= 3);
  input('Net Rate (₹)').onBlur();
  await render().find(node => node.props.title === 'Save Estimate').props.onPress();
  assert.equal(payload.status, 'SHARED');
  assert.equal(payload.items[0].quantity, '5.000');
  assert.equal(payload.items[0].net_rate_override, '25.50');
  assert.match(text(render()), /Net Rate \(₹\) ₹25\.50/);
});

test('Net Rate edits sync the discount, total, finalize payload and customer PDF', async () => {
  const line = {...product, unit_price: '38050', quantity: '2'};
  let payload;
  let saved;
  const render = estimateScreen(['Estimate', false, [line]], {
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
  }, {post: async (_path, body) => {
    payload = body;
    const row = {...line, ...body.items[0], net_unit_rate: '39500.0000', line_total: '79000.00'};
    saved = {...body, id: 1, items: [row], totals: {total_amount: '79000.00', sub_total: '79000.00', taxable_amount: '79000.00'}};
    return saved;
  }});
  const input = label => render().find(node => node.props.accessibilityLabel === label + ' for ' + line.product_name);
  input('Net Rate (₹)').props.onChangeText('36,500');
  assert.equal(input('Discount').props.value, '1550.00');
  assert.match(text(render()), /₹73,000\.00/);
  input('Discount').props.onChangeText('500');
  assert.equal(input('Net Rate (₹)').props.value, '37550.00');
  input('Net Rate (₹)').props.onChangeText('39500');
  assert.equal(input('Discount').props.value, '0.00');
  assert.match(text(render()), /₹79,000\.00/);
  await render().find(node => node.props.title === 'Save Estimate').props.onPress();
  assert.equal(payload.status, 'SHARED');
  assert.equal(payload.items[0].net_rate_override, '39500');
  assert.match(text(render()), /Net Rate \(₹\) ₹39,500\.00/);
  assert.match(customerPdf.customerPdfHtml(saved, 'EST-1', 'Estimate'), /<td>39500\.00<\/td>[\s\S]*<td>79000\.00<\/td>/);
});


test('hold and switch from Catalog keeps each counter cart and its edits separate', async () => {
  const render = estimateScreen(['Items'], {
    './useHistoryPage': {useHistoryPage: () => ({state: {status: 'ready', data: {results: []}}, refresh() {}})},
  }, {post: async (_path, body) => ({
    ...body, id: 90, items: [{...product, ...body.items[0]}], totals: {total_amount: '262.50'},
  })});
  const find = (key, value) => render().find(node => node.props[key] === value);
  const button = title => find('title', title);
  const input = label => find('accessibilityLabel', label);
  const add = (name, quantity) => {
    input('Add ' + name + ' to estimate').props.onPress();
    input('Quantity').props.onChangeText(quantity);
    button('Add to Estimate').props.onPress();
  };

  assert.equal(input('Open estimate carts'), undefined);
  assert.equal(button('+ New'), undefined);
  add('ZIVA 6A Switch', '3');
  assert.equal(input('Open estimate carts'), undefined);
  button('View Estimate').props.onPress();
  input('Customer name').props.onChangeText('Ramesh Electricals');
  input('Net Rate (₹) for ZIVA 6A Switch').props.onChangeText('87.50');
  button('+ Add Items').props.onPress();
  button('+ New').props.onPress();
  assert.ok(input('Open estimate carts'));
  assert.ok(button('Ramesh Electricals · 1'));
  assert.equal(button('+ New'), undefined);
  add('Bell push', '2');
  button('Ramesh Electricals · 1').props.onPress();
  assert.ok(render().some(node => typeof node.props.title === 'string' && /Draft \d+ · 1 item · ₹40\.00/.test(node.props.title)));
  assert.ok(input('Add Bell push to estimate'));
  assert.ok(input('Increase quantity of ZIVA 6A Switch'));
  button('View Estimate').props.onPress();
  assert.equal(input('Customer name').props.value, 'Ramesh Electricals');
  assert.equal(input('Quantity for ZIVA 6A Switch').props.value, '3');
  assert.equal(input('Net Rate (₹) for ZIVA 6A Switch').props.value, '87.50');
  assert.equal(input('Discount for ZIVA 6A Switch').props.value, '12.50');
  assert.match(text(render()), /₹262\.50/);
  await button('Save Estimate').props.onPress();
  assert.equal(input('Open estimate carts'), undefined);
  assert.ok(input('Quantity for Bell push'));
  assert.equal(input('Quantity for Bell push').props.value, '2');
});
