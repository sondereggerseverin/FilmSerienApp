/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRating, nextStarValue } from './rating.ts';

test('Sterne: voll, dann halb, dann gelöscht; anderer Stern setzt neu', () => {
  assert.equal(nextStarValue(null, 4), 8);
  assert.equal(nextStarValue(8, 4), 7);
  assert.equal(nextStarValue(7, 4), null);
  assert.equal(nextStarValue(7, 2), 4);
  assert.equal(formatRating(7, 'stars5'), '3.5 / 5'.replace('.', (3.5).toLocaleString('de-CH').includes(',') ? ',' : '.'));
  assert.equal(formatRating(7, 'ten'), '7 / 10');
});
