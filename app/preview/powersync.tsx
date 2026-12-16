// Vorschau-Modus (nur Web, nur Tests): ersetzt @powersync/react-native durch eine In-Memory-SQLite (sql.js).
// So lässt sich die echte Oberfläche ohne Supabase/PowerSync im Browser rendern und durchklicken.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
// @ts-ignore: asm.js-Build ohne WASM-Datei
import initSqlJs from 'sql.js/dist/sql-asm.js';
import { sqliteDdl } from '../src/data/tables';

type Row = Record<string, unknown>;
const listeners = new Set<() => void>();
const notify = () => {
  persist();
  listeners.forEach((l) => l());
};

let sqlDb: any = null;
// Zustand übersteht Seiten-Neuladen (localStorage), wie eine echte lokale Datenbank
const KEY = 'preview.sqlite';
const ready: Promise<void> = initSqlJs().then((SQL: any) => {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
  if (saved) {
    sqlDb = new SQL.Database(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)));
  } else {
    sqlDb = new SQL.Database();
    for (const s of sqliteDdl()) sqlDb.run(s);
  }
});
let saveTimer: any = null;
function persist() {
  if (typeof localStorage === 'undefined') return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const bytes: Uint8Array = sqlDb.export();
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    localStorage.setItem(KEY, btoa(bin));
  }, 50);
}

const norm = (params: unknown[] = []) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));

function all(sql: string, params?: unknown[]): Row[] {
  const st = sqlDb.prepare(sql);
  try {
    st.bind(norm(params));
    const out: Row[] = [];
    while (st.step()) out.push(st.getAsObject());
    return out;
  } finally {
    st.free();
  }
}

const isWrite = (sql: string) => /^\s*(insert|update|delete|replace|create|drop)/i.test(sql);

const tx = {
  async execute(sql: string, params?: unknown[]) {
    await ready;
    if (/^\s*(insert or replace|replace|.*on conflict)/i.test(sql)) throw new Error('PowerSync-Views kennen kein UPSERT: ' + sql);
    sqlDb.run(sql, norm(params));
    return { rowsAffected: sqlDb.getRowsModified() };
  },
  async getAll<T>(sql: string, params?: unknown[]): Promise<T[]> {
    await ready;
    return all(sql, params) as T[];
  },
  async getOptional<T>(sql: string, params?: unknown[]): Promise<T | null> {
    await ready;
    return (all(sql, params)[0] as T) ?? null;
  },
};

export class PowerSyncDatabase {
  constructor(_opts: unknown) {}
  execute = async (sql: string, params?: unknown[]) => {
    const r = await tx.execute(sql, params);
    if (isWrite(sql)) notify();
    return r;
  };
  getAll = tx.getAll;
  getOptional = tx.getOptional;
  get = async (sql: string, params?: unknown[]) => {
    const r = await tx.getOptional(sql, params);
    if (!r) throw new Error('Keine Zeile');
    return r;
  };
  readTransaction = async <T,>(fn: (t: typeof tx) => Promise<T>) => fn(tx);
  readLock = this.readTransaction;
  writeTransaction = async <T,>(fn: (t: typeof tx) => Promise<T>) => {
    await ready;
    sqlDb.run('BEGIN');
    try {
      const r = await fn(tx);
      sqlDb.run('COMMIT');
      notify();
      return r;
    } catch (e) {
      sqlDb.run('ROLLBACK');
      throw e;
    }
  };
  writeLock = this.writeTransaction;
  connect = async () => {};
  disconnect = async () => {};
  disconnectAndClear = async () => {
    await ready;
    for (const s of sqliteDdl()) {
      const m = /^CREATE TABLE (\w+)/.exec(s);
      if (m) sqlDb.run(`DELETE FROM ${m[1]}`);
    }
    notify();
  };
  waitForFirstSync = async () => {
    await ready;
  };
  getNextCrudTransaction = async () => null;
  registerListener = () => () => {};
  currentStatus = { connected: false, hasSynced: true };
}

export const PowerSyncContext = createContext<PowerSyncDatabase | null>(null);

export function useQuery<T = Row>(sql: string, params: unknown[] = []) {
  const [data, setData] = useState<T[]>([]);
  const [isLoading, setLoading] = useState(true);
  const key = sql + '|' + JSON.stringify(params);
  useEffect(() => {
    let alive = true;
    const run = () =>
      tx
        .getAll<T>(sql, params)
        .then((r) => {
          if (!alive) return;
          setData(r);
          setLoading(false);
        })
        .catch((e) => console.error('useQuery', e.message, sql));
    run();
    listeners.add(run);
    return () => {
      alive = false;
      listeners.delete(run);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, isLoading, isFetching: false, error: undefined };
}

export function usePowerSync() {
  return useContext(PowerSyncContext);
}

// Schema-Bausteine (werden im Vorschau-Modus nicht gebraucht, nur importiert)
export const column = { text: 'text', integer: 'integer', real: 'real' };
export class Table {
  constructor(public columns: unknown, public options?: unknown) {}
}
export class Schema {
  constructor(public tables: unknown) {}
}
export const UpdateType = { PUT: 'PUT', PATCH: 'PATCH', DELETE: 'DELETE' } as const;
export type UploadMutationsOptions = unknown;

// Für Playwright: Testdaten direkt setzen
(globalThis as any).__previewDb = { exec: tx.execute, all: tx.getAll, notify, ready };
export function PreviewProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
