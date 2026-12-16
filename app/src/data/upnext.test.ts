/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx } from '../../test/sqlite.ts';
import { fakeTmdb } from '../../test/fakeTmdb.ts';
import { addTitle } from './refresh.ts';
import { markEpisodeWatched, markWatchedUpTo } from './library.ts';
import { buildUpNext, UP_NEXT_SQL } from './upnext.ts';

async function load(ctx: ReturnType<typeof testCtx>, today: string) {
  return buildUpNext(
    await ctx.db.getAll(UP_NEXT_SQL.entries),
    await ctx.db.getAll(UP_NEXT_SQL.episodes),
    await ctx.db.getAll(UP_NEXT_SQL.events),
    today,
  );
}

test('Up Next: nächste Folge mit Namen, Aufgeholte separat mit nächstem Termin', async () => {
  const ctx = testCtx('2026-12-16T12:00:00Z');
  const f = fakeTmdb();
  await addTitle(ctx, f, 'tv:100', 'CH');
  // Watchlist-Serien erscheinen nicht
  assert.deepEqual(await load(ctx, '2026-12-16'), { active: [], waiting: [] });

  await markEpisodeWatched(ctx, 'tv:100', { id: 1011, seasonNo: 1, episodeNo: 1, airDate: '2017-12-01' });
  let r = await load(ctx, '2026-12-16');
  assert.equal(r.active.length, 1);
  assert.equal(r.active[0].title, 'Testserie');
  assert.equal(r.active[0].progress.next?.id, 1012);
  assert.equal(r.active[0].nextName, 'Folge 2');

  await markWatchedUpTo(ctx, 'tv:100', { id: 1012, seasonNo: 1, episodeNo: 2, airDate: '2017-12-01' });
  r = await load(ctx, '2026-12-16');
  assert.equal(r.active.length, 0);
  assert.equal(r.waiting[0].nextAirDate, '2026-12-20');
});
