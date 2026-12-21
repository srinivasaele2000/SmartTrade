import * as theme from '../src/trade-theme.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const jsx = (type, props) => ({type, props});
const source = readFileSync(new URL('../src/DealerCatalogueBrowser.tsx', import.meta.url), 'utf8');
const cardsSource = readFileSync(new URL('../src/CatalogueBrowseCards.tsx', import.meta.url), 'utf8');
const compile = source => ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
}}).outputText;

function fixture(platform = 'android', groups = []) {
  const states = [], refs = [], effects = [], requests = [], loaders = [], pages = [];
  let stateIndex, refIndex, historyIndex, resourceIndex;
  let text = '';
  let hardwareBack;
  let supportOpened = false;
  const products = [
    {id: 1, name: 'Anchor switch', brand: '7', category: '2', series: '19'},
    {id: 2, name: 'Other cable', brand: '8', category: '3'},
    {id: 3, name: 'Skipper pipe', brand: '9', category: '4'},
  ];
  const brands = [
    {id: 7, name: 'ANCHOR', categories: [{id: 2, name: 'Switchgear'}]},
    {id: 8, name: 'Other', categories: [{id: 3, name: 'Cables'}]},
    {id: 9, name: 'SKIPPER', categories: [{id: 4, name: 'Pipes'}]},
  ];
  const categories = [{id: 2, name: 'Switchgear', active: true}, {id: 3, name: 'Cables', active: true}, {id: 4, name: 'Pipes', active: true}];
  const page = results => ({results, count: results.length, next: null, previous: null});
  const api = {
    brands: async filters => page(brands.filter(b => (b.id === 9) === (filters.business_type === 'PLUMBING') &&
      (!filters.category || b.categories.some(c => String(c.id) === filters.category)))),
    categories: async (_page, _signal, _scope, businessType) => page(categories.filter(c =>
      (c.id === 4) === (businessType === 'PLUMBING'))),
  };
  const react = {
    useCallback: callback => callback,
    useEffect: callback => effects.push(callback),
    useRef(initial) {const slot = refIndex++; return refs[slot] ??= {current: initial};},
    useState(initial) {
      const slot = stateIndex++;
      if (!(slot in states)) states[slot] = initial;
      return [states[slot], value => {states[slot] = typeof value === 'function' ? value(states[slot]) : value;}];
    },
  };
  const native = new Proxy({
    StyleSheet: {create: value => value}, useWindowDimensions: () => ({width: 390}), Platform: {OS: platform},
    BackHandler: {addEventListener(_event, callback) {hardwareBack = callback; return {remove() {}};}},
  }, {get: (value, name) => value[name] ?? name});
  const imports = {
    react, 'react-native': native, 'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    './icons': new Proxy({}, {get: () => 'Icon'}),
    './trade-theme': theme,
    './useScrollToTop': {useScrollToTop() {}},
    './JumpScrollView': {JumpScrollView: 'JumpScrollView'},
    './Button': {Button: props => jsx('Button', props)},
    './HistoryPager': {HistoryPager: props => jsx('HistoryPager', props)},
    './useResource': {useResource: () => ({state: {status: 'ready', data: resourceIndex++ === 0
      ? [{id: 'ELECTRICAL', brand_count: 2, item_count: 2}, {id: 'PLUMBING', brand_count: 1, item_count: 1}]
      : {count: 2, sub_categories: groups}}})},
    './useDebouncedSearch': {useDebouncedSearch: () => ({
      text, query: text.trim(), change(value) {text = value;}, commit(value) {text = value;}, submit() {}, pending: false,
    })},
    './useVoiceSearch': {useVoiceSearch: onResult => ({available: true, listening: false, toggle: () => onResult('Anchor switch')})},
    './DealerPromotions': {DealerPromotions: props => jsx('DealerPromotions', props)},
    './catalogue-pages': {catalogueBatchSize: 50},
    './CatalogueListFooter': {CatalogueListFooter: () => null},
    './useCataloguePages': {useCataloguePages(loader, enabled) {
      const slot = historyIndex++;
      loaders[slot] = enabled ? loader : async () => page([]);
      return {state: {status: 'ready', data: pages[slot] ?? page([])}, retry() {}};
    }},
    './useHistoryPage': {useHistoryPage(loader) {
      const slot = historyIndex++;
      loaders[slot] = loader;
      return {state: {status: 'ready', data: pages[slot] ?? page([])}, retry() {}};
    }},
    './dealer-estimates': {async estimatePage(_api, path) {
      requests.push(path);
      const filters = new URL(path, 'http://example.test').searchParams;
      return page(products.filter(p =>
        (!filters.get('item') || String(p.id) === filters.get('item')) &&
        (!filters.get('business_type') || (p.id === 3) === (filters.get('business_type') === 'PLUMBING')) &&
        (!filters.get('sub_category') || p.series === filters.get('sub_category')) &&
        (!filters.get('brand') || p.brand === filters.get('brand')) &&
        (!filters.get('category') || p.category === filters.get('category')) &&
        (!filters.get('search') || p.name.toLowerCase().includes(filters.get('search').toLowerCase())),
      ));
    }},
  };
  const cards = {};
  new Function('require', 'exports', compile(cardsSource))(name => imports[name], cards);
  imports['./CatalogueBrowseCards'] = cards;
  const exports = {};
  new Function('require', 'exports', compile(source))(name => imports[name], exports);
  let nodes;
  function render() {
    stateIndex = refIndex = historyIndex = resourceIndex = 0;
    effects.length = 0;
    nodes = [];
    function visit(node) {
      if (Array.isArray(node)) node.forEach(visit);
      else if (node && typeof node === 'object') {
        if (typeof node.type === 'function') visit(node.type(node.props));
        else {nodes.push(node); visit(node.props?.children);}
      }
    }
    visit(exports.default({api, token: 'fixture', onOpenSupport: () => {supportOpened = true;},
      renderItems: (rows, layout) => rows.map(row => jsx('Product', {name: row.name, layout}))}));
  }
  async function refresh() {
    render();
    await Promise.all(loaders.map(async (loader, slot) => {pages[slot] = await loader(1, new AbortController().signal);}));
    render();
  }
  return {
    refresh, requests, effects,
    scrollRegion: () => nodes.find(node => node.type === 'JumpScrollView'),
    async openElectrical() {
      await refresh();
      nodes.find(node => node.props?.accessibilityLabel === 'Browse Electrical').props.onPress();
      await refresh();
    },
    productPager: () => nodes.find(node => node.type === 'HistoryPager' && node.props.state.data?.results.some(item => item.price_per_unit || item.series)),
    get: label => nodes.find(node => node.props?.title === label || node.props?.accessibilityLabel === label),
    promotions: () => nodes.find(node => node.type === 'DealerPromotions'),
    supportOpened: () => supportOpened,
    columnCounts: label => nodes.find(node => node.props?.accessibilityLabel === label).props.children
      .map(row => row.props.children.flat().length),
    products: () => nodes.filter(node => node.type === 'Product').map(node => node.props.name),
    productLayouts: () => nodes.filter(node => node.type === 'Product').map(node => node.props.layout),
    back: () => hardwareBack(),
  };
}

