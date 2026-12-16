/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx } from '../../test/sqlite.ts';
import { fakeTmdb } from '../../test/fakeTmdb.ts';
import { addTitle, refreshLibrary } from './refresh.ts';
import { markWatchedUpTo } from './library.ts';

test('Hinzufügen offline: Eintrag sofort da, Metadaten folgen beim Refresh', async () => {
  const ctx = testCtx('2026-12-16T12:00:00Z');
  const offline = (async () => {
    throw new Error('offline');
  }) as any;
  await addTitle(ctx, offline, 'movie:200', 'CH');
  assert.equal((await ctx.db.getAll('SELECT id FROM library_entry')).length, 1);
  assert.equal((await ctx.db.getAll('SELECT id FROM media_local')).length, 0);

  const f = fakeTmdb();
  const r = await refreshLibrary(ctx, f, 'CH');
  assert.deepEqual([r.titles, r.availability], [1, 1]);
  // zweiter Lauf: alles frisch, keine Netzaufrufe
  const before = f.calls.length;
  await refreshLibrary(ctx, f, 'CH');
  assert.equal(f.calls.length, before);
});

test('aufgeholte Serie wird nach Refresh mit neuer Folge wieder Watching', async () => {
  const ctx = testCtx('2026-12-16T12:00:00Z');
  const f = fakeTmdb();
  await addTitle(ctx, f, 'tv:100', 'CH');
  await markWatchedUpTo(ctx, 'tv:100', { id: 1012, seasonNo: 1, episodeNo: 2, airDate: '2017-12-01' });
  const st = await ctx.db.getOptional<{ status: string }>('SELECT status FROM library_entry');
  assert.equal(st?.status, 'caught_up');

  ctx.setNow('2026-12-21T12:00:00Z'); // S02E01 (20.12.) ist erschienen, Cache ist veraltet
  const r = await refreshLibrary(ctx, f, 'CH');
  assert.equal(r.newEpisodes, 1);
  const after = await ctx.db.getOptional<{ status: string; up_next_boost: string }>('SELECT status, up_next_boost FROM library_entry');
  assert.deepEqual(after, { status: 'watching', up_next_boost: '2026-12-20' });
});

test('Regionswechsel lädt Verfügbarkeit neu', async () => {
  const ctx = testCtx();
  const f = fakeTmdb();
  await addTitle(ctx, f, 'movie:200', 'CH');
  const r = await refreshLibrary(ctx, f, 'DE');
  assert.equal(r.availability, 1);
  const a = await ctx.db.getOptional<{ region: string }>('SELECT region FROM my_availability');
  assert.equal(a?.region, 'DE');
});
