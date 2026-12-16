/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveStatus,
  episodeCode,
  episodesUpTo,
  showProgress,
  sortUpNext,
  type EpisodeRef,
  type WatchEventRef,
} from './progress.ts';

const TODAY = '2026-12-16';
const eps: EpisodeRef[] = [
  { id: 100, seasonNo: 0, episodeNo: 1, airDate: '2020-01-01' }, // Special
  { id: 1, seasonNo: 1, episodeNo: 1, airDate: '2020-01-01' },
  { id: 2, seasonNo: 1, episodeNo: 2, airDate: '2020-01-08' },
  { id: 3, seasonNo: 2, episodeNo: 1, airDate: '2026-12-10' },
  { id: 4, seasonNo: 2, episodeNo: 2, airDate: '2026-12-24' }, // noch nicht ausgestrahlt
  { id: 5, seasonNo: 2, episodeNo: 3, airDate: null },
];
const ev = (episodeId: number, rewatchNo = 0, deleted = false): WatchEventRef => ({ episodeId, rewatchNo, deleted });

test('Fortschritt zählt nur ausgestrahlte, reguläre Folgen', () => {
  const p = showProgress(eps, [ev(1), ev(100)], TODAY);
  assert.equal(p.aired, 3);
  assert.equal(p.seen, 1);
  assert.equal(p.next?.id, 2);
});

test('Rewatch: nur der aktuelle Durchlauf zählt', () => {
  const p = showProgress(eps, [ev(1), ev(2), ev(3), ev(1, 1)], TODAY);
  assert.equal(p.seen, 1);
  assert.equal(p.next?.id, 2);
});

test('gelöschte Events zählen nicht', () => {
  const p = showProgress(eps, [ev(1), ev(2, 0, true)], TODAY);
  assert.equal(p.next?.id, 2);
});

test('Status-Ableitung für Serien', () => {
  const base = { kind: 'tv' as const, current: 'watchlist' as const, statusManual: false };
  assert.equal(deriveStatus({ ...base, hasEvents: false }), 'watchlist');
  const partial = showProgress(eps, [ev(1)], TODAY);
  assert.equal(deriveStatus({ ...base, hasEvents: true, progress: partial }), 'watching');
  const all = showProgress(eps, [ev(1), ev(2), ev(3)], TODAY);
  assert.equal(deriveStatus({ ...base, hasEvents: true, progress: all, tvStatus: 'Returning Series' }), 'caught_up');
  assert.equal(deriveStatus({ ...base, hasEvents: true, progress: all, tvStatus: 'Ended' }), 'completed');
});

test('Caught Up wird wieder Watching, sobald eine neue Folge ausgestrahlt ist', () => {
  const events = [ev(1), ev(2), ev(3)];
  const later = showProgress(eps, events, '2026-12-25');
  assert.equal(deriveStatus({ kind: 'tv', current: 'caught_up', statusManual: false, hasEvents: true, progress: later }), 'watching');
});

test('manueller Status (Dropped, On Hold) bleibt erhalten', () => {
  const p = showProgress(eps, [ev(1)], TODAY);
  assert.equal(deriveStatus({ kind: 'tv', current: 'dropped', statusManual: true, hasEvents: true, progress: p }), 'dropped');
});

test('Film mit Event ist Completed', () => {
  assert.equal(deriveStatus({ kind: 'movie', current: 'watchlist', statusManual: false, hasEvents: true }), 'completed');
});

test('Bis hierhin gesehen: nur ungesehene, ausgestrahlte Folgen bis zur gewählten', () => {
  const ids = episodesUpTo(eps, [ev(1)], eps[3], TODAY).map((e) => e.id);
  assert.deepEqual(ids, [2, 3]);
});

test('Smart Sorting: neue Folge zieht eine Serie nach oben', () => {
  const sorted = sortUpNext([
    { mediaId: 'tv:a', lastWatchedAt: '2026-12-01T20:00:00Z', upNextBoost: null },
    { mediaId: 'tv:b', lastWatchedAt: '2026-10-01T20:00:00Z', upNextBoost: '2026-12-15' },
    { mediaId: 'tv:c', lastWatchedAt: null, upNextBoost: null },
  ]);
  assert.deepEqual(sorted.map((s) => s.mediaId), ['tv:b', 'tv:a', 'tv:c']);
});

test('Episoden-Code', () => {
  assert.equal(episodeCode({ seasonNo: 2, episodeNo: 5 }), 'S02E05');
});
