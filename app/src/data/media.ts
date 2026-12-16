// TMDB-Antworten in lokale Tabellen übertragen (media_local, episode_local, my_availability).

import { computeAvailability, type WatchProvidersResponse } from './providers.ts';
import type { Ctx, Tx } from './tx.ts';

export type TmdbFetch = <T = any>(path: string, params?: Record<string, string | number>) => Promise<T>;

export type MediaKind = 'movie' | 'tv';

export function parseMediaId(mediaId: string): { kind: MediaKind; tmdbId: number } {
  const m = /^(movie|tv):(\d+)$/.exec(mediaId);
  if (!m) throw new Error(`Ungültige media_id: ${mediaId}`);
  return { kind: m[1] as MediaKind, tmdbId: Number(m[2]) };
}

export const mediaId = (kind: MediaKind, tmdbId: number) => `${kind}:${tmdbId}`;

interface Video {
  key: string;
  site: string;
  type: string;
  official?: boolean;
  iso_639_1?: string;
}

/** Bevorzugt offizielle YouTube-Trailer. */
export function pickTrailer(videos: Video[] | undefined): string | null {
  const yt = (videos ?? []).filter((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'));
  yt.sort((a, b) => Number(b.type === 'Trailer') - Number(a.type === 'Trailer') || Number(!!b.official) - Number(!!a.official));
  return yt[0]?.key ?? null;
}

export interface MediaRow {
  id: string;
  kind: MediaKind;
  tmdb_id: number;
  imdb_id: string | null;
  tvdb_id: number | null;
  title: string;
  original_title: string | null;
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  release_date: string | null;
  runtime_min: number | null;
  tv_status: string | null;
  next_air_date: string | null;
  genre_ids: string;
  vote_avg: number | null;
  vote_count: number | null;
  popularity: number | null;
  trailer_key: string | null;
}

export function mapDetails(kind: MediaKind, d: any): MediaRow {
  const isTv = kind === 'tv';
  return {
    id: mediaId(kind, d.id),
    kind,
    tmdb_id: d.id,
    imdb_id: d.imdb_id ?? d.external_ids?.imdb_id ?? null,
    tvdb_id: d.external_ids?.tvdb_id ?? null,
    title: isTv ? d.name : d.title,
    original_title: isTv ? d.original_name ?? null : d.original_title ?? null,
    overview: d.overview || null,
    poster_path: d.poster_path ?? null,
    backdrop_path: d.backdrop_path ?? null,
    release_date: (isTv ? d.first_air_date : d.release_date) || null,
    runtime_min: isTv ? d.episode_run_time?.[0] ?? d.last_episode_to_air?.runtime ?? null : d.runtime || null,
    tv_status: isTv ? d.status ?? null : null,
    next_air_date: isTv ? d.next_episode_to_air?.air_date ?? null : null,
    genre_ids: JSON.stringify((d.genres ?? d.genre_ids?.map((id: number) => ({ id })) ?? []).map((g: { id: number }) => g.id)),
    vote_avg: d.vote_average ?? null,
    vote_count: d.vote_count ?? null,
    popularity: d.popularity ?? null,
    trailer_key: pickTrailer(d.videos?.results),
  };
}

const MEDIA_COLS: (keyof MediaRow)[] = [
  'id', 'kind', 'tmdb_id', 'imdb_id', 'tvdb_id', 'title', 'original_title', 'overview', 'poster_path', 'backdrop_path',
  'release_date', 'runtime_min', 'tv_status', 'next_air_date', 'genre_ids', 'vote_avg', 'vote_count', 'popularity', 'trailer_key',
];

export async function upsertMedia(tx: Tx, row: MediaRow, fetchedAt: string) {
  await tx.execute('DELETE FROM media_local WHERE id = ?', [row.id]);
  await tx.execute(
    `INSERT INTO media_local (${MEDIA_COLS.join(', ')}, fetched_at) VALUES (${MEDIA_COLS.map(() => '?').join(', ')}, ?)`,
    [...MEDIA_COLS.map((c) => row[c]), fetchedAt],
  );
}

/**
 * Lädt einen Titel (bei Serien inkl. aller Staffeln) in den lokalen Cache. Specials (Staffel 0)
 * werden mitgeladen, zählen aber nicht zum Fortschritt.
 */
export async function cacheTitle(ctx: Ctx, fetch: TmdbFetch, id: string): Promise<MediaRow> {
  const { kind, tmdbId } = parseMediaId(id);
  const details = await fetch(`/${kind}/${tmdbId}`, { append_to_response: 'external_ids,videos' });
  const row = mapDetails(kind, details);
  const seasons =
    kind === 'tv'
      ? await Promise.all(
          ((details.seasons ?? []) as { season_number: number }[]).map((s) =>
            fetch<{ episodes: any[] }>(`/tv/${tmdbId}/season/${s.season_number}`),
          ),
        )
      : [];
  const now = ctx.now().toISOString();
  await ctx.db.writeTransaction(async (tx) => {
    await upsertMedia(tx, row, now);
    if (kind === 'tv') {
      await tx.execute('DELETE FROM episode_local WHERE media_id = ?', [id]);
      for (const season of seasons) {
        for (const e of season.episodes ?? []) {
          await tx.execute(
            `INSERT INTO episode_local (id, media_id, episode_id, season_no, episode_no, name, overview, still_path, air_date, runtime_min)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [String(e.id), id, e.id, e.season_number, e.episode_number, e.name ?? null, e.overview || null, e.still_path ?? null, e.air_date || null, e.runtime ?? null],
          );
        }
      }
    }
  });
  return row;
}

/** Leichtgewichtiger Eintrag aus Listen-Antworten (Suche, Discover), ohne Detail-Abruf. */
export async function cacheListItem(ctx: Ctx, kind: MediaKind, item: any) {
  const row = mapDetails(kind, item);
  await ctx.db.writeTransaction(async (tx) => {
    const exists = await tx.getOptional('SELECT id FROM media_local WHERE id = ?', [row.id]);
    if (!exists) await upsertMedia(tx, row, '1970-01-01T00:00:00.000Z'); // sofort "veraltet": Details folgen
  });
  return row;
}

export const TTL_MS = { static: 14 * 86400e3, dynamic: 12 * 3600e3, availability: 24 * 3600e3 };

export function isStale(fetchedAt: string | null | undefined, ttlMs: number, now: Date): boolean {
  if (!fetchedAt) return true;
  return now.getTime() - Date.parse(fetchedAt) > ttlMs;
}

/** Verfügbarkeit eines Titels für die eigene Region und eigene Abos neu berechnen. */
export async function refreshAvailability(ctx: Ctx, fetch: TmdbFetch, id: string, region: string) {
  const { kind, tmdbId } = parseMediaId(id);
  const resp = await fetch<WatchProvidersResponse>(`/${kind}/${tmdbId}/watch/providers`);
  await writeAvailability(ctx, id, region, resp);
}

export async function myProviderIds(tx: Tx, region: string): Promise<Set<number>> {
  const rows = await tx.getAll<{ provider_id: number }>('SELECT provider_id FROM user_provider WHERE region = ?', [region]);
  return new Set(rows.map((r) => r.provider_id));
}

export async function writeAvailability(ctx: Ctx, id: string, region: string, resp: WatchProvidersResponse) {
  await ctx.db.writeTransaction(async (tx) => {
    const a = computeAvailability(resp, region, await myProviderIds(tx, region));
    await tx.execute('DELETE FROM my_availability WHERE media_id = ?', [id]);
    await tx.execute(
      `INSERT INTO my_availability (id, media_id, on_subs, is_free, rent_buy, providers, tmdb_link, region, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, id, a.onSubs ? 1 : 0, a.isFree ? 1 : 0, a.rentBuy ? 1 : 0, JSON.stringify(a.offers), a.link, region, ctx.now().toISOString()],
    );
  });
}

/** Nach einer Abo-Änderung: Flags aller Titel aus den gespeicherten Angeboten neu berechnen, ohne Netz. */
export async function recomputeAvailabilityFlags(ctx: Ctx, region: string) {
  await ctx.db.writeTransaction(async (tx) => {
    const mine = await myProviderIds(tx, region);
    const rows = await tx.getAll<{ id: string; providers: string }>('SELECT id, providers FROM my_availability WHERE region = ?', [region]);
    for (const r of rows) {
      const offers = (JSON.parse(r.providers) as { providerId: number; kind: string; mine: boolean }[]).map((o) => ({ ...o, mine: mine.has(o.providerId) }));
      const onSubs = offers.some((o) => o.kind === 'flatrate' && o.mine);
      await tx.execute('UPDATE my_availability SET on_subs = ?, providers = ? WHERE id = ?', [onSubs ? 1 : 0, JSON.stringify(offers), r.id]);
    }
  });
}
