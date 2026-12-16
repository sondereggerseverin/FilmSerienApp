import type { TmdbFetch } from '../data/media';
import { supabase } from './supabase';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
export const TMDB_IMAGE = 'https://image.tmdb.org/t/p';

export const img = (path: string | null | undefined, size: 'w92' | 'w154' | 'w185' | 'w342' | 'w500' | 'w780' | 'original' = 'w342') =>
  path ? `${TMDB_IMAGE}/${size}${path}` : undefined;

let lang = 'de-CH';
export function setTmdbLanguage(l: string) {
  lang = l;
}

/** Ruft den TMDB-Proxy (Edge Function) auf. Der API-Token bleibt auf dem Server. */
export const tmdb: TmdbFetch = async <T,>(path: string, params: Record<string, string | number> = {}): Promise<T> => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Nicht angemeldet');
  const qs = new URLSearchParams({ path, lang, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  const res = await fetch(`${SUPABASE_URL}/functions/v1/tmdb?${qs}`, {
    headers: { Authorization: `Bearer ${token}`, apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' },
  });
  if (!res.ok) throw new Error(res.status === 404 ? 'Nicht gefunden' : `TMDB-Proxy ${res.status}`);
  return (await res.json()) as T;
};

/** Empfehlungen auf dem Server neu berechnen lassen. */
export async function requestRecs(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return;
  await fetch(`${SUPABASE_URL}/functions/v1/recs`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' },
  });
}
