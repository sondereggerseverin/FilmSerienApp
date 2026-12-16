// Import-Adapter für Letterboxd, IMDb und TV Time: Dateien lesen, Titel bei TMDB zuordnen,
// Vorschau mit Konflikten erzeugen und bestätigte Einträge lokal anlegen.

import { unzipSync, strFromU8 } from 'fflate';
import { parseCsv } from './csv.ts';
import { ensureEntry, recomputeStatus } from './library.ts';
import { cacheTitle, type TmdbFetch } from './media.ts';
import type { Ctx } from './tx.ts';

export type ImportSource = 'letterboxd' | 'imdb' | 'tvtime';

export interface ImportItem {
  source: ImportSource;
  kind: 'movie' | 'tv' | null;
  title: string;
  year: number | null;
  imdbId?: string;
  tvdbId?: number;
  season?: number;
  episode?: number;
  /** ISO-Zeit oder null (Datum unbekannt) */
  watchedAt: string | null;
  precision: 'exact' | 'day' | 'unknown';
  /** 1..10 */
  rating: number | null;
  watched: boolean;
  watchlist: boolean;
  rewatch: boolean;
}

export interface ParseResult {
  source: ImportSource;
  items: ImportItem[];
  warnings: string[];
}

const toYear = (s: string | undefined) => {
  const n = Number((s ?? '').slice(0, 4));
  return Number.isFinite(n) && n > 1800 ? n : null;
};
const dayIso = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? `${s.slice(0, 10)}T12:00:00.000Z` : null);

/** Dateien aus einer ZIP (oder einzelne CSV) als Name -> Text. */
export function readFiles(name: string, bytes: Uint8Array): Record<string, string> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const entries = unzipSync(bytes);
    const out: Record<string, string> = {};
    for (const [path, data] of Object.entries(entries)) {
      if (path.toLowerCase().endsWith('.csv')) out[path.split('/').pop()!.toLowerCase()] = strFromU8(data);
    }
    return out;
  }
  return { [name.split('/').pop()!.toLowerCase()]: strFromU8(bytes) };
}

export function detectSource(files: Record<string, string>): ImportSource | null {
  const names = Object.keys(files);
  const headers = Object.values(files).map((t) => t.split(/\r?\n/, 1)[0] ?? '');
  if (headers.some((h) => /Letterboxd URI/i.test(h))) return 'letterboxd';
  if (headers.some((h) => /^﻿?"?Const"?,/i.test(h) || /,"?Your Rating"?,/i.test(h))) return 'imdb';
  if (names.some((n) => /seen_episode|tracking-prod-records|followed_tv_show|user_tv_show_data/.test(n))) return 'tvtime';
  if (headers.some((h) => /episode_season_number|tv_show_name/i.test(h))) return 'tvtime';
  return null;
}

// ------------------------------------ Letterboxd ------------------------------------

export function parseLetterboxd(files: Record<string, string>): ParseResult {
  const items: ImportItem[] = [];
  const ratings = new Map<string, number>();
  for (const r of parseCsv(files['ratings.csv'] ?? '')) {
    const v = Number(r.Rating);
    if (v > 0) ratings.set(`${r.Name}|${r.Year}`, Math.round(v * 2));
  }
  const inDiary = new Set<string>();
  for (const r of parseCsv(files['diary.csv'] ?? '')) {
    inDiary.add(`${r.Name}|${r.Year}`);
    const rating = Number(r.Rating) > 0 ? Math.round(Number(r.Rating) * 2) : ratings.get(`${r.Name}|${r.Year}`) ?? null;
    const watchedAt = dayIso(r['Watched Date']);
    items.push({
      source: 'letterboxd', kind: 'movie', title: r.Name, year: toYear(r.Year), watchedAt,
      precision: watchedAt ? 'day' : 'unknown', rating, watched: true, watchlist: false, rewatch: /^yes$/i.test(r.Rewatch ?? ''),
    });
  }
  for (const r of parseCsv(files['watched.csv'] ?? '')) {
    if (inDiary.has(`${r.Name}|${r.Year}`)) continue;
    items.push({
      source: 'letterboxd', kind: 'movie', title: r.Name, year: toYear(r.Year), watchedAt: null, precision: 'unknown',
      rating: ratings.get(`${r.Name}|${r.Year}`) ?? null, watched: true, watchlist: false, rewatch: false,
    });
  }
  for (const r of parseCsv(files['watchlist.csv'] ?? '')) {
    items.push({ source: 'letterboxd', kind: 'movie', title: r.Name, year: toYear(r.Year), watchedAt: null, precision: 'unknown', rating: null, watched: false, watchlist: true, rewatch: false });
  }
  const warnings = items.length ? [] : ['Keine Letterboxd-Einträge gefunden (erwartet: diary.csv, watched.csv, ratings.csv, watchlist.csv).'];
  return { source: 'letterboxd', items, warnings };
}

