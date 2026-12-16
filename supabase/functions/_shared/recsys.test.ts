import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bayesQuality,
  buildRails,
  cosine,
  featureVector,
  fitMatch,
  jaccard,
  mmr,
  ratingStats,
  signalWeight,
  tasteProfile,
  type Candidate,
  type TitleSignals,
} from './recsys.ts';

const NOW = new Date('2026-12-16T00:00:00Z');
const sig = (o: Partial<TitleSignals>): TitleSignals => ({
  mediaId: 'x', rating: null, favorite: false, feedback: [], completed: false, rewatches: 0, binge: false,
  dropped: false, progress: 0, lastEventAt: '2026-12-01T00:00:00Z', hasUndatedOnly: false, ...o,
});

test('früh abgebrochene Serie ist stark negativ, spät abgebrochene schwach', () => {
  const st = { mean: 6, std: 2 };
  const early = signalWeight(sig({ dropped: true, progress: 0.2 }), st, NOW);
  const late = signalWeight(sig({ dropped: true, progress: 0.8 }), st, NOW);
  assert.ok(early < -0.9 && early > -1.0, `early=${early}`);
  assert.ok(late > -0.25 && late < -0.2, `late=${late}`);
});

test('Favorit + hohe Bewertung + Rewatch ist stark positiv; Zeitverfall wirkt', () => {
  const st = { mean: 6, std: 2 };
  const fresh = signalWeight(sig({ rating: 10, favorite: true, completed: true, rewatches: 2 }), st, NOW);
  const old = signalWeight(sig({ rating: 10, favorite: true, completed: true, rewatches: 2, lastEventAt: '2022-12-16T00:00:00Z' }), st, NOW);
  assert.ok(fresh > 3.5, `fresh=${fresh}`);
  assert.ok(old < fresh / 2);
  const undated = signalWeight(sig({ rating: 10, lastEventAt: null, hasUndatedOnly: true }), st, NOW);
  assert.equal(undated, 1); // (10-6)/2 · 0.5
});

test('Rating-Statistik ist robust bei wenigen Werten', () => {
  assert.deepEqual(ratingStats([sig({ rating: 9 })]), { mean: 6, std: 2 });
  const s = ratingStats([sig({ rating: 4 }), sig({ rating: 6 }), sig({ rating: 8 })]);
  assert.equal(s.mean, 6);
});

test('Geschmacksprofil mit Shrinkage und Kosinus', () => {
  const thriller = featureVector({ genres: [53], keywords: [1], people: [], year: 2015, lang: 'en' });
  const comedy = featureVector({ genres: [35], keywords: [2], people: [], year: 2015, lang: 'en' });
  const p = tasteProfile([
    { weight: 2, vector: thriller },
    { weight: 2, vector: thriller },
    { weight: -1.5, vector: comedy },
  ]);
  assert.ok((p.get('g:53') ?? 0) > 0.5);
  assert.ok((p.get('g:35') ?? 0) < 0);
  assert.ok(Math.abs(p.get('g:53')!) < 1);
  assert.ok(cosine(p, thriller) > cosine(p, comedy));
});

test('Bayes-Qualität schützt vor wenigen Stimmen', () => {
  assert.ok(bayesQuality(9.8, 12) < bayesQuality(8.2, 20000));
});

const cand = (id: string, genres: number[], extra: Partial<Candidate> = {}): Candidate => ({
  mediaId: id, title: id, posterPath: null, features: { genres, keywords: [], people: [], year: 2020, lang: 'en' },
  voteAvg: 7.5, voteCount: 1000, popularity: 20, releaseDate: '2020-01-01', viaSeeds: [], availability: 0,
  availabilityLabel: null, ...extra,
});

test('MMR verteilt Genres und hält die Kappe ein', () => {
  const items = [
    ...Array.from({ length: 8 }, (_, i) => ({ score: 0.9 - i * 0.01, c: cand(`a${i}`, [53]) })),
    { score: 0.5, c: cand('b', [35]) },
    { score: 0.45, c: cand('c', [18]) },
  ];
  const chosen = mmr(items, 5);
  const thrillers = chosen.filter((x) => x.c.features.genres[0] === 53).length;
  assert.equal(thrillers, 2); // 40 % von 5
  assert.ok(chosen.some((x) => x.c.mediaId === 'b'));
  assert.equal(jaccard(cand('x', [1]).features, cand('y', [1]).features), 1);
});

