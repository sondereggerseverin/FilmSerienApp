// Frische Testdatenbank mit allen Migrationen. Braucht TEST_DATABASE_URL (siehe scripts/test-db.sh).
import postgres from 'postgres';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;

export async function freshDb() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL fehlt: $(./scripts/test-db.sh) ausführen');
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  const name = `t_${Math.random().toString(36).slice(2, 10)}`;
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const u = new URL(url);
  u.pathname = `/${name}`;
  const sql = postgres(u.toString(), { max: 4, onnotice: () => {} });
  await sql.unsafe(readFileSync(join(ROOT, 'tests/auth-stub.sql'), 'utf8'));
  for (const f of readdirSync(join(ROOT, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) {
    await sql.unsafe(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
  }
  return {
    sql,
    async drop() {
      await sql.end();
      const a = postgres(url, { max: 1, onnotice: () => {} });
      await a.unsafe(`drop database ${name}`);
      await a.end();
    },
  };
}

export const USER_A = '11111111-1111-1111-1111-111111111111';
export const USER_B = '22222222-2222-2222-2222-222222222222';

/** Fake-fetch für TMDB: beantwortet Pfade aus einer Tabelle und zählt Aufrufe. */
export function fakeFetch(routes: Record<string, unknown | ((url: URL) => unknown)>) {
  const calls: string[] = [];
  const fn = (async (input: string | URL) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/3/, '');
    calls.push(`${path}${url.search}`);
    const r = routes[path];
    if (r === undefined) return new Response('{"status_code":34}', { status: 404 });
    const body = typeof r === 'function' ? (r as (u: URL) => unknown)(url) : r;
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch & { calls: string[] };
  fn.calls = calls;
  return fn;
}
