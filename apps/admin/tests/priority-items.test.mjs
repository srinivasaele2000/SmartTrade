import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import {inr} from '../src/india.ts';
import * as priorityRank from '../src/priorityRank.ts';

test('priority items render starred results, preview ranks on blur, then save and reload', async () => {
  const jsx = (type, props) => ({type, props});
  let slot;
  const state = [], requests = [];
  let refreshes = 0;
  const items = [
    {id: 10, name: 'First', priority_order: 1},
    {id: 20, name: 'Second', priority_order: 2},
    {id: 30, name: 'Unranked item', priority_order: null},
  ].map(item => ({...item, product_code: 'P-' + item.id, price_per_unit: '15.00', brand_name: 'Anchor',
    category_name: 'Switches', hsn_sac_code: '8536'}));
  const imports = {
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    react: {useState(initial) {
      const index = slot++;
      if (!(index in state)) state[index] = initial;
      return [state[index], value => {state[index] = typeof value === 'function' ? value(state[index]) : value;}];
    }},
    './api': {requestApi: async (_base, path, _token, options) => {
      requests.push([path, options.method, JSON.parse(options.body)]);
      for (const row of requests.at(-1)[2].items) items.find(item => item.id === row.id).priority_order = row.priority_order;
    }},
    './india': {inr},
    './priorityRank': priorityRank,
    './useAdminPage': {useAdminPage(_base, _token, path, query) {
      assert.equal(path, '/catalogue/items/');
      assert.equal(new URLSearchParams(query).get('starred'), 'true');
      assert.equal(new URLSearchParams(query).get('ordering'), 'priority');
      return {data: {results: items}, reload() {refreshes++;}, setNumber() {}};
    }},
  };
  const source = readFileSync(new URL('../src/PriorityItems.tsx', import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }});
  const exports = {};
  new Function('require', 'exports', outputText)(name => imports[name], exports);
  function render() {
    slot = 0;
    const nodes = [];
    function walk(node) {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node?.props) {nodes.push(node); walk(node.props.children);}
    }
    walk(exports.default({baseUrl: '/api/v1', token: 'staff', allowed: true}));
    return nodes;
  }
  const input = name => render().find(node => node.props['aria-label'] === 'Priority for ' + name).props;
  const order = () => render().filter(node => node.type === 'input' && node.props.inputMode === 'numeric')
    .map(node => node.props['aria-label'].replace('Priority for ', ''));
  assert.equal(input('Unranked item').placeholder, 'Unranked');
  input('First').onChange({target: {value: '3'}});
  input('First').onBlur({target: {value: '3'}});
  input('Unranked item').onChange({target: {value: '1'}});
  input('Unranked item').onBlur({target: {value: '1'}});
  assert.deepEqual(order(), ['Unranked item', 'Second', 'First']);
  await render()[0].props.onSubmit({preventDefault() {}});
  assert.deepEqual(requests, [['/catalogue/items/priority/', 'PATCH', {items: [
    {id: 10, priority_order: 3}, {id: 30, priority_order: 1},
  ]}]]);
  assert.equal(refreshes, 1);
  assert.deepEqual(order(), ['Unranked item', 'Second', 'First']);
});
