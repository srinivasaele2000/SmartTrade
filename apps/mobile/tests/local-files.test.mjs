import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseLocalFileRecords, recordsFor, safeFileName, selectedFileName } from '../src/local-file-model.ts';

test('local file metadata stays separate and scoped by category and owner', () => {
  const records = parseLocalFileRecords(JSON.stringify([
    { id: '1', category: 'company_document', ownerKey: 'company-1', displayName: 'gst.pdf', mimeType: 'application/pdf', size: 20, uri: 'file:///private/content/1', createdAt: '2026-01-01T00:00:00Z' },
    { id: '2', category: 'product_image', ownerKey: 'product-1', displayName: 'drill.png', mimeType: 'image/png', size: 30, uri: 'file:///private/content/2', createdAt: '2026-01-02T00:00:00Z' },
  ]));
  assert.equal(recordsFor(records, 'company_document', 'company-1').length, 1);
  assert.equal(recordsFor(records, 'company_document', 'product-1').length, 0);
  assert.equal(Object.hasOwn(records[0], 'contents'), false);
});

test('unsafe filenames are normalized and damaged metadata fails closed', () => {
  assert.equal(safeFileName('../../GST proof (final).pdf'), '_.._GST_proof__final_.pdf');
  assert.throws(() => parseLocalFileRecords('{"not":"a list"}'), /damaged/);
  assert.throws(() => parseLocalFileRecords('[{"id":"1"}]'), /damaged/);
  assert.equal(selectedFileName('content://provider/document/36', 'application/pdf'), 'selected-file.pdf');
  assert.equal(selectedFileName('content://provider/document/report.png', 'image/png'), 'report.png');
});

