import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { refreshLibrary } from '../data/refresh';
import { ctx, setCurrentUser } from './ctx';
import { db } from './db';
import { startSync, stopSync, syncNow, waitForFirstSync } from './sync';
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
    // anderer Nutzer als zuletzt auf diesem Gerät: lokale Daten nicht vermischen
    const prev = await db.getOptional<{ user_id: string }>('SELECT user_id FROM profile LIMIT 1');
    if (prev && prev.user_id !== userId) await stopSync({ clear: true });
    started = userId;
    void startSync();
  }
  await waitForFirstSync(8000); // offline: mit lokalem Stand weiter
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
  await syncNow(); // ausstehende Änderungen noch hochladen
  await stopSync({ clear: true });
}

AppState.addEventListener('change', (s) => {
  if (s === 'active') void backgroundRefresh();
});
