import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import * as priorityRank from '../src/priorityRank.ts';

const require = createRequire(import.meta.url);
const jsx = require('react/jsx-runtime');
const source = readFileSync(new URL('../src/CatalogueExtractionReview.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
}}).outputText;

class TestApiError extends Error {
  constructor(status, message, fieldErrors) {super(message); Object.assign(this, {status, fieldErrors});}
}

function review(categories = [{id: 7, category__name: 'Switches', brand__company__legal_name: 'Example'}], requestApi, suppliedRows, onCommit, options = {}) {
  const rows = (suppliedRows ?? [
    {id: 1, product_code: 'one', association: '7', status: 'DRAFT'},
    {id: 2, product_code: 'two', association: '7', status: 'DRAFT'},
    {id: 3, product_code: 'missing', association: '', status: 'DRAFT'},
    {id: 4, product_code: 'invalid', association: '99', status: 'DRAFT'},
    {id: 5, product_code: 'reviewed', association: '7', status: 'APPROVED'},
  ]).map(row => ({name: 'Fixture product', price_per_unit: '10.00', image_url: null, ...row, approved: false}));
  const state = [rows, categories, false, '', {}, 0, options.range ?? '1', false, true];
  if (options.summary) state[16] = options.summary;
  if (options.existingCodes) state[17] = options.existingCodes;
  const effects = [];
  let hook = 0;
  let refHook = 0;
  const refs = [];
  const imports = {
    react: {
      useEffect(effect) {effects.push(effect);},
      useRef(value) { return refs[refHook++] ?? (refs[refHook - 1] = {current: value}); },
      useState(value) {
        const index = hook++;
        if (!(index in state)) state[index] = value;
        return [state[index], update => {
          state[index] = typeof update === 'function' ? update(state[index]) : update;
        }];
      },
    },
    'react/jsx-runtime': jsx,
    './api': {requestApi, ApiError: TestApiError},
    './priorityRank': priorityRank,
  };
  const module = {exports: {}};
  new Function('require', 'module', 'exports', 'window', compiled)(
    name => imports[name], module, module.exports, {location: {origin: 'https://admin.example.test'}},
  );
  const get = label => {
    effects.length = 0;
    hook = 0;
    refHook = 0;
    const tree = module.exports.default({baseUrl: '/api/v1', token: 'test', documentKey: 'test', title: 'Example', pageCount: 67, onCommit});
    if (options.dialog) refs[0].current = options.dialog;
    function find(node) {
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      if (node?.props?.['aria-label'] === label || node?.props?.placeholder === label || node?.props?.children === label ||
          (node?.type === 'button' && node.props.children === label) ||
          (label === 'append' && node?.type === 'input' && node.props.type === 'checkbox' && !node.props['aria-label'])) return node.props;
      if (node?.props?.children) return find(node.props.children);
    }
    return find(tree);
  };
  return Object.assign(get, {runLastEffect: () => effects.at(-1)(), reloadReview: () => effects[2](),
    payload: module.exports.extractionPayload});
}

test('page range requires input and parses single pages and inclusive ranges', () => {
  const {payload} = review();
  assert.deepEqual(payload('6-10', true), {start_page: 6, end_page: 10, append: true});
  assert.deepEqual(payload('6', false), {start_page: 6, end_page: 6, append: false});
  assert.throws(() => payload('  ', true), /Enter a page range/);
  for (const range of ['10-5', 'abc', '0', '6-']) assert.throws(() => payload(range, false), /ascending range/);
});

test('page count bounds extraction and the range starts empty', async () => {
  const get = review(undefined, undefined, undefined, undefined, {range: ''});
  assert.equal(get('Page range').required, true);
  assert.equal(get('Page range').placeholder, 'e.g. 1-67');
  assert.match(JSON.stringify(get('Page range limits').children), /Total: 67 pages/);
  assert.equal(get('Extract batch').disabled, true);
  get('Page range').onChange({target: {value: '18-68'}});
  assert.equal(get('Extract batch').disabled, true);
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  get('Page range').onChange({target: {value: '18-67'}});
  assert.equal(get('Extract batch').disabled, false);
});

