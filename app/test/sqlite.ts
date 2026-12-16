// better-sqlite3-Adapter für Integrationstests der Datenlogik mit echtem SQL.
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { sqliteDdl } from '../src/data/tables.ts';
import type { Ctx, Db, Tx } from '../src/data/tx.ts';

const norm = (params: unknown[] = []) => params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p === undefined ? null : p));

export function testDb(): Db & { raw: Database.Database } {
  const raw = new Database(':memory:');
  for (const stmt of sqliteDdl()) raw.exec(stmt);
  const tx: Tx = {
    async execute(sql, params) {
      return raw.prepare(sql).run(...norm(params));
    },
    async getAll<T>(sql: string, params?: unknown[]) {
      return raw.prepare(sql).all(...norm(params)) as T[];
    },
    async getOptional<T>(sql: string, params?: unknown[]) {
      return (raw.prepare(sql).get(...norm(params)) as T | undefined) ?? null;
    },
  };
  return {
    ...tx,
    raw,
    async writeTransaction(fn) {
      raw.exec('BEGIN');
      try {
        const r = await fn(tx);
        raw.exec('COMMIT');
        return r;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

export function testCtx(now = '2026-12-16T20:00:00.000Z'): Ctx & { db: ReturnType<typeof testDb>; setNow(n: string): void } {
  let current = new Date(now);
  return {
    db: testDb(),
    userId: '11111111-1111-1111-1111-111111111111',
    uuid: () => randomUUID(),
    now: () => current,
    setNow(n: string) {
      current = new Date(n);
    },
  };
}
