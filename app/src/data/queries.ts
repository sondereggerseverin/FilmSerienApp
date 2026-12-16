// Lesende SQL-Abfragen als reine Funktionen (sql + params), damit sie in Tests gegen SQLite laufen.

import type { LibStatus } from './progress.ts';

export interface Query {
  sql: string;
  params: unknown[];
}

export type Availability = 'all' | 'subs' | 'free' | 'rent_buy';
export type LibrarySort = 'added' | 'title' | 'rating' | 'release' | 'runtime' | 'last_watched';

export interface LibraryFilter {
  statuses?: LibStatus[];
  kind?: 'movie' | 'tv';
  availability?: Availability;
  /** nur bei 'subs': einzelner Dienst (alle TMDB-Varianten-IDs, z. B. Netflix und Netflix mit Werbung) */
  providerIds?: number[];
  maxRuntime?: number;
  genreId?: number;
  yearFrom?: number;
  yearTo?: number;
  /** TMDB-Bewertung 0..10 */
  minVote?: number;
  favoritesOnly?: boolean;
  search?: string;
  sort?: LibrarySort;
}

export interface LibraryRow {
  media_id: string;
  status: LibStatus;
  rating: number | null;
  is_favorite: number;
  added_at: string;
  last_watched_at: string | null;
  kind: string | null;
  title: string | null;
  poster_path: string | null;
  release_date: string | null;
  runtime_min: number | null;
  vote_avg: number | null;
  genre_ids: string | null;
  on_subs: number | null;
  providers: string | null;
}

const SORT_SQL: Record<LibrarySort, string> = {
  added: 'le.added_at DESC',
  title: 'm.title COLLATE NOCASE ASC',
  rating: 'COALESCE(le.rating, -1) DESC, m.vote_avg DESC',
  release: 'm.release_date DESC',
  runtime: 'm.runtime_min ASC',
  last_watched: 'le.last_watched_at DESC',
};

/** Bibliothek bzw. Watchlist mit allen Filtern. Startet bei library_entry (klein) und prüft per Index. */
export function libraryQuery(f: LibraryFilter): Query {
  const where = ['le.deleted_at IS NULL'];
  const params: unknown[] = [];
  if (f.statuses?.length) {
    where.push(`le.status IN (${f.statuses.map(() => '?').join(', ')})`);
    params.push(...f.statuses);
  }
  if (f.kind) {
    where.push('le.media_id LIKE ?');
    params.push(`${f.kind}:%`);
  }
  if (f.availability === 'subs') {
    if (f.providerIds?.length) {
      // einzelner Dienst: in den gespeicherten Angeboten suchen
      where.push(`EXISTS (SELECT 1 FROM json_each(a.providers) j WHERE json_extract(j.value, '$.providerId') IN (${f.providerIds.map(() => '?').join(', ')}) AND json_extract(j.value, '$.kind') = 'flatrate')`);
      params.push(...f.providerIds);
    } else where.push('a.on_subs = 1');
  }
  if (f.availability === 'free') where.push('a.is_free = 1');
  if (f.availability === 'rent_buy') where.push('a.rent_buy = 1');
  if (f.maxRuntime) {
    where.push('m.runtime_min IS NOT NULL AND m.runtime_min <= ?');
    params.push(f.maxRuntime);
  }
  if (f.genreId !== undefined) {
    where.push('EXISTS (SELECT 1 FROM json_each(m.genre_ids) g WHERE g.value = ?)');
    params.push(f.genreId);
  }
  if (f.yearFrom) {
    where.push("CAST(substr(m.release_date, 1, 4) AS INTEGER) >= ?");
    params.push(f.yearFrom);
  }
  if (f.yearTo) {
    where.push("CAST(substr(m.release_date, 1, 4) AS INTEGER) <= ?");
    params.push(f.yearTo);
  }
  if (f.minVote) {
    where.push('m.vote_avg >= ?');
    params.push(f.minVote);
  }
  if (f.favoritesOnly) where.push('le.is_favorite = 1');
  if (f.search?.trim()) {
    where.push('(m.title LIKE ? OR m.original_title LIKE ?)');
    params.push(`%${f.search.trim()}%`, `%${f.search.trim()}%`);
  }
  const sql = `SELECT le.media_id, le.status, le.rating, le.is_favorite, le.added_at, le.last_watched_at,
      m.kind, m.title, m.poster_path, m.release_date, m.runtime_min, m.vote_avg, m.genre_ids, a.on_subs, a.providers
    FROM library_entry le
    LEFT JOIN media_local m ON m.id = le.media_id
    LEFT JOIN my_availability a ON a.media_id = le.media_id
    WHERE ${where.join(' AND ')}
    ORDER BY ${SORT_SQL[f.sort ?? 'added']}, le.media_id`;
  return { sql, params };
}

