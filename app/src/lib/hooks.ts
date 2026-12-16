import { useQuery } from '@powersync/react-native';

export interface ProfileRow {
  id: string;
  region: string;
  ui_lang: string;
  rating_scale: 'stars5' | 'ten';
  spoiler_protect: number;
  notify_episodes: number;
  notify_available: number;
  onboarded_at: string | null;
}

export function useProfile(): ProfileRow | null {
  const { data } = useQuery<ProfileRow>('SELECT * FROM profile LIMIT 1');
  return data[0] ?? null;
}

export function useRegion(): string {
  return useProfile()?.region ?? 'CH';
}

/** Eigene Abos als Set von TMDB-Provider-IDs (alle Varianten). */
export function useMyProviders(region: string): Set<number> {
  const { data } = useQuery<{ provider_id: number }>('SELECT provider_id FROM user_provider WHERE region = ?', [region]);
  return new Set(data.map((d) => d.provider_id));
}

export function useEntry(mediaId: string) {
  const { data } = useQuery<{
    id: string; status: string; status_manual: number; rating: number | null; is_favorite: number; notes: string | null; rewatch_count: number;
  }>('SELECT id, status, status_manual, rating, is_favorite, notes, rewatch_count FROM library_entry WHERE media_id = ? AND deleted_at IS NULL', [mediaId]);
  return data[0] ?? null;
}

export const STATUS_LABEL: Record<string, string> = {
  watchlist: 'Watchlist',
  watching: 'Am Schauen',
  caught_up: 'Aufgeholt',
  completed: 'Abgeschlossen',
  on_hold: 'Pausiert',
  dropped: 'Abgebrochen',
};
