// TMDB-Proxy: hält den API-Token serverseitig, cacht Antworten in Postgres
// (stale-while-revalidate), drosselt Anfragen und füllt fehlende deutsche Texte auf.
//
// Aufruf: GET /functions/v1/tmdb?path=/tv/1399&lang=de-CH[&weitere TMDB-Parameter]
// Supabase prüft das Nutzer-JWT (verify_jwt), bevor diese Funktion läuft.

import postgres from 'npm:postgres@3.4.7';
import {
  cacheKey,
  languageChain,
  matchRoute,
  mergeLocalized,
  needsFallback,
  sanitizeParams,
  TTL_SECONDS,
} from '../_shared/tmdb-policy.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TOKEN = Deno.env.get('TMDB_READ_TOKEN');
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });

// --- Drossel: Token-Bucket pro Isolate. TMDB toleriert ca. 40 req/s; wir bleiben bei 30.
const RATE = 30;
let tokens = RATE;
let lastRefill = Date.now();

async function takeToken(): Promise<void> {
  for (;;) {
    const now = Date.now();
    tokens = Math.min(RATE, tokens + ((now - lastRefill) / 1000) * RATE);
    lastRefill = now;
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }
    await new Promise((r) => setTimeout(r, 1000 / RATE));
  }
}

async function tmdbFetch(path: string, params: URLSearchParams, lang: string | null): Promise<Record<string, unknown>> {
  const qs = new URLSearchParams(params);
  if (lang) qs.set('language', lang);
  const url = `${TMDB_BASE}${path}?${qs}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    await takeToken();
    const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' } });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? '1') * 1000;
      await new Promise((r) => setTimeout(r, wait * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, `TMDB ${res.status}`);
    return await res.json();
  }
  throw new HttpError(503, 'TMDB rate limit');
}

/** Holt die Antwort in der gewünschten Sprache und füllt leere Texte über die Sprachkette auf. */
async function fetchLocalized(path: string, params: URLSearchParams, lang: string, localized: boolean) {
  if (!localized) return await tmdbFetch(path, params, lang);
  const [first, ...rest] = languageChain(lang);
  let body = await tmdbFetch(path, params, first);
  for (const next of rest) {
    if (!needsFallback(body)) break;
    body = mergeLocalized(body, await tmdbFetch(path, params, next));
  }
  return body;
}

async function refresh(key: string, path: string, params: URLSearchParams, lang: string, localized: boolean, ttl: number) {
  const body = await fetchLocalized(path, params, lang, localized);
  await sql`
    insert into cache.tmdb_response (cache_key, body, fetched_at, stale_after)
    values (${key}, ${sql.json(body)}, now(), now() + make_interval(secs => ${ttl}))
    on conflict (cache_key) do update
      set body = excluded.body, fetched_at = excluded.fetched_at, stale_after = excluded.stale_after`;
  return body;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status: number, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...extra },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (!TOKEN) return json({ error: 'TMDB_READ_TOKEN fehlt' }, 500);

  const url = new URL(req.url);
  const path = url.searchParams.get('path') ?? '';
  const route = matchRoute(path);
  if (!route) return json({ error: 'path not allowed' }, 400);

  const lang = url.searchParams.get('lang') ?? 'de-CH';
  const params = sanitizeParams(url.searchParams);
  if (route.localized) {
    // Poster: gewünschte Sprache, dann textlos, dann Englisch
    params.set('include_image_language', `${lang.slice(0, 2)},null,en`);
  }
  const key = cacheKey(path, params, lang);
  const ttl = TTL_SECONDS[route.ttl];

  try {
    const [row] = await sql<{ body: Record<string, unknown>; stale: boolean }[]>`
      select body, stale_after < now() as stale from cache.tmdb_response where cache_key = ${key}`;
    if (row && !row.stale) return json(row.body, 200, { 'X-Cache': 'HIT' });
    if (row) {
      EdgeRuntime.waitUntil(refresh(key, path, params, lang, route.localized, ttl).catch(console.error));
      return json(row.body, 200, { 'X-Cache': 'STALE' });
    }
    const body = await refresh(key, path, params, lang, route.localized, ttl);
    return json(body, 200, { 'X-Cache': 'MISS' });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    console.error(e);
    return json({ error: (e as Error).message }, status);
  }
});
