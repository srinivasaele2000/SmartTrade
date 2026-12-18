import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { pages, pageFromHash } from '../src/navigation.ts';
import { ApiError, apiResponse, clearSession, ensureList, onSessionExpired, requestApi, restoreSession, saveSession } from '../src/api.ts';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

test('sidebar and direct onboarding paths resolve to distinct page identities', () => {
  assert.deepEqual(pages.map(item => item.id), ['overview', 'verification', 'review-requests', 'catalogue', 'priority-items', 'sub-categories', 'categories', 'catalogues', 'dealers', 'dealer-directory', 'distributors', 'messages', 'banners', 'enquiries', 'orders', 'audit']);
  for (const page of pages) assert.equal(pageFromHash(`#${page.id}`), page.id);
  assert.equal(pageFromHash(''), 'overview');
  assert.equal(pageFromHash('#missing'), 'overview');
  assert.equal(pageFromHash('', '/catalogues'), 'catalogues');
  assert.equal(pageFromHash('', '/dealers'), 'dealer-directory');
  assert.equal(pageFromHash('#dealers', '/dealers'), 'dealers');
});
test('JSON requests retain exact base/path, method and bearer header', async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/v1/staff/catalogue/products/7/moderation');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer isolated-test-token');
    assert.deepEqual(JSON.parse(init.body), { action: 'HIDE', reason: 'Review' });
    return json({ moderation_state: 'HIDDEN' });
  };
  const result = await requestApi('/api/v1', '/staff/catalogue/products/7/moderation', 'isolated-test-token', { method: 'POST', body: JSON.stringify({ action: 'HIDE', reason: 'Review' }) });
  assert.equal(result.moderation_state, 'HIDDEN');
});
test('catalogue multipart upload lets the browser supply the content boundary', async () => {
  const form = new FormData();
  form.append('file', new Blob(['pdf'], {type: 'application/pdf'}), 'fixture.pdf');
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/v1/staff/catalogue/products/7/catalogue-pdf');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer fixture');
    assert.equal(init.headers['Content-Type'], undefined);
    assert.equal(init.body.get('file').name, 'fixture.pdf');
    return json({filename: 'fixture.pdf'}, 201);
  };
  assert.deepEqual(await requestApi('/api/v1', '/staff/catalogue/products/7/catalogue-pdf', 'fixture', {
    method: 'POST', body: form,
  }), {filename: 'fixture.pdf'});
});
test('field validation explains invalid Indian mobile input instead of hiding field errors', async () => {
  globalThis.fetch = async () => json({ message: 'Request validation failed.', field_errors: { mobile_e164: ['Use a valid Indian mobile number in +91XXXXXXXXXX format.'] } }, 400);
  await assert.rejects(requestApi('/api/v1', '/auth/otp/request'), error => error.status === 400 && /Mobile number.*Indian/.test(error.message));
});
test('missing real provider remains an explicit 503 failure', async () => {
  globalThis.fetch = async () => json({ code: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Phone verification is not configured for this environment.' }, 503);
  await assert.rejects(requestApi('/api/v1', '/auth/otp/request'), /service could not complete your request|Sign-in codes are unavailable/);
});
test('401 on any authenticated endpoint invalidates only the corresponding session', async () => {
  const expired = [];
  const unsubscribe = onSessionExpired(token => expired.push(token));
  try {
    globalThis.fetch = async () => json({ detail: 'Given token not valid for any token type',
      messages: [{message: 'Token is expired'}] }, 401);
    for (const path of ['/staff/companies/verification-queue', '/staff/companies/review-requests', '/staff/catalogue/products', '/staff/dealers/businesses']) {
      await assert.rejects(requestApi('/api/v1', path, 'isolated-test-token'),
        {name: 'Error', status: 401, message: 'Your session expired. Sign in again to continue.'});
    }
    assert.deepEqual(expired, Array(4).fill('isolated-test-token'));
    await assert.rejects(requestApi('/api/v1', '/auth/login'), ApiError);
    assert.equal(expired.length, 4);
  } finally { unsubscribe(); }
});
test('permission denied is a 403 failure and does not log out another valid workflow', async () => {
  let expired = false;
  const unsubscribe = onSessionExpired(() => { expired = true; });
  try {
    globalThis.fetch = async () => json({ detail: 'Missing required permission.' }, 403);
    await assert.rejects(requestApi('/api/v1', '/staff/dealers/businesses', 'isolated-test-token'), error => error.status === 403);
    assert.equal(expired, false);
  } finally { unsubscribe(); }
});
test('failed or HTML responses cannot be reported as successful actions', async () => {
  globalThis.fetch = async () => new Response('<html>Proxy error</html>', { status: 502 });
  await assert.rejects(requestApi('/api/v1', '/staff/dealers/locations/1/moderation'), error => error.status === 502);
  globalThis.fetch = async () => new Response('<html>Wrong server</html>');
  await assert.rejects(requestApi('/api/v1', '/staff/catalogue/categories'), /could not be confirmed/);
});
test('empty, invalid and paginated lists remain distinguishable', () => {
  assert.doesNotThrow(() => ensureList({ results: [] }));
  assert.doesNotThrow(() => ensureList({ results: [], count: 0 }, true));
  assert.throws(() => ensureList({}, true));
  assert.throws(() => ensureList({ results: [], count: '0' }, true));
});
test('network failure is an error rather than empty data', async () => {
  globalThis.fetch = async () => { throw new Error('offline'); };
  await assert.rejects(requestApi('/api/v1', '/health'), /Cannot reach/);
});
test('authorized downloads return the actual file response and logout handles 204', async () => {
  globalThis.fetch = async () => new Response('document', { headers: { 'Content-Type': 'application/pdf' } });
  const response = await apiResponse('/api/v1', '/staff/companies/1/documents/2', 'isolated-test-token');
  assert.equal(await response.text(), 'document');
  globalThis.fetch = async () => new Response(null, { status: 204 });
  assert.equal(await requestApi('/api/v1', '/auth/logout', 'isolated-test-token', { method: 'POST' }), undefined);
});

function sessionFixture(t) {
  const base = '/api/v1';
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  }});
  t.after(() => {
    clearSession(base);
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  });
  const expired = [];
  t.after(onSessionExpired(token => expired.push(token)));
  saveSession(base, {access: 'old-access', refresh: 'old-refresh'});
  return {base, expired, store};
}

