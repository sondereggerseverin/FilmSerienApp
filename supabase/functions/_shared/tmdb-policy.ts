// Reine Logik des TMDB-Proxys: Pfad-Allowlist, TTL-Klassen, Cache-Key, Sprach-Fallback.
// Ohne Deno- oder Netzwerk-Abhängigkeiten, damit sie in Node getestet werden kann.

export type TtlClass = 'static' | 'dynamic' | 'listing' | 'search';

const HOUR = 3600;

export const TTL_SECONDS: Record<TtlClass, number> = {
  static: 14 * 24 * HOUR, // Film/Serie Basis, Credits, Keywords, Personen
  dynamic: 12 * HOUR, // Staffeln/Episoden, Watch-Provider
  listing: 6 * HOUR, // Trending, Discover, Empfehlungen
  search: 1 * HOUR, // Suche
};

interface Route {
  pattern: RegExp;
  ttl: TtlClass;
  /** Antwort enthält übersetzbare Texte, für die der Sprach-Fallback greift. */
  localized: boolean;
}

const ROUTES: Route[] = [
  { pattern: /^\/(movie|tv)\/\d+$/, ttl: 'static', localized: true },
  { pattern: /^\/(movie|tv)\/\d+\/(credits|aggregate_credits|keywords|external_ids|images|videos|release_dates)$/, ttl: 'static', localized: false },
  { pattern: /^\/(movie|tv)\/\d+\/watch\/providers$/, ttl: 'dynamic', localized: false },
  { pattern: /^\/(movie|tv)\/\d+\/(recommendations|similar)$/, ttl: 'listing', localized: false },
  { pattern: /^\/tv\/\d+\/season\/\d+$/, ttl: 'dynamic', localized: true },
  { pattern: /^\/person\/\d+$/, ttl: 'static', localized: true },
  { pattern: /^\/person\/\d+\/combined_credits$/, ttl: 'static', localized: false },
  { pattern: /^\/search\/(multi|movie|tv|person)$/, ttl: 'search', localized: false },
  { pattern: /^\/discover\/(movie|tv)$/, ttl: 'listing', localized: false },
  { pattern: /^\/trending\/(all|movie|tv)\/(day|week)$/, ttl: 'listing', localized: false },
  { pattern: /^\/(movie|tv)\/changes$/, ttl: 'search', localized: false },
  { pattern: /^\/genre\/(movie|tv)\/list$/, ttl: 'static', localized: false },
  { pattern: /^\/watch\/providers\/(movie|tv)$/, ttl: 'static', localized: false },
  { pattern: /^\/find\/[A-Za-z0-9]+$/, ttl: 'static', localized: false },
];

/** Query-Parameter, die an TMDB durchgereicht werden dürfen. Alles andere wird verworfen. */
const ALLOWED_PARAMS = new Set([
  'query', 'page', 'year', 'first_air_date_year', 'primary_release_year', 'include_adult',
  'region', 'watch_region', 'with_watch_providers', 'with_watch_monetization_types',
  'with_genres', 'without_genres', 'with_keywords', 'without_keywords', 'with_original_language',
  'with_runtime.gte', 'with_runtime.lte', 'vote_count.gte', 'vote_count.lte', 'vote_average.gte',
  'primary_release_date.gte', 'primary_release_date.lte', 'first_air_date.gte', 'first_air_date.lte',
  'air_date.gte', 'air_date.lte', 'sort_by', 'external_source', 'append_to_response',
  'include_image_language', 'include_video_language', 'start_date', 'end_date',
]);

/** Sprachkette: gewünschte Sprache, dann Deutsch (DE), dann Englisch. */
export function languageChain(requested: string | null): string[] {
  const chain = [requested ?? 'de-CH', 'de-DE', 'en-US'];
  return [...new Set(chain)];
}

export function matchRoute(path: string): Route | null {
  return ROUTES.find((r) => r.pattern.test(path)) ?? null;
}