test('mobile workflows use private durable storage and do not upload local documents', () => {
  const company = fs.readFileSync(new URL('../src/CompanyScreen.tsx', import.meta.url), 'utf8');
  const orders = fs.readFileSync(new URL('../src/OrderWorkspace.tsx', import.meta.url), 'utf8');
  const storage = fs.readFileSync(new URL('../src/local-files.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(company, /uploadDocument|Select and upload document/);
  assert.match(company, /Device-only documents cannot be submitted/);
  assert.match(orders, /downloadApiFile/);
  assert.doesNotMatch(orders, /cacheDirectory/);
  assert.match(storage, /documentDirectory/);
});

test('sessions use secure storage and logout removes persisted credentials', () => {
  const session = fs.readFileSync(new URL('../src/session.tsx', import.meta.url), 'utf8');
  assert.match(session, /expo-secure-store/);
  assert.match(session, /setItemAsync\(SESSION_KEY/);
  assert.match(session, /deleteItemAsync\(SESSION_KEY/);
  assert.doesNotMatch(session, /AsyncStorage|writeAsStringAsync/);
});
import ts from 'typescript';
import * as localModel from '../src/local-file-model.ts';
import * as theme from '../src/trade-theme.ts';
import * as india from '../src/india.ts';

function loadModule(path, imports) {
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  });
  const module = {exports: {}};
  new Function('require', 'module', 'exports', outputText)(name => {
    assert.ok(name in imports, `Unexpected import ${name}`);
    return imports[name];
  }, module, module.exports);
  return module.exports;
}

const documentRecord = (id, category, displayName, extra = {}) => ({
  id, category, ownerKey: 'account-7-doc-' + id, displayName,
  mimeType: 'application/pdf', size: 1024, uri: 'file:///private/' + id,
  createdAt: '2026-01-01T00:00:00Z', exists: true, ...extra,
});

test('offline categories keep explicit types and recognize legacy account PDFs safely', () => {
  const legacy = documentRecord('2', 'invoice', 'Estimate-2-1234.pdf', {ownerKey: 'account-7-invoice-estimate-2'});
  const files = localModel.parseLocalFileRecords(JSON.stringify([
    documentRecord('1', 'catalogue_pdf', 'switches.pdf'),
    legacy,
    documentRecord('3', 'invoice', 'B-3.pdf'),
    documentRecord('4', 'other', 'Notes.pdf'),
    documentRecord('5', undefined, 'Brand_Catalogue_2026.pdf'),
    documentRecord('6', undefined, 'Tax Invoice 22.pdf'),
    documentRecord('7', 'estimate', 'EST-7.pdf'),
    documentRecord('8', undefined, 'Untitled.pdf'),
    documentRecord('9', 'estimate', 'EST-9.pdf', {ownerKey: 'account-77-estimate-9'}),
  ]));
  assert.deepEqual(localModel.offlineDocumentRecords(files, 7).map(localModel.offlineDocumentCategory),
    ['catalog', 'estimate', 'invoice', 'other', 'catalog', 'invoice', 'estimate', 'other']);
  assert.doesNotMatch(localModel.offlineDocumentTitle(legacy), /^Invoice/);
});

test('offline screen starts with counts, drills down, searches across categories, and updates counts after removal', async () => {
  let files = [
    documentRecord('1', 'catalogue_pdf', 'Switches.pdf'),
    documentRecord('2', 'estimate', 'Estimate-2.pdf', {documentDetails: {customer: 'Ramesh Electricals', documentNumber: 'EST-42'}}),
    documentRecord('3', 'invoice', 'Invoice-3.pdf'),
    documentRecord('4', 'other', 'Notes.pdf'),
  ];
  let index = 0, mount, confirm;
  const state = [];
  const jsx = (type, props) => ({type, props});
  const Screen = loadModule('../src/OfflineDocumentsScreen.tsx', {
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    react: {
      useCallback: callback => callback, useEffect: callback => {mount = callback;}, useRef: () => ({current: 0}),
      useState(initial) {
        const slot = index++;
        if (!(slot in state)) state[slot] = initial;
        return [state[slot], next => {state[slot] = typeof next === 'function' ? next(state[slot]) : next;}];
      },
    },
    'react-native': new Proxy({AppState: {addEventListener: () => ({remove() {}})}, StyleSheet: {create: value => value}},
      {get: (target, field) => target[field] ?? field}),
    'react-native-safe-area-context': {useSafeAreaInsets: () => ({bottom: 0})},
    './local-files': {offlineDocuments: async () => files, deleteLocalFile: async file => {files = files.filter(row => row.id !== file.id);}},
    './open-local-pdf': {},
    './icons': new Proxy({}, {get: () => 'Icon'}),
    './Button': {Button: 'Button'},
    './india': india,
    './trade-theme': theme,
    './useScrollToTop': {useScrollToTop() {}},
    './JumpScrollView': {JumpScrollView: 'JumpScrollView'},
    './local-file-model': localModel,
    './platform-alert': {showAlert(_title, _message, buttons) {confirm = buttons.find(button => button.text === 'Remove').onPress;}},
  }).default;
  function render() {
    index = 0;
    function flatten(node) {
      if (Array.isArray(node)) return node.flatMap(flatten);
      return node?.props ? [node, ...flatten(node.props.children)] : [];
    }
    return flatten(Screen({accountId: 7}));
  }
  const find = label => render().find(node => node.props.accessibilityLabel === label || node.props.title === label);
  render();
  mount();
  await new Promise(setImmediate);
  for (const title of ['Catalogues', 'Estimates', 'Invoices', 'Other Docs']) assert.ok(find(title + ', 1 saved'));
  assert.equal(find('Open EST-42'), undefined);
  find('Estimates, 1 saved').props.onPress();
  assert.ok(find('Open EST-42'));
  assert.equal(find('Open Switches.pdf'), undefined);
  find('All Offline Docs').props.onPress();
  assert.ok(find('Catalogues, 1 saved'));
  find('Search offline docs').props.onChangeText(' ramesh  est-42 ');
  assert.ok(find('Open EST-42'));
  assert.equal(find('Estimates, 1 saved'), undefined);
  find('Remove EST-42').props.onPress();
  confirm();
  await new Promise(setImmediate);
  find('All Offline Docs').props.onPress();
  assert.ok(find('Estimates, 0 saved'));
});

test('dealer catalogue persists, opens offline after a restart and can be removed', async () => {
  const bytes = new Map();
  let online = true;
  let downloads = 0;
  const fsMock = {
    documentDirectory: 'file:///docs/',
    makeDirectoryAsync: async () => {},
    getInfoAsync: async uri => ({exists: bytes.has(uri), size: bytes.get(uri)?.length}),
    writeAsStringAsync: async (uri, value) => {bytes.set(uri, value);},
    readAsStringAsync: async uri => bytes.get(uri),
    copyAsync: async ({from, to}) => {bytes.set(to, bytes.get(from));},
    moveAsync: async ({from, to}) => {bytes.set(to, bytes.get(from)); bytes.delete(from);},
    deleteAsync: async uri => {bytes.delete(uri);},
    getFreeDiskStorageAsync: async () => 100 * 1024 * 1024,
    downloadAsync: async (url, uri, {headers}) => {
      assert.ok(online);
      assert.match(url, /catalogue/);
      assert.equal(headers.Authorization, 'Bearer verified-dealer');
      downloads++;
      bytes.set(uri, '%PDF-1.4');
      return {status: 200};
    },
    getContentUriAsync: async uri => {
      assert.equal(bytes.get(uri), '%PDF-1.4');
      return 'content://smarttrade/offline.pdf';
    },
  };
  const dependencies = {
    './api': {ApiError: Error}, 'expo-file-system/legacy': fsMock, 'expo-file-system': {},
    './api-file-url': {}, './local-file-model': localModel,
  };
  const storage = loadModule('../src/local-files.ts', dependencies);
  const generated = {accountId: 9, estimateId: 43, customer: 'Counter sale', uri: 'file:///cache/estimate.pdf'};
  bytes.set(generated.uri, '%PDF-1.4');
  const firstEstimate = await storage.saveOfflineEstimate(generated);
  bytes.set(generated.uri, '%PDF-1.4 changed');
  const newEstimate = await storage.saveOfflineEstimate({...generated, customer: 'Updated customer'});
  const [estimate] = await storage.offlineDocuments(9);
  assert.equal((await storage.offlineDocuments(9)).length, 1);
  assert.equal(estimate.category, 'estimate');
  assert.equal(estimate.title, 'Estimate EST-43');
  assert.deepEqual(estimate.documentDetails, {documentNumber: 'EST-43', customer: 'Updated customer'});
  assert.ok(estimate.createdAt);
  assert.equal(estimate.uri, newEstimate.uri);
  assert.equal(bytes.has(firstEstimate.uri), false);
  await storage.deleteLocalFile(newEstimate);
  const ownerKey = localModel.dealerCatalogueScope(7, 'fixture');
  const saved = await storage.downloadLocalFile('https://example.test/catalogue', {Authorization: 'Bearer verified-dealer'},
    'fixture.pdf', 'catalogue_pdf', ownerKey, 'application/pdf', 'Switches', 'Example Brand');
  assert.ok(saved.uri.startsWith(fsMock.documentDirectory));
  online = false;
  const restored = loadModule('../src/local-files.ts', dependencies);
  const [file] = await restored.offlineDocuments(7);
  assert.equal(file.brand, 'Example Brand');
  assert.equal(file.exists, true);
  assert.deepEqual(await restored.offlineDocuments(8), []);

  const open = loadModule('../src/open-local-pdf.ts', {
    './api': {ApiError: Error}, 'expo-file-system/legacy': fsMock, 'react-native': {Platform: {OS: 'android'}},
    'expo-intent-launcher': {startActivityAsync: async (action, options) => {
      assert.equal(action, 'android.intent.action.VIEW');
      assert.equal(options.data, 'content://smarttrade/offline.pdf');
      assert.equal(options.type, 'application/pdf');
    }},
    'expo-sharing': {},
  });
  await open.openLocalPdf(file.uri);
  await restored.deleteLocalFile(file);
  assert.deepEqual(await restored.offlineDocuments(7), []);
  assert.equal(bytes.has(file.uri), false);
  assert.equal(downloads, 1);
});
