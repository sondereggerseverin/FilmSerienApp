/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOODS, moodParams, topGenres } from './genres.ts';

test('Häufigste Genres zuerst, defekte Zeilen ignoriert', () => {
  assert.deepEqual(topGenres([{ genre_ids: '[18,53]' }, { genre_ids: '[18]' }, { genre_ids: 'kaputt' }, { genre_ids: null }]), [18, 53]);
});

test('Stimmung mit Abo-Filter erzeugt erlaubte Discover-Parameter', () => {
  const p = moodParams(MOODS[0], 'movie', 'CH', [8, 1796], true);
  assert.equal(p.with_watch_providers, '8|1796');
  assert.equal(p.with_watch_monetization_types, 'flatrate');
  assert.equal(p.watch_region, 'CH');
  assert.equal(p['with_runtime.lte'], 100);
  const q = moodParams(MOODS[1], 'tv', 'DE', [], true);
  assert.equal(q.with_watch_providers, undefined, 'ohne eigene Abos kein Abo-Filter');
});