/** Zufalls-Picker gegen Entscheidungsmüdigkeit; `rand` ist injizierbar für Tests. */
export function pickRandom<T>(rows: T[], rand: () => number = Math.random): T | null {
  if (!rows.length) return null;
  return rows[Math.floor(rand() * rows.length)] ?? null;
}

export interface CalendarRow {
  media_id: string;
  title: string | null;
  poster_path: string | null;
  episode_id: number;
  season_no: number;
  episode_no: number;
  name: string | null;
  air_date: string;
  seen: number;
}

/** Kommende (und kürzlich erschienene) Folgen verfolgter Serien zwischen `from` und `to` (inklusive). */
export function calendarQuery(from: string, to: string): Query {
  return {
    sql: `SELECT e.media_id, m.title, m.poster_path, e.episode_id, e.season_no, e.episode_no, e.name, e.air_date,
        EXISTS (SELECT 1 FROM watch_event w WHERE w.media_id = e.media_id AND w.episode_id = e.episode_id AND w.deleted_at IS NULL) AS seen
      FROM episode_local e
      JOIN library_entry le ON le.media_id = e.media_id AND le.deleted_at IS NULL AND le.status NOT IN ('dropped')
      LEFT JOIN media_local m ON m.id = e.media_id
      WHERE e.air_date BETWEEN ? AND ? AND e.season_no > 0
      ORDER BY e.air_date, m.title, e.season_no, e.episode_no`,
    params: [from, to],
  };
}

/** Filme der Watchlist mit Release-Datum im Zeitraum (Kinostart laut TMDB). */
export function movieReleasesQuery(from: string, to: string): Query {
  return {
    sql: `SELECT le.media_id, m.title, m.poster_path, m.release_date FROM library_entry le
      JOIN media_local m ON m.id = le.media_id
      WHERE le.deleted_at IS NULL AND le.media_id LIKE 'movie:%' AND m.release_date BETWEEN ? AND ?
      ORDER BY m.release_date`,
    params: [from, to],
  };
}

/** Titel, die in Empfehlungen nie auftauchen dürfen: alles in der Bibliothek und alles mit negativem Feedback. */
export const EXCLUDED_IDS_SQL = `SELECT media_id FROM library_entry WHERE deleted_at IS NULL
  UNION SELECT media_id FROM feedback WHERE kind IN ('hide', 'not_interested', 'thumbs_down')`;

export interface RecRow {
  media_id: string;
  rail: string;
  score: number;
  reason: string;
  parts: string | null;
  title: string | null;
  poster_path: string | null;
  on_subs: number | null;
  providers: string | null;
}

/** Eine Empfehlungs-Rail, lokal gefiltert (keine toten Empfehlungen, auch offline). */
export function railQuery(rail: string, onlySubs: boolean, limit = 20): Query {
  return {
    // Verfügbarkeit: lokal frischer Stand, sonst die vom Server mitberechnete (parts.onSubs)
    sql: `SELECT r.media_id, r.rail, r.score, r.reason, r.parts, m.title, m.poster_path, a.on_subs, a.providers
      FROM rec_candidate r
      LEFT JOIN media_local m ON m.id = r.media_id
      LEFT JOIN my_availability a ON a.media_id = r.media_id
      WHERE r.rail = ? AND r.media_id NOT IN (${EXCLUDED_IDS_SQL})
        ${onlySubs ? "AND COALESCE(a.on_subs, json_extract(r.parts, '$.onSubs')) IN (1, 'true')" : ''}
      ORDER BY r.score DESC LIMIT ?`,
    params: [rail, limit],
  };
}

/** Vorhandene Rails in fester Reihenfolge: Für dich, Weil du …, Versteckte Perlen. */
export const RAILS_SQL = `SELECT rail, COUNT(*) AS n, MAX(generated_at) AS generated_at FROM rec_candidate GROUP BY rail
  ORDER BY CASE WHEN rail = 'for_you' THEN 0 WHEN rail LIKE 'because:%' THEN 1 ELSE 2 END, MAX(score) DESC`;