test('extract batch validates the range then posts sequential three-page chunks', async () => {
  const requests = [];
  const get = review(undefined, async (base, path, token, options) => {
    requests.push({path, method: options.method, body: JSON.parse(options.body)});
    const {start_page, end_page, append} = requests.at(-1).body;
    return {rows: [], categories: [], batch: {start_page, end_page, processed_through: end_page, added: 0, replaced: !append}};
  });
  get('Page range').onChange({target: {value: '10-5'}});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.equal(requests.length, 0);
  get('Page range').onChange({target: {value: '6-10'}});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.deepEqual(requests, [
    {path: '/admin/catalogues/test/extract/', method: 'POST', body: {start_page: 6, end_page: 8, range_end: 10, append: false}},
    {path: '/admin/catalogues/test/extract/', method: 'POST', body: {start_page: 9, end_page: 10, range_end: 10, append: true}},
  ]);
});

test('completed rows render before the next chunk finishes and cancel keeps the remaining range', async () => {
  let finishSecond;
  let startedSecond;
  const secondStarted = new Promise(resolve => {startedSecond = resolve;});
  const requests = [];
  const get = review(undefined, async (_base, _path, _token, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const row = {id: 10, product_code: 'new-sku', status: 'DRAFT', category: '', image_url: null};
    if (requests.length === 2) {
      startedSecond();
      await new Promise(resolve => {finishSecond = resolve;});
    }
    return {rows: [row], categories: [], canonical_categories: [], batch: {
      processed_through: body.end_page, added: 1, replaced: requests.length === 1,
    }};
  });
  get('Page range').onChange({target: {value: '50-67'}});
  const running = get('Extract catalogue batch').onSubmit({preventDefault() {}});
  await secondStarted;
  assert.ok(get('Approve new-sku'));
  get('Stop after these pages').onClick();
  finishSecond();
  await running;
  assert.equal(requests.length, 2);
  assert.equal(get('Page range').value, '56-67');
  assert.equal(get('append').checked, true);
});

test('appending accepts refreshed extraction fields and keeps deliberate row edits', async () => {
  const row = {id: 11, product_code: 'SKU-11', status: 'DRAFT', association: '7',
    name: 'Original name', category: 'Switches', price_per_unit: '10.00'};
  const get = review(undefined, async () => ({
    rows: [{...row, name: 'New extraction', price_per_unit: '30.00'}],
    categories: [{id: 7, category__name: 'Switches'}],
    batch: {processed_through: 1, added: 0, replaced: false},
  }), [row]);
  get('Name for row 11').onChange({target: {value: 'Staff edit'}});
  get('append').onChange({target: {checked: true}});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.equal(get('Name for row 11').value, 'Staff edit');
  assert.equal(get('Price for row 11').value, '30.00');
});

test('a blank first chunk defers replacement and partial chunks retry only unprocessed pages', async () => {
  const requests = [];
  const get = review(undefined, async (_base, _path, _token, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const second = requests.length === 2;
    return {rows: [], categories: [], batch: {
      processed_through: second ? body.start_page : body.end_page, added: second ? 1 : 0, replaced: second,
    }};
  });
  get('Page range').onChange({target: {value: '50-56'}});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.deepEqual(requests.map(({start_page, end_page, append, replace_on_items}) =>
    [start_page, end_page, append, replace_on_items]), [
    [50, 52, false, undefined], [53, 55, true, true], [54, 55, true, undefined], [56, 56, true, undefined],
  ]);
});

test('header selects all eligible drafts and clears all selections on the next toggle', () => {
  const get = review();
  const master = 'Select all eligible rows';
  get(master).onChange();
  assert.equal(get(master).checked, true);
  assert.equal(get('Approve one').checked, true);
  assert.equal(get('Approve two').checked, true);
  for (const label of ['Approve missing', 'Approve invalid']) {
    assert.equal(get(label).checked, true);
    assert.equal(get(label).disabled, false);
  }
  get(master).onChange();
  assert.equal(get(master).checked, false);
  assert.equal(get('Approve one').checked, false);
  assert.equal(get('Approve two').checked, false);
});

test('partial approval sets native indeterminate state and an indeterminate toggle selects all', () => {
  const get = review();
  const master = 'Select all eligible rows';
  get('Approve one').onChange({target: {checked: true}});
  const input = {};
  get(master).ref(input);
  assert.equal(input.indeterminate, true);
  assert.equal(get(master).checked, false);
  get(master).onChange();
  get(master).ref(input);
  assert.equal(input.indeterminate, false);
  assert.equal(get(master).checked, true);
});

