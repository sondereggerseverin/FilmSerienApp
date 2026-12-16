// Gecachter TMDB-Zugriff für alle Edge Functions (Proxy, Empfehlungen, Jobs).
// Abhängigkeiten werden injiziert, damit die Logik in Node gegen eine lokale Postgres testbar ist.

import { cacheKey, isRegionalVariant, languageChain, listLanguage, matchRoute, mergeLocalized, needsFallback, sanitizeParams, TTL_SECONDS } from './tmdb-policy.ts';

export type Json = Record<string, any>;

/** Kleinste Schnittmenge von postgres.js, die hier gebraucht wird (Tagged Template + json). */
export interface Sql {
  <T = any>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]>;
  json(value: unknown): unknown;
}

export interface TmdbDeps {
  sql: Sql;
  /** v4-Lesetoken (JWT, als Bearer) oder v3-API-Key (als api_key-Parameter); auch lazy (z. B. aus Vault) */
  token: string | (() => Promise<string>);
  fetchImpl?: typeof fetch;
  /** Requests pro Sekunde (Token-Bucket) */
  rate?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Hintergrundarbeit nach der Antwort (EdgeRuntime.waitUntil); in Tests synchron abwarten */
  background?: (p: Promise<unknown>) => void;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const BASE = 'https://api.themoviedb.org/3';

export function createTmdb(deps: TmdbDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const rate = deps.rate ?? 30;
  let tokens = rate;
  let last = Date.now();

  async function takeToken() {
    for (;;) {
      const now = Date.now();
      tokens = Math.min(rate, tokens + ((now - last) / 1000) * rate);
      last = now;
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      await sleep(1000 / rate);
    }
  }

  let credential: Promise<string> | null = null;
  const getCredential = () => (credential ??= typeof deps.token === 'string' ? Promise.resolve(deps.token) : deps.token());

  async function raw(path: string, params: URLSearchParams, lang: string | null): Promise<Json> {
    const qs = new URLSearchParams(params);
    if (lang) qs.set('language', lang);
    const cred = await getCredential();
    if (!cred) throw new HttpError(500, 'TMDB-Zugang fehlt');
    const isJwt = cred.split('.').length === 3;
    if (!isJwt) qs.set('api_key', cred);
    for (let attempt = 0; attempt < 4; attempt++) {
      await takeToken();
      const res = await fetchImpl(`${BASE}${path}?${qs}`, {
        headers: isJwt ? { Authorization: `Bearer ${cred}`, Accept: 'application/json' } : { Accept: 'application/json' },
      });
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after') ?? '1') * 1000;
        await sleep(wait * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, `TMDB ${res.status} für ${path}`);
      return (await res.json()) as Json;
    }
    throw new HttpError(503, 'TMDB rate limit');
  }

  async function localized(path: string, params: URLSearchParams, lang: string, isLocalized: boolean) {
    if (!isLocalized) return raw(path, params, listLanguage(lang));
    const [first, ...rest] = languageChain(lang);
    let body = await raw(path, params, first);
    // Nur beim Schritt von der regionalen Variante (de-CH) zu de-DE wird auch ein unübersetzter Titel ersetzt.
    let checkTitle = isRegionalVariant(first);
    for (const next of rest) {
      if (!needsFallback(body, checkTitle)) break;
      body = mergeLocalized(body, await raw(path, params, next), checkTitle);
      checkTitle = false;
    }
    return body;
  }

  /**
   * Liefert eine TMDB-Antwort aus dem Cache (frisch), aus dem Cache mit Hintergrund-Refresh (veraltet)
   * oder frisch geladen (fehlt). `cache` sagt, welcher Fall eingetreten ist.
   */
  async function get(path: string, query: URLSearchParams | Record<string, string | number> = {}, lang = 'de-CH') {
    const route = matchRoute(path);
    if (!route) throw new HttpError(400, `path not allowed: ${path}`);
    const input = query instanceof URLSearchParams ? query : new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
    const params = sanitizeParams(input);
    if (route.localized) params.set('include_image_language', `${lang.slice(0, 2)},null,en`);
    // Trailer: TMDB filtert Videos sonst streng nach Sprache (für de-CH oft leer)
    if (/append_to_response=[^&]*videos/.test(params.toString()) || path.endsWith('/videos')) params.set('include_video_language', `${lang.slice(0, 2)},en,null`);
    const key = cacheKey(path, params, route.localized ? lang : listLanguage(lang)); // Listen teilen sich den Cache über Regionen
    const ttl = TTL_SECONDS[route.ttl];

    const refresh = async () => {
      const body = await localized(path, params, lang, route.localized);
      await deps.sql`
        insert into cache.tmdb_response (cache_key, body, fetched_at, stale_after)
        values (${key}, ${deps.sql.json(body)}, now(), now() + make_interval(secs => ${ttl}))
        on conflict (cache_key) do update
          set body = excluded.body, fetched_at = excluded.fetched_at, stale_after = excluded.stale_after`;
      return body;
    };

    const [row] = await deps.sql<{ body: Json; stale: boolean }>`
      select body, stale_after < now() as stale from cache.tmdb_response where cache_key = ${key}`;
    if (row && !row.stale) return { body: row.body, cache: 'HIT' as const };
    if (row) {
      const p = refresh().catch((e) => console.error('refresh failed', key, e));
      if (deps.background) deps.background(p);
      return { body: row.body, cache: 'STALE' as const };
    }
    return { body: await refresh(), cache: 'MISS' as const };
  }

  return { get, raw };
}

export type Tmdb = ReturnType<typeof createTmdb>;

/**
 * Geheimnis aus der Umgebung (Edge-Function-Secret) oder, falls nicht gesetzt, aus Supabase Vault
 * (verschlüsselt in der Datenbank). Wird einmal geladen und gemerkt.
 */
export function secret(sql: Sql, vaultName: string, env: string | undefined): () => Promise<string> {
  let cached: Promise<string> | null = null;
  return () =>
    (cached ??= env
      ? Promise.resolve(env)
      : sql<{ s: string }>`select decrypted_secret as s from vault.decrypted_secrets where name = ${vaultName} limit 1`.then((r) => r[0]?.s ?? ''));
}

/** TMDB-Zugang: TMDB_READ_TOKEN (v4-Token) oder Vault-Secret "tmdb_api_key" (v3-Key). */
export const tmdbCredential = (sql: Sql, env: string | undefined) => secret(sql, 'tmdb_api_key', env);
