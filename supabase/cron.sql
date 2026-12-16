-- Zeitpläne für die Hintergrund-Jobs (pg_cron + pg_net). Geheimnisse kommen aus Supabase Vault:
--   cron_secret   schützt die Job-Endpunkte (wird von der Edge Function ebenfalls aus Vault gelesen)
--   project_url   z. B. https://<ref>.supabase.co
--   anon_key      öffentlicher anon-Key (erfüllt verify_jwt; die eigentliche Prüfung macht cron_secret)
-- Einmalig ausführen; erneutes Ausführen ersetzt die Zeitpläne.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.call_job(job text) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/recs?job=' || job,
    headers := jsonb_build_object(
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'anon_key'),
      'Content-Type', 'application/json'),
    timeout_milliseconds := 300000)
$$;
revoke all on function public.call_job(text) from public, anon, authenticated;

select cron.schedule('episodes', '0 */6 * * *', $$ select public.call_job('episodes') $$);
select cron.schedule('recs', '30 3 * * *', $$ select public.call_job('recs') $$);
select cron.schedule('cache-cleanup', '0 4 * * 0', $$ select public.call_job('cleanup') $$);