test('concurrent expired requests refresh once and retry with the same body and new access token', async t => {
  const {base, expired, store} = sessionFixture(t);
  let refreshCalls = 0;
  let release;
  const refreshGate = new Promise(resolve => {release = resolve;});
  const sent = [];
  const form = new FormData();
  form.set('title', 'Unchanged draft');
  assert.equal(restoreSession(base), 'old-access');
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      refreshCalls++;
      assert.equal(init.headers.Authorization, undefined);
      assert.deepEqual(JSON.parse(init.body), {refresh: 'old-refresh'});
      await refreshGate;
      return json({access: 'new-access', refresh: 'new-refresh'});
    }
    sent.push([init.headers.Authorization, init.body]);
    return init.headers.Authorization === 'Bearer old-access' ? json({}, 401) : json({saved: true});
  };
  const requests = ['/first', '/second'].map(path => requestApi(base, path, 'old-access', {method: 'POST', body: form}));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(refreshCalls, 1);
  release();
  assert.deepEqual(await Promise.all(requests), [{saved: true}, {saved: true}]);
  await requestApi(base, '/later', 'old-access');
  assert.deepEqual(sent.map(([header]) => header), [
    'Bearer old-access', 'Bearer old-access', 'Bearer new-access', 'Bearer new-access', 'Bearer new-access',
  ]);
  assert.ok(sent.slice(0, 4).every(([, body]) => body === form));
  assert.deepEqual(JSON.parse([...store.values()][0]), {access: 'new-access', refresh: 'new-refresh'});
  assert.deepEqual(expired, []);
});

test('temporary refresh errors and a rejected retry keep the session, while rejected refresh clears it', async t => {
  const {base, expired, store} = sessionFixture(t);
  let refreshStatus = 503;
  let access = 'old-access';
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      assert.deepEqual(JSON.parse(init.body), {refresh: access === 'old-access' ? 'old-refresh' : 'rotated'});
      return json({access: 'fresh-access', refresh: 'rotated'}, refreshStatus);
    }
    return json({}, 401);
  };
  await assert.rejects(requestApi(base, '/protected', 'old-access'), {status: 503});
  assert.deepEqual(expired, []);
  assert.equal(store.size, 1);
  refreshStatus = 200;
  await assert.rejects(requestApi(base, '/protected', 'old-access'), {status: 401});
  assert.deepEqual(expired, []);
  assert.equal(store.size, 1);
  access = 'fresh-access';
  refreshStatus = 401;
  await assert.rejects(requestApi(base, '/protected', 'old-access'), {status: 401});
  assert.deepEqual(expired, ['old-access']);
  assert.equal(store.size, 0);
  assert.equal(restoreSession(base), null);
});

test('an in-flight refresh cannot restore credentials after explicit sign-out', async t => {
  const {base, store} = sessionFixture(t);
  let finish;
  let started;
  const refreshStarted = new Promise(resolve => {started = resolve;});
  globalThis.fetch = async url => {
    if (!url.endsWith('/auth/refresh')) return json({}, 401);
    started();
    return new Promise(resolve => {finish = resolve;});
  };
  const request = requestApi(base, '/protected', 'old-access');
  await refreshStarted;
  clearSession(base);
  finish(json({access: 'late-access', refresh: 'late-refresh'}));
  await assert.rejects(request, /session has ended/);
  assert.equal(store.size, 0);
});


test('a reload restores the saved pair and refreshes before retrying the staff profile request', async t => {
  const {base, store, expired} = sessionFixture(t);
  clearSession(base);
  store.set('smarttrade.admin.session:' + base, JSON.stringify({access: 'stored-access', refresh: 'stored-refresh'}));
  const handle = restoreSession(base);
  assert.equal(handle, 'stored-access');
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      assert.deepEqual(JSON.parse(init.body), {refresh: 'stored-refresh'});
      return json({access: 'restored-access', refresh: 'rotated-refresh'});
    }
    return init.headers.Authorization === 'Bearer stored-access' ? json({}, 401) : json({account: {id: 7}});
  };
  assert.deepEqual(await requestApi(base, '/auth/me', handle), {account: {id: 7}});
  assert.deepEqual(expired, []);
  assert.deepEqual(JSON.parse([...store.values()][0]), {access: 'restored-access', refresh: 'rotated-refresh'});
});
