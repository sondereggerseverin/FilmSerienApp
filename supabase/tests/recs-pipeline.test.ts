import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateRecs } from '../functions/_shared/recs-pipeline.ts';
import { createTmdb } from '../functions/_shared/tmdb-cache.ts';
import { fakeFetch, freshDb, USER_A, USER_B } from './db.ts';

let db: Awaited<ReturnType<typeof freshDb>>;
before(async () => {
  db = await freshDb();
});
after(async () => {
  await db.drop();
});

const show = (id: number, name: string, genres: [number, string][], kw: [number, string][], extra = {}) => ({
  id, name, first_air_date: '2018-01-01', original_language: 'de', vote_average: 8, vote_count: 3000, popularity: 50,
  genres: genres.map(([gid, n]) => ({ id: gid, name: n })),
  keywords: { results: kw.map(([kid, n]) => ({ id: kid, name: n })) },
  aggregate_credits: { cast: [{ id: 500, name: 'Schauspielerin' }], crew: [] },
  ...extra,
});
const listItem = (id: number, name: string, genre_ids: number[], extra = {}) => ({
  id, name, genre_ids, vote_average: 7.8, vote_count: 900, popularity: 15, first_air_date: '2020-02-02', poster_path: `/p${id}.jpg`, ...extra,
});

const TMDB = {
  '/tv/1': show(1, 'Rätselserie', [[9648, 'Mystery'], [18, 'Drama']], [[4379, 'Zeitreise'], [10, 'Kleinstadt']]),
  '/tv/2': show(2, 'Zweite Serie', [[9648, 'Mystery']], [[4379, 'Zeitreise']]),
  '/movie/3': { id: 3, title: 'Abgebrochener Film', release_date: '2010-01-01', genres: [{ id: 35, name: 'Komödie' }], keywords: { keywords: [{ id: 99, name: 'Slapstick' }] }, credits: { cast: [], crew: [] } },
  '/tv/1/recommendations': { results: [listItem(10, 'Treffer', [9648, 18]), listItem(11, 'Zweiter Treffer', [9648]), listItem(20, 'Ausgeblendet', [9648]), listItem(2, 'Zweite Serie', [9648])] },
  '/tv/2/recommendations': { results: [listItem(10, 'Treffer', [9648, 18]), listItem(12, 'Dritter Treffer', [18])] },
  '/discover/movie': { results: [{ id: 30, title: 'Discover-Film', genre_ids: [9648], vote_average: 7, vote_count: 400, popularity: 30, release_date: '2021-01-01' }] },
  '/discover/tv': { results: [listItem(13, 'Discover-Serie', [18])] },
  '/trending/all/week': { results: [{ id: 31, media_type: 'movie', title: 'Trend', genre_ids: [28], vote_average: 6.5, vote_count: 9000, popularity: 900 }, { id: 77, media_type: 'person', name: 'Person' }] },
  '/tv/10/watch/providers': { results: { CH: { flatrate: [{ provider_id: 8, provider_name: 'Netflix Standard with Ads' }] } } },
  '/tv/10/keywords': { results: [{ id: 4379, name: 'Zeitreise' }] },
  '/genre/tv/list': { genres: [{ id: 9648, name: 'Mystery' }, { id: 18, name: 'Drama' }] },
  '/genre/movie/list': { genres: [{ id: 35, name: 'Komödie' }] },
};

test('Empfehlungen: keine toten Titel, Erklärung mit Seeds, Verfügbarkeit, nur eigener Nutzer', async () => {
  const { sql } = db;
  await sql`insert into auth.users values (${USER_A}), (${USER_B})`;
  await sql`insert into public.profile (id, user_id, region) values (${USER_A}, ${USER_A}, 'CH')`;
  await sql`insert into public.user_provider (id, user_id, region, provider_id) values ('p1', ${USER_A}, 'CH', 8)`;
  await sql`insert into public.library_entry (id, user_id, media_id, status, rating, rewatch_count) values
    ('e1', ${USER_A}, 'tv:1', 'completed', 10, 1),
    ('e2', ${USER_A}, 'tv:2', 'caught_up', 9, 0),
    ('e3', ${USER_A}, 'movie:3', 'dropped', 3, 0),
    ('e4', ${USER_A}, 'tv:99', 'watchlist', null, 0)`;
  await sql`insert into public.watch_event (id, user_id, media_id, episode_id, watched_at, precision) values
    ('w1', ${USER_A}, 'tv:1', 1, now() - interval '10 days', 'exact'),
    ('w2', ${USER_A}, 'tv:1', 2, now() - interval '10 days', 'exact'),
    ('w3', ${USER_A}, 'tv:1', 3, now() - interval '10 days', 'exact'),
    ('w4', ${USER_A}, 'tv:2', 4, now() - interval '30 days', 'exact')`;
  await sql`insert into public.feedback (id, user_id, media_id, kind) values ('f1', ${USER_A}, 'tv:20', 'hide')`;

  const f = fakeFetch(TMDB);
  const tmdb = createTmdb({ sql: sql as any, token: 't', fetchImpl: f, sleep: async () => {} });
  const res = await generateRecs({ sql: sql as any, tmdb }, USER_A);
  assert.ok(res.items > 0);

  const rows = await sql<{ rail: string; media_id: string; reason: any; parts: any }[]>`
    select rail, media_id, reason, parts from public.rec_candidate where user_id = ${USER_A} order by rail, score desc`;
  const ids = new Set(rows.map((r) => r.media_id));
  for (const dead of ['tv:1', 'tv:2', 'movie:3', 'tv:99', 'tv:20']) assert.ok(!ids.has(dead), `${dead} darf nicht empfohlen werden`);

  const forYou = rows.filter((r) => r.rail === 'for_you');
  assert.equal(forYou[0].media_id, 'tv:10');
  assert.match(forYou[0].reason.text, /Rätselserie/);
  assert.equal(forYou[0].reason.availability, 'Verfügbar auf Netflix');
  assert.equal(forYou[0].parts.onSubs, true);
  assert.equal(forYou[0].reason.title, 'Treffer');
  assert.ok(rows.some((r) => r.rail === 'hidden_gems'));

  // Der Discover-Aufruf filtert auf die eigenen Abos in der Region
  const disc = f.calls.find((c) => c.startsWith('/discover/tv'))!;
  assert.match(disc, /with_watch_providers=8/);
  assert.match(disc, /watch_region=CH/);

  // Zweiter Lauf ersetzt, statt zu duplizieren; Nutzer B bleibt leer
  await generateRecs({ sql: sql as any, tmdb }, USER_A);
  const [{ n }] = await sql`select count(*)::int as n from public.rec_candidate where user_id = ${USER_A}`;
  assert.equal(n, rows.length);
  const [{ m }] = await sql`select count(*)::int as m from public.rec_candidate where user_id = ${USER_B}`;
  assert.equal(m, 0);
});

test('Cold Start ohne Bibliothek liefert populäre Titel ohne Match-Prozent', async () => {
  const { sql } = db;
  const f = fakeFetch(TMDB);
  const tmdb = createTmdb({ sql: sql as any, token: 't', fetchImpl: f, sleep: async () => {} });
  await generateRecs({ sql: sql as any, tmdb }, USER_B);
  const rows = await sql<{ reason: any }[]>`select reason from public.rec_candidate where user_id = ${USER_B} and rail = 'for_you'`;
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.reason.match === null));
});
