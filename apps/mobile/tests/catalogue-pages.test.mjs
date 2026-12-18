import assert from 'node:assert/strict';
import test from 'node:test';
import {CataloguePages, catalogueBatchSize, nearCatalogueEnd} from '../src/catalogue-pages.ts';

function page(first, last, next = null, count = 100) {
  return {count, next, previous: null,
    results: Array.from({length: last - first + 1}, (_, offset) => ({id: first + offset}))};
}

test('dealer catalogue appends a second 50-item page at the scroll threshold, locking concurrent requests', async () => {
  const list = new CataloguePages();
  const calls = [];
  let resolveMore;
  await list.start(async number => {
    calls.push(number);
    return number === 1 ? page(1, catalogueBatchSize, '?page=2')
      : new Promise(resolve => {resolveMore = resolve;});
  }, () => {});
  assert.equal(list.snapshot.state.data.results.length, 50);
  assert.equal(nearCatalogueEnd(549, 400, 1300), false);
  assert.equal(nearCatalogueEnd(550, 400, 1300), true);
  const more = list.more();
  assert.equal(list.snapshot.loadingMore, true);
  list.more();
  assert.deepEqual(calls, [1, 2]);
  resolveMore(page(50, 100));
  await more;
  assert.deepEqual(list.snapshot.state.data.results.map(item => item.id),
    Array.from({length: 100}, (_, index) => index + 1));
  await list.more();
  assert.deepEqual(calls, [1, 2]);
});

test('new search and category requests reset to page one and discard stale append responses', async () => {
  const list = new CataloguePages();
  let completeOld;
  await list.start(async number => number === 1 ? page(1, 50, '?page=2')
    : new Promise(resolve => {completeOld = resolve;}), () => {});
  const old = list.more();
  for (const [filter, id] of [['search=socket', 1001], ['category=7', 2001]]) {
    await list.start(async number => {
      assert.equal(number, 1, filter);
      return page(id, id, null, 1);
    }, () => {});
    assert.deepEqual(list.snapshot.state.data.results, [{id}]);
  }
  completeOld(page(51, 100));
  await old;
  assert.deepEqual(list.snapshot.state.data.results, [{id: 2001}]);
});

test('catalogue pages keep the backend priority sequence through append', async () => {
  const list = new CataloguePages();
  const ranked = [{id: 19}, {id: 4}, {id: 12}];
  const remaining = [{id: 2}, {id: 1}];
  await list.start(async number => ({
    count: 5, next: number === 1 ? '?page=2' : null, previous: null,
    results: number === 1 ? ranked : remaining,
  }), () => {});
  await list.more();
  assert.deepEqual(list.snapshot.state.data.results.map(item => item.id), [19, 4, 12, 2, 1]);
});

test('append failure retains loaded rows and explicit retry requests the same page', async () => {
  const list = new CataloguePages();
  const calls = [];
  await list.start(async number => {
    calls.push(number);
    if (number === 1) return page(1, 50, '?page=2');
    if (calls.length === 2) throw new Error('Offline');
    return page(51, 100);
  }, () => {});
  await list.more();
  assert.equal(list.snapshot.moreFailed, true);
  assert.equal(list.snapshot.state.data.results.length, 50);
  await list.more();
  assert.deepEqual(calls, [1, 2, 2]);
  assert.equal(list.snapshot.state.data.results.length, 100);
});
