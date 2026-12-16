// Empfehlungen und Hintergrund-Jobs (eine Funktion, damit der Code nur einmal deployt wird).
//  POST /functions/v1/recs                 mit Nutzer-JWT: Empfehlungen für diesen Nutzer (vom Gerät)
//  POST /functions/v1/recs?job=…           mit x-cron-secret (Function-Secret CRON_SECRET oder Vault "cron_secret"),
//                                          aufgerufen von pg_cron (siehe supabase/cron.sql):
//    job=episodes    neue Folgen erkennen, Up Next anstoßen, Push senden
//    job=recs        Empfehlungen für alle in 30 Tagen aktiven Nutzer
//    job=cleanup     alte Cache-Einträge löschen
//    job=tmdb-check  Verbindung zu TMDB prüfen (Diagnose)

import postgres from 'npm:postgres@3.4.7';
import { CORS, json, userIdFromRequest } from '../_shared/http.ts';
import { runEpisodeJob } from '../_shared/episode-job.ts';
import { generateRecs } from '../_shared/recs-pipeline.ts';
import { createTmdb, secret, tmdbCredential } from '../_shared/tmdb-cache.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 5 });
const tmdb = createTmdb({ sql, token: tmdbCredential(sql, Deno.env.get('TMDB_READ_TOKEN')), rate: 25 });
const cronSecret = secret(sql, 'cron_secret', Deno.env.get('CRON_SECRET'));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const job = new URL(req.url).searchParams.get('job');
  try {
    if (!job) {
      const userId = userIdFromRequest(req);
      if (!userId) return json({ error: 'unauthorized' }, 401);
      return json(await generateRecs({ sql, tmdb }, userId));
    }
    const expected = await cronSecret();
    if (!expected || req.headers.get('x-cron-secret') !== expected) return json({ error: 'forbidden' }, 403);
    if (job === 'episodes') return json(await runEpisodeJob({ sql, tmdb }));
    if (job === 'recs') {
      const users = await sql<{ user_id: string }[]>`
        select distinct user_id from public.watch_event where created_at > now() - interval '30 days'
        union select distinct user_id from public.library_entry where updated_at > now() - interval '30 days'
        union select distinct user_id from public.feedback where created_at > now() - interval '30 days'`;
      const results: Record<string, unknown> = {};
      for (const u of users) {
        try {
          results[u.user_id] = await generateRecs({ sql, tmdb }, u.user_id);
        } catch (e) {
          results[u.user_id] = { error: (e as Error).message };
        }
      }
      return json({ users: users.length, results });
    }
    if (job === 'cleanup') {
      const r = await sql`delete from cache.tmdb_response where stale_after < now() - interval '30 days'`;
      return json({ deleted: r.count });
    }
    if (job === 'tmdb-check') {
      const { body, cache } = await tmdb.get('/genre/movie/list', {}, 'de-CH').catch((e) => ({ body: { error: String(e) } as Record<string, any>, cache: 'ERR' }));
      return json({ cache, ok: Array.isArray(body.genres), genres: body.genres?.length ?? 0, error: body.error });
    }
    return json({ error: 'unknown job' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