// ------------------------------------ IMDb ------------------------------------

const IMDB_TV = /TV (Series|Mini Series|Mini-Series)|tvSeries|tvMiniSeries/i;
const IMDB_SKIP = /TV Episode|tvEpisode|Video Game|videoGame|Podcast/i;

export function parseImdb(files: Record<string, string>): ParseResult {
  const items: ImportItem[] = [];
  let skipped = 0;
  for (const [name, text] of Object.entries(files)) {
    const isWatchlist = /watchlist/i.test(name);
    for (const r of parseCsv(text)) {
      const type = r['Title Type'] ?? '';
      if (IMDB_SKIP.test(type)) {
        skipped++;
        continue;
      }
      const rating = Number(r['Your Rating']);
      const hasRating = rating >= 1 && rating <= 10;
      items.push({
        source: 'imdb', kind: IMDB_TV.test(type) ? 'tv' : 'movie', title: r.Title, year: toYear(r.Year), imdbId: r.Const,
        // "Date Rated" ist nicht das Sehdatum: deshalb ohne Datum
        watchedAt: null, precision: 'unknown', rating: hasRating ? rating : null,
        watched: !isWatchlist && hasRating, watchlist: isWatchlist, rewatch: false,
      });
    }
  }
  return { source: 'imdb', items, warnings: skipped ? [`${skipped} Einträge übersprungen (Episoden, Spiele, Podcasts).`] : [] };
}

// ------------------------------------ TV Time ------------------------------------

const ALIAS = {
  show: ['tv_show_name', 'series_name', 'show_name', 'show', 'title', 'name'],
  season: ['episode_season_number', 'season_number', 'season'],
  episode: ['episode_number', 'number', 'episode'],
  date: ['created_at', 'watched_at', 'seen_at', 'updated_at', 'date'],
  tvdb: ['tv_show_id', 'tvdb_id', 'series_id', 'show_id'],
};

const pick = (r: Record<string, string>, keys: string[]) => {
  for (const k of keys) {
    const hit = Object.keys(r).find((x) => x.toLowerCase() === k);
    if (hit && r[hit] !== '') return r[hit];
  }
  return undefined;
};

/**
 * TV-Time-Exporte (DSGVO-Auskunft) unterscheiden sich je nach Jahr. Der Parser erkennt Spalten
 * über Aliasnamen; Zeilen mit Staffel und Folge zählen als gesehene Episoden, gefolgte Serien
 * ohne Episoden landen auf der Watchlist.
 */
export function parseTvTime(files: Record<string, string>): ParseResult {
  const items: ImportItem[] = [];
  const warnings: string[] = [];
  const followed = new Map<string, ImportItem>();
  const seenShows = new Set<string>();
  for (const [name, text] of Object.entries(files)) {
    const rows = parseCsv(text);
    if (!rows.length) continue;
    let used = 0;
    for (const r of rows) {
      const show = pick(r, ALIAS.show);
      if (!show) continue;
      const tvdbRaw = pick(r, ALIAS.tvdb);
      const tvdbId = tvdbRaw && /^\d+$/.test(tvdbRaw) ? Number(tvdbRaw) : undefined;
      const season = Number(pick(r, ALIAS.season));
      const episode = Number(pick(r, ALIAS.episode));
      if (Number.isInteger(season) && Number.isInteger(episode) && season >= 0 && episode > 0) {
        const raw = pick(r, ALIAS.date);
        const t = raw ? Date.parse(raw.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? '' : 'Z')) : NaN;
        items.push({
          source: 'tvtime', kind: 'tv', title: show, year: null, tvdbId, season, episode,
          watchedAt: Number.isFinite(t) ? new Date(t).toISOString() : null, precision: Number.isFinite(t) ? 'exact' : 'unknown',
          rating: null, watched: true, watchlist: false, rewatch: false,
        });
        seenShows.add(show.toLowerCase());
        used++;
      } else if (/follow|user_tv_show/.test(name)) {
        followed.set(show.toLowerCase(), {
          source: 'tvtime', kind: 'tv', title: show, year: null, tvdbId, watchedAt: null, precision: 'unknown',
          rating: null, watched: false, watchlist: true, rewatch: false,
        });
        used++;
      }
    }
    if (!used) warnings.push(`${name}: keine bekannten Spalten erkannt, übersprungen.`);
  }
  for (const [k, it] of followed) if (!seenShows.has(k)) items.push(it);
  if (!items.length) warnings.push('Keine Serien gefunden. Bitte die ZIP-Datei aus der TV-Time-Datenauskunft verwenden.');
  return { source: 'tvtime', items, warnings };
}

