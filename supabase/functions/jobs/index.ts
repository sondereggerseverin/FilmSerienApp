// Hintergrund-Jobs, aufgerufen von pg_cron (siehe supabase/cron.sql).
//  POST /functions/v1/jobs?job=episodes   Header x-cron-secret

import postgres from 'npm:postgres@3.4.7';
import { CORS, json } from '../_shared/http.ts';
import { runEpisodeJob } from '../_shared/episode-job.ts';
import { createTmdb } from '../_shared/tmdb-cache.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const tmdb = createTmdb({ sql, token: Deno.env.get('TMDB_READ_TOKEN') ?? '', rate: 20 });
const cronSecret = Deno.env.get('CRON_SECRET');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) return json({ error: 'forbidden' }, 403);
  const job = new URL(req.url).searchParams.get('job');
  try {
    if (job === 'episodes') return json(await runEpisodeJob({ sql, tmdb }));
    if (job === 'cleanup') {
      const r = await sql`delete from cache.tmdb_response where stale_after < now() - interval '30 days'`;
      return json({ deleted: r.count });
    }
    return json({ error: 'unknown job' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
