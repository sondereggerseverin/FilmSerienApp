// Eigene Synchronisierung zwischen lokaler SQLite und Supabase (ersetzt den PowerSync-Dienst).
//
// Hochladen: Trigger schreiben jede lokale Änderung an synchronisierten Tabellen in _outbox.
//            pushChanges() lädt die jeweils neueste Fassung jeder geänderten Zeile hoch.
// Herunterladen: große Tabellen (Bibliothek, Sichtungen) inkrementell über updated_at (Server-Uhr),
//            kleine Tabellen komplett (so kommen auch Löschungen anderer Geräte an).
// Lokale, noch nicht hochgeladene Änderungen gewinnen immer gegen heruntergeladene Daten.

import { TABLES } from './tables.ts';
import type { Db, Tx } from './tx.ts';

export interface SyncTable {
  name: string;
  /** inkrementell über updated_at (nur mit Soft-Delete) oder vollständiger Abgleich */
  mode: 'incremental' | 'snapshot';
  /** nur herunterladen (vom Server berechnet) */
  readOnly?: boolean;
}

export const SYNC_TABLES: SyncTable[] = [
  { name: 'profile', mode: 'snapshot' },
  { name: 'user_provider', mode: 'snapshot' },
  { name: 'push_device', mode: 'snapshot' },
  { name: 'library_entry', mode: 'incremental' },
  { name: 'watch_event', mode: 'incremental' },
  { name: 'user_list', mode: 'snapshot' },
  { name: 'list_item', mode: 'snapshot' },
  { name: 'feedback', mode: 'snapshot' },
  { name: 'rec_candidate', mode: 'snapshot', readOnly: true },
];

/** SQLite kennt kein BOOLEAN: diese Spalten werden beim Hochladen zu true/false. */
const BOOLEAN_COLUMNS: Record<string, string[]> = {
  profile: ['spoiler_protect', 'notify_episodes', 'notify_available'],
  library_entry: ['status_manual', 'is_favorite'],
  user_list: ['is_ranked'],
};
/** JSON-Spalten (lokal als Text gespeichert) */
const JSON_COLUMNS: Record<string, string[]> = { rec_candidate: ['parts', 'reason'] };

const columnsOf = (table: string) => ['id', ...Object.keys(TABLES[table].columns)];

/** Zusätzliche lokale Tabellen und Trigger für die Schreib-Queue. */
export function syncDdl(): string[] {
  const out = [
    'CREATE TABLE IF NOT EXISTS _outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row_id TEXT NOT NULL, op TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS _sync_state (key TEXT PRIMARY KEY, value TEXT)',
    "INSERT OR IGNORE INTO _sync_state (key, value) VALUES ('applying', '0')",
  ];
  const guard = "(SELECT value FROM _sync_state WHERE key = 'applying') = '0'";
  for (const t of SYNC_TABLES.filter((x) => !x.readOnly)) {
    out.push(
      `CREATE TRIGGER IF NOT EXISTS ${t.name}_ins AFTER INSERT ON ${t.name} WHEN ${guard} BEGIN INSERT INTO _outbox (tbl, row_id, op) VALUES ('${t.name}', NEW.id, 'upsert'); END`,
      `CREATE TRIGGER IF NOT EXISTS ${t.name}_upd AFTER UPDATE ON ${t.name} WHEN ${guard} BEGIN INSERT INTO _outbox (tbl, row_id, op) VALUES ('${t.name}', NEW.id, 'upsert'); END`,
      `CREATE TRIGGER IF NOT EXISTS ${t.name}_del AFTER DELETE ON ${t.name} WHEN ${guard} BEGIN INSERT INTO _outbox (tbl, row_id, op) VALUES ('${t.name}', OLD.id, 'delete'); END`,
    );
  }
  return out;
}

/** Schnittstelle zum Server; in der App über supabase-js, in Tests als Attrappe. */
export interface Remote {
  upsert(table: string, rows: Record<string, unknown>[]): Promise<void>;
  remove(table: string, ids: string[]): Promise<void>;
  /** Zeilen des Nutzers; mit `since` nur solche mit updated_at > since (aufsteigend sortiert) */
  select(table: string, since?: string): Promise<Record<string, unknown>[]>;
}

/** Fehler, bei denen ein erneuter Versuch nichts ändert (Constraint, RLS, ungültige Daten). */
export function isFatal(e: unknown): boolean {
  const code = (e as { code?: string })?.code;
  return !!code && (/^22...$/.test(code) || /^23...$/.test(code) || code === '42501' || code === 'PGRST204');
}

export function toServerRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const c of BOOLEAN_COLUMNS[table] ?? []) if (out[c] !== null && out[c] !== undefined) out[c] = Boolean(Number(out[c]));
  delete out.updated_at; // setzt der Server
  return out;
}

export function toLocalRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of columnsOf(table)) {
    let v = row[c];
    if (typeof v === 'boolean') v = v ? 1 : 0;
    if ((JSON_COLUMNS[table] ?? []).includes(c) && v !== null && typeof v === 'object') v = JSON.stringify(v);
    out[c] = v === undefined ? null : v;
  }
  return out;
}

export interface PushResult {
  upserted: number;
  deleted: number;
  dropped: number;
}

