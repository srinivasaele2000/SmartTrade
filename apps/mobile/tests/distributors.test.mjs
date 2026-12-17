import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as theme from '../src/trade-theme.ts';
import * as india from '../src/india.ts';
import {ApiClient} from '../src/api.ts';

const contact = {id: 7, firm_name: 'Ramesh Distribution', contact_name: 'Ramesh',
  mobile_number: '+919876543210', city: 'Hyderabad', pin_code: '500081'};
const jsx = (type, props) => ({type, props});
const button = {Button: props => jsx('Button', props)};
const native = new Proxy({StyleSheet: {create: value => value}}, {get: (value, key) => value[key] ?? key});

function load(file, imports) {
  const source = readFileSync(new URL('../src/' + file + '.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  }}).outputText;
  const exports = {};
  new Function('require', 'exports', code)(name => ({
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'}, 'react-native': native,
    './Button': button, './trade-theme': theme, './india': india, './icons': {Search: 'Search', Store: 'Store'}, ...imports,
  })[name], exports);
  return exports;
}

function flatten(node) {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node === 'function' || node == null || node === false) return [];
  if (!node.props) return [node];
  return typeof node.type === 'function' ? flatten(node.type(node.props)) : [node, ...flatten(node.props.children)];
}

test('catalogue item supplier link opens contacts with Call and Copy', async () => {
  let slot = 0;
  const state = [], calls = [], copies = [];
  const contacts = load('DistributorContact', {
    react: {useState(initial) {
      const id = slot++;
      if (!(id in state)) state[id] = initial;
      return [state[id], next => {state[id] = next;}];
    }},
    'react-native': new Proxy({Linking: {async openURL(url) {calls.push(url);}}}, {get: (value, key) => value[key] ?? native[key]}),
    'expo-clipboard': {async setStringAsync(value) {copies.push(value); return true;}},
  });
  const {ProductGridCard} = load('CatalogueBrowseCards', {
    './DistributorContact': contacts, './CatalogueMedia': {CatalogueImage: () => null},
  });
  function render() {
    slot = 0;
    return flatten(ProductGridCard({name: 'Switch', brand: 'Anchor', code: '01', price: '₹10', distributors: [contact]}));
  }
  render().find(node => node.props?.accessibilityLabel === 'Supplied by: Ramesh Distribution · Hyderabad').props.onPress();
  assert.ok(render().includes('Distributor contacts'));
  assert.ok(render().includes(contact.mobile_number));
  await render().find(node => node.props?.title === 'Call').props.onPress();
  await render().find(node => node.props?.title === 'Copy').props.onPress();
  assert.deepEqual(calls, ['tel:+919876543210']);
  assert.deepEqual(copies, ['+919876543210']);
});

test('dealer directory loads searchable contacts and renders all tagged brands', async () => {
  const client = new ApiClient('https://example.test/api/v1');
  client.get = async (path, _signal, token) => {
    assert.match(path, /\/distributors\/\?.*search=Hyderabad\+500081/);
    assert.equal(token, 'dealer');
    return {count: 1, next: null, previous: null, results: [{...contact, brands: [{id: 1, name: 'Anchor'}, {id: 2, name: 'Skipper'}]}]};
  };
  let loader, data;
  const {DistributorCard} = load('DistributorContact', {react: {useState: initial => [initial, () => {}]}});
  const {default: Screen} = load('DealerDistributorsScreen', {
    react: {useCallback: callback => callback},
    'react-native-safe-area-context': {useSafeAreaInsets: () => ({bottom: 0})},
    './useDebouncedSearch': {useDebouncedSearch: () => ({text: 'Hyderabad 500081', query: 'Hyderabad 500081'})},
    './useCataloguePages': {useCataloguePages(load) {
      loader = load;
      return {state: data ? {status: 'ready', data} : {status: 'loading'}};
    }},
    './DistributorContact': {DistributorCard}, './CatalogueListFooter': {CatalogueListFooter: () => null},
    './JumpScrollView': {JumpScrollView: 'JumpScrollView'},
  });
  const render = () => flatten(Screen({api: client, token: 'dealer'}));
  assert.ok(render().some(node => node.props?.accessibilityLabel === 'Loading distributors'));
  data = await loader(1, new AbortController().signal);
  const nodes = render();
  for (const value of ['Ramesh Distribution', 'Ramesh', '+919876543210', 'Anchor', 'Skipper']) assert.ok(nodes.includes(value), value);
});
