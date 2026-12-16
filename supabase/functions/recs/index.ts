// Empfehlungen neu berechnen.
//  POST /functions/v1/recs            mit Nutzer-JWT: nur für diesen Nutzer (vom Gerät nach 10 neuen Signalen)
//  POST /functions/v1/recs?all=1      mit CRON_SECRET im Header x-cron-secret: alle in 30 Tagen aktiven Nutzer (nächtlich)

import postgres from 'npm:postgres@3.4.7';
import { CORS, json, userIdFromRequest } from '../_shared/http.ts';
import { generateRecs } from '../_shared/recs-pipeline.ts';
import { createTmdb } from '../_shared/tmdb-cache.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 5 });
const tmdb = createTmdb({ sql, token: Deno.env.get('TMDB_READ_TOKEN') ?? '' });
const cronSecret = Deno.env.get('CRON_SECRET');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const url = new URL(req.url);
  try {
    if (url.searchParams.get('all') === '1') {
      if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) return json({ error: 'forbidden' }, 403);
      const users = await sql<{ user_id: string }[]>`
        select distinct user_id from public.watch_event where created_at > now() - interval '30 days'
        union select distinct user_id from public.library_entry where updated_at > now() - interval '30 days'`;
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
    const userId = userIdFromRequest(req);
    if (!userId) return json({ error: 'unauthorized' }, 401);
    return json(await generateRecs({ sql, tmdb }, userId));
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
