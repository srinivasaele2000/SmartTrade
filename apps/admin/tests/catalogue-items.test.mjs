import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {pages} from '../src/navigation.ts';
import {inr} from '../src/india.ts';

const require = createRequire(import.meta.url);
const jsx = require('react/jsx-runtime');
const source = readFileSync(new URL('../src/CreateProductItem.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
}}).outputText;

test('catalogue search paginates and saving an edit patches the item and refreshes the list', async () => {
  const state = [];
  const requests = [];
  const pageChanges = [];
  let hook = 0;
  let number = 1;
  let savedName;
  let patches = 0;
  let reloads = 0;
  const imports = {
    react: {
      useState(initial) {
        const index = hook++;
        if (!(index in state)) state[index] = initial;
        return [state[index], value => {state[index] = value;}];
      },
      useRef: () => ({current: null}),
      useEffect() {},
    },
    'react/jsx-runtime': jsx,
    './api': {async requestApi(base, path, token, options) {
      assert.equal(path, '/catalogue/items/64/');
      assert.equal(options.method, 'PATCH');
      assert.deepEqual(Object.fromEntries(options.body), {name: 'Edited switch', price_per_unit: '42'});
      savedName = options.body.get('name');
      patches++;
      return {id: 64, name: savedName};
    }},
    './ProductStarButton': {default: 'ProductStarButton'},
    './india': {inr},
    './useAdminPage': {useAdminPage(base, token, path, filters) {
      const params = new URLSearchParams(filters);
      const search = params.get('search');
      requests.push({path, starred: params.get('starred'), search, ordering: params.get('ordering'), pageSize: params.get('page_size')});
      const result = {name: 'Ziva 1 Way Switch', product_code: '68001', hsn_sac_code: '85361010',
        price_per_unit: '39', brand_category: 7, category_name: 'Modular Switchgear & Distribution'};
      const count = search ? 1 : 64;
      const size = Number(params.get('page_size'));
      const offset = (number - 1) * size;
      return {number, reload: () => {reloads++;}, setNumber: value => {number = value; pageChanges.push(value);}, data: {
        count, previous: number > 1 ? 'previous' : null, next: offset + size < count ? 'next' : null,
        results: Array.from({length: Math.min(size, count - offset)}, (_, index) => ({
          ...result, id: count - offset - index, name: savedName ?? `${result.name} ${count - offset - index}`,
        })),
      }};
    }},
  };
  const module = {exports: {}};
  new Function('require', 'module', 'exports', 'FormData', compiled)(
    name => imports[name], module, module.exports, function (form) {return form.data;},
  );
  function render() {
    hook = 0;
    requests.length = 0;
    const nodes = [];
    function collect(node) {
      if (Array.isArray(node)) node.forEach(collect);
      else if (node?.props) {
        nodes.push(node);
        collect(node.props.children);
      }
    }
    collect(module.exports.default({baseUrl: '/api/v1', token: 'test'}));
    return nodes;
  }
  const findLabel = (nodes, label) => nodes.find(node => node.props['aria-label'] === label);
  let nodes = render();
  for (const query of [' ziva  1 way ', '68001', '85361010', 'Modular Switchgear', 'Anchor']) {
    findLabel(nodes, 'Search catalogue items').props.onChange({target: {value: query}});
    nodes = render();
    assert.deepEqual(requests[0], {path: '/catalogue/items/', starred: null, search: query.trim().replace(/\s+/g, ' '), ordering: 'newest', pageSize: '50'});
  }
  assert.equal(nodes.find(node => node.props.className === 'catalogue-items-count').props.children, 'Showing 1 of 64 items');
  const actions = nodes.find(node => node.props.className === 'catalogue-items-actions');
  assert.deepEqual(actions.props.children.slice(1).map(button => button.props.children), ['Edit', 'Delete']);
  findLabel(nodes, 'Clear catalogue search').props.onClick();
  nodes = render();
  assert.equal(requests[0].search, null);
  assert.equal(findLabel(nodes, 'Search catalogue items').props.value, '');
  assert.deepEqual(pageChanges, [1, 1, 1, 1, 1, 1]);

  assert.equal(actions.props.children[0].props.item.id, 1);
  const starFilter = nodes.find(node => node.props.children?.[0] === 'Starred only ');
  starFilter.props.onClick();
  nodes = render();
  assert.equal(requests[0].starred, 'true');
  nodes.find(node => node.props.children === 'All items').props.onClick();
  nodes = render();
  assert.equal(requests[0].starred, null);
  assert.equal(nodes.find(node => node.props.className === 'catalogue-items-range').props.children, 'Showing 1–50 of 64 items');
  assert.equal(nodes.find(node => node.props.scope === 'row').props.children.props.title, 'Ziva 1 Way Switch 64');
  nodes.find(node => node.type === 'button' && node.props.children === 'Next').props.onClick();
  nodes = render();
  assert.equal(findLabel(nodes, 'Page 2').props['aria-current'], 'page');
  assert.equal(nodes.find(node => node.props.className === 'catalogue-items-range').props.children, 'Showing 51–64 of 64 items');
  assert.equal(nodes.find(node => node.type === 'button' && node.props.children === 'Next').props.disabled, true);
  findLabel(nodes, 'Search catalogue items').props.onChange({target: {value: 'Anchor'}});
  assert.equal(number, 1);
  findLabel(render(), 'Clear catalogue search').props.onClick();
  nodes = render();
  nodes.find(node => node.type === 'button' && node.props.children === 'Edit').props.onClick();
  const data = new FormData();
  data.set('name', 'Edited switch');
  data.set('price_per_unit', '42');
  data.set('hsn_sac_code', '85361010');
  data.set('brand_category', '7');
  await render().find(node => node.type === 'dialog').props.children[1].props.onSubmit({
    preventDefault() {}, currentTarget: {data},
  });
  nodes = render();
  assert.equal(patches, 1);
  assert.equal(reloads, 2);
  assert.ok(nodes.some(node => node.props.children === 'Catalogue item updated.'));
  assert.ok(nodes.some(node => node.props.title === 'Edited switch'));
});

