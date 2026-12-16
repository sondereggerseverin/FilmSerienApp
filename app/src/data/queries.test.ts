/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx } from '../../test/sqlite.ts';
import { calendarQuery, libraryQuery, pickRandom, railQuery, type LibraryRow } from './queries.ts';

async function seed() {
  const ctx = testCtx();
  const db = ctx.db;
  const media = [
    ['movie:1', 'movie', 'Kurzer Thriller', 88, '2019-05-01', '[53]', 7.1],
    ['movie:2', 'movie', 'Langes Drama', 170, '1999-01-01', '[18]', 8.2],
    ['movie:3', 'movie', 'Komödie', 95, '2023-03-03', '[35]', 6.0],
    ['tv:4', 'tv', 'Serie', 50, '2017-01-01', '[18,9648]', 8.4],
  ];
  for (const [id, kind, title, rt, rd, g, v] of media) {
    await db.execute('INSERT INTO media_local (id, kind, title, runtime_min, release_date, genre_ids, vote_avg) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, kind, title, rt, rd, g, v]);
  }
  const entries = [
    ['movie:1', 'watchlist', '2026-01-01'],
    ['movie:2', 'watchlist', '2026-02-01'],
    ['movie:3', 'completed', '2026-03-01'],
    ['tv:4', 'watching', '2026-04-01'],
  ];
  for (const [id, st, added] of entries) {
    await db.execute("INSERT INTO library_entry (id, user_id, media_id, status, status_manual, is_favorite, added_at) VALUES (?, 'u', ?, ?, 0, 0, ?)", [id, id, st, added]);
  }
  await db.execute(`INSERT INTO my_availability (id, media_id, on_subs, is_free, rent_buy, providers, region)
    VALUES ('movie:1', 'movie:1', 1, 0, 0, '[{"providerId":8,"kind":"flatrate","mine":true}]', 'CH'),
           ('movie:2', 'movie:2', 0, 1, 1, '[{"providerId":2,"kind":"rent","mine":false}]', 'CH')`);
  return db;
}

const run = async (db: Awaited<ReturnType<typeof seed>>, f: Parameters<typeof libraryQuery>[0]) => {
  const q = libraryQuery(f);
  return (await db.getAll<LibraryRow>(q.sql, q.params)).map((r) => r.media_id);
};

test('Watchlist + "In meinen Abos" + Laufzeit', async () => {
  const db = await seed();
  assert.deepEqual(await run(db, { statuses: ['watchlist'] }), ['movie:2', 'movie:1']);
  assert.deepEqual(await run(db, { statuses: ['watchlist'], availability: 'subs' }), ['movie:1']);
  assert.deepEqual(await run(db, { statuses: ['watchlist'], availability: 'subs', providerIds: [8, 1796] }), ['movie:1']);
  assert.deepEqual(await run(db, { statuses: ['watchlist'], availability: 'subs', providerIds: [9] }), []);
  assert.deepEqual(await run(db, { statuses: ['watchlist'], availability: 'rent_buy' }), ['movie:2']);
  assert.deepEqual(await run(db, { maxRuntime: 90 }), ['tv:4', 'movie:1']);
});

test('Genre, Jahr, Bewertung, Suche, Sortierung', async () => {
  const db = await seed();
  assert.deepEqual(await run(db, { genreId: 18, sort: 'title' }), ['movie:2', 'tv:4']);
  assert.deepEqual(await run(db, { yearFrom: 2018, sort: 'release' }), ['movie:3', 'movie:1']);
  assert.deepEqual(await run(db, { minVote: 8, kind: 'movie' }), ['movie:2']);
  assert.deepEqual(await run(db, { search: 'drama' }), ['movie:2']);
});

test('Zufalls-Picker', () => {
  assert.equal(pickRandom([], () => 0.5), null);
  assert.equal(pickRandom(['a', 'b', 'c'], () => 0.99), 'c');
});

test('Kalender zeigt Folgen verfolgter Serien im Zeitraum', async () => {
  const db = await seed();
  await db.execute(`INSERT INTO episode_local (id, media_id, episode_id, season_no, episode_no, air_date) VALUES
    ('1', 'tv:4', 1, 1, 1, '2026-12-10'), ('2', 'tv:4', 2, 1, 2, '2026-12-17'), ('3', 'tv:4', 3, 0, 1, '2026-12-17')`);
  await db.execute("INSERT INTO watch_event (id, user_id, media_id, episode_id, rewatch_no, precision) VALUES ('w', 'u', 'tv:4', 1, 0, 'exact')");
  const q = calendarQuery('2026-12-01', '2026-12-31');
  const rows = await db.getAll<{ episode_id: number; seen: number }>(q.sql, q.params);
  assert.deepEqual(rows.map((r) => [r.episode_id, r.seen]), [[1, 1], [2, 0]]);
});

test('Rails zeigen keine Titel aus Bibliothek oder mit Ausblenden-Feedback', async () => {
  const db = await seed();
  await db.execute(`INSERT INTO rec_candidate (id, user_id, rail, media_id, score, reason) VALUES
    ('a', 'u', 'for_you', 'movie:1', 0.9, '{}'), ('b', 'u', 'for_you', 'movie:50', 0.8, '{}'), ('c', 'u', 'for_you', 'movie:51', 0.7, '{}')`);
  await db.execute("INSERT INTO feedback (id, user_id, media_id, kind) VALUES ('f', 'u', 'movie:51', 'hide')");
  const q = railQuery('for_you', false);
  const rows = await db.getAll<{ media_id: string }>(q.sql, q.params);
  assert.deepEqual(rows.map((r) => r.media_id), ['movie:50']);
});

test('Nur-Abos-Filter in Rails nutzt Server-Verfügbarkeit, wenn lokal nichts bekannt ist', async () => {
  const db = await seed();
  await db.execute(`INSERT INTO rec_candidate (id, user_id, rail, media_id, score, reason, parts) VALUES
    ('a', 'u', 'for_you', 'movie:60', 0.9, '{}', '{"onSubs":true}'),
    ('b', 'u', 'for_you', 'movie:61', 0.8, '{}', '{"onSubs":false}'),
    ('c', 'u', 'for_you', 'movie:62', 0.7, '{}', '{"onSubs":true}')`);
  // lokal neuer Stand: movie:62 ist nicht mehr im Abo
  await db.execute(`INSERT INTO my_availability (id, media_id, on_subs, providers, region) VALUES ('movie:62', 'movie:62', 0, '[]', 'CH')`);
  const q = railQuery('for_you', true);
  const rows = await db.getAll<{ media_id: string }>(q.sql, q.params);
  assert.deepEqual(rows.map((r) => r.media_id), ['movie:60']);
});
