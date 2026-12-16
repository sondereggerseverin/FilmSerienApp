// Up-Next-Liste aus den lokalen Tabellen zusammenbauen (rein, testbar).

import { showProgress, sortUpNext, type EpisodeRef, type ShowProgress, type WatchEventRef } from './progress.ts';

export const UP_NEXT_SQL = {
  entries: `SELECT le.media_id, le.status, le.last_watched_at, le.up_next_boost, m.title, m.poster_path, m.tv_status, m.next_air_date
      FROM library_entry le LEFT JOIN media_local m ON m.id = le.media_id
     WHERE le.deleted_at IS NULL AND le.media_id LIKE 'tv:%' AND le.status IN ('watching', 'caught_up')`,
  episodes: `SELECT e.media_id, e.episode_id, e.season_no, e.episode_no, e.air_date, e.name FROM episode_local e
     WHERE e.media_id IN (SELECT media_id FROM library_entry WHERE deleted_at IS NULL AND status IN ('watching', 'caught_up'))`,
  events: `SELECT media_id, episode_id, rewatch_no FROM watch_event
     WHERE deleted_at IS NULL AND media_id IN (SELECT media_id FROM library_entry WHERE deleted_at IS NULL AND status IN ('watching', 'caught_up'))`,
};

export interface UpNextEntry {
  media_id: string;
  status: string;
  last_watched_at: string | null;
  up_next_boost: string | null;
  title: string | null;
  poster_path: string | null;
  tv_status: string | null;
  next_air_date: string | null;
}

export interface UpNextRow {
  mediaId: string;
  title: string;
  posterPath: string | null;
  lastWatchedAt: string | null;
  upNextBoost: string | null;
  progress: ShowProgress;
  nextName: string | null;
  /** nächster Sendetermin, wenn aufgeholt */
  nextAirDate: string | null;
  isNew: boolean;
}

export function buildUpNext(
  entries: UpNextEntry[],
  episodes: { media_id: string; episode_id: number; season_no: number; episode_no: number; air_date: string | null; name: string | null }[],
  events: { media_id: string; episode_id: number | null; rewatch_no: number }[],
  today: string,
): { active: UpNextRow[]; waiting: UpNextRow[] } {
  const epsBy = new Map<string, (EpisodeRef & { name: string | null })[]>();
  for (const e of episodes) {
    const l = epsBy.get(e.media_id) ?? [];
    l.push({ id: e.episode_id, seasonNo: e.season_no, episodeNo: e.episode_no, airDate: e.air_date, name: e.name });
    epsBy.set(e.media_id, l);
  }
  const evBy = new Map<string, WatchEventRef[]>();
  for (const e of events) {
    const l = evBy.get(e.media_id) ?? [];
    l.push({ episodeId: e.episode_id, rewatchNo: e.rewatch_no });
    evBy.set(e.media_id, l);
  }
  const rows: UpNextRow[] = entries.map((en) => {
    const eps = epsBy.get(en.media_id) ?? [];
    const progress = showProgress(eps, evBy.get(en.media_id) ?? [], today);
    const nextEp = progress.next ? eps.find((e) => e.id === progress.next!.id) : undefined;
    const upcoming = eps.filter((e) => e.seasonNo > 0 && e.airDate && e.airDate > today).sort((a, b) => (a.airDate! < b.airDate! ? -1 : 1))[0];
    return {
      mediaId: en.media_id,
      title: en.title ?? 'Lädt …',
      posterPath: en.poster_path,
      lastWatchedAt: en.last_watched_at,
      upNextBoost: en.up_next_boost,
      progress,
      nextName: nextEp?.name ?? null,
      nextAirDate: upcoming?.airDate ?? en.next_air_date ?? null,
      isNew: !!en.up_next_boost && (!en.last_watched_at || en.up_next_boost > en.last_watched_at),
    };
  });
  const active = sortUpNext(rows.filter((r) => r.progress.next));
  const waiting = rows
    .filter((r) => !r.progress.next)
    .sort((a, b) => (a.nextAirDate ?? '9999').localeCompare(b.nextAirDate ?? '9999') || a.title.localeCompare(b.title));
  return { active, waiting };
}
