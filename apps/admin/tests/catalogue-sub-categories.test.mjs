import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import {pageFromHash} from '../src/navigation.ts';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/CatalogueSubCategories.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
}}).outputText;

test('staff can create a brand sub-category and move selected items to it', async () => {
  assert.equal(pageFromHash('#sub-categories'), 'sub-categories');
  const brand = {id: 3, name: 'Fixture', unassigned: 2, organized: 0};
  const rows = [11, 12].map(id => ({id, name: 'Switch', code: 'SW-' + id, curated_sub_category_id: null}));
  const requests = [];
  const group = {id: 7, name: 'Modular Switches', display_order: 2, item_count: 0};
  const state = new Map();
  let hooks;
  let index;
  let reloaded = 0;
  const effects = [];
  const imports = {
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: {
      useState(initial) {
        const slot = index++;
        const current = hooks;
        if (!(slot in current)) current[slot] = initial;
        return [current[slot], value => {current[slot] = typeof value === 'function' ? value(current[slot]) : value;}];
      },
      useEffect(effect) {effects.push(effect);},
    },
    './api': {async requestApi(_base, path, _token, options) {
      if (!options.method) {
        if (path.endsWith('sub-categories/')) return requests.length ? [group] : [];
        return [brand];
      }
      requests.push([path, options.method, JSON.parse(options.body)]);
    }},
    './useAdminPage': {useAdminPage() {
      return {number: 1, setNumber() {}, reload() {reloaded++;}, data: {results: rows, count: rows.length}};
    }},
  };
  const module = {exports: {}};
  new Function('require', 'module', 'exports', compiled)(name => imports[name], module, module.exports);
  function render() {
    effects.length = 0;
    const entries = [];
    function walk(node) {
      if (Array.isArray(node)) node.forEach(walk);
      else if (typeof node?.type === 'function') {
        hooks = state.get(node.type) ?? [];
        state.set(node.type, hooks);
        index = 0;
        walk(node.type(node.props));
      } else if (node?.props) {
        entries.push(node);
        walk(node.props.children);
      }
    }
    walk({type: module.exports.default, props: {baseUrl: '/api/v1', token: 'test', allowed: true}});
    return entries;
  }
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const get = (nodes, type, label) => nodes.find(node => node.type === type &&
    (node.props['aria-label'] === label || node.props.children === label)).props;

  render();
  effects[0]();
  await settle();
  render().find(node => node.type === 'select').props.onChange({target: {value: '3'}});
  let nodes = render();
  const [name, order] = nodes.filter(node => node.type === 'input');
  name.props.onChange({target: {value: ' Modular Switches '}});
  order.props.onChange({target: {value: '2'}});
  get(render(), 'form', 'Create sub-category').onSubmit({preventDefault() {}});
  await settle();
  assert.deepEqual(requests[0], ['/staff/catalogue/curation/brands/3/sub-categories/', 'POST',
    {name: 'Modular Switches', display_order: 2}]);

  render();
  effects[1]();
  await settle();
  nodes = render();
  const destination = nodes.filter(node => node.type === 'select').at(-1);
  destination.props.onChange({target: {value: '7'}});
  nodes.find(node => node.type === 'input' && node.props.type === 'checkbox').props.onChange({target: {checked: true}});
  get(render(), 'button', 'Move to sub-category').onClick();
  await settle();
  assert.deepEqual(requests[1], ['/staff/catalogue/curation/brands/3/items/', 'POST',
    {product_ids: [11, 12], sub_category_id: 7}]);
  assert.equal(reloaded, 2);
});
