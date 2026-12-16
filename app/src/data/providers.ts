// Streaming-Anbieter: Gruppierung von Varianten und Verfügbarkeit pro Titel und Region.

export interface TmdbProvider {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
  display_priority?: number;
  display_priorities?: Record<string, number>;
}

export interface ProviderGroup {
  name: string;
  ids: number[];
  logoPath: string | null;
  priority: number;
}

/**
 * TMDB führt Varianten desselben Dienstes getrennt (z. B. "Netflix" und "Netflix Standard with Ads").
 * Für den Nutzer ist das ein Abo; deshalb wird nach normalisiertem Namen gruppiert.
 */
export function groupName(name: string): string {
  return name
    .replace(/\s+(Standard|Basic|basic)\s+with\s+Ads$/i, '')
    .replace(/\s+with\s+Ads$/i, '')
    .replace(/\s+Free$/i, '')
    .replace(/\s+Kids$/i, '')
    .trim();
}

export function groupProviders(list: TmdbProvider[], region: string): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>();
  for (const p of list) {
    const name = groupName(p.provider_name);
    const prio = p.display_priorities?.[region] ?? p.display_priority ?? 999;
    const g = groups.get(name);
    if (g) {
      g.ids.push(p.provider_id);
      if (prio < g.priority) {
        g.priority = prio;
        g.logoPath = p.logo_path;
      }
    } else {
      groups.set(name, { name, ids: [p.provider_id], logoPath: p.logo_path, priority: prio });
    }
  }
  return [...groups.values()].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

export interface WatchProvidersResponse {
  results?: Record<
    string,
    {
      link?: string;
      flatrate?: TmdbProvider[];
      free?: TmdbProvider[];
      ads?: TmdbProvider[];
      rent?: TmdbProvider[];
      buy?: TmdbProvider[];
    }
  >;
}

export type OfferKind = 'flatrate' | 'free' | 'ads' | 'rent' | 'buy';

export interface Offer {
  providerId: number;
  name: string;
  logoPath: string | null;
  kind: OfferKind;
  mine: boolean;
}

export interface Availability {
  onSubs: boolean;
  isFree: boolean;
  rentBuy: boolean;
  offers: Offer[];
  link: string | null;
}

const KIND_ORDER: OfferKind[] = ['flatrate', 'free', 'ads', 'rent', 'buy'];

/** Wertet die Watch-Provider-Antwort für eine Region gegen die eigenen Abos aus. */
export function computeAvailability(resp: WatchProvidersResponse, region: string, myProviderIds: Set<number>): Availability {
  const r = resp.results?.[region];
  if (!r) return { onSubs: false, isFree: false, rentBuy: false, offers: [], link: null };
  const offers: Offer[] = [];
  for (const kind of KIND_ORDER) {
    for (const p of r[kind] ?? []) {
      offers.push({ providerId: p.provider_id, name: p.provider_name, logoPath: p.logo_path, kind, mine: myProviderIds.has(p.provider_id) });
    }
  }
  // Eigene Abos zuerst, dann nach Angebotsart
  offers.sort((a, b) => Number(b.mine) - Number(a.mine) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return {
    onSubs: offers.some((o) => o.kind === 'flatrate' && o.mine),
    isFree: offers.some((o) => o.kind === 'free' || o.kind === 'ads'),
    rentBuy: offers.some((o) => o.kind === 'rent' || o.kind === 'buy'),
    offers,
    link: r.link ?? null,
  };
}

/** Kurzer Text für Empfehlungen, z. B. "Verfügbar auf Netflix". */
export function availabilityLabel(a: Pick<Availability, 'offers'>): string | null {
  const mine = a.offers.find((o) => o.mine && o.kind === 'flatrate');
  if (mine) return `Verfügbar auf ${groupName(mine.name)}`;
  const free = a.offers.find((o) => o.kind === 'free' || o.kind === 'ads');
  if (free) return `Kostenlos bei ${groupName(free.name)}`;
  const rent = a.offers.find((o) => o.kind === 'rent' || o.kind === 'buy');
  if (rent) return `Leihen/Kaufen bei ${groupName(rent.name)}`;
  return null;
}
