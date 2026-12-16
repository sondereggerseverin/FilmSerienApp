import { db } from './powersync/db';
import { supabase } from './supabase';

const FUNCTION_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/tmdb`;
export const TMDB_IMAGE = 'https://image.tmdb.org/t/p';

/** Ruft den TMDB-Proxy auf. Der API-Token bleibt auf dem Server. */
export async function tmdb<T = Record<string, unknown>>(
  path: string,
  params: Record<string, string | number> = {},
  lang = 'de-CH',
): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Nicht angemeldet');
  const qs = new URLSearchParams({ path, lang, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  const res = await fetch(`${FUNCTION_URL}?${qs}`, {
    headers: { Authorization: `Bearer ${token}`, apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' },
  });
  if (!res.ok) throw new Error(`TMDB-Proxy ${res.status}`);
  return (await res.json()) as T;
}

interface TvDetails {
  id: number;
  name: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  first_air_date: string | null;
  episode_run_time: number[];
  status: string;
  next_episode_to_air: { air_date: string | null } | null;
  genres: { id: number }[];
  vote_average: number;
  vote_count: number;
  seasons: { season_number: number }[];
  external_ids?: { imdb_id: string | null; tvdb_id: number | null };
}

interface SeasonDetails {
  episodes: {
    id: number;
    season_number: number;
    episode_number: number;
    name: string;
    overview: string;
    still_path: string | null;
    air_date: string | null;
    runtime: number | null;
  }[];
}

/**
 * Lädt eine Serie mit allen Staffeln in den lokalen Cache (media_local, episode_local),
 * damit Up Next, Fortschritt und Episodenlisten offline funktionieren.
 */
export async function cacheShow(tmdbId: number, lang = 'de-CH'): Promise<void> {
  const show = await tmdb<TvDetails>(`/tv/${tmdbId}`, { append_to_response: 'external_ids' }, lang);
  const seasons = await Promise.all(
    show.seasons.map((s) => tmdb<SeasonDetails>(`/tv/${tmdbId}/season/${s.season_number}`, {}, lang)),
  );
  const mediaId = `tv:${tmdbId}`;
  const now = new Date().toISOString();
  await db.writeTransaction(async (tx) => {
    await tx.execute('DELETE FROM media_local WHERE id = ?', [mediaId]);
    await tx.execute(
      `INSERT INTO media_local (id, kind, tmdb_id, imdb_id, tvdb_id, title, overview, poster_path, backdrop_path,
         release_date, runtime_min, tv_status, next_air_date, genre_ids, vote_avg, vote_count, fetched_at)
       VALUES (?, 'tv', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        mediaId, show.id, show.external_ids?.imdb_id ?? null, show.external_ids?.tvdb_id ?? null, show.name,
        show.overview, show.poster_path, show.backdrop_path, show.first_air_date, show.episode_run_time[0] ?? null,
        show.status, show.next_episode_to_air?.air_date ?? null, JSON.stringify(show.genres.map((g) => g.id)),
        show.vote_average, show.vote_count, now,
      ],
    );
    await tx.execute('DELETE FROM episode_local WHERE media_id = ?', [mediaId]);
    for (const season of seasons) {
      for (const e of season.episodes) {
        await tx.execute(
          `INSERT INTO episode_local (id, media_id, episode_id, season_no, episode_no, name, overview, still_path, air_date, runtime_min)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [String(e.id), mediaId, e.id, e.season_number, e.episode_number, e.name, e.overview, e.still_path, e.air_date, e.runtime],
        );
      }
    }
  });
}