test('catalogue navigation and page header use the Catalogue items label', () => {
  const page = pages.find(entry => entry.id === 'catalogue');
  assert.equal(page.label, 'Catalogue items');
  assert.equal(page.title, 'Catalogue items');
  assert.equal(pages.find(entry => entry.id === 'catalogues').label, 'Catalogue vault');
  assert.equal(pages.find(entry => entry.id === 'banners').label, 'Promotional banners');
});


test('star toggles optimistically and restores the original value when the request fails', async () => {
  const state = [];
  let slot;
  let finish;
  const imports = {
    'react/jsx-runtime': jsx,
    react: {useState(initial) {
      const index = slot++;
      if (!(index in state)) state[index] = initial;
      return [state[index], value => {state[index] = value;}];
    }},
    './api': {requestApi(_base, path, _token, options) {
      assert.equal(path, '/catalogue/items/64/star/');
      assert.equal(options.method, 'PATCH');
      assert.deepEqual(JSON.parse(options.body), {is_starred: true});
      return new Promise((_resolve, reject) => {finish = () => reject(new Error('Offline'));});
    }},
  };
  const code = ts.transpileModule(readFileSync(new URL('../src/ProductStarButton.tsx', import.meta.url), 'utf8'),
    {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText;
  const module = {exports: {}};
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  const render = () => {
    slot = 0;
    return module.exports.default({item: {id: 64, name: 'Switch', is_starred: false}, baseUrl: '/api/v1', token: 'test'}).props.children;
  };
  const [button] = render();
  assert.equal(button.props['aria-label'], 'Star Switch');
  const request = button.props.onClick();
  assert.equal(render()[0].props['aria-pressed'], true);
  finish();
  await request;
  const [rolledBack, error] = render();
  assert.equal(rolledBack.props['aria-pressed'], false);
  assert.equal(error.props.role, 'alert');
});
