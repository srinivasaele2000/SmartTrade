import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import {ApiClient, ApiError} from '../src/api.ts';
import * as auth from '../src/auth.ts';
import * as client from '../src/api.ts';

const json = (data, status = 200) => new Response(JSON.stringify(data), {status});
const old = {access: 'old-access', refresh: 'old-refresh', expires_in: 43200};
const rotated = {access: 'new-access', refresh: 'new-refresh'};
const profile = {id: 7, account_type: 'BUSINESS', access_state: 'ACTIVE', mobile_verified: true};
const source = readFileSync(new URL('../src/session.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
}}).outputText;

function fixture(t, transport) {
  const api = new ApiClient('https://example.test/api/v1', transport);
  const data = new Map([['smarttrade.session.v1', JSON.stringify({tokens: old, account: profile})]]);
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)};
  const savedWindow = globalThis.window;
  globalThis.window = {localStorage: storage, sessionStorage: {...storage, getItem: () => null, removeItem() {}}};
  t.after(() => {if (savedWindow === undefined) delete globalThis.window; else globalThis.window = savedWindow;});
  let index;
  const values = [];
  const effects = [];
  const imports = {
    react: {
      createContext: () => ({Provider: 'Provider'}), useCallback: fn => fn,
      useContext() {}, useEffect: fn => effects.push(fn),
      useRef(initial) {const slot = index++; return values[slot] ??= {current: initial};},
      useState(initial) {
        const slot = index++;
        if (!(slot in values)) values[slot] = initial;
        return [values[slot], next => {values[slot] = next;}];
      },
    },
    'react/jsx-runtime': {jsx: (type, props) => ({type, props})},
    'expo-secure-store': {},
    'react-native': {Platform: {OS: 'web'}},
    './api': client, './auth': auth,
  };
  const module = {exports: {}};
  new Function('require','module','exports',compiled)(name => imports[name], module, module.exports);
  const render = () => {
    index = 0;
    effects.length = 0;
    return module.exports.SessionProvider({api, children: null}).props.value;
  };
  render();
  const cleanup = effects[0]();
  t.after(cleanup);
  return {api, render, data};
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('startup restores both tokens and silently renews the saved session before loading the dealer', async t => {
  const {render, data} = fixture(t, async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      assert.deepEqual(JSON.parse(init.body), {refresh: old.refresh});
      return json(rotated);
    }
    return init.headers.Authorization === 'Bearer old-access' ? json({}, 401) : json({account: profile});
  });
  await settle();
  assert.equal(render().restoring, false);
  assert.equal(render().token, old.access);
  assert.deepEqual(render().account, profile);
  assert.deepEqual(JSON.parse([...data.values()][0]).tokens, {...old, ...rotated});
});

test('concurrent 401s refresh once, preserve request bodies, and keep the screen session handle', async t => {
  let refreshes = 0;
  let finish;
  const gate = new Promise(resolve => {finish = resolve;});
  const writes = [];
  const {api, render, data} = fixture(t, async (url, init) => {
    if (url.endsWith('/auth/me')) return json({account: profile});
    if (url.endsWith('/auth/refresh')) {
      refreshes++;
      await gate;
      return json(rotated);
    }
    writes.push([init.headers.Authorization, init.body]);
    return init.headers.Authorization === 'Bearer old-access' ? json({}, 401) : json({saved: true});
  });
  await settle();
  const token = render().token;
  const requests = Promise.all([api.post('/estimate', {quantity: 2}, token), api.post('/draft', {quantity: 2}, token)]);
  await settle();
  assert.equal(refreshes, 1);
  finish();
  assert.deepEqual(await requests, [{saved: true}, {saved: true}]);
  assert.equal(render().token, token);
  assert.deepEqual(JSON.parse([...data.values()][0]).tokens, {...old, ...rotated});
  assert.deepEqual(writes.map(([header]) => header), [
    'Bearer old-access', 'Bearer old-access', 'Bearer new-access', 'Bearer new-access',
  ]);
  assert.ok(writes.every(([, body]) => body === JSON.stringify({quantity: 2})));
});

test('an offline refresh preserves credentials, but a rejected refresh clears them and requests sign-in', async t => {
  let offline = true;
  const {api, render, data} = fixture(t, async url => {
    if (url.endsWith('/auth/me')) return json({account: profile});
    if (url.endsWith('/auth/refresh')) {
      if (offline) throw new Error('offline');
      return json({code: 'INVALID_TOKEN'}, 400);
    }
    return json({}, 401);
  });
  await settle();
  await assert.rejects(api.get('/estimate', undefined, render().token), error => error instanceof ApiError && error.status === 0);
  assert.equal(render().requiresSignIn, false);
  assert.equal(data.size, 1);
  offline = false;
  await assert.rejects(api.get('/estimate', undefined, render().token), {status: 401});
  await settle();
  assert.equal(data.size, 0);
  assert.equal(render().account, null);
  assert.equal(render().requiresSignIn, true);
});

test('explicit sign-out deletes the pair even if server logout cannot be confirmed', async t => {
  const {render, data} = fixture(t, async url => {
    if (url.endsWith('/auth/me')) return json({account: profile});
    throw new Error('offline');
  });
  await settle();
  await render().signOut();
  assert.equal(data.size, 0);
  assert.equal(render().token, null);
  assert.equal(render().requiresSignIn, true);
});
