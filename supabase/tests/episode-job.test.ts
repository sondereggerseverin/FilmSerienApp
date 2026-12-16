import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { isQuietHour, runEpisodeJob } from '../functions/_shared/episode-job.ts';
import { createTmdb } from '../functions/_shared/tmdb-cache.ts';
import { fakeFetch, freshDb, USER_A, USER_B } from './db.ts';

let db: Awaited<ReturnType<typeof freshDb>>;
before(async () => {
  db = await freshDb();
});
after(async () => {
  await db.drop();
});

test('Ruhezeiten in Zürich', () => {
  assert.equal(isQuietHour(new Date('2026-12-16T22:30:00Z')), true); // 23:30 MEZ
  assert.equal(isQuietHour(new Date('2026-12-16T12:00:00Z')), false);
});

test('neue Folge: Boost setzen, genau ein Push pro Nutzer, nicht bei abgeschalteten Pushes', async () => {
  const { sql } = db;
  await sql`insert into auth.users values (${USER_A}), (${USER_B})`;
  await sql`insert into public.profile (id, user_id, notify_episodes) values (${USER_A}, ${USER_A}, true), (${USER_B}, ${USER_B}, false)`;
  await sql`insert into public.push_device (id, user_id, token, platform) values ('ExponentPushToken[a]', ${USER_A}, 'ExponentPushToken[a]', 'ios'),
    ('ExponentPushToken[b]', ${USER_B}, 'ExponentPushToken[b]', 'android')`;
  await sql`insert into public.library_entry (id, user_id, media_id, status) values
    ('a', ${USER_A}, 'tv:1', 'caught_up'), ('b', ${USER_B}, 'tv:1', 'caught_up'), ('c', ${USER_A}, 'tv:2', 'dropped')`;

  let lastAir = { air_date: '2026-12-09', season_number: 2, episode_number: 4, name: 'Alt' };
  const tmdbFetch = fakeFetch({ '/tv/1': () => ({ id: 1, name: 'Serie', status: 'Returning Series', last_episode_to_air: lastAir }) });
  const tmdb = createTmdb({ sql: sql as any, token: 't', fetchImpl: tmdbFetch, sleep: async () => {} });
  const pushes: any[] = [];
  const pushFetch = (async (_url: string, init: RequestInit) => {
    pushes.push(...JSON.parse(String(init.body)));
    return new Response('{"data":[]}', { status: 200 });
  }) as typeof fetch;
  const noon = new Date('2026-12-16T11:00:00Z');

  // Erster Lauf legt nur den Stand fest
  let r = await runEpisodeJob({ sql: sql as any, tmdb, fetchImpl: pushFetch, now: noon });
  assert.deepEqual([r.shows, r.newEpisodes, r.pushes], [1, 0, 0]); // gedroppte Serie wird nicht abgefragt

  // Neue Folge erscheint heute
  lastAir = { air_date: '2026-12-16', season_number: 2, episode_number: 5, name: 'Neu' };
  r = await runEpisodeJob({ sql: sql as any, tmdb, fetchImpl: pushFetch, now: noon });
  assert.equal(r.newEpisodes, 1);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].to, 'ExponentPushToken[a]');
  assert.equal(pushes[0].body, 'Neue Folge: S02E05 · Neu');
  const boosts = await sql`select user_id, up_next_boost from public.library_entry where media_id = 'tv:1' order by user_id`;
  assert.ok(boosts.every((b: any) => b.up_next_boost !== null));

  // Derselbe Stand erneut: kein zweiter Push
  r = await runEpisodeJob({ sql: sql as any, tmdb, fetchImpl: pushFetch, now: noon });
  assert.equal(pushes.length, 1);
});

test('Ankündigung in der Zukunft löst nichts aus; Ruhezeit verschiebt den Push', async () => {
  const { sql } = db;
  await sql`insert into public.library_entry (id, user_id, media_id, status) values ('d', ${USER_A}, 'tv:3', 'caught_up')`;
  let lastAir = { air_date: '2026-12-01', season_number: 1, episode_number: 1, name: 'x' };
  const tmdb = createTmdb({ sql: sql as any, token: 't', fetchImpl: fakeFetch({ '/tv/3': () => ({ id: 3, name: 'Drei', last_episode_to_air: lastAir }), '/tv/1': { id: 1, name: 'Serie' } }), sleep: async () => {} });
  const pushes: any[] = [];
  const pushFetch = (async (_u: string, init: RequestInit) => {
    pushes.push(...JSON.parse(String(init.body)));
    return new Response('{}');
  }) as typeof fetch;
  await runEpisodeJob({ sql: sql as any, tmdb, fetchImpl: pushFetch, now: new Date('2026-12-16T11:00:00Z') });
  lastAir = { air_date: '2026-12-20', season_number: 1, episode_number: 2, name: 'y' };
  const r1 = await runEpisodeJob({ sql: sql as any, tmdb, fetchImpl: pushFetch, now: new Date('2026-12-16T11:00:00Z') });
  assert.equal(r1.newEpisodes, 0);
  lastAir = { air_date: '2026-12-16', season_number: 1, episode_number: 2, name: 'y' };
  const r2 = await runEpisodeJob({ sql: sql as any, tmdb, fetchImpl: pushFetch, now: new Date('2026-12-16T23:00:00Z') });
  assert.equal(r2.quiet, true);
  assert.equal(pushes.length, 0);
});
