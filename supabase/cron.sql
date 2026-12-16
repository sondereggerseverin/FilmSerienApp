-- Zeitpläne für die Hintergrund-Jobs. Einmalig im SQL-Editor ausführen, nachdem
-- <projekt-ref>, <CRON_SECRET> und <SERVICE_ROLE_KEY> ersetzt sind (CRON_SECRET auch als Function-Secret setzen).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('episodes', '0 */6 * * *', $$
  select net.http_post('https://<projekt-ref>.supabase.co/functions/v1/jobs?job=episodes',
    headers => '{"x-cron-secret": "<CRON_SECRET>"}'::jsonb, timeout_milliseconds => 300000) $$);

-- recs verlangt ein gültiges JWT (verify_jwt): der service_role-Key ist eines.
select cron.schedule('recs', '30 3 * * *', $$
  select net.http_post('https://<projekt-ref>.supabase.co/functions/v1/recs?all=1',
    headers => '{"x-cron-secret": "<CRON_SECRET>", "Authorization": "Bearer <SERVICE_ROLE_KEY>"}'::jsonb,
    timeout_milliseconds => 300000) $$);

select cron.schedule('cache-cleanup', '0 4 * * 0', $$
  select net.http_post('https://<projekt-ref>.supabase.co/functions/v1/jobs?job=cleanup',
    headers => '{"x-cron-secret": "<CRON_SECRET>"}'::jsonb) $$);