test('dealer landing renders promotions and a brand promotion opens its filtered products', async () => {
  const app = fixture();
  await app.refresh();
  app.promotions().props.onOpen({target_type: 'brand', target_brand_id: 7, target_brand_name: 'ANCHOR'});
  await app.refresh();
  assert.equal(app.promotions(), undefined);
  assert.ok(app.requests.some(path => new URLSearchParams(path.split('?')[1]).get('brand') === '7'));
  assert.deepEqual(app.products(), ['Anchor switch']);
});

test('product and category promotions filter Catalog Items and support opens Admin Support', async () => {
  for (const [banner, filter, product] of [
    [{target_type: 'item', target_item_id: 2, title: 'Offer'}, 'item', 'Other cable'],
    [{target_type: 'category', target_category_id: 4, target_category_name: 'Pipes'}, 'category', 'Skipper pipe'],
  ]) {
    const app = fixture();
    await app.refresh();
    app.promotions().props.onOpen(banner);
    await app.refresh();
    assert.ok(app.requests.some(path => new URLSearchParams(path.split('?')[1]).has(filter)));
    assert.deepEqual(app.products(), [product]);
    assert.equal(app.get('Find dealer branches for this product'), undefined);
    app.get('All Business Types').props.onPress();
    await app.refresh();
    assert.ok(app.promotions());
  }
  const app = fixture();
  await app.refresh();
  app.promotions().props.onOpen({target_type: 'support_chat'});
  assert.ok(app.supportOpened());
});

