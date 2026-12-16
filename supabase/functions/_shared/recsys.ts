// Empfehlungs-Engine: Signalgewichte, Geschmacksprofil, Scoring, MMR-Reranking, Erklärungen.
// Rein funktional, ohne Netz- oder Datenbankzugriff; die Edge Function `recs` liefert die Daten.

// ---------------------------------------------------------------------------------------------
// 1. Signalgewichte pro Titel der Bibliothek
// ---------------------------------------------------------------------------------------------

export interface TitleSignals {
  mediaId: string;
  /** 1..10 oder null */
  rating: number | null;
  favorite: boolean;
  feedback: ('thumbs_up' | 'thumbs_down' | 'not_interested' | 'hide')[];
  completed: boolean;
  rewatches: number;
  /** ≥ 3 Folgen an einem Tag im ersten Durchlauf */
  binge: boolean;
  dropped: boolean;
  /** 0..1 */
  progress: number;
  /** ISO-Zeit des letzten datierten Events, null wenn nur undatierte Events existieren */
  lastEventAt: string | null;
  hasUndatedOnly: boolean;
  /** Steht auf der Merkliste (noch nicht gesehen): schwaches, aber aktuelles Interesse */
  watchlist?: boolean;
}

const FEEDBACK_WEIGHT = { thumbs_up: 0.7, thumbs_down: -1.0, not_interested: -0.6, hide: 0 } as const;
const DECAY_DAYS = 540;

export function ratingStats(signals: TitleSignals[]): { mean: number; std: number } {
  const r = signals.map((s) => s.rating).filter((x): x is number => x !== null);
  if (r.length < 3) return { mean: 6, std: 2 }; // neutrale Annahme für wenige Bewertungen
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const std = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / r.length) || 1;
  return { mean, std: Math.max(std, 1) };
}

/** w_i = (explizit + implizit) · Zeitverfall; siehe Architektur-Dokument Abschnitt 3.1. */
export function signalWeight(s: TitleSignals, stats: { mean: number; std: number }, now: Date): number {
  let explicit = 0;
  if (s.rating !== null) explicit += (s.rating - stats.mean) / stats.std;
  if (s.favorite) explicit += 1.0;
  for (const f of s.feedback) explicit += FEEDBACK_WEIGHT[f];
  let implicit = 0;
  if (s.completed) implicit += 0.5;
  implicit += 0.3 * Math.min(s.rewatches, 3);
  if (s.binge) implicit += 0.3;
  if (s.watchlist) implicit += 0.4;
  if (s.dropped) implicit -= 1.2 * (1 - Math.min(Math.max(s.progress, 0), 1));
  let decay = 0.5;
  if (s.lastEventAt) {
    const days = Math.max(0, (now.getTime() - Date.parse(s.lastEventAt)) / 86400e3);
    decay = Math.exp(-days / DECAY_DAYS);
  } else if (!s.hasUndatedOnly) {
    decay = 1; // nur auf der Watchlist: Absicht ist aktuell
  }
  return (explicit + implicit) * decay;
}

// ---------------------------------------------------------------------------------------------
// 2. Merkmale und Geschmacksprofil
// ---------------------------------------------------------------------------------------------

export interface Features {
  genres: number[];
  keywords: number[];
  /** Top-Cast und Regie/Creator */
  people: number[];
  year: number | null;
  lang: string | null;
}

/** Merkmalsschlüssel mit Gewicht (Keywords per IDF, damit seltene Themen mehr zählen). */
export function featureVector(f: Features, keywordIdf: Map<number, number> = new Map()): Map<string, number> {
  const v = new Map<string, number>();
  for (const g of f.genres) v.set(`g:${g}`, 1);
  for (const k of f.keywords) v.set(`k:${k}`, keywordIdf.get(k) ?? 1);
  for (const p of f.people) v.set(`p:${p}`, 0.8);
  if (f.year) v.set(`d:${Math.floor(f.year / 10) * 10}`, 0.5);
  if (f.lang) v.set(`l:${f.lang}`, 0.5);
  return v;
}

/** P_u(f) = Σ w·x / (Σ |w|·x + k), Shrinkage k = 3. */
export function tasteProfile(items: { weight: number; vector: Map<string, number> }[], k = 3): Map<string, number> {
  const num = new Map<string, number>();
  const den = new Map<string, number>();
  for (const { weight, vector } of items) {
    for (const [f, x] of vector) {
      num.set(f, (num.get(f) ?? 0) + weight * x);
      den.set(f, (den.get(f) ?? 0) + Math.abs(weight) * x);
    }
  }
  const p = new Map<string, number>();
  for (const [f, n] of num) p.set(f, n / ((den.get(f) ?? 0) + k));
  return p;
}

