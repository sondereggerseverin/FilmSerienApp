// Profil und eigene Streaming-Abos. Das Profil hat genau eine Zeile pro Nutzer (id = user_id).

import { recomputeAvailabilityFlags, type TmdbFetch } from './media.ts';
import { groupProviders, type ProviderGroup, type TmdbProvider } from './providers.ts';
import type { Ctx } from './tx.ts';

export interface ProfilePatch {
  region?: string;
  ui_lang?: string;
  rating_scale?: 'stars5' | 'ten';
  spoiler_protect?: boolean;
  notify_episodes?: boolean;
  notify_available?: boolean;
  onboarded_at?: string | null;
}

const DEFAULTS = { region: 'CH', ui_lang: 'de-CH', rating_scale: 'stars5', spoiler_protect: 1, notify_episodes: 1, notify_available: 1 };

const toDb = (v: unknown) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);

/** Legt das Profil an oder ändert einzelne Felder. Erst prüfen, dann einfügen oder ändern (Änderungen landen so sauber in der Sync-Queue). */
export async function saveProfile(ctx: Ctx, patch: ProfilePatch) {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (patch.region !== undefined && !/^[A-Z]{2}$/.test(patch.region)) throw new Error(`Ungültige Region: ${patch.region}`);
  const now = ctx.now().toISOString();
  await ctx.db.writeTransaction(async (tx) => {
    const exists = await tx.getOptional<{ id: string }>('SELECT id FROM profile WHERE id = ?', [ctx.userId]);
    if (!exists) {
      const row: Record<string, unknown> = { ...DEFAULTS, ...Object.fromEntries(entries.map(([k, v]) => [k, toDb(v)])) };
      const cols = Object.keys(row);
      await tx.execute(
        `INSERT INTO profile (id, user_id, ${cols.join(', ')}, updated_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?)`,
        [ctx.userId, ctx.userId, ...cols.map((c) => row[c]), now],
      );
      return;
    }
    if (!entries.length) return;
    await tx.execute(
      `UPDATE profile SET ${entries.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      [...entries.map(([, v]) => toDb(v)), now, ctx.userId],
    );
  });
}

/**
 * Setzt die eigenen Abos einer Region auf genau `providerIds` (alle Varianten eines Dienstes).
 * Danach werden die Verfügbarkeits-Flags offline aus den gespeicherten Angeboten neu berechnet.
 */
export async function setProviders(ctx: Ctx, region: string, providerIds: Iterable<number>) {
  const want = new Set(providerIds);
  await ctx.db.writeTransaction(async (tx) => {
    const have = await tx.getAll<{ id: string; provider_id: number }>('SELECT id, provider_id FROM user_provider WHERE region = ?', [region]);
    const haveIds = new Set(have.map((h) => h.provider_id));
    for (const h of have) if (!want.has(h.provider_id)) await tx.execute('DELETE FROM user_provider WHERE id = ?', [h.id]);
    const now = ctx.now().toISOString();
    for (const p of want) {
      if (haveIds.has(p)) continue;
      await tx.execute('INSERT INTO user_provider (id, user_id, region, provider_id, created_at) VALUES (?, ?, ?, ?, ?)', [
        `${ctx.userId}:${region}:${p}`, ctx.userId, region, p, now,
      ]);
    }
  });
  await recomputeAvailabilityFlags(ctx, region);
}

export async function completeOnboarding(ctx: Ctx, region: string) {
  await saveProfile(ctx, { region, onboarded_at: ctx.now().toISOString() });
}

/** Alle Anbieter einer Region (Filme und Serien zusammen), nach Dienst gruppiert. */
export async function loadProviderGroups(fetch: TmdbFetch, region: string): Promise<ProviderGroup[]> {
  const [movie, tv] = await Promise.all([
    fetch<{ results: TmdbProvider[] }>('/watch/providers/movie', { watch_region: region }),
    fetch<{ results: TmdbProvider[] }>('/watch/providers/tv', { watch_region: region }),
  ]);
  const byId = new Map<number, TmdbProvider>();
  for (const p of [...(movie.results ?? []), ...(tv.results ?? [])]) if (!byId.has(p.provider_id)) byId.set(p.provider_id, p);
  return groupProviders([...byId.values()], region);
}

/** Regionen mit eigenem Namen; weitere können per ISO-Code gewählt werden. */
export const REGIONS: { code: string; name: string }[] = [
  { code: 'CH', name: 'Schweiz' },
  { code: 'DE', name: 'Deutschland' },
  { code: 'AT', name: 'Österreich' },
  { code: 'LI', name: 'Liechtenstein' },
  { code: 'FR', name: 'Frankreich' },
  { code: 'IT', name: 'Italien' },
  { code: 'NL', name: 'Niederlande' },
  { code: 'GB', name: 'Vereinigtes Königreich' },
  { code: 'US', name: 'USA' },
];
