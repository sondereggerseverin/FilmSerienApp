// TMDB-Proxy: hält den API-Token serverseitig, cacht Antworten in Postgres
// (stale-while-revalidate), drosselt Anfragen und füllt fehlende deutsche Texte auf.
//
// Aufruf: GET /functions/v1/tmdb?path=/tv/1399&lang=de-CH[&weitere TMDB-Parameter]
// Supabase prüft das Nutzer-JWT (verify_jwt), bevor diese Funktion läuft.

import postgres from 'npm:postgres@3.4.7';
import { CORS, json, userIdFromRequest } from '../_shared/http.ts';
import { createTmdb, HttpError, secret, tmdbCredential } from '../_shared/tmdb-cache.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const cronSecret = secret(sql, 'cron_secret', Deno.env.get('CRON_SECRET'));
const tmdb = createTmdb({ sql, token: tmdbCredential(sql, Deno.env.get('TMDB_READ_TOKEN')), background: (p) => EdgeRuntime.waitUntil(p) });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  // Nur angemeldete Nutzer (der öffentliche anon-Key allein reicht nicht) oder interne Diagnose
  if (!userIdFromRequest(req) && req.headers.get('x-cron-secret') !== (await cronSecret())) return json({ error: 'unauthorized' }, 401);

  const url = new URL(req.url);
  const path = url.searchParams.get('path') ?? '';
  const lang = url.searchParams.get('lang') ?? 'de-CH';
  try {
    const { body, cache } = await tmdb.get(path, url.searchParams, lang);
    return json(body, 200, { 'X-Cache': cache, 'Cache-Control': 'private, max-age=300' });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status >= 500) console.error(e);
    return json({ error: (e as Error).message }, status);
  }
});
