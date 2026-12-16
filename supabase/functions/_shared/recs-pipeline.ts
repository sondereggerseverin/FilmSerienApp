// Empfehlungen für einen Nutzer berechnen und in public.rec_candidate schreiben.
// Datenquellen: eigene Bibliothek (Postgres) + TMDB über den gemeinsamen Cache.

import {
  buildRails,
  cosine,
  featureVector,
  idf,
  ratingStats,
  signalWeight,
  tasteProfile,
  type Candidate,
  type Features,
  type Seed,
  type TitleSignals,
} from './recsys.ts';
import type { Json, Sql, Tmdb } from './tmdb-cache.ts';

export interface RecsDeps {
  sql: Sql;
  tmdb: Tmdb;
  now?: Date;
}

interface EntryRow {
  media_id: string;
  status: string;
  rating: number | null;
  is_favorite: boolean;
  rewatch_count: number;
}

interface EventAgg {
  media_id: string;
  n_episodes: number;
  last_at: string | null;
  any_dated: boolean;
  max_per_day: number;
}

const kindOf = (id: string) => id.split(':')[0] as 'movie' | 'tv';
const tmdbIdOf = (id: string) => Number(id.split(':')[1]);

export function featuresFrom(kind: 'movie' | 'tv', d: Json): { features: Features; names: Record<string, string> } {
  const names: Record<string, string> = {};
  const genres = (d.genres ?? []).map((g: Json) => {
    names[`g:${g.id}`] = g.name;
    return g.id;
  });
  if (!genres.length && Array.isArray(d.genre_ids)) genres.push(...d.genre_ids);
  const kwList: Json[] = d.keywords?.keywords ?? d.keywords?.results ?? [];
  const keywords = kwList.slice(0, 20).map((k) => {
    names[`k:${k.id}`] = k.name;
    return k.id;
  });
  const credits = kind === 'tv' ? d.aggregate_credits ?? d.credits : d.credits;
  const cast: Json[] = (credits?.cast ?? []).slice(0, 5);
  const crew: Json[] = (credits?.crew ?? []).filter((c: Json) => c.job === 'Director' || (c.jobs ?? []).some((j: Json) => j.job === 'Director'));
  const creators: Json[] = d.created_by ?? [];
  const people = [...cast, ...crew.slice(0, 2), ...creators.slice(0, 2)].map((p) => {
    names[`p:${p.id}`] = p.name;
    return p.id as number;
  });
  const date: string | undefined = kind === 'tv' ? d.first_air_date : d.release_date;
  const year = date ? Number(date.slice(0, 4)) || null : null;
  return { features: { genres, keywords, people: [...new Set(people)], year, lang: d.original_language ?? null }, names };
}

export async function loadSignals(sql: Sql, userId: string): Promise<{ signals: TitleSignals[]; entries: EntryRow[] }> {
  const entries = await sql<EntryRow>`
    select media_id, status::text, rating, is_favorite, rewatch_count
      from public.library_entry where user_id = ${userId} and deleted_at is null`;
  const aggs = await sql<EventAgg>`
    with e as (
      select media_id, episode_id, watched_at from public.watch_event
       where user_id = ${userId} and deleted_at is null and source <> 'rewatch_start'
    ), per_day as (
      select media_id, max(c) as max_per_day from (
        select media_id, date_trunc('day', watched_at) d, count(*) c from e where watched_at is not null group by 1, 2
      ) x group by 1
    )
    select e.media_id, count(e.episode_id)::int as n_episodes, max(e.watched_at)::text as last_at,
           bool_or(e.watched_at is not null) as any_dated, coalesce(max(p.max_per_day), 0)::int as max_per_day
      from e left join per_day p using (media_id) group by e.media_id`;
  const fb = await sql<{ media_id: string; kind: string }>`
    select media_id, kind::text from public.feedback where user_id = ${userId}`;
  const aggBy = new Map(aggs.map((a) => [a.media_id, a]));
  const fbBy = new Map<string, TitleSignals['feedback']>();
  for (const f of fb) fbBy.set(f.media_id, [...(fbBy.get(f.media_id) ?? []), f.kind as TitleSignals['feedback'][number]]);
  const ids = new Set([...entries.map((e) => e.media_id), ...fb.map((f) => f.media_id)]);
  const entryBy = new Map(entries.map((e) => [e.media_id, e]));
  const signals: TitleSignals[] = [...ids].map((id) => {
    const e = entryBy.get(id);
    const a = aggBy.get(id);
    return {
      mediaId: id,
      rating: e?.rating ?? null,
      favorite: !!e?.is_favorite,
      feedback: fbBy.get(id) ?? [],
      completed: e?.status === 'completed' || e?.status === 'caught_up',
      rewatches: e?.rewatch_count ?? 0,
      binge: (a?.max_per_day ?? 0) >= 3,
      dropped: e?.status === 'dropped',
      // Fortschritt grob über Episodenzahl; exakt wäre gesehen/ausgestrahlt (kommt aus dem Cache)
      progress: e?.status === 'dropped' ? Math.min(1, (a?.n_episodes ?? 0) / 10) : 1,
      lastEventAt: a?.last_at ? new Date(a.last_at).toISOString() : null,
      hasUndatedOnly: !!a && !a.any_dated,
      watchlist: e?.status === 'watchlist',
    };
  });
  return { signals, entries };
}