test('the review lists plumbing categories and bulk assignment can target selected or all pending drafts', () => {
  const names = ['Bath Fittings', 'Sanitaryware & Bathroom Accessories', 'Valves & Control Fittings',
    'Pipes & Fittings', 'Water Tanks & Storage'];
  const categories = names.map((name, index) => ({id: 21 + index, category__name: name, canonical: true}));
  const rows = Array.from({length: 488}, (_, index) => ({
    id: index + 1, product_code: 'WATER-' + index, association: '', status: 'DRAFT',
  }));
  const get = review(categories, undefined, rows);
  assert.deepEqual(get('Category for row 1').children[1].map(option => option.props.children[0]), names);
  get('Select all eligible rows').onChange();
  get('Bulk category').onChange({target: {value: '21'}});
  get('Apply category').onClick();
  assert.equal(get('Category for row 1').value, '21');
  assert.equal(get('Category for row 488').value, '21');
  assert.equal(get('Publish selected items (488)').disabled, false);
  get('Select all eligible rows').onChange();
  get('Bulk category scope').onChange({target: {value: 'all'}});
  get('Bulk category').onChange({target: {value: '23'}});
  get('Apply category').onClick();
  assert.equal(get('Category for row 488').value, '23');
  assert.equal(get('Publish selected items (0)').disabled, true);
});

test('rows without categories can be selected, but cannot be published until assigned', () => {
  const get = review([]);
  assert.equal(get('Select all eligible rows').disabled, false);
  get('Approve one').onChange({target: {checked: true}});
  assert.equal(get('Approve one').checked, true);
  assert.equal(get('Publish selected items (1)').disabled, true);
  get('Approve one').onChange({target: {checked: false}});
  assert.equal(get('Approve one').checked, false);
});

test('publishing 331 approvals submits once and keeps progress and errors beside the action', async () => {
  const rows = Array.from({length: 331}, (_, index) => ({
    id: index + 1, page: 1, status: 'DRAFT', association: '7', name: 'Switch ' + index,
    product_code: 'SW-' + index, hsn_sac_code: index ? '8536' : '', price_per_unit: '29.50',
  }));
  const requests = [];
  const published = [];
  let finish;
  const get = review(undefined, (_base, path, _token, options) => {
    requests.push({path, options});
    return new Promise((resolve, reject) => {finish = {resolve, reject};});
  }, rows, (...args) => published.push(args));
  get('Select all eligible rows').onChange();
  assert.equal(get('Publish selected items (331)').disabled, false);
  const form = get('Publish catalogue items');
  assert.equal(form.noValidate, true);
  const event = {preventDefault() {}};
  const inFlight = form.onSubmit(event);
  await form.onSubmit(event);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/admin/catalogues/test/drafts/commit/');
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(JSON.parse(requests[0].options.body).rows.length, 331);
  assert.equal(get('Publishing selected items…').disabled, true);
  for (const label of ['Publish status at top', 'Publish status by actions']) {
    assert.match(get(label).children, /Publishing 331/);
  }

  finish.reject(new Error('Page 1, SW-0: Enter a valid HSN.'));
  await inFlight;
  for (const label of ['Publish status at top', 'Publish status by actions']) {
    assert.equal(get(label).role, 'alert');
    assert.match(get(label).children, /SW-0.*valid HSN/);
  }
  assert.equal(get('Publish selected items (331)').disabled, false);
  get('HSN for row 1').onChange({target: {value: '8536'}});
  const retry = get('Publish catalogue items').onSubmit(event);
  assert.equal(JSON.parse(requests[1].options.body).rows[0].hsn_sac_code, '8536');
  finish.resolve({items: Array.from({length: 331}, () => ({})), discarded: 0});
  await retry;
  assert.deepEqual(published, [[331, 0]]);
  assert.match(get('Publish status by actions').children, /331 catalogue items published/);
  assert.equal(get('Publish selected items (331)'), undefined);
});


