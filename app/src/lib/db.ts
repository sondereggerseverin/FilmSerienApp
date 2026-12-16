// Lokale Datenbank (expo-sqlite, läuft auch in Expo Go) mit reaktiven Abfragen für die Oberfläche.
import * as SQLite from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { syncDdl } from '../data/sync';
import { missingColumns, sqliteDdl, TABLES } from '../data/tables';
import type { Db, Tx } from '../data/tx';

type Params = SQLite.SQLiteBindValue[];
const norm = (params: unknown[] = []): Params =>
  params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : (p as SQLite.SQLiteBindValue)));

let opened: Promise<SQLite.SQLiteDatabase> | null = null;

async function open(): Promise<SQLite.SQLiteDatabase> {
  const d = await SQLite.openDatabaseAsync('filmserien.db');
  await d.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;');
  for (const s of sqliteDdl()) await d.execAsync(s);
  for (const table of Object.keys(TABLES)) {
    const cols = await d.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
    for (const alter of missingColumns(table, cols.map((c) => c.name))) await d.execAsync(alter);
  }
  for (const s of syncDdl()) await d.execAsync(s);
  return d;
}

const conn = () => (opened ??= open());

// ---- Änderungs-Benachrichtigung: nach jedem Schreiben laufen sichtbare Abfragen neu ----
const listeners = new Set<() => void>();
let scheduled = false;
export function notifyChange() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    listeners.forEach((l) => l());
  });
}
export function onChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const isWrite = (sql: string) => /^\s*(insert|update|delete|replace)/i.test(sql);

function txOf(d: SQLite.SQLiteDatabase): Tx {
  return {
    async execute(sql, params) {
      return d.runAsync(sql, norm(params));
    },
    async getAll<T>(sql: string, params?: unknown[]) {
      return d.getAllAsync<T>(sql, norm(params));
    },
    async getOptional<T>(sql: string, params?: unknown[]) {
      return (await d.getFirstAsync<T>(sql, norm(params))) ?? null;
    },
  };
}

export const db: Db & { readTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> } = {
  async execute(sql, params) {
    const r = await txOf(await conn()).execute(sql, params);
    if (isWrite(sql)) notifyChange();
    return r;
  },
  async getAll<T>(sql: string, params?: unknown[]) {
    return txOf(await conn()).getAll<T>(sql, params);
  },
  async getOptional<T>(sql: string, params?: unknown[]) {
    return txOf(await conn()).getOptional<T>(sql, params);
  },
  async writeTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const d = await conn();
    let result!: T;
    await d.withExclusiveTransactionAsync(async (txn) => {
      result = await fn(txOf(txn));
    });
    notifyChange();
    return result;
  },
  async readTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return fn(txOf(await conn()));
  },
};

/** Reaktive Abfrage: liefert Zeilen und aktualisiert sich bei jeder lokalen Änderung. */
export function useQuery<T>(sql: string, params: unknown[] = []): { data: T[]; isLoading: boolean } {
  const [state, setState] = useState<{ data: T[]; isLoading: boolean }>({ data: [], isLoading: true });
  const key = sql + '\u0000' + JSON.stringify(params);
  useEffect(() => {
    let alive = true;
    const run = () =>
      db
        .getAll<T>(sql, params)
        .then((data) => alive && setState({ data, isLoading: false }))
        .catch((e) => console.warn('Abfrage fehlgeschlagen', (e as Error).message));
    run();
    const off = onChange(run);
    return () => {
      alive = false;
      off();
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
