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

function loadModule(path, imports) {
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  });
  const module = {exports: {}};
  new Function('require', 'module', 'exports', outputText)(name => {
    assert.ok(name in imports, `Unexpected import ${name}`);
    return imports[name];
  }, module, module.exports);
  return module.exports;
}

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
