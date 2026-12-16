import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheKey, languageChain, listLanguage, matchRoute, mergeLocalized, needsFallback, sanitizeParams } from './tmdb-policy.ts';

test('erlaubte und verbotene Pfade', () => {
  assert.equal(matchRoute('/tv/1399')?.ttl, 'static');
  assert.equal(matchRoute('/tv/1399/season/2')?.ttl, 'dynamic');
  assert.equal(matchRoute('/movie/603/watch/providers')?.ttl, 'dynamic');
  assert.equal(matchRoute('/search/multi')?.ttl, 'search');
  assert.equal(matchRoute('/account/123'), null);
  assert.equal(matchRoute('/tv/1399/../../account'), null);
});

test('Parameter werden gefiltert und sortiert', () => {
  const p = sanitizeParams(new URLSearchParams('query=dark&api_key=geheim&page=2&path=/x&lang=de'));
  assert.equal(p.toString(), 'page=2&query=dark');
});

test('Cache-Key ist unabhängig von der Parameter-Reihenfolge', () => {
  const a = cacheKey('/search/tv', sanitizeParams(new URLSearchParams('query=a&page=1')), 'de-CH');
  const b = cacheKey('/search/tv', sanitizeParams(new URLSearchParams('page=1&query=a')), 'de-CH');
  assert.equal(a, b);
});

test('Sprachkette ohne Duplikate', () => {
  assert.deepEqual(languageChain('de-CH'), ['de-CH', 'de-DE', 'en-US']);
  assert.deepEqual(languageChain('de-DE'), ['de-DE', 'en-US']);
  assert.deepEqual(languageChain(null), ['de-CH', 'de-DE', 'en-US']);
});

test('leere deutsche Texte werden feldweise aus dem Fallback gefüllt', () => {
  const de = { id: 1, name: 'Dark', overview: '', episodes: [{ id: 10, name: 'Folge 1', overview: '' }] };
  const en = { id: 1, name: 'Dark', overview: 'A missing child...', episodes: [{ id: 10, name: 'Secrets', overview: 'Ep text' }] };
  assert.equal(needsFallback(de), true);
  const merged = mergeLocalized(de, en);
  assert.equal(merged.overview, 'A missing child...');
  assert.deepEqual(merged.episodes, [{ id: 10, name: 'Folge 1', overview: 'Ep text' }]);
  assert.equal(needsFallback(merged), false);
});

test('Personen-Details sind lokalisiert (Biografie mit Fallback), Filmografie nicht; Video-Sprache erlaubt', () => {
  assert.equal(matchRoute('/person/1190668')?.localized, true);
  assert.equal(matchRoute('/person/1190668/combined_credits')?.localized, false);
  assert.equal(sanitizeParams(new URLSearchParams({ include_video_language: 'de,en,null' })).get('include_video_language'), 'de,en,null');
  assert.equal(needsFallback({ name: 'X', biography: '' }), true);
});

test('de-CH: unübersetzter Originaltitel wird durch den deutschen ersetzt, echte Schweizer Titel bleiben', () => {
  const ch = { title: '君の名は。', original_title: '君の名は。', original_language: 'ja', overview: '' };
  const de = { title: 'Your Name. - Gestern, heute und für immer', original_title: '君の名は。', original_language: 'ja', overview: 'Mitsuha …' };
  assert.equal(needsFallback(ch, true), true);
  const merged = mergeLocalized(ch, de, true);
  assert.equal(merged.title, 'Your Name. - Gestern, heute und für immer');
  assert.equal(merged.overview, 'Mitsuha …');
  // Deutscher Originaltitel ist kein Übersetzungsfehler
  assert.equal(needsFallback({ title: 'Das Boot', original_title: 'Das Boot', original_language: 'de', overview: 'x' }, true), false);
  // Gleicher Titel in allen Sprachen (Interstellar): bleibt, auch wenn de-DE ebenfalls den Originaltitel hat
  const inter = { title: 'Interstellar', original_title: 'Interstellar', original_language: 'en', overview: 'x' };
  assert.equal(mergeLocalized(inter, { ...inter }, true).title, 'Interstellar');
  assert.equal(listLanguage('de-CH'), 'de-DE');
  assert.equal(listLanguage('en-US'), 'en-US');
});