test('Rails: keine ausgeschlossenen Titel, Erklärungen, Hidden Gems, Weil-du-X', () => {
  const seeds = [{ mediaId: 'tv:1', title: 'Testserie', weight: 3 }, { mediaId: 'tv:2', title: 'Andere Serie', weight: 2 }];
  const candidates: Candidate[] = [
    cand('tv:10', [9648], { viaSeeds: [{ mediaId: 'tv:1', rank: 0 }, { mediaId: 'tv:2', rank: 1 }], availability: 1, availabilityLabel: 'Verfügbar auf Netflix', popularity: 200, voteCount: 20000 }),
    cand('tv:11', [9648], { viaSeeds: [{ mediaId: 'tv:1', rank: 1 }] }),
    cand('tv:12', [18], { viaSeeds: [{ mediaId: 'tv:1', rank: 2 }], voteAvg: 8.1, voteCount: 600, popularity: 3 }),
    cand('tv:13', [18], { viaSeeds: [{ mediaId: 'tv:1', rank: 3 }] }),
    cand('tv:14', [35], { viaSeeds: [{ mediaId: 'tv:1', rank: 4 }] }),
    cand('tv:1', [9648]), // bereits in der Bibliothek
  ];
  const profile = tasteProfile([{ weight: 3, vector: featureVector(candidates[0].features) }]);
  const items = buildRails({ candidates, profile, seeds, excluded: new Set(['tv:1']), nSignals: 20, now: NOW, likedContentScores: [0.5, 0.6, 0.7] });
  assert.ok(!items.some((i) => i.mediaId === 'tv:1'));
  const forYou = items.filter((i) => i.rail === 'for_you');
  assert.equal(forYou[0].mediaId, 'tv:10');
  assert.equal(forYou[0].reason.text, 'Weil dir Testserie und Andere Serie gefallen haben');
  assert.equal(forYou[0].reason.availability, 'Verfügbar auf Netflix');
  assert.ok(typeof forYou[0].reason.match === 'number');
  const gems = items.filter((i) => i.rail === 'hidden_gems');
  assert.ok(gems.some((g) => g.mediaId === 'tv:12'));
  assert.ok(!gems.some((g) => g.mediaId === 'tv:10')); // 20 000 Stimmen: keine versteckte Perle
  assert.ok(gems.every((g) => g.reason.kind === 'gem'));
  assert.ok(items.some((i) => i.rail === 'because:tv:1'));
});

test('kein Match-Prozent bei Cold Start', () => {
  const items = buildRails({ candidates: [cand('m:1', [1])], profile: new Map(), seeds: [], excluded: new Set(), nSignals: 3, now: NOW });
  assert.equal(items[0].reason.match, null);
});

test('Match-Kalibrierung trifft 90 % im Mittel', () => {
  const f = fitMatch([0.4, 0.5, 0.6])!;
  const avg = (f(0.4) + f(0.5) + f(0.6)) / 3;
  assert.ok(Math.abs(avg - 90) <= 1, `avg=${avg}`);
  assert.equal(fitMatch([0.5]), null);
});

test('Inhaltsgrund: Person und Genre bevorzugt, höchstens ein (englisches) Schlagwort als Thema', async () => {
  const { contentText } = await import('./recsys.ts');
  const base = { availability: null, match: null };
  assert.equal(contentText([['k:1', 'time travel'], ['k:2', 'time machine'], ['g:878', 'Science Fiction']], base)?.text, 'Science Fiction zum Thema „time travel“');
  assert.equal(contentText([['p:5', 'Louis Hofmann'], ['g:18', 'Drama']], base)?.text, 'Mit Louis Hofmann, dazu Drama');
  assert.equal(contentText([['g:80', 'Krimi'], ['g:18', 'Drama']], base)?.text, 'Du magst Krimi und Drama');
  assert.equal(contentText([], base), null);
});

test('Merkliste: schwaches positives Signal, Begründung behauptet kein "gefallen"', () => {
  const st = { mean: 6, std: 2 };
  assert.ok(signalWeight(sig({ watchlist: true, lastEventAt: null }), st, NOW) > 0);
  const seeds = [{ mediaId: 'tv:1', title: 'Dark', weight: 0.4, watchlist: true }];
  const candidates: Candidate[] = [cand('tv:10', [9648], { viaSeeds: [{ mediaId: 'tv:1', rank: 0 }] })];
  const profile = tasteProfile([{ weight: 0.4, vector: featureVector(cand('tv:1', [80]).features) }]);
  const items = buildRails({ candidates, profile, seeds, excluded: new Set(['tv:1']), nSignals: 1, now: NOW });
  assert.equal(items.find((i) => i.rail === 'for_you')?.reason.text, 'Passt zu Dark auf deiner Merkliste');
});