export function parseFiles(files: Record<string, string>): ParseResult {
  const src = detectSource(files);
  if (src === 'letterboxd') return parseLetterboxd(files);
  if (src === 'imdb') return parseImdb(files);
  if (src === 'tvtime') return parseTvTime(files);
  return { source: 'letterboxd', items: [], warnings: ['Format nicht erkannt. Unterstützt: Letterboxd, IMDb, TV Time.'] };
}

// ------------------------------------ Zuordnung ------------------------------------

export interface MatchCandidate {
  mediaId: string;
  title: string;
  year: number | null;
  posterPath: string | null;
}

export interface MatchGroup {
  key: string;
  title: string;
  year: number | null;
  kind: 'movie' | 'tv' | null;
  items: ImportItem[];
  candidates: MatchCandidate[];
  chosen: string | null;
  /** 0..1; unter 0.8 muss der Nutzer bestätigen */
  confidence: number;
}

const norm = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

export function groupItems(items: ImportItem[]): MatchGroup[] {
  const groups = new Map<string, MatchGroup>();
  for (const it of items) {
    const key = it.imdbId ? `imdb:${it.imdbId}` : it.tvdbId ? `tvdb:${it.tvdbId}` : `${it.kind ?? '?'}:${norm(it.title)}:${it.year ?? ''}`;
    const g = groups.get(key) ?? { key, title: it.title, year: it.year, kind: it.kind, items: [], candidates: [], chosen: null, confidence: 0 };
    g.items.push(it);
    groups.set(key, g);
  }
  return [...groups.values()];
}

const yearOf = (r: any) => toYear(r.release_date ?? r.first_air_date);
const candOf = (kind: 'movie' | 'tv', r: any): MatchCandidate => ({ mediaId: `${kind}:${r.id}`, title: r.title ?? r.name, year: yearOf(r), posterPath: r.poster_path ?? null });

export async function matchGroup(fetch: TmdbFetch, g: MatchGroup): Promise<MatchGroup> {
  const first = g.items[0];
  try {
    if (first.imdbId || first.tvdbId) {
      const id = first.imdbId ?? String(first.tvdbId);
      const res = await fetch<any>(`/find/${id}`, { external_source: first.imdbId ? 'imdb_id' : 'tvdb_id' });
      const hits = [...(res.movie_results ?? []).map((r: any) => candOf('movie', r)), ...(res.tv_results ?? []).map((r: any) => candOf('tv', r))];
      if (hits.length) return { ...g, candidates: hits, chosen: hits[0].mediaId, confidence: 1 };
    }
    const kind = g.kind ?? 'movie';
    const params: Record<string, string | number> = { query: g.title };
    if (g.year) params[kind === 'movie' ? 'year' : 'first_air_date_year'] = g.year;
    let res = await fetch<any>(`/search/${kind}`, params);
    if (!res.results?.length && g.year) res = await fetch<any>(`/search/${kind}`, { query: g.title });
    const cands: MatchCandidate[] = (res.results ?? []).slice(0, 5).map((r: any) => candOf(kind, r));
    if (!cands.length) return { ...g, candidates: [], chosen: null, confidence: 0 };
    const exact = cands.find((c) => norm(c.title) === norm(g.title) && (!g.year || c.year === g.year));
    if (exact) return { ...g, candidates: cands, chosen: exact.mediaId, confidence: g.year || cands.length === 1 ? 1 : 0.85 };
    const titleOnly = cands.find((c) => norm(c.title) === norm(g.title));
    if (titleOnly) return { ...g, candidates: cands, chosen: titleOnly.mediaId, confidence: 0.7 };
    return { ...g, candidates: cands, chosen: cands[0].mediaId, confidence: 0.4 };
  } catch {
    return { ...g, candidates: [], chosen: null, confidence: 0 };
  }
}