test('review shows pending and published counts, allows catalogue updates and selects one of each duplicate', () => {
  const rows = ['SAME', 'SAME', 'LIVE'].map((product_code, i) => ({
    id: i + 1, product_code, status: 'DRAFT', association: '7',
  }));
  const get = review(undefined, undefined, rows, undefined, {
    summary: {pending: 3, published_from_document: 2, published_for_brand: 17}, existingCodes: ['LIVE'],
  });
  const cards = get('Catalogue publish summary').children;
  assert.deepEqual(cards.map(card => card.props.children[1].props.children), [3, 2, 17]);
  assert.ok(get('Duplicate code in batch'));
  assert.ok(get('Already in catalogue'));
  assert.equal(get('Approve LIVE').disabled, false);
  get('Select all eligible rows').onChange();
  assert.equal(get('Approve SAME').checked, true);
  assert.equal(get('Publish selected items (2)').disabled, false);
  // The second occurrence can be selected manually, then reduced to one in a click.
  const second = get('Draft 2').children[0].props.children.props;
  assert.equal(second.checked, false);
  second.onChange({target: {checked: true}});
  assert.equal(get('Publish selected items (3)').disabled, true);
  get('Uncheck duplicates (1)').onClick();
  assert.equal(get('Publish selected items (2)').disabled, false);
});

test('individual checkbox toggles an existing code and submits only the checked draft', async () => {
  let payload;
  const get = review(undefined, async (base, path, token, options) => {
    payload = JSON.parse(options.body);
    return {items: [{id: 19}], discarded: 0};
  }, [
    {id: 11, product_code: 'new', status: 'DRAFT', association: '7'},
    {id: 12, product_code: 'live', status: 'DRAFT', association: '7'},
  ], undefined, {existingCodes: ['LIVE']});
  get('Approve new').onChange({target: {checked: true}});
  assert.equal(get('Approve new').checked, true);
  get('Approve new').onChange({target: {checked: false}});
  get('Approve live').onChange({target: {checked: true}});
  await get('Publish catalogue items').onSubmit({preventDefault() {}});
  assert.deepEqual(payload.rows.map(row => [row.id, row.approved]), [[12, true]]);
  assert.equal(get('Approve new').checked, false);
});

test('extraction priority auto-stars a valid row, blocks invalid ranks and submits a clear as null', async () => {
  const calls = [];
  const fixture = () => review(undefined, async (_base, _path, _token, options) => {
    calls.push(JSON.parse(options.body).rows[0]);
    return {items: [{id: 19}], discarded: 0};
  });
  for (const clear of [false, true]) {
    const get = fixture();
    get('Approve one').onChange({target: {checked: true}});
    get('Priority for row 1').onChange({target: {value: '0'}});
    assert.equal(get('Priority for row 1')['aria-invalid'], true);
    assert.equal(get('Publish selected items (1)').disabled, true);
    get('Priority for row 1').onChange({target: {value: '2'}});
    assert.ok(get('★ Starred'));
    if (clear) {
      get('Priority for row 1').onChange({target: {value: ''}});
      assert.equal(get('★ Starred'), undefined);
    }
    assert.equal(get('Publish selected items (1)').disabled, false);
    await get('Publish catalogue items').onSubmit({preventDefault() {}});
  }
  assert.equal(calls[0].priority, 2);
  assert.equal(calls[0].is_starred, true);
  assert.equal(calls[1].priority, null);
  assert.equal(calls[1].is_starred, undefined);
});

test('unselected brochure draft fields and image controls stay usable during a review reload', async () => {
  const draft = {id: 11, name: 'Pedestal fan', product_code: 'PF-450', hsn_sac_code: '', price_per_unit: null,
    status: 'DRAFT', association: '7', image_url: '/api/v1/drafts/11/image/'};
  let finishReview, finishPhoto;
  const get = review(undefined, async (_base, _path, _token, options) => new Promise(resolve => {
    if (options.method === 'GET') finishReview = resolve;
    if (options.method === 'DELETE') finishPhoto = resolve;
  }), [draft]);
  get('Name for row 11');
  get.reloadReview();
  assert.equal(get('Approve PF-450').checked, false);
  for (const field of ['Name', 'Code', 'HSN', 'Price', 'Priority', 'Category']) {
    assert.equal(get(`${field} for row 11`).disabled, false, field);
  }
  assert.equal(get('Change photo for PF-450').disabled, undefined);
  assert.equal(get('Remove photo for PF-450').disabled, undefined);
  assert.equal(get('Price for row 11').value, '');
  get('Price for row 11').onChange({target: {value: '1250'}});
  get('Remove photo for PF-450').onClick();
  assert.equal(get('Remove photo for PF-450').disabled, true);
  assert.equal(get('Price for row 11').disabled, false);
  finishPhoto({image_url: null});
  await new Promise(setImmediate);
  finishReview({rows: [draft], canonical_categories: [{id: 7, name: 'Fans'}]});
  await new Promise(setImmediate);
  assert.equal(get('Price for row 11').value, '1250');
  assert.ok(get('Add photo for PF-450'));
  assert.equal(get('Approve PF-450').checked, false);
});

