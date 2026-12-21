import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveBannerImageUrl} from '../src/api-file-url.ts';

test('protected banner image references resolve under the HTTPS API', () => {
  const origin = 'https://admin.smarttradepro.tech';
  const base = origin + '/api/v1';
  const path = '/banners/dealer/12/image/?v=34';
  for (const reference of [path, '/api/v1' + path, base + path]) {
    assert.equal(resolveBannerImageUrl(base, reference), base + path);
  }
  assert.throws(() => resolveBannerImageUrl(base, 'http://189.72.155.44/api/v1' + path));
  assert.throws(() => resolveBannerImageUrl(base, 'https://untrusted.example/api/v1' + path));
});