/** Filtert und sortiert Query-Parameter; Ergebnis ist deterministisch und damit cachebar. */
export function sanitizeParams(params: URLSearchParams): URLSearchParams {
  const entries = [...params.entries()]
    .filter(([k]) => ALLOWED_PARAMS.has(k))
    .sort(([a], [b]) => a.localeCompare(b));
  return new URLSearchParams(entries);
}

/** Bei Änderungen an der Aufbereitung (z. B. Sprach-Fallback) erhöhen: alte Einträge werden dann nicht mehr gelesen. */
export const CACHE_VERSION = 'v2';

export function cacheKey(path: string, params: URLSearchParams, lang: string | null): string {
  const qs = params.toString();
  return `${CACHE_VERSION}|${lang ?? '-'}|${path}${qs ? `?${qs}` : ''}`;
}

/** Felder, die TMDB bei fehlender Übersetzung leer liefert. */
const TEXT_FIELDS = ['title', 'name', 'overview', 'tagline', 'biography'] as const;

type Json = Record<string, unknown>;

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/**
 * Regionale Varianten (de-CH, de-AT) haben auf TMDB nur wenige eigene Übersetzungen. Fehlt eine, liefert
 * TMDB den Originaltitel (z. B. japanisch) statt des deutschen. Daran erkennbar: Titel = Originaltitel,
 * obwohl die Originalsprache nicht Deutsch ist.
 */
export function isRegionalVariant(lang: string): boolean {
  return /^de-(CH|AT|LI)$/.test(lang);
}

function untranslatedTitle(body: Json): boolean {
  const pairs = [['title', 'original_title'], ['name', 'original_name']] as const;
  return pairs.some(([f, o]) => typeof body[f] === 'string' && body[f] === body[o] && body.original_language !== 'de');
}

/** Sprache für Listen (Suche, Discover, Trends): regionale Varianten wie de-CH → de-DE, damit Titel deutsch sind. */
export function listLanguage(lang: string): string {
  return isRegionalVariant(lang) ? 'de-DE' : lang;
}

/** True, wenn das Objekt (oder eine seiner Episoden) noch leere Textfelder hat. */
export function needsFallback(body: Json, checkTitle = false): boolean {
  if (TEXT_FIELDS.some((f) => f in body && isEmpty(body[f]))) return true;
  if (checkTitle && untranslatedTitle(body)) return true;
  const episodes = body.episodes;
  if (Array.isArray(episodes)) {
    return episodes.some((e: Json) => isEmpty(e.overview) || isEmpty(e.name));
  }
  return false;
}

/**
 * Füllt leere Textfelder von `primary` aus `fallback` (feldweise, auch in Episoden-Listen).
 * Leere Poster bleiben leer; Bild-Sprachen regelt `include_image_language`.
 */
export function mergeLocalized(primary: Json, fallback: Json, replaceUntranslatedTitle = false): Json {
  const out: Json = { ...primary };
  for (const f of TEXT_FIELDS) {
    if (f in out && isEmpty(out[f]) && !isEmpty(fallback[f])) out[f] = fallback[f];
  }
  if (replaceUntranslatedTitle && untranslatedTitle(primary)) {
    for (const [f, o] of [['title', 'original_title'], ['name', 'original_name']] as const) {
      if (typeof fallback[f] === 'string' && !isEmpty(fallback[f]) && fallback[f] !== fallback[o]) out[f] = fallback[f];
    }
  }
  if (Array.isArray(primary.episodes) && Array.isArray(fallback.episodes)) {
    const byId = new Map<unknown, Json>((fallback.episodes as Json[]).map((e) => [e.id, e]));
    out.episodes = (primary.episodes as Json[]).map((e) => {
      const fb = byId.get(e.id);
      return fb ? mergeLocalized(e, fb) : e;
    });
  }
  return out;
}
