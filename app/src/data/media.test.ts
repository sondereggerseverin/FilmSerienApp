/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx } from '../../test/sqlite.ts';
import { fakeTmdb } from '../../test/fakeTmdb.ts';
import { cacheTitle, isStale, parseMediaId, pickTrailer, recomputeAvailabilityFlags, refreshAvailability } from './media.ts';
import { availabilityLabel, computeAvailability, groupProviders } from './providers.ts';

test('Serie mit allen Staffeln wird lokal gecacht', async () => {
  const ctx = testCtx();
  const row = await cacheTitle(ctx, fakeTmdb(), 'tv:100');
  assert.equal(row.title, 'Testserie');
  assert.equal(row.imdb_id, 'tt5753856');
  assert.equal(row.trailer_key, 'trailer1');
  assert.equal(row.runtime_min, 52);
  const eps = await ctx.db.getAll<{ season_no: number }>('SELECT season_no FROM episode_local WHERE media_id = ?', ['tv:100']);
  assert.equal(eps.length, 4);
  // erneutes Cachen dupliziert nichts
  await cacheTitle(ctx, fakeTmdb(), 'tv:100');
  assert.equal((await ctx.db.getAll('SELECT id FROM episode_local')).length, 4);
  assert.equal((await ctx.db.getAll('SELECT id FROM media_local')).length, 1);
});

test('Film-Details', async () => {
  const ctx = testCtx();
  const row = await cacheTitle(ctx, fakeTmdb(), 'movie:200');
  assert.equal(row.runtime_min, 169);
  assert.equal(row.genre_ids, '[878,18]');
  assert.equal(row.trailer_key, null);
});

test('Verfügbarkeit gegen eigene Abos, auch nach Abo-Änderung ohne Netz', async () => {
  const ctx = testCtx();
  await refreshAvailability(ctx, fakeTmdb(), 'movie:200', 'CH');
  let a = await ctx.db.getOptional<{ on_subs: number; rent_buy: number }>('SELECT on_subs, rent_buy FROM my_availability');
  assert.deepEqual(a, { on_subs: 0, rent_buy: 1 });
  await ctx.db.execute("INSERT INTO user_provider (id, user_id, region, provider_id) VALUES ('p', 'u', 'CH', 8)");
  await recomputeAvailabilityFlags(ctx, 'CH');
  a = await ctx.db.getOptional('SELECT on_subs, rent_buy FROM my_availability');
  assert.deepEqual(a, { on_subs: 1, rent_buy: 1 });
});

test('Anbieter-Varianten werden gruppiert', () => {
  const g = groupProviders(
    [
      { provider_id: 8, provider_name: 'Netflix', logo_path: '/n', display_priorities: { CH: 1 } },
      { provider_id: 1796, provider_name: 'Netflix Standard with Ads', logo_path: '/n2', display_priorities: { CH: 5 } },
      { provider_id: 9, provider_name: 'Amazon Prime Video', logo_path: '/a', display_priorities: { CH: 2 } },
      { provider_id: 2100, provider_name: 'Amazon Prime Video with Ads', logo_path: '/a2', display_priorities: { CH: 3 } },
    ],
    'CH',
  );
  assert.deepEqual(g.map((x) => [x.name, x.ids]), [['Netflix', [8, 1796]], ['Amazon Prime Video', [9, 2100]]]);
});

test('Label für Empfehlungen', () => {
  const a = computeAvailability(
    { results: { CH: { flatrate: [{ provider_id: 8, provider_name: 'Netflix Standard with Ads', logo_path: null }] } } },
    'CH',
    new Set([8]),
  );
  assert.equal(availabilityLabel(a), 'Verfügbar auf Netflix');
  assert.equal(availabilityLabel(computeAvailability({}, 'CH', new Set())), null);
});

test('Hilfsfunktionen', () => {
  assert.deepEqual(parseMediaId('tv:42'), { kind: 'tv', tmdbId: 42 });
  assert.throws(() => parseMediaId('x:1'));
  assert.equal(isStale(null, 1000, new Date()), true);
  assert.equal(isStale('2026-12-16T00:00:00Z', 3600e3, new Date('2026-12-16T00:30:00Z')), false);
  assert.equal(pickTrailer(undefined), null);
});
