import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import {pageFromHash} from '../src/navigation.ts';

test('staff can find the distributors page and submit a firm with a tagged brand', async () => {
  assert.equal(pageFromHash('#distributors'), 'distributors');
  const source = readFileSync(new URL('../src/Distributors.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  }}).outputText;
  const jsx = (type, props) => ({type, props});
  const brand = {id: 7, name: 'Anchor', business_types: ['ELECTRICAL'], item_count: 20};
  const row = {id: 1, firm_name: 'Existing firm', contact_name: 'Priya', mobile_number: '+919876543210',
    city: 'Hyderabad', pin_code: '500081', is_active: true, brands: [brand]};
  const state = [], requests = [];
  let slot;
  const imports = {
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    react: {useState(initial) {
      const id = slot++;
      if (!(id in state)) state[id] = initial;
      return [state[id], value => {state[id] = value;}];
    }},
    './api': {async requestApi(_base, path, _token, input) {requests.push([path, input.method, JSON.parse(input.body)]);}},
    './useAdminPage': {useAdminPage(_base, _token, path) {
      return {number: 1, setNumber() {}, reload() {}, data: {results: path.endsWith('brands/') ? [brand] : [row]}};
    }},
  };
  const exports = {};
  new Function('require', 'exports', compiled)(name => imports[name], exports);
  function render() {
    slot = 0;
    const nodes = [];
    function walk(node) {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node?.props) {
        if (typeof node.type === 'function') walk(node.type(node.props));
        else {nodes.push(node); walk(node.props.children);}
      } else if (typeof node === 'string') nodes.push(node);
    }
    walk(exports.default({baseUrl: '/api/v1', token: 'staff', allowed: true}));
    return nodes;
  }
  const entries = {'Firm Name': 'New firm', 'Contact Name': 'Kiran', 'Mobile Number': '9876543210',
    'PIN Code': '500081', 'City / Town / Village': 'Hyderabad'};
  for (const [label, value] of Object.entries(entries)) {
    const field = render().find(node => node?.type === 'label' && node.props.children[0] === label);
    assert.ok(field, label);
    field.props.children[1].props.onChange({target: {value}});
  }
  render().find(node => node.props?.['aria-label'] === 'Tag Anchor').props.onChange();
  assert.ok(render().includes('Existing firm'));
  assert.ok(render().includes('Priya'));
  await render().find(node => node.type === 'form').props.onSubmit({preventDefault() {}});
  assert.deepEqual(requests, [['/staff/distributors/', 'POST', {
    firm_name: 'New firm', contact_name: 'Kiran', mobile_number: '9876543210', pin_code: '500081',
    city: 'Hyderabad', is_active: true, brands: [7],
  }]]);
});
