/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { testCtx } from '../../test/sqlite.ts';
import { fakeTmdb } from '../../test/fakeTmdb.ts';
import { parseCsv, toCsv } from './csv.ts';
import { buildExport, exportCsvFiles } from './exporter.ts';
import { applyImport, detectSource, groupItems, matchAll, parseFiles, readFiles } from './importers.ts';

const fx = (n: string) => readFileSync(new URL(`../../test/fixtures/${n}`, import.meta.url), 'utf8');

test('CSV: Anführungszeichen, Kommas, Zeilenumbrüche, BOM; Rundreise', () => {
  const rows = parseCsv('﻿a,b\r\n"x, y","He said ""hi""\nnext"\n');
  assert.deepEqual(rows, [{ a: 'x, y', b: 'He said "hi"\nnext' }]);
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test('Letterboxd: Tagebuch mit Datum, Watched ohne Datum, Bewertung ×2, Rewatch', () => {
  const r = parseFiles({ 'diary.csv': fx('letterboxd-diary.csv'), 'watched.csv': fx('letterboxd-watched.csv'), 'ratings.csv': fx('letterboxd-ratings.csv') });
  assert.equal(r.source, 'letterboxd');
  assert.equal(r.items.length, 3); // Testfilm aus watched.csv ist schon im Tagebuch
  const first = r.items[0];
  assert.deepEqual([first.title, first.rating, first.watchedAt, first.precision], ['Testfilm', 9, '2024-01-02T12:00:00.000Z', 'day']);
  assert.equal(r.items[1].title, 'Film, mit Komma');
  assert.equal(r.items[1].rewatch, true);
  const old = r.items[2];
  assert.deepEqual([old.title, old.rating, old.watchedAt, old.precision], ['Alter Film', 6, null, 'unknown']);
});

test('IMDb: Filme und Serien, Episoden übersprungen, kein erfundenes Sehdatum', () => {
  const r = parseFiles({ 'ratings.csv': fx('imdb-ratings.csv') });
  assert.equal(r.source, 'imdb');
  assert.deepEqual(r.items.map((i) => [i.imdbId, i.kind, i.rating, i.watchedAt]), [
    ['tt0816692', 'movie', 9, null],
    ['tt5753856', 'tv', 10, null],
  ]);
  assert.equal(r.warnings.length, 1);
});

test('TV Time aus ZIP: Episoden mit Zeitstempel, gefolgte Serien ohne Episoden auf Watchlist', () => {
  const zip = zipSync({ 'export/seen_episode.csv': strToU8(fx('tvtime-seen_episode.csv')), 'export/followed_tv_show.csv': strToU8(fx('tvtime-followed_tv_show.csv')) });
  const files = readFiles('tvtime.zip', zip);
  assert.equal(detectSource(files), 'tvtime');
  const r = parseFiles(files);
  const eps = r.items.filter((i) => i.season !== undefined);
  assert.equal(eps.length, 3);
  assert.equal(eps[0].watchedAt, '2019-03-01T20:15:00.000Z');
  assert.equal(eps[0].tvdbId, 334824);
  const wl = r.items.filter((i) => i.watchlist);
  assert.deepEqual(wl.map((i) => i.title), ['Nur gefolgt']);
});

test('Zuordnung über IMDb-/TVDB-ID und Suche, mit Konfidenz', async () => {
  const f = fakeTmdb({
    '/find/tt0816692': { movie_results: [{ id: 200, title: 'Testfilm', release_date: '2014-11-05' }], tv_results: [] },
    '/find/334824': { movie_results: [], tv_results: [{ id: 100, name: 'Testserie', first_air_date: '2017-12-01' }] },
    '/search/movie': { results: [{ id: 300, title: 'Alter Film', release_date: '1985-01-01' }, { id: 301, title: 'Alter Film 2', release_date: '1990-01-01' }] },
  });
  const lb = parseFiles({ 'watched.csv': fx('letterboxd-watched.csv') });
  const groups = await matchAll(f, groupItems(lb.items));
  const old = groups.find((g) => g.title === 'Alter Film')!;
  assert.equal(old.chosen, 'movie:300');
  assert.equal(old.confidence, 1);

  const tv = parseFiles(readFiles('x.zip', zipSync({ 'seen_episode.csv': strToU8(fx('tvtime-seen_episode.csv')) })));
  const [g] = await matchAll(f, groupItems(tv.items));
  assert.equal(g.chosen, 'tv:100');
  assert.equal(g.items.length, 3);
});

test('Übernehmen: Episoden zugeordnet, unbekannte übersprungen, Wiederholung erzeugt keine Duplikate; Export enthält alles', async () => {
  const ctx = testCtx('2026-12-16T12:00:00Z');
  const f = fakeTmdb({ '/find/334824': { tv_results: [{ id: 100, name: 'Testserie' }] }, '/find/tt0816692': { movie_results: [{ id: 200, title: 'Testfilm' }] } });
  const tv = parseFiles({ 'seen_episode.csv': fx('tvtime-seen_episode.csv') });
  const imdb = parseFiles({ 'ratings.csv': fx('imdb-ratings.csv') });
  const groups = await matchAll(f, groupItems([...tv.items, ...imdb.items.filter((i) => i.kind === 'movie')]));
  const r1 = await applyImport(ctx, f, groups);
  assert.deepEqual([r1.titles, r1.events, r1.skippedEpisodes], [2, 3, 1]); // S03E09 existiert nicht
  const r2 = await applyImport(ctx, f, groups);
  assert.deepEqual([r2.titles, r2.events, r2.duplicates], [0, 0, 3]);

  const st = await ctx.db.getAll<{ media_id: string; status: string; rating: number | null }>('SELECT media_id, status, rating FROM library_entry ORDER BY media_id');
  assert.deepEqual(st, [
    { media_id: 'movie:200', status: 'completed', rating: 9 },
    { media_id: 'tv:100', status: 'caught_up', rating: null },
  ]);

  const data = await buildExport(ctx.db, ctx.now());
  assert.equal(data.library.length, 2);
  assert.equal(data.history.length, 3);
  const movie = data.library.find((l) => l.media_id === 'movie:200')!;
  assert.equal(movie.imdb_id, 'tt0816692');
  const csv = exportCsvFiles(data);
  const hist = parseCsv(csv['history.csv']);
  assert.equal(hist.length, 3);
  assert.ok(hist.some((h) => h.tvdb_id === '334824' && h.season_no === '1' && h.episode_no === '2'));
  assert.ok(hist.some((h) => h.media_id === 'movie:200' && h.watched_at === '' && h.precision === 'unknown'));
});
