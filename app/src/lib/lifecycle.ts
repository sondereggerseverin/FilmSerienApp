import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { refreshLibrary } from '../data/refresh';
import { ctx, setCurrentUser } from './ctx';
import { connectSync, db } from './powersync/db';
import { registerForPush } from './push';
import { requestRecs, setTmdbLanguage, tmdb } from './tmdb';

let running = false;
let started: string | null = null;

async function region(): Promise<string> {
  const p = await db.getOptional<{ region: string; ui_lang: string }>('SELECT region, ui_lang FROM profile LIMIT 1');
  if (p?.ui_lang) setTmdbLanguage(p.ui_lang);
  return p?.region ?? 'CH';
}

/** Hintergrund-Refresh (nie parallel): Metadaten, Verfügbarkeit, ggf. Empfehlungen. */
export async function backgroundRefresh(force = false) {
  if (running || !started) return;
  running = true;
  try {
    await refreshLibrary(ctx(), tmdb, await region(), { force });
    await maybeRequestRecs();
  } catch (e) {
    console.warn('Refresh fehlgeschlagen', (e as Error).message);
  } finally {
    running = false;
  }
}

/** Empfehlungen neu anstoßen, wenn seit dem letzten Mal ≥ 10 neue Signale dazugekommen sind. */
export async function maybeRequestRecs(force = false) {
  const row = await db.getOptional<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM watch_event WHERE deleted_at IS NULL)
          + (SELECT COUNT(*) FROM feedback)
          + (SELECT COUNT(*) FROM library_entry WHERE deleted_at IS NULL AND rating IS NOT NULL) AS n`,
  );
  const recs = await db.getOptional<{ n: number }>('SELECT COUNT(*) AS n FROM rec_candidate');
  const n = row?.n ?? 0;
  const last = Number((await AsyncStorage.getItem('recs.signals')) ?? '-1');
  if (force || n - last >= 10 || (recs?.n === 0 && n > 0 && last !== n)) {
    await requestRecs();
    await AsyncStorage.setItem('recs.signals', String(n));
  }
}

/** Nach der Anmeldung: Sync starten, auf den ersten Abgleich warten (max. 8 s), dann im Hintergrund aktualisieren. */
export async function startSession(userId: string): Promise<{ onboarded: boolean }> {
  setCurrentUser(userId);
  if (started !== userId) {
    started = userId;
    connectSync().catch((e) => console.warn('Sync-Start fehlgeschlagen', e));
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8000);
  try {
    await db.waitForFirstSync(abort.signal);
  } catch {
    /* offline: mit lokalem Stand weiter */
  } finally {
    clearTimeout(timer);
  }
  const p = await db.getOptional<{ onboarded_at: string | null }>('SELECT onboarded_at FROM profile LIMIT 1');
  const onboarded = !!p?.onboarded_at;
  if (onboarded) {
    void backgroundRefresh();
    void registerForPush(userId);
  }
  return { onboarded };
}

export async function endSession() {
  started = null;
  setCurrentUser(null);
  await db.disconnectAndClear();
}

AppState.addEventListener('change', (s) => {
  if (s === 'active') void backgroundRefresh();
});
