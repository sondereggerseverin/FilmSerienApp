// Synchronisierung der lokalen Datenbank mit Supabase (Hochladen der Outbox, dann Herunterladen).
import { AppState } from 'react-native';
import { clearUserData, pullChanges, pushChanges, type Remote } from '../data/sync';
import { db, notifyChange, onChange } from './db';
import { supabase } from './supabase';

const PAGE = 1000;

const remote: Remote = {
  async upsert(table, rows) {
    const { error } = await supabase.from(table).upsert(rows);
    if (error) throw error;
  },
  async remove(table, ids) {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from(table).delete().in('id', ids.slice(i, i + 200));
      if (error) throw error;
    }
  },
  async select(table, since) {
    const out: Record<string, unknown>[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = supabase.from(table).select('*').order('updated_at', { ascending: true }).order('id').range(from, from + PAGE - 1);
      if (table === 'rec_candidate') q = supabase.from(table).select('*').order('id').range(from, from + PAGE - 1);
      if (since) q = q.gt('updated_at', since);
      const { data, error } = await q;
      if (error) throw error;
      out.push(...(data ?? []));
      if (!data || data.length < PAGE) return out;
    }
  },
};

let running: Promise<void> | null = null;
let again = false;
let active = false;
let timer: ReturnType<typeof setInterval> | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
export let lastSyncError: string | null = null;
let firstSync: Promise<void> | null = null;

/** Einmal synchronisieren; parallele Aufrufe werden zusammengefasst. */
export function syncNow(): Promise<void> {
  if (!active) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await pushChanges(db, remote);
        const { changed } = await pullChanges(db, remote);
        if (changed) notifyChange();
      } while (again);
      lastSyncError = null;
    } catch (e) {
      lastSyncError = (e as Error).message;
      console.warn('Synchronisierung später erneut', lastSyncError);
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Nach lokalen Änderungen kurz warten, dann hochladen (fasst schnelle Klickfolgen zusammen). */
function scheduleSoon() {
  if (!active) return;
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(async () => {
    const pending = await db.getOptional<{ n: number }>('SELECT COUNT(*) AS n FROM _outbox');
    if (pending?.n) void syncNow();
  }, 1500);
}

let offChange: (() => void) | null = null;

export function startSync(): Promise<void> {
  active = true;
  offChange ??= onChange(scheduleSoon);
  timer ??= setInterval(() => AppState.currentState === 'active' && void syncNow(), 120_000);
  firstSync = syncNow();
  return firstSync;
}

/** Wartet höchstens `ms` auf den ersten Abgleich (offline geht es mit lokalem Stand weiter). */
export async function waitForFirstSync(ms: number) {
  await Promise.race([firstSync ?? Promise.resolve(), new Promise((r) => setTimeout(r, ms))]);
}

export async function stopSync({ clear }: { clear: boolean }) {
  active = false;
  if (timer) clearInterval(timer);
  timer = null;
  offChange?.();
  offChange = null;
  if (running) await running.catch(() => {});
  if (clear) {
    await clearUserData(db);
    notifyChange();
  }
}

AppState.addEventListener('change', (s) => {
  if (s === 'active') void syncNow();
});
