// Reine Tracking-Logik: Status-Ableitung, nächste Episode, Up-Next-Sortierung.
// Keine Abhängigkeit zu React oder zur Datenbank, damit alles unit-testbar ist.

export type LibStatus = 'watchlist' | 'watching' | 'caught_up' | 'completed' | 'on_hold' | 'dropped';

export interface EpisodeRef {
  id: number;
  seasonNo: number;
  episodeNo: number;
  /** ISO-Datum (YYYY-MM-DD) oder null, wenn noch kein Termin bekannt ist. */
  airDate: string | null;
}

export interface WatchEventRef {
  episodeId: number | null;
  rewatchNo: number;
  deleted?: boolean;
}

const ENDED_TV_STATUS = new Set(['Ended', 'Canceled']);

/** Specials (Staffel 0) zählen nicht zum Fortschritt. */
export function isRegular(ep: EpisodeRef): boolean {
  return ep.seasonNo > 0;
}

export function isAired(ep: EpisodeRef, today: string): boolean {
  return ep.airDate !== null && ep.airDate <= today;
}

export function sortEpisodes(eps: EpisodeRef[]): EpisodeRef[] {
  return [...eps].sort((a, b) => a.seasonNo - b.seasonNo || a.episodeNo - b.episodeNo);
}

/** Aktueller Durchlauf = höchste Rewatch-Nummer unter den nicht gelöschten Events. */
export function currentRun(events: WatchEventRef[]): number {
  return events.reduce((max, e) => (e.deleted ? max : Math.max(max, e.rewatchNo)), 0);
}

/** Episoden-IDs, die im aktuellen Durchlauf gesehen wurden. */
export function seenInCurrentRun(events: WatchEventRef[]): Set<number> {
  const run = currentRun(events);
  const seen = new Set<number>();
  for (const e of events) {
    if (!e.deleted && e.rewatchNo === run && e.episodeId !== null) seen.add(e.episodeId);
  }
  return seen;
}

export interface ShowProgress {
  aired: number;
  seen: number;
  /** 0..1 über ausgestrahlte reguläre Episoden. */
  ratio: number;
  next: EpisodeRef | null;
}

export function showProgress(episodes: EpisodeRef[], events: WatchEventRef[], today: string): ShowProgress {
  const seen = seenInCurrentRun(events);
  const aired = sortEpisodes(episodes.filter((e) => isRegular(e) && isAired(e, today)));
  const seenCount = aired.filter((e) => seen.has(e.id)).length;
  const next = aired.find((e) => !seen.has(e.id)) ?? null;
  return { aired: aired.length, seen: seenCount, ratio: aired.length ? seenCount / aired.length : 0, next };
}

export interface StatusInput {
  kind: 'movie' | 'tv';
  current: LibStatus;
  statusManual: boolean;
  hasEvents: boolean;
  /** Nur für Serien. */
  progress?: ShowProgress;
  tvStatus?: string | null;
}

/**
 * Leitet den Status aus den Events ab. On Hold und Dropped setzt nur der Nutzer
 * (statusManual = true); sie werden nie automatisch überschrieben.
 */
export function deriveStatus(input: StatusInput): LibStatus {
  if (input.statusManual) return input.current;
  if (!input.hasEvents) return 'watchlist';
  if (input.kind === 'movie') return 'completed';
  const p = input.progress;
  if (!p || p.seen < p.aired) return 'watching';
  return input.tvStatus && ENDED_TV_STATUS.has(input.tvStatus) ? 'completed' : 'caught_up';
}

/** Alle ausgestrahlten, noch ungesehenen Episoden bis einschließlich `until` ("Bis hierhin gesehen"). */
export function episodesUpTo(episodes: EpisodeRef[], events: WatchEventRef[], until: EpisodeRef, today: string): EpisodeRef[] {
  const seen = seenInCurrentRun(events);
  return sortEpisodes(episodes).filter(
    (e) =>
      isRegular(e) &&
      isAired(e, today) &&
      !seen.has(e.id) &&
      (e.seasonNo < until.seasonNo || (e.seasonNo === until.seasonNo && e.episodeNo <= until.episodeNo)),
  );
}

export interface UpNextItem {
  mediaId: string;
  lastWatchedAt: string | null;
  upNextBoost: string | null;
}

/** Smart Sorting: neueste Aktivität zuerst; eine neu erschienene Folge zählt wie Aktivität. */
export function upNextSortKey(item: UpNextItem): string {
  const a = item.lastWatchedAt ?? '';
  const b = item.upNextBoost ?? '';
  return a > b ? a : b;
}

export function sortUpNext<T extends UpNextItem>(items: T[]): T[] {
  return [...items].sort((x, y) => upNextSortKey(y).localeCompare(upNextSortKey(x)));
}

/** "S02E05" */
export function episodeCode(ep: Pick<EpisodeRef, 'seasonNo' | 'episodeNo'>): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `S${pad(ep.seasonNo)}E${pad(ep.episodeNo)}`;
}
