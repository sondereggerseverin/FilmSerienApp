// TMDB-Proxy: hält den API-Token serverseitig, cacht Antworten in Postgres
// (stale-while-revalidate), drosselt Anfragen und füllt fehlende deutsche Texte auf.
//
// Aufruf: GET /functions/v1/tmdb?path=/tv/1399&lang=de-CH[&weitere TMDB-Parameter]
// Supabase prüft das Nutzer-JWT (verify_jwt), bevor diese Funktion läuft.

import postgres from 'npm:postgres@3.4.7';
import { CORS, json } from '../_shared/http.ts';
import { createTmdb, HttpError } from '../_shared/tmdb-cache.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const token = Deno.env.get('TMDB_READ_TOKEN') ?? '';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const tmdb = createTmdb({ sql, token, background: (p) => EdgeRuntime.waitUntil(p) });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (!token) return json({ error: 'TMDB_READ_TOKEN fehlt' }, 500);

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