test('a brochure draft displays specifications and can be priced before publishing', async () => {
  let payload;
  const get = review(undefined, async (_base, _path, _token, options) => {
    payload = JSON.parse(options.body);
    return {items: [{id: 19}], discarded: 0};
  }, [{id: 11, product_code: 'SO-1200', price_per_unit: null, status: 'DRAFT', association: '7',
    specifications: {Sweep: '1200MM', Speed: '380 RPM'}}]);
  assert.equal(get('Price for row 11').value, '');
  assert.equal(get('Price for row 11').disabled, false);
  assert.ok(get('Product specifications'));
  assert.ok(get('380 RPM'));
  get('Approve SO-1200').onChange({target: {checked: true}});
  assert.ok(get('Enter a price to publish'));
  assert.equal(get('Publish selected items (1)').disabled, true);
  get('Approve SO-1200').onChange({target: {checked: false}});
  assert.equal(get('Enter a price to publish'), undefined);
  get('Price for row 11').onChange({target: {value: '1250.50'}});
  get('Approve SO-1200').onChange({target: {checked: true}});
  assert.equal(get('Publish selected items (1)').disabled, false);
  await get('Publish catalogue items').onSubmit({preventDefault() {}});
  assert.equal(payload.rows[0].price_per_unit, '1250.50');
});

test('structured API errors highlight and scroll to the exact draft IDs', async () => {
  const calls = [];
  const dialog = {querySelector(selector) {
    calls.push(selector);
    return {scrollIntoView: () => calls.push('scroll'), focus: () => calls.push('focus')};
  }};
  const rows = [3829, 3911].map(id => ({id, association: '7', status: 'DRAFT', product_code: String(id)}));
  const get = review(undefined, async () => {
    throw new TestApiError(400, 'Invalid batch', {row_errors: {
      3829: {product_code: 'Already in catalogue.'}, 3911: {hsn_sac_code: ['Enter a valid HSN.']},
    }});
  }, rows, undefined, {dialog});
  get('Select all eligible rows').onChange();
  await get('Publish catalogue items').onSubmit({preventDefault() {}});
  assert.match(get('Error for draft 3829').children, /Already in catalogue/);
  assert.match(get('Error for draft 3911').children, /valid HSN/);
  assert.equal(get('Draft 3829').className, 'catalogue-review-row-error');
  get.runLastEffect();
  assert.deepEqual(calls, ['[data-draft-id="3829"]', 'scroll', 'focus']);
});

test('extraction diagnostics show each page and edited hierarchy and packing are sent on publish', async () => {
  const row = {id: 8, product_code: 'SW-8', association: '7', status: 'DRAFT',
    name: 'Switch 2M', sub_category: 'ROMA', pack_size: {standard: '12', box_quantity: '96'}};
  let payload;
  const get = review(undefined, async (_base, path, _token, options) => {
    if (path.endsWith('extract/')) return {rows: [], categories: [], diagnostics: {
      status: 'no_items', pages_scanned: 1, matrix_items: 2,
      pages: [{page: 3, items: 2, thumbnails: 1, matrix_items: 2, ocr: 'tesseract'}],
    }};
    payload = JSON.parse(options.body);
    return {items: [{}], discarded: 0};
  }, [row], () => {});
  get('Sub-category for draft 8').onChange({target: {value: 'Bell Push'}});
  get('Standard pack for draft 8').onChange({target: {value: '6'}});
  get('Box quantity for draft 8').onChange({target: {value: ''}});
  get('Select all eligible rows').onChange();
  await get('Publish catalogue items').onSubmit({preventDefault() {}});
  assert.equal(payload.rows[0].sub_category, 'Bell Push');
  assert.deepEqual(payload.rows[0].pack_size, {standard: '6', box_quantity: ''});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.ok(get('Page-by-page summary'));
  assert.ok(get('Pages checked'));
  assert.ok(get('Products found'));
  assert.equal(get('Matrix items'), undefined);
});