export async function matchAll(fetch: TmdbFetch, groups: MatchGroup[], onProgress?: (done: number) => void, concurrency = 4) {
  const out: MatchGroup[] = new Array(groups.length);
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, groups.length) }, async () => {
      for (let i = next++; i < groups.length; i = next++) {
        out[i] = await matchGroup(fetch, groups[i]);
        onProgress?.(++done);
      }
    }),
  );
  return out;
}

// ------------------------------------ Übernehmen ------------------------------------

export interface ApplyResult {
  titles: number;
  events: number;
  skippedEpisodes: number;
  duplicates: number;
}

/**
 * Legt die zugeordneten Gruppen lokal an. Doppelte Events (gleicher Titel, gleiche Folge,
 * gleicher Tag) werden übersprungen, damit ein wiederholter Import nichts verdoppelt.
 */
export async function applyImport(ctx: Ctx, fetch: TmdbFetch, groups: MatchGroup[]): Promise<ApplyResult> {
  const res: ApplyResult = { titles: 0, events: 0, skippedEpisodes: 0, duplicates: 0 };
  for (const g of groups) {
    if (!g.chosen) continue;
    const mediaId = g.chosen;
    try {
      await cacheTitle(ctx, fetch, mediaId);
    } catch {
      // Ohne Metadaten lassen sich Episoden nicht zuordnen (werden als übersprungen gezählt);
      // Filme bekommen ihre Metadaten beim nächsten Refresh.
    }
    await ctx.db.writeTransaction(async (tx) => {
      const isNew = await ensureEntry(ctx, tx, mediaId, 'watchlist');
      if (isNew) res.titles++;
      const rating = g.items.map((i) => i.rating).filter((r): r is number => r !== null).pop();
      if (rating) await tx.execute('UPDATE library_entry SET rating = ? WHERE media_id = ? AND deleted_at IS NULL', [rating, mediaId]);
      for (const it of g.items.filter((i) => i.watched)) {
        let episodeId: number | null = null;
        if (it.season !== undefined && it.episode !== undefined) {
          const ep = await tx.getOptional<{ episode_id: number }>(
            'SELECT episode_id FROM episode_local WHERE media_id = ? AND season_no = ? AND episode_no = ?',
            [mediaId, it.season, it.episode],
          );
          if (!ep) {
            res.skippedEpisodes++;
            continue;
          }
          episodeId = ep.episode_id;
        }
        const day = it.watchedAt?.slice(0, 10) ?? null;
        const dup = await tx.getOptional(
          `SELECT id FROM watch_event WHERE media_id = ? AND deleted_at IS NULL
             AND ((episode_id IS NULL AND ? IS NULL) OR episode_id = ?)
             AND ((watched_at IS NULL AND ? IS NULL) OR substr(watched_at, 1, 10) = ?)`,
          [mediaId, episodeId, episodeId, day, day],
        );
        if (dup) {
          res.duplicates++;
          continue;
        }
        const prior = await tx.getOptional<{ n: number }>(
          'SELECT COUNT(*) AS n FROM watch_event WHERE media_id = ? AND deleted_at IS NULL AND episode_id IS ?',
          [mediaId, episodeId],
        );
        const rewatchNo = episodeId === null && (prior?.n ?? 0) > 0 ? prior!.n : 0;
        await tx.execute(
          `INSERT INTO watch_event (id, user_id, media_id, episode_id, season_no, episode_no, watched_at, precision, rewatch_no, source, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ctx.uuid(), ctx.userId, mediaId, episodeId, it.season ?? null, it.episode ?? null, it.watchedAt, it.watchedAt ? it.precision : 'unknown', rewatchNo, it.source, ctx.now().toISOString()],
        );
        res.events++;
        if (it.watchedAt) {
          await tx.execute(
            'UPDATE library_entry SET last_watched_at = ? WHERE media_id = ? AND deleted_at IS NULL AND (last_watched_at IS NULL OR last_watched_at < ?)',
            [it.watchedAt, mediaId, it.watchedAt],
          );
        }
      }
      await recomputeStatus(ctx, tx, mediaId);
    });
  }
  return res;
}