test('a recognized query updates the catalogue search and filters matching products', async () => {
  const app = fixture();
  await app.refresh();
  app.get('Start voice search').props.onPress();
  await app.refresh();
  assert.equal(app.get('Search catalogue items').props.value, 'Anchor switch');
  assert.ok(app.requests.some(path => new URLSearchParams(path.split('?')[1]).get('search') === 'Anchor switch'));
  assert.deepEqual(app.products(), ['Anchor switch']);
});

test('dealer landing shows only business cards, then scopes brands and categories until Back', async () => {
  const app = fixture();
  await app.refresh();
  assert.ok(app.get('Browse Electrical'));
  assert.ok(app.get('Browse Plumbing'));
  assert.equal(app.get('Shop by brand'), undefined);
  assert.equal(app.get('Shop by category'), undefined);
  assert.equal(app.get('Browse ANCHOR'), undefined);
  await app.openElectrical();
  assert.ok(app.get('Browse ANCHOR'));
  assert.ok(app.get('Browse Switchgear'));
  assert.equal(app.get('Browse SKIPPER'), undefined);
  assert.equal(app.get('Browse Pipes'), undefined);
  assert.deepEqual(app.columnCounts('Shop by brand'), [2]);
  assert.deepEqual(app.columnCounts('Shop by category'), [2]);
  app.get('All Business Types').props.onPress();
  await app.refresh();
  app.get('Browse Plumbing').props.onPress();
  await app.refresh();
  assert.ok(app.get('Browse SKIPPER'));
  assert.ok(app.get('Browse Pipes'));
  assert.equal(app.get('Browse ANCHOR'), undefined);
  assert.equal(app.get('Browse Switchgear'), undefined);
  assert.deepEqual(app.products(), []);
  assert.deepEqual(app.requests, []);
  app.get('All Business Types').props.onPress();
  await app.refresh();
  assert.ok(app.get('Browse Electrical'));
  assert.equal(app.get('Browse SKIPPER'), undefined);
});

test('brand drill-down filters items and hardware back restores the landing cards', async () => {
  const app = fixture();
  await app.openElectrical();
  app.get('Browse ANCHOR').props.onPress();
  await app.refresh();
  assert.deepEqual(app.products(), ['Anchor switch']);
  assert.match(app.requests.at(-1), /brand=7/);
  assert.ok(app.get('Switchgear'));
  assert.equal(app.get('Cables'), undefined);
  app.effects[0]();
  assert.equal(app.back(), true);
  await app.refresh();
  assert.ok(app.get('Browse ANCHOR'));
  assert.deepEqual(app.products(), []);
});

test('category drill-down scopes brands and the back button resets filters', async () => {
  const app = fixture();
  await app.openElectrical();
  app.get('Browse Cables').props.onPress();
  await app.refresh();
  assert.deepEqual(app.products(), ['Other cable']);
  assert.ok(app.get('Other'));
  assert.equal(app.get('ANCHOR'), undefined);
  app.get('Back to Brands & Categories').props.onPress();
  await app.refresh();
  assert.ok(app.get('Browse Switchgear'));
});

test('catalogue search stays outside the scrolling list on landing and in product results', async () => {
  const app = fixture();
  function containsSearch(node) {
    if (Array.isArray(node)) return node.some(containsSearch);
    return node?.props?.accessibilityLabel === 'Search catalogue items' ||
      Boolean(node?.props?.children && containsSearch(node.props.children));
  }
  await app.refresh();
  assert.ok(app.scrollRegion());
  assert.equal(containsSearch(app.scrollRegion()), false);
  app.get('Search catalogue items').props.onChangeText('cable');
  await app.refresh();
  assert.ok(app.get('Search catalogue items'));
  assert.equal(containsSearch(app.scrollRegion()), false);
  assert.deepEqual(app.products(), ['Other cable']);
  const params = new URL(app.requests.at(-1), 'http://example.test').searchParams;
  assert.equal(params.get('search'), 'cable');
  assert.equal(params.get('brand'), '');
  assert.equal(params.get('category'), '');
  assert.equal(params.get('business_type'), null);
});


