/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx } from '../../test/sqlite.ts';
import {
  addToWatchlist,
  applyNewEpisodes,
  giveFeedback,
  logMovie,
  markEpisodeWatched,
  markWatchedUpTo,
  removeFromLibrary,
  setManualStatus,
  setRating,
  startRewatch,
  unmarkEpisode,
} from './library.ts';
import type { EpisodeRef } from './progress.ts';

const SHOW = 'tv:1';
const eps: EpisodeRef[] = [
  { id: 11, seasonNo: 1, episodeNo: 1, airDate: '2026-01-01' },
  { id: 12, seasonNo: 1, episodeNo: 2, airDate: '2026-01-08' },
  { id: 21, seasonNo: 2, episodeNo: 1, airDate: '2026-12-20' },
];

async function seedShow(ctx: ReturnType<typeof testCtx>, tvStatus = 'Returning Series') {
  await ctx.db.execute("INSERT INTO media_local (id, kind, tmdb_id, title, tv_status) VALUES (?, 'tv', 1, 'Dark', ?)", [SHOW, tvStatus]);
  for (const e of eps) {
    await ctx.db.execute('INSERT INTO episode_local (id, media_id, episode_id, season_no, episode_no, air_date) VALUES (?, ?, ?, ?, ?, ?)', [
      String(e.id), SHOW, e.id, e.seasonNo, e.episodeNo, e.airDate,
    ]);
  }
}

const status = async (ctx: ReturnType<typeof testCtx>, id = SHOW) =>
  (await ctx.db.getOptional<{ status: string }>('SELECT status FROM library_entry WHERE media_id = ? AND deleted_at IS NULL', [id]))?.status;

test('Watchlist -> Watching -> Caught Up -> neue Folge -> Watching mit Boost', async () => {
  const ctx = testCtx('2026-12-16T20:00:00Z');
  await seedShow(ctx);
  await addToWatchlist(ctx, SHOW);
  assert.equal(await status(ctx), 'watchlist');
  await markEpisodeWatched(ctx, SHOW, eps[0]);
  assert.equal(await status(ctx), 'watching');
  await markEpisodeWatched(ctx, SHOW, eps[1]);
  assert.equal(await status(ctx), 'caught_up');

  ctx.setNow('2026-12-21T08:00:00Z'); // S02E01 ist jetzt ausgestrahlt
  assert.equal(await applyNewEpisodes(ctx, SHOW), 'watching');
  const row = await ctx.db.getOptional<{ up_next_boost: string }>('SELECT up_next_boost FROM library_entry WHERE media_id = ?', [SHOW]);
  assert.equal(row?.up_next_boost, '2026-12-20');
});

test('doppeltes Abhaken erzeugt kein zweites Event; Rückgängig funktioniert', async () => {
  const ctx = testCtx();
  await seedShow(ctx);
  await markEpisodeWatched(ctx, SHOW, eps[0]);
  await markEpisodeWatched(ctx, SHOW, eps[0]);
  const n = await ctx.db.getAll('SELECT id FROM watch_event WHERE deleted_at IS NULL');
  assert.equal(n.length, 1);
  await unmarkEpisode(ctx, SHOW, 11);
  assert.equal(await status(ctx), 'watchlist');
});

test('Bis hierhin gesehen setzt alle ausgestrahlten Folgen bis zur gewählten', async () => {
  const ctx = testCtx();
  await seedShow(ctx, 'Ended');
  await markWatchedUpTo(ctx, SHOW, eps[2]); // S02E01 noch nicht ausgestrahlt -> nur 2 Events
  const n = await ctx.db.getAll('SELECT id FROM watch_event');
  assert.equal(n.length, 2);
  assert.equal(await status(ctx), 'completed');
});

test('Dropped bleibt bei weiterem Abhaken erhalten, Rückkehr zur Ableitung', async () => {
  const ctx = testCtx();
  await seedShow(ctx);
  await markEpisodeWatched(ctx, SHOW, eps[0]);
  await setManualStatus(ctx, SHOW, 'dropped');
  await markEpisodeWatched(ctx, SHOW, eps[1]);
  assert.equal(await status(ctx), 'dropped');
  await setManualStatus(ctx, SHOW, null);
  assert.equal(await status(ctx), 'caught_up');
});

test('Rewatch startet neuen Durchlauf', async () => {
  const ctx = testCtx();
  await seedShow(ctx, 'Ended');
  await markWatchedUpTo(ctx, SHOW, eps[1]);
  assert.equal(await status(ctx), 'completed');
  await startRewatch(ctx, SHOW);
  assert.equal(await status(ctx), 'watching');
  await markEpisodeWatched(ctx, SHOW, eps[0]);
  const row = await ctx.db.getOptional<{ rewatch_count: number }>('SELECT rewatch_count FROM library_entry WHERE media_id = ?', [SHOW]);
  assert.equal(row?.rewatch_count, 1);
  const ev = await ctx.db.getAll<{ rewatch_no: number }>('SELECT rewatch_no FROM watch_event WHERE episode_id = 11 ORDER BY rewatch_no');
  assert.deepEqual(ev.map((e) => e.rewatch_no), [0, 1]);
});

test('Film ohne Datum und Rewatch mit Datum', async () => {
  const ctx = testCtx();
  await logMovie(ctx, 'movie:603', null);
  assert.equal(await status(ctx, 'movie:603'), 'completed');
  await logMovie(ctx, 'movie:603', '2026-12-01T20:00:00.000Z');
  const ev = await ctx.db.getAll<{ watched_at: string | null; precision: string; rewatch_no: number }>(
    'SELECT watched_at, precision, rewatch_no FROM watch_event ORDER BY rewatch_no',
  );
  assert.deepEqual(ev, [
    { watched_at: null, precision: 'unknown', rewatch_no: 0 },
    { watched_at: '2026-12-01T20:00:00.000Z', precision: 'exact', rewatch_no: 1 },
  ]);
});

test('Bewertung wird validiert', async () => {
  const ctx = testCtx();
  await setRating(ctx, 'movie:1', 8);
  await assert.rejects(async () => setRating(ctx, 'movie:1', 11));
});

test('Entfernen setzt Tombstones', async () => {
  const ctx = testCtx();
  await seedShow(ctx);
  await markEpisodeWatched(ctx, SHOW, eps[0]);
  await removeFromLibrary(ctx, SHOW);
  assert.equal(await status(ctx), undefined);
  const live = await ctx.db.getAll('SELECT id FROM watch_event WHERE deleted_at IS NULL');
  assert.equal(live.length, 0);
});

test('Feedback ist idempotent', async () => {
  const ctx = testCtx();
  await giveFeedback(ctx, 'movie:5', 'hide');
  await giveFeedback(ctx, 'movie:5', 'hide');
  assert.equal((await ctx.db.getAll('SELECT id FROM feedback')).length, 1);
});

test('Entfernen und erneut Hinzufügen nutzt dieselbe Zeile (kein Unique-Konflikt auf dem Server)', async () => {
  const ctx = testCtx();
  await seedShow(ctx);
  await markEpisodeWatched(ctx, SHOW, eps[0]);
  await setRating(ctx, SHOW, 8);
  await removeFromLibrary(ctx, SHOW);
  assert.equal(await status(ctx), undefined);
  await addToWatchlist(ctx, SHOW);
  const rows = await ctx.db.getAll<any>('SELECT id, status, rating, deleted_at FROM library_entry');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, `${ctx.userId}:${SHOW}`);
  assert.deepEqual([rows[0].status, rows[0].rating, rows[0].deleted_at], ['watchlist', null, null]);
});