test('canonical options preselect an inferred category and publish its canonical ID', async () => {
  const row = {id: 30, name: 'Pipe', hsn_sac_code: '3917', price_per_unit: '10.00', category: 'Conduits, Piping & Installation Accessories', product_code: 'PIPE',
    status: 'DRAFT', image_url: null};
  let payload;
  const get = review(undefined, async (_base, path, _token, options) => {
    if (path.endsWith('extract/')) return {
      rows: [row], categories: [], canonical_categories: [
        {id: 23, name: 'Lighting'}, {id: 41, name: 'Conduits, Piping & Installation Accessories'},
      ],
    };
    payload = JSON.parse(options.body);
    return {items: [{}], discarded: 0};
  }, [row], () => {});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  const select = get('Category for row 30');
  assert.equal(select.value, '41');
  assert.deepEqual(select.children[1].map(option => option.props.value), [23, 41]);
  get('Approve PIPE').onChange({target: {checked: true}});
  assert.equal(get('Approve PIPE').checked, true);
  await get('Publish catalogue items').onSubmit({preventDefault() {}});
  assert.equal(payload.rows[0].category_id, 41);
});

test('a zero-item extraction displays its page diagnostic in an open panel', async () => {
  const message = 'Page 2: 412 readable characters, 0 price/code pairs matched. Sample text: Switches';
  const get = review(undefined, async () => ({rows: [], categories: [], diagnostics: {
    status: 'no_items', items_extracted: 0,
    pages: [{page: 2, items: 0, thumbnails: 0, matrix_items: 0, ocr: null, reason: 'no_priced_rows', message}],
  }}));
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.ok(get('Page 2 — 0 products found · 0 photos cropped · Read by the backup text reader'));
  assert.ok(get('Page 2: No product prices were found on this page.'));
  assert.ok(get('Pages that need attention'));
  assert.equal(get(message), undefined);
  assert.match(JSON.stringify(get('Extraction diagnostics').children), /"open":true/);
});

test('mixed extraction explains provider fallbacks without exposing codes or token counts', async () => {
  const cases = [
    ['no priced rows', 'Some pages had no product prices'],
    ['timeout', 'AI took too long on some pages'],
    ['http 503', 'AI service was temporarily busy'],
    ['http_429_rate_limit', 'AI rate limit reached — pause 30s between batches'],
    ['invalid_json', 'AI returned an unreadable format'],
    ['invalid response', 'AI returned an unreadable format'],
    ['no_valid_rows:invalid_price', 'No valid priced products found on page'],
  ];
  const get = review(undefined, async () => ({rows: [], categories: [], diagnostics: {
    status: 'complete', pages_scanned: 8, items_extracted: 6,
    pages: [{page: 9, mode: 'ai_vision', items: 6, thumbnails: 2, input_tokens: 1388},
      ...cases.map(([vision_fallback], index) => ({page: index + 10, items: 0, thumbnails: 0, vision_fallback}))],
  }}));
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.ok(get('Extracted with AI Vision'));
  assert.ok(get('Backup text reader used'));
  assert.ok(get('Page 9 — 6 products found · 2 photos cropped · Extracted by AI Vision'));
  for (const [, label] of cases) assert.ok(get(label));
  const markup = JSON.stringify(get('Extraction diagnostics').children);
  assert.doesNotMatch(markup, /1388|invalid_json|no_valid_rows|http_429/);
});

test('category fallback follows all pages when a review has drafts but no options', async () => {
  const row = {id: 31, category: 'Second category', product_code: 'PIPE2', status: 'DRAFT', image_url: null};
  const calls = [];
  const get = review(undefined, async (_base, path) => {
    calls.push(path);
    if (path.endsWith('extract/')) return {rows: [row], categories: []};
    const second = new URL(path, 'https://example.test').searchParams.get('page') === '2';
    return {results: [{id: second ? 2 : 1, name: second ? 'Second category' : 'First category', active: true}],
      next: second ? null : 'next'};
  }, [row]);
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  assert.equal(calls.length, 3);
  assert.equal(get('Category for row 31').value, '2');
});