/** Lädt alle ausstehenden lokalen Änderungen hoch. Wirft bei Netzwerkfehlern (später erneut versuchen). */
export async function pushChanges(db: Db, remote: Remote): Promise<PushResult> {
  const res: PushResult = { upserted: 0, deleted: 0, dropped: 0 };
  const queue = await db.getAll<{ seq: number; tbl: string; row_id: string; op: string }>('SELECT seq, tbl, row_id, op FROM _outbox ORDER BY seq');
  if (!queue.length) return res;
  const maxSeq = queue[queue.length - 1].seq;
  // pro Zeile zählt nur die letzte Operation; Reihenfolge der Tabellen wie in SYNC_TABLES (Fremdschlüssel)
  const last = new Map<string, { tbl: string; id: string; op: string }>();
  for (const q of queue) last.set(`${q.tbl}|${q.row_id}`, { tbl: q.tbl, id: q.row_id, op: q.op });
  for (const t of SYNC_TABLES) {
    const ops = [...last.values()].filter((o) => o.tbl === t.name);
    const upIds = ops.filter((o) => o.op === 'upsert').map((o) => o.id);
    const delIds = ops.filter((o) => o.op === 'delete').map((o) => o.id);
    if (upIds.length) {
      const rows: Record<string, unknown>[] = [];
      for (let i = 0; i < upIds.length; i += 200) {
        const chunk = upIds.slice(i, i + 200);
        rows.push(...(await db.getAll<Record<string, unknown>>(`SELECT * FROM ${t.name} WHERE id IN (${chunk.map(() => '?').join(', ')})`, chunk)));
      }
      const serverRows = rows.map((r) => toServerRow(t.name, r));
      for (let i = 0; i < serverRows.length; i += 200) {
        const batch = serverRows.slice(i, i + 200);
        try {
          await remote.upsert(t.name, batch);
          res.upserted += batch.length;
        } catch (e) {
          if (!isFatal(e)) throw e;
          // Paket abgelehnt: einzeln versuchen, damit nur die fehlerhafte Zeile verworfen wird
          for (const row of batch) {
            try {
              await remote.upsert(t.name, [row]);
              res.upserted++;
            } catch (e2) {
              if (!isFatal(e2)) throw e2;
              console.warn('Änderung vom Server abgelehnt, verworfen:', t.name, row.id, (e2 as Error).message);
              res.dropped++;
            }
          }
        }
      }
    }
    if (delIds.length) {
      await remote.remove(t.name, delIds);
      res.deleted += delIds.length;
    }
  }
  await db.execute('DELETE FROM _outbox WHERE seq <= ?', [maxSeq]);
  return res;
}

async function withApplying<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.writeTransaction(async (tx) => {
    await tx.execute("UPDATE _sync_state SET value = '1' WHERE key = 'applying'");
    try {
      return await fn(tx);
    } finally {
      await tx.execute("UPDATE _sync_state SET value = '0' WHERE key = 'applying'");
    }
  });
}

async function upsertLocal(tx: Tx, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  await tx.execute(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
     ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}`,
    cols.map((c) => row[c]),
  );
}

export interface PullResult {
  changed: number;
}

const LOOKBACK_MS = 5 * 60_000;

/** Holt Serverstand und wendet ihn lokal an, ohne neue Outbox-Einträge zu erzeugen. */
export async function pullChanges(db: Db, remote: Remote, only?: string[]): Promise<PullResult> {
  let changed = 0;
  for (const t of SYNC_TABLES) {
    if (only && !only.includes(t.name)) continue;
    const cursorKey = `cursor:${t.name}`;
    const since = t.mode === 'incremental' ? (await db.getOptional<{ value: string }>('SELECT value FROM _sync_state WHERE key = ?', [cursorKey]))?.value : undefined;
    // Etwas zurückblicken: Eine Transaktion, die früher begann (updated_at = now() beim Start), aber später
    // committet wurde, könnte sonst hinter dem Cursor landen. Bereits bekannte Zeilen werden übersprungen.
    const query = since ? new Date(Date.parse(since) - LOOKBACK_MS).toISOString() : undefined;
    const rows = await remote.select(t.name, query);
    changed += await withApplying(db, async (tx) => {
      const pending = new Set(
        (await tx.getAll<{ row_id: string }>('SELECT DISTINCT row_id FROM _outbox WHERE tbl = ?', [t.name])).map((p) => p.row_id),
      );
      let n = 0;
      if (t.mode === 'snapshot') {
        const keep = new Set(rows.map((r) => String(r.id)));
        const local = await tx.getAll<{ id: string }>(`SELECT id FROM ${t.name}`);
        for (const l of local) {
          if (!keep.has(l.id) && !pending.has(l.id)) {
            await tx.execute(`DELETE FROM ${t.name} WHERE id = ?`, [l.id]);
            n++;
          }
        }
      }
      let maxUpdated = since ?? '';
      for (const r of rows) {
        if (typeof r.updated_at === 'string' && (!maxUpdated || Date.parse(r.updated_at) > Date.parse(maxUpdated))) maxUpdated = r.updated_at;
        if (pending.has(String(r.id))) continue;
        if (since && typeof r.updated_at === 'string' && Date.parse(r.updated_at) <= Date.parse(since)) {
          const local = await tx.getOptional<{ updated_at: string | null }>(`SELECT updated_at FROM ${t.name} WHERE id = ?`, [r.id]);
          if (local?.updated_at && Date.parse(local.updated_at) === Date.parse(r.updated_at)) continue;
        }
        await upsertLocal(tx, t.name, toLocalRow(t.name, r));
        n++;
      }
      if (t.mode === 'incremental' && maxUpdated) {
        await tx.execute('INSERT INTO _sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [cursorKey, maxUpdated]);
      }
      return n;
    });
  }
  return { changed };
}

/** Beim Abmelden: alle Nutzerdaten, Queue und Cursor entfernen (Metadaten-Cache bleibt). */
export async function clearUserData(db: Db) {
  await withApplying(db, async (tx) => {
    for (const t of SYNC_TABLES) await tx.execute(`DELETE FROM ${t.name}`);
    await tx.execute('DELETE FROM _outbox');
    await tx.execute("DELETE FROM _sync_state WHERE key LIKE 'cursor:%'");
  });
}
