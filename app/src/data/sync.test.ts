/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx } from '../../test/sqlite.ts';
import { addToWatchlist, giveFeedback, markEpisodeWatched, removeFromLibrary, setRating } from './library.ts';
import { setProviders } from './profile.ts';
import { clearUserData, pullChanges, pushChanges, syncDdl, type Remote } from './sync.ts';

/** Server-Attrappe: Tabellen als Maps, updated_at mit steigender Server-Uhr, Booleans/JSON wie Postgres. */
function fakeServer() {
  const tables = new Map<string, Map<string, Record<string, unknown>>>();
  let clock = Date.parse('2026-12-16T10:00:00Z');
  const t = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!;
  const log: string[] = [];
  const remote: Remote & { failNext?: unknown } = {
    async upsert(table, rows) {
      if (remote.failNext) {
        const e = remote.failNext;
        remote.failNext = undefined;
        throw e;
      }
      for (const r of rows) {
        if (r.rating === 99) throw Object.assign(new Error('check violation'), { code: '23514' });
        t(table).set(String(r.id), { ...t(table).get(String(r.id)), ...r, updated_at: new Date((clock += 1000)).toISOString() });
      }
      log.push(`upsert ${table} ${rows.length}`);
    },
    async remove(table, ids) {
      for (const id of ids) t(table).delete(id);
      log.push(`delete ${table} ${ids.length}`);
    },
    async select(table, since) {
      return [...t(table).values()].filter((r) => !since || String(r.updated_at) > since).sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)));
    },
  };
  return { remote, tables: t, log };
}

function device(now?: string) {
  const ctx = testCtx(now);
  for (const s of syncDdl()) ctx.db.raw.exec(s);
  return ctx;
}

const EP = { id: 11, seasonNo: 1, episodeNo: 1, airDate: '2026-01-01' };

test('Änderungen werden hochgeladen, auf einem zweiten Gerät heruntergeladen, Booleans richtig umgewandelt', async () => {
  const server = fakeServer();
  const a = device();
  await addToWatchlist(a, 'movie:1');
  await setRating(a, 'movie:1', 8);
  await markEpisodeWatched(a, 'tv:2', EP);
  const p = await pushChanges(a.db, server.remote);
  assert.equal(p.dropped, 0);
  const row = server.tables('library_entry').get(`${a.userId}:movie:1`)!;
  assert.equal(row.is_favorite, false);
  assert.equal(row.rating, 8);
  assert.equal((await a.db.getAll('SELECT * FROM _outbox')).length, 0);

  const b = device();
  await pullChanges(b.db, server.remote);
  const lib = await b.db.getAll<any>('SELECT media_id, rating, is_favorite FROM library_entry ORDER BY media_id');
  assert.deepEqual(lib.map((l) => ({ ...l })), [
    { media_id: 'movie:1', rating: 8, is_favorite: 0 },
    { media_id: 'tv:2', rating: null, is_favorite: 0 },
  ]);
  assert.equal((await b.db.getAll('SELECT * FROM watch_event')).length, 1);
  assert.equal((await b.db.getAll('SELECT * FROM _outbox')).length, 0, 'Herunterladen erzeugt keine Uploads');
});

test('Inkrementell: nur Neues wird geholt; Soft-Delete kommt an', async () => {
  const server = fakeServer();
  const a = device();
  const b = device();
  await addToWatchlist(a, 'movie:1');
  await pushChanges(a.db, server.remote);
  await pullChanges(b.db, server.remote);
  await removeFromLibrary(a, 'movie:1');
  await pushChanges(a.db, server.remote);
  const r = await pullChanges(b.db, server.remote, ['library_entry']);
  assert.equal(r.changed, 1);
  const row = await b.db.getOptional<any>('SELECT deleted_at FROM library_entry');
  assert.ok(row.deleted_at);
});

test('Kleine Tabellen: Löschungen anderer Geräte kommen an (Abos abgewählt)', async () => {
  const server = fakeServer();
  const a = device();
  const b = device();
  await setProviders(a, 'CH', [8, 337]);
  await pushChanges(a.db, server.remote);
  await pullChanges(b.db, server.remote);
  assert.equal((await b.db.getAll('SELECT * FROM user_provider')).length, 2);
  await setProviders(a, 'CH', [8]);
  await pushChanges(a.db, server.remote);
  await pullChanges(b.db, server.remote);
  assert.deepEqual((await b.db.getAll<any>('SELECT provider_id FROM user_provider')).map((r) => r.provider_id), [8]);
});

