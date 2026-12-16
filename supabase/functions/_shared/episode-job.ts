// Episoden-Job: erkennt neu ausgestrahlte Folgen verfolgter Serien, setzt up_next_boost
// (Smart Sorting) und verschickt Push-Benachrichtigungen über den Expo-Push-Dienst.

import type { Json, Sql, Tmdb } from './tmdb-cache.ts';

export interface JobDeps {
  sql: Sql;
  tmdb: Tmdb;
  fetchImpl?: typeof fetch;
  now?: Date;
  /** Zeitzone für Ruhezeiten */
  timeZone?: string;
}

const EXPO_PUSH = 'https://exp.host/--/api/v2/push/send';
const pad = (n: number) => String(n).padStart(2, '0');

/** Ruhezeit 22–8 Uhr in der Zeitzone des Nutzers: Pushes werden auf den nächsten Lauf verschoben. */
export function isQuietHour(now: Date, timeZone = 'Europe/Zurich'): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value);
  return h >= 22 || h < 8;
}

export async function runEpisodeJob(deps: JobDeps) {
  const { sql, tmdb } = deps;
  const now = deps.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const shows = await sql<{ media_id: string }>`
    select distinct media_id from public.library_entry
     where deleted_at is null and media_id like 'tv:%' and status in ('watching', 'caught_up', 'completed')`;

  let newEpisodes = 0;
  let pushes = 0;
  const quiet = isQuietHour(now, deps.timeZone);

  for (const { media_id } of shows) {
    let d: Json;
    try {
      d = await tmdb.raw(`/tv/${media_id.slice(3)}`, new URLSearchParams(), 'de-CH');
    } catch (e) {
      console.warn('Serie nicht abrufbar', media_id, (e as Error).message);
      continue;
    }
    const last = d.last_episode_to_air as Json | null;
    const [state] = await sql<{ last_air_date: string | null }>`select last_air_date::text from cache.show_state where media_id = ${media_id}`;
    await sql`
      insert into cache.show_state (media_id, last_air_date, next_air_date, tv_status, checked_at)
      values (${media_id}, ${last?.air_date ?? null}, ${d.next_episode_to_air?.air_date ?? null}, ${d.status ?? null}, now())
      on conflict (media_id) do update set last_air_date = excluded.last_air_date, next_air_date = excluded.next_air_date,
        tv_status = excluded.tv_status, checked_at = excluded.checked_at`;

    // Erste Prüfung legt nur den Stand fest; neu ist nur, was danach und bis heute ausgestrahlt wurde.
    if (!state || !last?.air_date || last.air_date > today || (state.last_air_date && last.air_date <= state.last_air_date)) continue;
    newEpisodes++;

    const code = `S${pad(last.season_number)}E${pad(last.episode_number)}`;
    const users = await sql<{ user_id: string; notify: boolean }>`
      update public.library_entry le set up_next_boost = ${last.air_date}::timestamptz
       where le.media_id = ${media_id} and le.deleted_at is null and le.status in ('caught_up', 'completed', 'watching')
       returning le.user_id, coalesce((select notify_episodes from public.profile p where p.user_id = le.user_id), true) as notify`;

    if (quiet) continue;
    for (const u of users.filter((x) => x.notify)) {
      const key = `ep:${media_id}:${code}`;
      const inserted = await sql`insert into cache.notification_sent (user_id, key) values (${u.user_id}, ${key}) on conflict do nothing returning key`;
      if (!inserted.length) continue;
      const devices = await sql<{ token: string }>`select token from public.push_device where user_id = ${u.user_id}`;
      if (!devices.length) continue;
      const res = await (deps.fetchImpl ?? fetch)(EXPO_PUSH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(
          devices.map((dev) => ({
            to: dev.token,
            title: d.name,
            body: `Neue Folge: ${code}${last.name ? ` · ${last.name}` : ''}`,
            data: { mediaId: media_id },
            sound: 'default',
          })),
        ),
      });
      if (res.ok) pushes += devices.length;
      else {
        // Bei Fehler erneut versuchen dürfen
        await sql`delete from cache.notification_sent where user_id = ${u.user_id} and key = ${key}`;
      }
    }
  }
  return { shows: shows.length, newEpisodes, pushes, quiet };
}
