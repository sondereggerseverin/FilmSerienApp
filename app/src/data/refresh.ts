// Hintergrund-Aktualisierung des lokalen Metadaten-Caches. Läuft beim App-Start und beim
// Zurückkehren in den Vordergrund; blockiert nie die UI.

import { applyNewEpisodes, addToWatchlist } from './library.ts';
import { cacheTitle, isStale, refreshAvailability, TTL_MS, type TmdbFetch } from './media.ts';
import type { Ctx } from './tx.ts';

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(n, queue.length) }, async () => {
      for (let it = queue.shift(); it !== undefined; it = queue.shift()) {
        try {
          await fn(it);
        } catch (e) {
          console.warn('Aktualisierung fehlgeschlagen', it, (e as Error).message);
        }
      }
    }),
  );
}

export interface RefreshResult {
  titles: number;
  availability: number;
  newEpisodes: number;
}

export async function refreshLibrary(ctx: Ctx, fetch: TmdbFetch, region: string, opts: { force?: boolean } = {}): Promise<RefreshResult> {
  const now = ctx.now();
  const rows = await ctx.db.getAll<{ media_id: string; status: string; fetched_at: string | null; avail_at: string | null; avail_region: string | null }>(
    `SELECT le.media_id, le.status, m.fetched_at, a.fetched_at AS avail_at, a.region AS avail_region
       FROM library_entry le
       LEFT JOIN media_local m ON m.id = le.media_id
       LEFT JOIN my_availability a ON a.media_id = le.media_id
      WHERE le.deleted_at IS NULL`,
  );
  const res: RefreshResult = { titles: 0, availability: 0, newEpisodes: 0 };
  const active = new Set(['watching', 'caught_up']);
  const titleWork = rows.filter((r) => opts.force || isStale(r.fetched_at, r.media_id.startsWith('tv:') && active.has(r.status) ? TTL_MS.dynamic : TTL_MS.static, now));
  await pool(titleWork, 4, async (r) => {
    await cacheTitle(ctx, fetch, r.media_id);
    res.titles++;
    if (r.media_id.startsWith('tv:')) {
      const before = r.status;
      const after = await applyNewEpisodes(ctx, r.media_id);
      if (after === 'watching' && before !== 'watching') res.newEpisodes++;
    }
  });
  // Verfügbarkeit nur für Titel, die man noch schauen will
  const wantAvail = rows.filter(
    (r) => (r.status === 'watchlist' || r.status === 'watching' || r.status === 'on_hold') &&
      (opts.force || r.avail_region !== region || isStale(r.avail_at, TTL_MS.availability, now)),
  );
  await pool(wantAvail, 4, async (r) => {
    await refreshAvailability(ctx, fetch, r.media_id, region);
    res.availability++;
  });
  return res;
}

/**
 * Titel zur Watchlist hinzufügen. Der Eintrag entsteht sofort lokal; Metadaten und
 * Verfügbarkeit werden nachgeladen, sobald Netz da ist (Fehler werden nicht nach oben gereicht).
 */
export async function addTitle(ctx: Ctx, fetch: TmdbFetch, mediaId: string, region: string) {
  await addToWatchlist(ctx, mediaId);
  try {
    await cacheTitle(ctx, fetch, mediaId);
    await refreshAvailability(ctx, fetch, mediaId, region);
  } catch (e) {
    console.warn('Metadaten folgen später', mediaId, (e as Error).message);
  }
}
