import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeVoiceQuery} from '../src/normalizeVoiceQuery.ts';

test('voice queries normalize spoken product codes and preserve product words', () => {
  assert.equal(normalizeVoiceQuery('  A B 1 2  '), 'AB12');
  assert.equal(normalizeVoiceQuery('A B dash 1 2 hyphen C D'), 'AB-12-CD');
  assert.equal(normalizeVoiceQuery('  Anchor   6 amp switch '), 'Anchor 6 amp switch');
  assert.equal(normalizeVoiceQuery('   '), '');
});
