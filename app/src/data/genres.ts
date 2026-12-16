// TMDB-Genre-IDs (stabil) mit deutschen Namen; erspart einen Netzaufruf und funktioniert offline.
export const GENRES: Record<number, string> = {
  28: 'Action', 12: 'Abenteuer', 16: 'Animation', 35: 'Komödie', 80: 'Krimi', 99: 'Dokumentarfilm', 18: 'Drama',
  10751: 'Familie', 14: 'Fantasy', 36: 'Historie', 27: 'Horror', 10402: 'Musik', 9648: 'Mystery', 10749: 'Liebesfilm',
  878: 'Science-Fiction', 10770: 'TV-Film', 53: 'Thriller', 10752: 'Kriegsfilm', 37: 'Western',
  10759: 'Action & Abenteuer', 10762: 'Kinder', 10763: 'News', 10764: 'Reality', 10765: 'Sci-Fi & Fantasy',
  10766: 'Soap', 10767: 'Talk', 10768: 'Krieg & Politik',
};

export const genreName = (id: number) => GENRES[id] ?? `Genre ${id}`;

/** Häufigste Genres einer Ergebnisliste (für Filter-Chips). */
export function topGenres(rows: { genre_ids: string | null }[], n = 12): number[] {
  const count = new Map<number, number>();
  for (const r of rows) {
    if (!r.genre_ids) continue;
    try {
      for (const g of JSON.parse(r.genre_ids) as number[]) count.set(g, (count.get(g) ?? 0) + 1);
    } catch {
      /* defekte Zeile ignorieren */
    }
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, n).map(([g]) => g);
}

export interface Mood {
  key: string;
  label: string;
  movie: Record<string, string | number>;
  tv: Record<string, string | number>;
}

/** Stimmungs-Filter als TMDB-Discover-Parameter ("|" = oder). */
export const MOODS: Mood[] = [
  { key: 'short', label: 'Kurz & gut', movie: { 'with_runtime.lte': 100, 'vote_average.gte': 7 }, tv: { 'with_runtime.lte': 30, 'vote_average.gte': 7.5 } },
  { key: 'light', label: 'Leicht', movie: { with_genres: '35|16|10751' }, tv: { with_genres: '35|16' } },
  { key: 'tense', label: 'Spannend', movie: { with_genres: '53|80|9648' }, tv: { with_genres: '80|9648|10759' } },
  { key: 'deep', label: 'Zum Nachdenken', movie: { with_genres: '18|99|36' }, tv: { with_genres: '18|99' } },
  { key: 'epic', label: 'Große Welten', movie: { with_genres: '878|14|12' }, tv: { with_genres: '10765' } },
  { key: 'love', label: 'Romantisch', movie: { with_genres: '10749' }, tv: { with_genres: '10749|18' } },
];

/** Discover-Parameter für eine Stimmung, optional auf eigene Abos beschränkt. */
export function moodParams(mood: Mood, kind: 'movie' | 'tv', region: string, providerIds: number[], onlySubs: boolean): Record<string, string | number> {
  const p: Record<string, string | number> = { ...mood[kind], sort_by: 'popularity.desc', 'vote_count.gte': kind === 'movie' ? 200 : 100, watch_region: region };
  if (onlySubs && providerIds.length) {
    p.with_watch_providers = providerIds.join('|');
    p.with_watch_monetization_types = 'flatrate';
  }
  return p;
}