export function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [, x] of a) na += x * x;
  for (const [f, x] of b) {
    nb += x * x;
    dot += (a.get(f) ?? 0) * x;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function idf(docs: number[][]): Map<number, number> {
  const df = new Map<number, number>();
  for (const d of docs) for (const k of new Set(d)) df.set(k, (df.get(k) ?? 0) + 1);
  const n = Math.max(docs.length, 1);
  const out = new Map<number, number>();
  for (const [k, c] of df) out.set(k, 1 + Math.log(n / c));
  return out;
}

// ---------------------------------------------------------------------------------------------
// 3. Kandidaten und Scoring
// ---------------------------------------------------------------------------------------------

export interface Candidate {
  mediaId: string;
  title: string;
  posterPath: string | null;
  features: Features;
  voteAvg: number;
  voteCount: number;
  popularity: number;
  releaseDate: string | null;
  /** Seeds, über deren TMDB-Empfehlungen der Kandidat gefunden wurde, mit Rang (0 = erster) */
  viaSeeds: { mediaId: string; rank: number }[];
  /** 1 = Flatrate in eigenem Abo, 0.5 = kostenlos/mit Werbung, 0 = sonst */
  availability: number;
  availabilityLabel: string | null;
  /** Namen für Erklärungen */
  featureNames?: Record<string, string>;
}

export interface Seed {
  mediaId: string;
  title: string;
  weight: number;
  /** nur gemerkt, nicht gesehen: Begründung darf nicht "gefallen" behaupten */
  watchlist?: boolean;
}

export interface ScoreParts {
  content: number;
  graph: number;
  quality: number;
  availability: number;
  fresh: number;
  popPenalty: number;
}

export interface ScoreOptions {
  hiddenGems?: boolean;
  /** Anzahl Signale des Nutzers (für Cold-Start-Mischung) */
  nSignals: number;
  now: Date;
  /** max. Popularität im Kandidatenpool */
  popMax: number;
}

export const WEIGHTS = { content: 0.35, graph: 0.3, quality: 0.15, availability: 0.15, fresh: 0.05 };
const BAYES_M = 200;
const BAYES_C = 6.5;

export function bayesQuality(voteAvg: number, voteCount: number): number {
  return ((voteCount * voteAvg + BAYES_M * BAYES_C) / (voteCount + BAYES_M)) / 10;
}

export function graphScore(c: Candidate, seeds: Map<string, Seed>): { value: number; top: Seed[] } {
  const maxW = Math.max(...[...seeds.values()].map((s) => s.weight), 1e-9);
  const contribs = c.viaSeeds
    .map((v) => {
      const s = seeds.get(v.mediaId);
      return s && s.weight > 0 ? { seed: s, v: (s.weight / maxW) * (1 - v.rank / 20) } : null;
    })
    .filter((x): x is { seed: Seed; v: number } => x !== null)
    .sort((a, b) => b.v - a.v)
    .slice(0, 3);
  const value = Math.min(1, contribs.reduce((a, b) => a + b.v, 0) / 1.5);
  return { value, top: contribs.map((x) => x.seed) };
}

export function isHiddenGemCandidate(c: Candidate): boolean {
  return c.voteCount >= 50 && c.voteCount <= 2000 && bayesQuality(c.voteAvg, c.voteCount) >= 0.7;
}

export function scoreCandidate(
  c: Candidate,
  profile: Map<string, number>,
  seeds: Map<string, Seed>,
  opt: ScoreOptions,
  keywordIdf?: Map<number, number>,
): { score: number; parts: ScoreParts; topSeeds: Seed[] } {
  const content = Math.max(0, cosine(profile, featureVector(c.features, keywordIdf)));
  const g = graphScore(c, seeds);
  const quality = bayesQuality(c.voteAvg, c.voteCount);
  const days = c.releaseDate ? (opt.now.getTime() - Date.parse(c.releaseDate)) / 86400e3 : Infinity;
  const fresh = days >= 0 && days <= 90 ? 1 : 0;
  const lambda = opt.hiddenGems ? 0.35 : 0.1;
  const popPenalty = lambda * (Math.log(1 + c.popularity) / Math.log(1 + Math.max(opt.popMax, 1)));
  const parts: ScoreParts = { content, graph: g.value, quality, availability: c.availability, fresh, popPenalty };
  let score =
    WEIGHTS.content * content + WEIGHTS.graph * g.value + WEIGHTS.quality * quality +
    WEIGHTS.availability * c.availability + WEIGHTS.fresh * fresh - popPenalty;
  // Cold Start: bis 15 Signale Richtung "gut und verfügbar" mischen
  const rho = Math.max(0, 1 - opt.nSignals / 15);
  if (rho > 0) {
    const popular = 0.5 * quality + 0.3 * c.availability + 0.2 * (Math.log(1 + c.popularity) / Math.log(1 + Math.max(opt.popMax, 1)));
    score = (1 - rho) * score + rho * popular;
  }
  return { score, parts, topSeeds: g.top };
}

// ---------------------------------------------------------------------------------------------
// 4. MMR-Reranking mit Kappen
// ---------------------------------------------------------------------------------------------

export function jaccard(a: Features, b: Features): number {
  const sa = new Set([...a.genres.map((g) => `g${g}`), ...a.keywords.map((k) => `k${k}`)]);
  const sb = new Set([...b.genres.map((g) => `g${g}`), ...b.keywords.map((k) => `k${k}`)]);
  if (!sa.size && !sb.size) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export function mmr<T extends { score: number; c: Candidate }>(items: T[], n: number, lambda = 0.7, maxGenreShare = 0.4): T[] {
  const chosen: T[] = [];
  const pool = [...items].sort((a, b) => b.score - a.score);
  const genreCount = new Map<number, number>();
  const cap = Math.max(1, Math.floor(n * maxGenreShare));
  while (chosen.length < n && pool.length) {
    let bestIdx = -1;
    let best = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const it = pool[i];
      const primary = it.c.features.genres[0];
      if (primary !== undefined && (genreCount.get(primary) ?? 0) >= cap) continue;
      const sim = chosen.length ? Math.max(...chosen.map((s) => jaccard(it.c.features, s.c.features))) : 0;
      const v = lambda * it.score - (1 - lambda) * sim;
      if (v > best) {
        best = v;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break; // nur noch Titel aus gekappten Genres
    const [pick] = pool.splice(bestIdx, 1);
    const primary = pick.c.features.genres[0];
    if (primary !== undefined) genreCount.set(primary, (genreCount.get(primary) ?? 0) + 1);
    chosen.push(pick);
  }
  return chosen;
}

// ---------------------------------------------------------------------------------------------
// 5. Erklärung und Match-Prozent
// ---------------------------------------------------------------------------------------------

export interface Reason {
  kind: 'graph' | 'content' | 'gem' | 'popular';
  text: string;
  seeds?: string[];
  availability?: string | null;
  match?: number | null;
}

export function explain(
  c: Candidate,
  parts: ScoreParts,
  topSeeds: Seed[],
  profile: Map<string, number>,
  opts: { hiddenGems?: boolean; match: number | null },
): Reason {
  const base = { availability: c.availabilityLabel, match: opts.match };
  if (opts.hiddenGems && isHiddenGemCandidate(c)) {
    return { ...base, kind: 'gem', text: `Versteckte Perle: ${c.voteAvg.toFixed(1)} bei nur ${c.voteCount.toLocaleString('de-CH')} Stimmen` };
  }
  const graphReason = (): Reason | null => {
    if (!topSeeds.length) return null;
    const top = topSeeds.slice(0, 2);
    const names = top.map((s) => s.title);
    const text = top.every((s) => s.watchlist)
      ? `Passt zu ${names.join(' und ')} auf deiner Merkliste`
      : `Weil dir ${names.join(' und ')} gefallen ${names.length > 1 ? 'haben' : 'hat'}`;
    return { ...base, kind: 'graph', seeds: top.map((s) => s.mediaId), text };
  };
  const contentReason = (): Reason | null => {
    if (parts.content <= 0) return null;
    const ranked = [...featureVector(c.features).keys()]
      .filter((f) => (profile.get(f) ?? 0) > 0 && c.featureNames?.[f])
      .sort((a, b) => (profile.get(b) ?? 0) - (profile.get(a) ?? 0));
    return contentText(ranked.map((f) => [f, c.featureNames![f]] as [string, string]), base);
  };
  // Der stärkere Summand erklärt; fehlt dafür ein benennbarer Grund, der andere.
  const order = WEIGHTS.graph * parts.graph >= WEIGHTS.content * parts.content ? [graphReason, contentReason] : [contentReason, graphReason];
  for (const make of order) {
    const r = make();
    if (r) return r;
  }
  return { ...base, kind: 'popular', text: `Beliebt und gut bewertet (${c.voteAvg.toFixed(1)})` };
}

/**
 * Lesbarer Inhaltsgrund. Personen und Genres sind übersetzt, TMDB-Schlagwörter nur englisch:
 * deshalb höchstens ein Schlagwort, und zwar als "Thema".
 */
export function contentText(ranked: [string, string][], base: Pick<Reason, 'availability' | 'match'>): Reason | null {
  const person = ranked.find(([f]) => f.startsWith('p:'));
  const genres = ranked.filter(([f]) => f.startsWith('g:')).slice(0, 2).map(([, n]) => n);
  const keyword = ranked.find(([f]) => f.startsWith('k:'));
  let text: string | null = null;
  if (person && genres.length) text = `Mit ${person[1]}, dazu ${genres[0]}`;
  else if (person) text = `Mit ${person[1]}`;
  else if (genres.length && keyword) text = `${genres[0]} zum Thema „${keyword[1]}“`;
  else if (genres.length) text = `Du magst ${genres.join(' und ')}`;
  else if (keyword) text = `Zum Thema „${keyword[1]}“`;
  return text ? { ...base, kind: 'content', text } : null;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * Kalibriert σ(a·s + b) so, dass die eigenen Lieblingstitel (Bewertung ≥ 8) im Mittel 90 % ergeben.
 * Gibt null zurück, wenn zu wenige Daten vorliegen.
 */
export function fitMatch(likedScores: number[], a = 6): ((s: number) => number) | null {
  if (likedScores.length < 3) return null;
  let lo = -20;
  let hi = 20;
  for (let i = 0; i < 60; i++) {
    const b = (lo + hi) / 2;
    const mean = likedScores.reduce((acc, s) => acc + sigmoid(a * s + b), 0) / likedScores.length;
    if (mean < 0.9) lo = b;
    else hi = b;
  }
  const b = (lo + hi) / 2;
  return (s) => Math.round(100 * Math.min(0.99, sigmoid(a * s + b)));
}

// ---------------------------------------------------------------------------------------------
// 6. Rails zusammenstellen
// ---------------------------------------------------------------------------------------------

export interface RailItem {
  rail: string;
  mediaId: string;
  score: number;
  parts: ScoreParts & { onSubs: boolean };
  reason: Reason & { title: string; posterPath: string | null; mediaKind: string };
}

export interface BuildInput {
  candidates: Candidate[];
  profile: Map<string, number>;
  seeds: Seed[];
  excluded: Set<string>;
  nSignals: number;
  now: Date;
  keywordIdf?: Map<number, number>;
  likedContentScores?: number[];
  perRail?: number;
}

export function buildRails(input: BuildInput): RailItem[] {
  const n = input.perRail ?? 20;
  const seeds = new Map(input.seeds.map((s) => [s.mediaId, s]));
  const pool = input.candidates.filter((c) => !input.excluded.has(c.mediaId));
  const popMax = Math.max(1, ...pool.map((c) => c.popularity));
  const showMatch = input.nSignals >= 15;
  const match = showMatch ? fitMatch(input.likedContentScores ?? []) : null;

  const score = (gems: boolean) =>
    pool.map((c) => {
      const r = scoreCandidate(c, input.profile, seeds, { hiddenGems: gems, nSignals: input.nSignals, now: input.now, popMax }, input.keywordIdf);
      return { c, ...r };
    });

  const out: RailItem[] = [];
  const emit = (rail: string, items: ReturnType<typeof score>, gems: boolean) => {
    for (const it of items) {
      const reason = explain(it.c, it.parts, it.topSeeds, input.profile, { hiddenGems: gems, match: match ? match(it.score) : null });
      out.push({
        rail,
        mediaId: it.c.mediaId,
        score: it.score,
        parts: { ...it.parts, onSubs: it.c.availability === 1 },
        reason: { ...reason, title: it.c.title, posterPath: it.c.posterPath, mediaKind: it.c.mediaId.split(':')[0] },
      });
    }
  };

  const normal = score(false);
  emit('for_you', mmr(normal, n), false);

  const gems = score(true).filter((x) => isHiddenGemCandidate(x.c));
  emit('hidden_gems', mmr(gems, n), true);

  // "Weil du X geliebt hast": je eine Rail für die drei stärksten Seeds mit genug Kandidaten
  const topSeeds = [...input.seeds].filter((s) => s.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, 3);
  for (const s of topSeeds) {
    const via = normal
      .filter((x) => x.c.viaSeeds.some((v) => v.mediaId === s.mediaId))
      .map((x) => ({ ...x, topSeeds: [s] }));
    if (via.length >= 4) emit(`because:${s.mediaId}`, mmr(via, Math.min(n, 12)), false);
  }
  return out;
}
