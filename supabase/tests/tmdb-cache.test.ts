import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTmdb } from '../functions/_shared/tmdb-cache.ts';
import { fakeFetch, freshDb } from './db.ts';

let db: Awaited<ReturnType<typeof freshDb>>;
before(async () => {
  db = await freshDb();
});
after(async () => {
  await db.drop();
});

test('MISS, dann HIT; Token wird gesendet, api_key nie weitergereicht', async () => {
  let auth = '';
  const f = fakeFetch({
    '/search/tv': (u: URL) => ({ results: [{ id: 1, name: u.searchParams.get('query') }], lang: u.searchParams.get('language') }),
  });
  const wrapped = (async (url: string, init: RequestInit) => {
    auth = new Headers(init.headers).get('authorization') ?? '';
    return f(url);
  }) as typeof fetch;
  const tmdb = createTmdb({ sql: db.sql as any, token: 'h.p.sig', fetchImpl: wrapped });
  const a = await tmdb.get('/search/tv', { query: 'dark', api_key: 'x' });
  const b = await tmdb.get('/search/tv', { query: 'dark' });
  assert.equal(a.cache, 'MISS');
  assert.equal(b.cache, 'HIT');
  assert.equal(b.body.results[0].name, 'dark');
  assert.equal(b.body.lang, 'de-DE'); // Listen: de-CH → de-DE (sonst Originaltitel statt deutscher Titel)
  assert.equal(f.calls.length, 1);
  assert.ok(!f.calls[0].includes('api_key'));
  assert.equal(auth, 'Bearer h.p.sig');
});

test('v3-API-Key (lazy, z. B. aus Vault) wird als Parameter gesendet, aber nie gecacht oder vom Client übernommen', async () => {
  const f = fakeFetch({ '/genre/movie/list': (u: URL) => ({ key: u.searchParams.get('api_key') }) });
  let loads = 0;
  const tmdb = createTmdb({ sql: db.sql as any, token: async () => (loads++, 'serverkey'), fetchImpl: f });
  const a = await tmdb.get('/genre/movie/list', { api_key: 'client' });
  await tmdb.get('/genre/movie/list', {});
  assert.equal(a.body.key, 'serverkey');
  assert.equal(loads, 1);
  const keys = await db.sql`select cache_key from cache.tmdb_response where cache_key like '%genre%'`;
  assert.ok(keys.every((k: any) => !k.cache_key.includes('api_key')));
});

test('veraltete Einträge werden sofort geliefert und im Hintergrund erneuert', async () => {
  let n = 0;
  const f = fakeFetch({ '/trending/all/week': () => ({ n: ++n }) });
  const bg: Promise<unknown>[] = [];
  const tmdb = createTmdb({ sql: db.sql as any, token: 't', fetchImpl: f, background: (p) => bg.push(p) });
  await tmdb.get('/trending/all/week');
  await db.sql`update cache.tmdb_response set stale_after = now() - interval '1 second'`;
  const stale = await tmdb.get('/trending/all/week');
  assert.equal(stale.cache, 'STALE');
  assert.equal(stale.body.n, 1);
  await Promise.all(bg);
  const fresh = await tmdb.get('/trending/all/week');
  assert.equal(fresh.cache, 'HIT');
  assert.equal(fresh.body.n, 2);
});

test('Sprach-Fallback füllt leere deutsche Texte aus Englisch', async () => {
  const f = fakeFetch({
    '/tv/5': (u: URL) =>
      u.searchParams.get('language') === 'en-US'
        ? { id: 5, name: 'Show', overview: 'English overview' }
        : { id: 5, name: 'Serie', overview: '' },
  });
  const tmdb = createTmdb({ sql: db.sql as any, token: 't', fetchImpl: f });
  const { body } = await tmdb.get('/tv/5');
  assert.equal(body.name, 'Serie');
  assert.equal(body.overview, 'English overview');
  assert.deepEqual(f.calls.map((c) => new URLSearchParams(c.split('?')[1]).get('language')), ['de-CH', 'de-DE', 'en-US']);
});

test('429 wird mit Backoff wiederholt, 404 bleibt 404, fremde Pfade 400', async () => {
  let first = true;
  const f = fakeFetch({
    '/movie/7': () => {
      if (first) {
        first = false;
        return new Response('', { status: 429, headers: { 'retry-after': '0' } });
      }
      return { id: 7, title: 'Film', overview: 'x' };
    },
  });
  const tmdb = createTmdb({ sql: db.sql as any, token: 't', fetchImpl: f, sleep: async () => {} });
  assert.equal((await tmdb.get('/movie/7')).body.title, 'Film');
  await assert.rejects(tmdb.get('/movie/8'), (e: any) => e.status === 404);
  await assert.rejects(tmdb.get('/account/1'), (e: any) => e.status === 400);
});
