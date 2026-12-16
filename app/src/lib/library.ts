import { randomUUID } from 'expo-crypto';
import type { Transaction } from '@powersync/react-native';
import {
  currentRun,
  deriveStatus,
  episodesUpTo,
  showProgress,
  type EpisodeRef,
  type LibStatus,
  type WatchEventRef,
} from '../domain/progress';
import { db } from './powersync/db';
import { supabase } from './supabase';

// Alle Aktionen schreiben nur lokal (Optimistic UI). PowerSync lädt sie hoch, sobald Netz da ist.

async function userId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error('Nicht angemeldet');
  return id;
}

const today = () => new Date().toISOString().slice(0, 10);

async function loadEpisodes(tx: Transaction, mediaId: string): Promise<EpisodeRef[]> {
  const rows = await tx.getAll<{ episode_id: number; season_no: number; episode_no: number; air_date: string | null }>(
    'SELECT episode_id, season_no, episode_no, air_date FROM episode_local WHERE media_id = ?',
    [mediaId],
  );
  return rows.map((r) => ({ id: r.episode_id, seasonNo: r.season_no, episodeNo: r.episode_no, airDate: r.air_date }));
}

async function loadEvents(tx: Transaction, mediaId: string): Promise<WatchEventRef[]> {
  const rows = await tx.getAll<{ episode_id: number | null; rewatch_no: number }>(
    'SELECT episode_id, rewatch_no FROM watch_event WHERE media_id = ? AND deleted_at IS NULL',
    [mediaId],
  );
  return rows.map((r) => ({ episodeId: r.episode_id, rewatchNo: r.rewatch_no }));
}

/** Legt einen Bibliothekseintrag an, falls er fehlt. */
export async function ensureEntry(tx: Transaction, uid: string, mediaId: string, status: LibStatus = 'watchlist') {
  const now = new Date().toISOString();
  await tx.execute(
    `INSERT INTO library_entry (id, user_id, media_id, status, status_manual, is_favorite, rewatch_count, added_at, updated_at)
     SELECT ?, ?, ?, ?, 0, 0, 0, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM library_entry WHERE media_id = ? AND deleted_at IS NULL)`,
    [randomUUID(), uid, mediaId, status, now, now, mediaId],
  );
}

/** Berechnet den Status einer Serie oder eines Films neu und speichert ihn, wenn er sich ändert. */
async function recomputeStatus(tx: Transaction, mediaId: string) {
  const entry = await tx.getOptional<{ id: string; status: LibStatus; status_manual: number }>(
    'SELECT id, status, status_manual FROM library_entry WHERE media_id = ? AND deleted_at IS NULL',
    [mediaId],
  );
  if (!entry) return;
  const events = await loadEvents(tx, mediaId);
  const kind = mediaId.startsWith('tv:') ? 'tv' : 'movie';
  const media = await tx.getOptional<{ tv_status: string | null }>('SELECT tv_status FROM media_local WHERE id = ?', [mediaId]);
  const progress = kind === 'tv' ? showProgress(await loadEpisodes(tx, mediaId), events, today()) : undefined;
  const next = deriveStatus({
    kind,
    current: entry.status,
    statusManual: entry.status_manual === 1,
    hasEvents: events.length > 0,
    progress,
    tvStatus: media?.tv_status,
  });
  if (next !== entry.status) {
    await tx.execute('UPDATE library_entry SET status = ?, updated_at = ? WHERE id = ?', [next, new Date().toISOString(), entry.id]);
  }
}

async function insertEpisodeEvents(tx: Transaction, uid: string, mediaId: string, eps: EpisodeRef[], rewatchNo: number) {
  const now = new Date().toISOString();
  for (const ep of eps) {
    await tx.execute(
      `INSERT INTO watch_event (id, user_id, media_id, episode_id, season_no, episode_no, watched_at, precision, rewatch_no, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'exact', ?, 'app', ?)`,
      [randomUUID(), uid, mediaId, ep.id, ep.seasonNo, ep.episodeNo, now, rewatchNo, now],
    );
  }
  await tx.execute(
    'UPDATE library_entry SET last_watched_at = ?, up_next_boost = NULL, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL',
    [now, now, mediaId],
  );
}

/** 1-Tap: eine Episode als gesehen markieren. */
export async function markEpisodeWatched(mediaId: string, ep: EpisodeRef) {
  const uid = await userId();
  await db.writeTransaction(async (tx) => {
    await ensureEntry(tx, uid, mediaId, 'watching');
    const run = currentRun(await loadEvents(tx, mediaId));
    await insertEpisodeEvents(tx, uid, mediaId, [ep], run);
    await recomputeStatus(tx, mediaId);
  });
}

/** Batch: "Bis hierhin gesehen" (bzw. ganze Staffel, wenn `until` die letzte Folge der Staffel ist). */
export async function markWatchedUpTo(mediaId: string, until: EpisodeRef) {
  const uid = await userId();
  await db.writeTransaction(async (tx) => {
    await ensureEntry(tx, uid, mediaId, 'watching');
    const events = await loadEvents(tx, mediaId);
    const eps = episodesUpTo(await loadEpisodes(tx, mediaId), events, until, today());
    await insertEpisodeEvents(tx, uid, mediaId, eps, currentRun(events));
    await recomputeStatus(tx, mediaId);
  });
}

/** Film loggen; `watchedAt = null` bedeutet "irgendwann früher gesehen" (zählt nicht in Chronik/Jahresstatistik). */
export async function logMovie(mediaId: string, watchedAt: string | null) {
  const uid = await userId();
  await db.writeTransaction(async (tx) => {
    await ensureEntry(tx, uid, mediaId, 'completed');
    const prior = await loadEvents(tx, mediaId);
    const rewatchNo = prior.length ? currentRun(prior) + 1 : 0;
    const now = new Date().toISOString();
    await tx.execute(
      `INSERT INTO watch_event (id, user_id, media_id, watched_at, precision, rewatch_no, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'app', ?)`,
      [randomUUID(), uid, mediaId, watchedAt, watchedAt ? 'exact' : 'unknown', rewatchNo, now],
    );
    if (rewatchNo > 0) {
      await tx.execute('UPDATE library_entry SET rewatch_count = rewatch_count + 1 WHERE media_id = ? AND deleted_at IS NULL', [mediaId]);
    }
    if (watchedAt) {
      await tx.execute('UPDATE library_entry SET last_watched_at = ?, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [watchedAt, now, mediaId]);
    }
    await recomputeStatus(tx, mediaId);
  });
}

/** Manueller Status (On Hold, Dropped) oder Rückkehr zur automatischen Ableitung (`null`). */
export async function setManualStatus(mediaId: string, status: 'on_hold' | 'dropped' | null) {
  await db.writeTransaction(async (tx) => {
    const now = new Date().toISOString();
    if (status) {
      await tx.execute('UPDATE library_entry SET status = ?, status_manual = 1, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [status, now, mediaId]);
    } else {
      await tx.execute('UPDATE library_entry SET status_manual = 0, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [now, mediaId]);
      await recomputeStatus(tx, mediaId);
    }
  });
}