/** Kandidaten aus TMDB-Listenantworten (Empfehlungen, Discover, Trending). */
function addCandidates(pool: Map<string, Candidate>, kind: 'movie' | 'tv', results: Json[], via?: { mediaId: string }) {
  results.forEach((r, rank) => {
    const k: 'movie' | 'tv' = r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : kind;
    if (r.media_type === 'person') return;
    const id = `${k}:${r.id}`;
    let c = pool.get(id);
    if (!c) {
      const { features } = featuresFrom(k, r);
      c = {
        mediaId: id,
        title: r.title ?? r.name ?? id,
        posterPath: r.poster_path ?? null,
        features,
        voteAvg: r.vote_average ?? 0,
        voteCount: r.vote_count ?? 0,
        popularity: r.popularity ?? 0,
        releaseDate: (k === 'tv' ? r.first_air_date : r.release_date) || null,
        viaSeeds: [],
        availability: 0,
        availabilityLabel: null,
        featureNames: {},
      };
      pool.set(id, c);
    }
    if (via) c.viaSeeds.push({ mediaId: via.mediaId, rank });
  });
}

export async function generateRecs(deps: RecsDeps, userId: string) {
  const { sql, tmdb } = deps;
  const now = deps.now ?? new Date();
  const [profileRow] = await sql<{ region: string; ui_lang: string }>`
    select region, ui_lang from public.profile where user_id = ${userId}`;
  const region = profileRow?.region ?? 'CH';
  const lang = profileRow?.ui_lang ?? 'de-CH';
  const myProviders = new Set(
    (await sql<{ provider_id: number }>`select provider_id from public.user_provider where user_id = ${userId} and region = ${region}`).map((r) => r.provider_id),
  );

  const { signals } = await loadSignals(sql, userId);
  const stats = ratingStats(signals);
  const weighted = signals.map((s) => ({ s, w: signalWeight(s, stats, now) })).filter((x) => x.w !== 0);
  weighted.sort((a, b) => Math.abs(b.w) - Math.abs(a.w));

  // Merkmale der 60 aussagekräftigsten Titel laden
  const strong = weighted.slice(0, 60);
  const titleInfo = new Map<string, { features: Features; title: string }>();
  await Promise.all(
    strong.map(async ({ s }) => {
      const kind = kindOf(s.mediaId);
      const append = kind === 'tv' ? 'keywords,aggregate_credits' : 'keywords,credits';
      try {
        const { body } = await tmdb.get(`/${kind}/${tmdbIdOf(s.mediaId)}`, { append_to_response: append }, lang);
        titleInfo.set(s.mediaId, { features: featuresFrom(kind, body).features, title: body.title ?? body.name });
      } catch (e) {
        console.warn('Details fehlen für', s.mediaId, (e as Error).message);
      }
    }),
  );
  const kwIdf = idf([...titleInfo.values()].map((t) => t.features.keywords));
  const items = strong.filter(({ s }) => titleInfo.has(s.mediaId)).map(({ s, w }) => ({ weight: w, vector: featureVector(titleInfo.get(s.mediaId)!.features, kwIdf) }));
  const profile = tasteProfile(items);

  const seeds: Seed[] = strong
    .filter(({ w, s }) => w > 0 && titleInfo.has(s.mediaId))
    .slice(0, 30)
    .map(({ s, w }) => ({ mediaId: s.mediaId, title: titleInfo.get(s.mediaId)!.title, weight: w, watchlist: s.watchlist }));

  // Kandidaten sammeln
  const pool = new Map<string, Candidate>();
  await Promise.all(
    seeds.map(async (seed) => {
      const kind = kindOf(seed.mediaId);
      try {
        const { body } = await tmdb.get(`/${kind}/${tmdbIdOf(seed.mediaId)}/recommendations`, {}, lang);
        addCandidates(pool, kind, body.results ?? [], seed);
      } catch {
        /* einzelne fehlende Empfehlungslisten sind kein Fehler */
      }
    }),
  );
  const topGenres = [...profile.entries()].filter(([k, v]) => k.startsWith('g:') && v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k.slice(2));
  const providerParam = myProviders.size ? { with_watch_providers: [...myProviders].join('|'), watch_region: region, with_watch_monetization_types: 'flatrate' } : {};
  for (const kind of ['movie', 'tv'] as const) {
    try {
      // Talk, News, Reality, Soap (und Kinder, solange das Profil sie nicht mag) sind als Dauerbrenner
      // zwar populär, aber selten eine gute Empfehlung.
      const skip = kind === 'tv' ? ['10763', '10764', '10766', '10767', '10762'].filter((g) => !topGenres.includes(g)) : [];
      const { body } = await tmdb.get(
        `/discover/${kind}`,
        {
          sort_by: 'popularity.desc',
          'vote_count.gte': kind === 'tv' ? 100 : 50,
          ...(topGenres.length ? { with_genres: topGenres.join('|') } : {}),
          ...(skip.length ? { without_genres: skip.join('|') } : {}),
          ...providerParam,
        },
        lang,
      );
      addCandidates(pool, kind, body.results ?? []);
    } catch {
      /* optional */
    }
  }
  try {
    const { body } = await tmdb.get('/trending/all/week', {}, lang);
    const noise = new Set([10763, 10764, 10766, 10767]);
    const trending = (body.results ?? []).filter((r: Json) => !((r.genre_ids ?? []) as number[]).some((g) => noise.has(g)));
    addCandidates(pool, 'movie', trending.slice(0, 10));
  } catch {
    /* optional */
  }

  const excluded = new Set(signals.map((s) => s.mediaId));
  const candidates = [...pool.values()].filter((c) => !excluded.has(c.mediaId));

  // Verfügbarkeit und Keywords für die vielversprechendsten Kandidaten nachladen
  const prelim = candidates
    .map((c) => ({ c, s: cosine(profile, featureVector(c.features)) + c.viaSeeds.length * 0.1 + c.voteAvg / 20 }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 80);
  await Promise.all(
    prelim.map(async ({ c }) => {
      const kind = kindOf(c.mediaId);
      const id = tmdbIdOf(c.mediaId);
      try {
        const { body } = await tmdb.get(`/${kind}/${id}/watch/providers`, {}, lang);
        const r = body.results?.[region] ?? {};
        const flat: Json[] = r.flatrate ?? [];
        const free: Json[] = [...(r.free ?? []), ...(r.ads ?? [])];
        const mine = flat.find((p) => myProviders.has(p.provider_id));
        if (mine) {
          c.availability = 1;
          c.availabilityLabel = `Verfügbar auf ${String(mine.provider_name).replace(/\s+(Standard|Basic)?\s*with Ads$/i, '')}`;
        } else if (free.length) {
          c.availability = 0.5;
          c.availabilityLabel = `Kostenlos bei ${free[0].provider_name}`;
        }
      } catch {
        /* ohne Verfügbarkeit weiter */
      }
      try {
        const { body } = await tmdb.get(`/${kind}/${id}/keywords`, {}, lang);
        const kw: Json[] = (body.keywords ?? body.results ?? []).slice(0, 20);
        c.features.keywords = kw.map((k) => k.id);
        for (const k of kw) c.featureNames![`k:${k.id}`] = k.name;
      } catch {
        /* optional */
      }
    }),
  );
  // Genre-Namen für Erklärungen
  for (const kind of ['movie', 'tv'] as const) {
    try {
      const { body } = await tmdb.get(`/genre/${kind}/list`, {}, lang);
      const names = new Map<number, string>((body.genres ?? []).map((g: Json) => [g.id, g.name]));
      for (const c of candidates) for (const g of c.features.genres) if (names.has(g)) c.featureNames![`g:${g}`] = names.get(g)!;
    } catch {
      /* optional */
    }
  }

  const liked = strong
    .filter(({ s }) => (s.rating ?? 0) >= 8 && titleInfo.has(s.mediaId))
    .map(({ s }) => {
      const v = featureVector(titleInfo.get(s.mediaId)!.features, kwIdf);
      // gleiche Skala wie scoreCandidate: Inhalt + typischer Graph-/Qualitätsanteil
      return 0.35 * cosine(profile, v) + 0.3 * 0.5 + 0.15 * 0.75 + 0.15 * 0.5;
    });

  const rails = buildRails({
    candidates,
    profile,
    seeds,
    excluded,
    nSignals: signals.length,
    now,
    keywordIdf: kwIdf,
    likedContentScores: liked,
  });

  await sql`delete from public.rec_candidate where user_id = ${userId}`;
  for (const r of rails) {
    await sql`
      insert into public.rec_candidate (id, user_id, rail, media_id, score, parts, reason, generated_at)
      values (${`${userId}:${r.rail}:${r.mediaId}`}, ${userId}, ${r.rail}, ${r.mediaId}, ${r.score},
              ${sql.json(r.parts)}, ${sql.json(r.reason)}, ${now.toISOString()})
      on conflict (id) do nothing`;
  }
  return { rails: new Set(rails.map((r) => r.rail)).size, items: rails.length, candidates: candidates.length, signals: signals.length };
}