test('browser Back returns from the product view without leaving the dealer home', async () => {
  const original = globalThis.window;
  let listener;
  const entries = [null];
  const history = {
    get state() {return entries.at(-1);},
    pushState(value) {entries.push(value);},
    back() {entries.pop();},
  };
  globalThis.window = {
    history,
    addEventListener(name, callback) {assert.equal(name, 'popstate'); listener = callback;},
    removeEventListener() {},
  };
  try {
    const app = fixture('web', [{id: '19', name: 'Modular Switches', count: 1}, {id: '20', name: 'Plates & Frames', count: 1}]);
    await app.openElectrical();
    const cleanup = app.effects[0]();
    app.get('Browse ANCHOR').props.onPress();
    await app.refresh();
    app.effects[1]();
    assert.match(history.state.dealerCatalogue, /^smarttrade-catalogue-/);
    assert.deepEqual(app.columnCounts('Sub-Categories'), [2]);
    app.get('Browse Modular Switches').props.onPress();
    await app.refresh();
    app.effects[1]();
    assert.equal(history.state.catalogueDepth, 3);
    history.back();
    listener();
    await app.refresh();
    assert.ok(app.get('Browse Modular Switches'));
    assert.equal(history.state.catalogueDepth, 2);
    history.back();
    listener();
    await app.refresh();
    assert.ok(app.get('Browse ANCHOR'));
    history.back();
    listener();
    cleanup();
    await app.refresh();
    assert.ok(app.get('Browse Electrical'));
    assert.deepEqual(app.products(), []);
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});


test('brand search composes with the category and Browse All Items is an explicit choice', async () => {
  const app = fixture();
  await app.openElectrical();
  app.get('Browse All Items').props.onPress();
  await app.refresh();
  assert.deepEqual(app.products(), ['Anchor switch', 'Other cable']);
  app.get('Back to Brands & Categories').props.onPress();
  await app.refresh();
  app.get('Browse ANCHOR').props.onPress();
  await app.refresh();
  app.get('Switchgear').props.onPress();
  app.get('Search catalogue items').props.onChangeText('switch');
  await app.refresh();
  const params = new URL(app.requests.at(-1), 'http://example.test').searchParams;
  assert.deepEqual(Object.fromEntries(params), {scope: 'dealer_priced', page_size: '50', search: 'switch', brand: '7', category: '2', business_type: 'ELECTRICAL'});
  assert.deepEqual(app.products(), ['Anchor switch']);
  app.get('Back to Brands & Categories').props.onPress();
  await app.refresh();
  assert.ok(app.get('Browse ANCHOR'));
  assert.equal(app.get('Search catalogue items').props.value, '');
});


test('brand opens multiple sub-categories before fetching items and Back steps through each level', async () => {
  const app = fixture('android', [{id: '19', name: 'Modular Switches', count: 1}, {id: '20', name: 'Plates & Frames', count: 1}]);
  await app.openElectrical();
  app.get('Browse ANCHOR').props.onPress();
  await app.refresh();
  assert.ok(app.get('View All ANCHOR Items (2)'));
  assert.deepEqual(app.requests, []);
  app.get('Browse Modular Switches').props.onPress();
  await app.refresh();
  assert.match(app.requests.at(-1), /brand=7.*sub_category=19/);
  assert.deepEqual(app.products(), ['Anchor switch']);
  app.effects[0]();
  assert.equal(app.back(), true);
  await app.refresh();
  assert.ok(app.get('Browse Modular Switches'));
  app.get('Back to Brands & Categories').props.onPress();
  await app.refresh();
  assert.ok(app.get('Browse ANCHOR'));
});

test('a single curated sub-category is displayed with its product count', async () => {
  const app = fixture('android', [{id: '19', name: 'Modular Switches', count: 1}]);
  await app.openElectrical();
  app.get('Browse Switchgear').props.onPress();
  await app.refresh();
  assert.ok(app.get('Browse Modular Switches'));
  assert.deepEqual(app.products(), []);
  app.get('Browse Modular Switches').props.onPress();
  await app.refresh();
  assert.deepEqual(app.products(), ['Anchor switch']);
});

test('switching between grid and billing views keeps results without a product pager', async () => {
  const app = fixture();
  await app.openElectrical();
  app.get('Browse All Items').props.onPress();
  await app.refresh();
  const products = app.products();
  assert.ok(products.length);
  assert.deepEqual(app.productLayouts(), products.map(() => 'grid'));
  app.get('Billing View').props.onPress();
  await app.refresh();
  assert.deepEqual(app.products(), products);
  assert.deepEqual(app.productLayouts(), products.map(() => 'billing'));
  app.get('Grid View').props.onPress();
  await app.refresh();
  assert.equal(app.productPager(), undefined);
  assert.deepEqual(app.productLayouts(), products.map(() => 'grid'));
});
