import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './db.ts';

let db: Awaited<ReturnType<typeof freshDb>>;
before(async () => {
  db = await freshDb();
  await db.sql`insert into auth.users values (${USER_A}), (${USER_B})`;
  await db.sql`grant all on all tables in schema public to authenticated`;
});
after(async () => {
  await db.drop();
});

/** Führt SQL als angemeldeter Nutzer aus (wie PostgREST mit dessen JWT). */
async function as<T>(user: string, fn: (sql: typeof db.sql) => Promise<T>): Promise<T> {
  return db.sql.begin(async (tx: any) => {
    await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  }) as Promise<T>;
}

const TABLES = ['profile', 'user_provider', 'push_device', 'library_entry', 'watch_event', 'user_list', 'feedback'];

test('jede persönliche Tabelle hat RLS aktiv', async () => {
  const rows = await db.sql<{ relname: string; relrowsecurity: boolean }[]>`
    select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`;
  for (const t of [...TABLES, 'list_item', 'rec_candidate']) {
    assert.equal(rows.find((r) => r.relname === t)?.relrowsecurity, true, t);
  }
});

test('Nutzer sehen und schreiben nur eigene Zeilen', async () => {
  await as(USER_A, (sql) => sql`insert into library_entry (id, user_id, media_id, status) values ('a1', ${USER_A}, 'tv:1', 'watchlist')`);
  await as(USER_B, (sql) => sql`insert into library_entry (id, user_id, media_id, status) values ('b1', ${USER_B}, 'tv:1', 'watchlist')`);
  const seenByA = await as(USER_A, (sql) => sql`select id from library_entry`);
  assert.deepEqual(seenByA.map((r: any) => r.id), ['a1']);
  await assert.rejects(as(USER_A, (sql) => sql`insert into library_entry (id, user_id, media_id, status) values ('x', ${USER_B}, 'tv:2', 'watchlist')`));
  const upd = await as(USER_A, (sql) => sql`update library_entry set status = 'dropped' where id = 'b1' returning id`);
  assert.equal(upd.length, 0);
});

test('Empfehlungen sind für Nutzer nur lesbar; Cache-Schema ist gesperrt', async () => {
  await db.sql`insert into rec_candidate (id, user_id, rail, media_id, score) values ('r', ${USER_A}, 'for_you', 'tv:9', 1)`;
  assert.equal((await as(USER_A, (sql) => sql`select id from rec_candidate`)).length, 1);
  assert.equal((await as(USER_B, (sql) => sql`select id from rec_candidate`)).length, 0);
  await assert.rejects(as(USER_A, (sql) => sql`insert into rec_candidate (id, user_id, rail, media_id, score) values ('x', ${USER_A}, 'for_you', 'tv:8', 1)`));
  await assert.rejects(as(USER_A, (sql) => sql`select * from cache.tmdb_response`));
});

test('"ohne Datum" ist nur mit precision unknown erlaubt', async () => {
  await assert.rejects(as(USER_A, (sql) => sql`insert into watch_event (id, user_id, media_id, precision) values ('e', ${USER_A}, 'movie:1', 'exact')`));
  await as(USER_A, (sql) => sql`insert into watch_event (id, user_id, media_id, precision) values ('e', ${USER_A}, 'movie:1', 'unknown')`);
});