test('valid fields leave publishing enabled with blank optional metadata, and unresolved brand is explained inline', async () => {
  const row = {id: 42, page: 1, status: 'DRAFT', association: '7', name: 'Pipe',
    category: 'Pipework', product_code: '70000236', hsn_sac_code: '3917',
    price_per_unit: '10.00', sub_category: '', pack_size: {}, image_url: null};
  for (const brandResolved of [true, false]) {
    let payload;
    const get = review(undefined, async (_base, path, _token, options) => {
      if (path.endsWith('extract/')) return {
        rows: [row], categories: [], brand_resolved: brandResolved,
        canonical_categories: [{id: 7, name: 'Pipework'}],
      };
      payload = JSON.parse(options.body);
      return {items: [{}], discarded: 0};
    }, [row], () => {});
    await get('Extract catalogue batch').onSubmit({preventDefault() {}});
    get('Approve 70000236').onChange({target: {checked: true}});
    assert.equal(get('Publish selected items (1)').disabled, !brandResolved);
    if (!brandResolved) {
      const explanation = JSON.stringify(get('Why publishing is blocked').children);
      assert.match(explanation, /70000236/);
      assert.match(explanation, /choose a verified brand or create and verify one/);
    } else {
      get('HSN for row 42').onChange({target: {value: ''}});
      assert.equal(get('Publish selected items (1)').disabled, false);
    }
    await get('Publish catalogue items').onSubmit({preventDefault() {}});
    assert.equal(payload?.rows[0].category_id, brandResolved ? 7 : undefined);
    if (brandResolved) assert.equal(payload.rows[0].hsn_sac_code, '');
  }
});

test('choosing an eligible brand in the drawer unblocks publish and sends the selected brand ID', async () => {
  const row = {id: 42, page: 1, status: 'DRAFT', name: 'Pipe', category: 'Pipework',
    product_code: '70000236', price_per_unit: '10.00'};
  const brands = [
    {id: 11, name: 'Ashirvad Pipes', company_id: 1, company_name: 'Company One'},
    {id: 12, name: 'Ashirvad Pipes', company_id: 2, company_name: 'Company Two'},
  ];
  let payload;
  const get = review(undefined, async (_base, path, _token, options) => {
    if (path.endsWith('extract/')) return {
      rows: [row], categories: [], brand_resolved: false, resolved_brand: null, available_brands: brands,
      canonical_categories: [{id: 7, name: 'Pipework'}],
    };
    payload = JSON.parse(options.body);
    return {items: [{}], discarded: 0, resolved_brand: brands[1], published_for_brand: 1};
  }, [row], () => {});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  get('Approve 70000236').onChange({target: {checked: true}});
  assert.equal(get('Publish selected items (1)').disabled, true);
  assert.match(JSON.stringify(get('Brand for catalogue PDF').children), /Company Two/);
  get('Brand for catalogue PDF').onChange({target: {value: '12'}});
  assert.equal(get('Publish selected items (1)').disabled, false);
  await get('Publish catalogue items').onSubmit({preventDefault() {}});
  assert.equal(payload.brand_id, 12);
  assert.equal(payload.rows[0].category_id, 7);
  assert.match(JSON.stringify(get('Brand for catalogue PDF').children), /Use matched brand.*Company Two/);
});

test('creating a verified brand in the review preserves selection and unlocks publish', async () => {
  const row = {id: 42, page: 1, status: 'DRAFT', name: 'Pipe', category: 'Pipework',
    product_code: '70000236', price_per_unit: '10.00'};
  const brand = {id: 18, name: 'ASHIRVAD', company_id: 9, company_name: 'ASHIRVAD Catalogue'};
  let published;
  const get = review(undefined, async (_base, path, _token, options) => {
    if (path.endsWith('extract/')) return {
      rows: [row], categories: [], brand_resolved: false, brand_name: 'ASHIRVAD',
      canonical_categories: [{id: 7, name: 'Pipework'}],
    };
    if (path === '/catalogue/brands/provision/') {
      assert.equal(JSON.parse(options.body).brand_name, 'ASHIRVAD');
      return {brand};
    }
    published = JSON.parse(options.body);
    return {items: [{}], discarded: 0, resolved_brand: brand};
  }, [row], () => {});
  await get('Extract catalogue batch').onSubmit({preventDefault() {}});
  get('Approve 70000236').onChange({target: {checked: true}});
  assert.equal(get('New Brand Name').value, 'ASHIRVAD');
  assert.equal(get('Publish selected items (1)').disabled, true);
  await get('+ Create & verify brand').onClick();
  assert.equal(get('Publish selected items (1)').disabled, false);
  await get('Publish catalogue items').onSubmit({preventDefault() {}});
  assert.equal(published.brand_id, brand.id);
});