test('Lokale, nicht hochgeladene Änderungen gewinnen gegen den Serverstand', async () => {
  const server = fakeServer();
  const a = device();
  const b = device();
  await setRating(a, 'movie:1', 5);
  await pushChanges(a.db, server.remote);
  await pullChanges(b.db, server.remote);
  await setRating(b, 'movie:1', 9); // offline geändert
  await setRating(a, 'movie:1', 3);
  await pushChanges(a.db, server.remote);
  await pullChanges(b.db, server.remote);
  assert.equal((await b.db.getOptional<any>('SELECT rating FROM library_entry'))!.rating, 9);
  await pushChanges(b.db, server.remote); // jetzt gewinnt b (Last-Writer-Wins)
  await pullChanges(a.db, server.remote);
  assert.equal((await a.db.getOptional<any>('SELECT rating FROM library_entry'))!.rating, 9);
});

test('Netzwerkfehler: Queue bleibt erhalten; abgelehnte Zeile wird einzeln verworfen', async () => {
  const server = fakeServer();
  const a = device();
  await addToWatchlist(a, 'movie:1');
  await giveFeedback(a, 'movie:7', 'hide');
  server.remote.failNext = new TypeError('Network request failed');
  await assert.rejects(pushChanges(a.db, server.remote));
  assert.ok((await a.db.getAll('SELECT * FROM _outbox')).length > 0);
  await addToWatchlist(a, 'movie:2');
  await a.db.execute("UPDATE library_entry SET rating = 99 WHERE media_id = 'movie:2'"); // wird vom Server abgelehnt
  const p = await pushChanges(a.db, server.remote);
  assert.equal(p.dropped, 1);
  assert.ok(server.tables('library_entry').has(`${a.userId}:movie:1`));
  assert.ok(server.tables('feedback').has(`${a.userId}:movie:7:hide`));
  assert.equal((await a.db.getAll('SELECT * FROM _outbox')).length, 0);
});

test('Empfehlungen sind nur lesbar: JSON wird als Text gespeichert, nie hochgeladen; Abmelden leert alles', async () => {
  const server = fakeServer();
  server.tables('rec_candidate').set('r1', { id: 'r1', user_id: 'u', rail: 'for_you', media_id: 'movie:5', score: 0.5, parts: { onSubs: true }, reason: { text: 'x' }, updated_at: 'x' });
  const a = device();
  await pullChanges(a.db, server.remote);
  const r = await a.db.getOptional<any>('SELECT parts, reason FROM rec_candidate');
  assert.equal(r.parts, '{"onSubs":true}');
  assert.equal((await a.db.getAll('SELECT * FROM _outbox')).length, 0);
  await clearUserData(a.db);
  assert.equal((await a.db.getAll('SELECT * FROM rec_candidate')).length, 0);
});

test('Spät committete Zeile mit älterem updated_at wird trotzdem geholt; Bekanntes zählt nicht als Änderung', async () => {
  const server = fakeServer();
  const a = device();
  const b = device();
  await addToWatchlist(a, 'movie:1');
  await pushChanges(a.db, server.remote);
  await pullChanges(b.db, server.remote);
  // Zweiter Pull ohne Neues: keine Änderung (sonst würde die UI bei jedem Abgleich neu rendern).
  assert.equal((await pullChanges(b.db, server.remote, ['library_entry'])).changed, 0);
  // Eine parallele Server-Transaktion schreibt eine Zeile mit updated_at kurz VOR dem Cursor.
  const first = [...server.tables('library_entry').values()][0];
  const late = new Date(Date.parse(String(first.updated_at)) - 30_000).toISOString();
  server.tables('library_entry').set('x:movie:2', { ...first, id: 'x:movie:2', media_id: 'movie:2', updated_at: late });
  const r = await pullChanges(b.db, server.remote, ['library_entry']);
  assert.equal(r.changed, 1);
  assert.ok(await b.db.getOptional("SELECT id FROM library_entry WHERE id = 'x:movie:2'"));
});
