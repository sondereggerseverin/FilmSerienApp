// Vorschau-Modus (nur Web, nur Tests): ersetzt expo-sqlite durch sql.js (asm.js, ohne WASM/COOP-Header).
// Der Zustand übersteht ein Neuladen der Seite (localStorage), wie eine echte lokale Datenbank.
// @ts-ignore: asm.js-Build ohne Typen
import initSqlJs from 'sql.js/dist/sql-asm.js';

type Row = Record<string, unknown>;
export type SQLiteBindValue = string | number | null | boolean | Uint8Array;

let sqlDb: any = null;
const KEY = 'preview.sqlite';
const ready: Promise<void> = initSqlJs().then((SQL: any) => {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
  sqlDb = saved ? new SQL.Database(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0))) : new SQL.Database();
});

let saveTimer: any = null;
function persist() {
  if (typeof localStorage === 'undefined') return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 50);
}
function save() {
  clearTimeout(saveTimer);
  const bytes: Uint8Array = sqlDb.export();
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  localStorage.setItem(KEY, btoa(bin));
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

// Ein Schreibvorgang nach dem anderen (wie withExclusiveTransactionAsync)
let queue: Promise<unknown> = Promise.resolve();

class Database {
  async execAsync(sql: string) {
    await ready;
    if (/^\s*PRAGMA journal_mode/i.test(sql)) return;
    sqlDb.exec(sql);
    persist();
  }
  async runAsync(sql: string, params?: unknown[]) {
    await ready;
    sqlDb.run(sql, norm(params));
    const changes = sqlDb.getRowsModified();
    persist();
    return { changes, lastInsertRowId: 0 };
  }
  async getAllAsync<T>(sql: string, params?: unknown[]): Promise<T[]> {
    await ready;
    return all(sql, params) as T[];
  }
  async getFirstAsync<T>(sql: string, params?: unknown[]): Promise<T | null> {
    await ready;
    return (all(sql, params)[0] as T) ?? null;
  }
  async withExclusiveTransactionAsync(fn: (txn: Database) => Promise<void>) {
    const run = queue.then(async () => {
      await ready;
      sqlDb.run('BEGIN');
      try {
        await fn(this);
        sqlDb.run('COMMIT');
        persist();
      } catch (e) {
        sqlDb.run('ROLLBACK');
        throw e;
      }
    });
    queue = run.catch(() => {});
    return run;
  }
}

export type SQLiteDatabase = Database;
const instance = new Database();
export async function openDatabaseAsync(_name: string) {
  await ready;
  return instance;
}

// Für Playwright: Testdaten direkt setzen (danach Seite neu laden)
(globalThis as any).__previewDb = {
  exec: (s: string, p?: unknown[]) => instance.runAsync(s, p),
  all: (s: string, p?: unknown[]) => instance.getAllAsync(s, p),
  notify: save,
  ready,
};
