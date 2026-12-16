// Schreibende Bibliotheks-Aktionen. Alles läuft lokal in einer Transaktion (Optimistic UI);
// Die Synchronisierung lädt die Änderungen hoch, sobald Netz da ist.

import {
  currentRun,
  deriveStatus,
  episodesUpTo,
  showProgress,
  type EpisodeRef,
  type LibStatus,
  type WatchEventRef,
} from './progress.ts';
import { isoDay, type Ctx, type Tx } from './tx.ts';

export async function loadEpisodes(tx: Tx, mediaId: string): Promise<EpisodeRef[]> {
  const rows = await tx.getAll<{ episode_id: number; season_no: number; episode_no: number; air_date: string | null }>(
    'SELECT episode_id, season_no, episode_no, air_date FROM episode_local WHERE media_id = ?',
    [mediaId],
  );
  return rows.map((r) => ({ id: r.episode_id, seasonNo: r.season_no, episodeNo: r.episode_no, airDate: r.air_date }));
}

export async function loadEvents(tx: Tx, mediaId: string): Promise<WatchEventRef[]> {
  const rows = await tx.getAll<{ episode_id: number | null; rewatch_no: number }>(
    'SELECT episode_id, rewatch_no FROM watch_event WHERE media_id = ? AND deleted_at IS NULL',
    [mediaId],
  );
  return rows.map((r) => ({ episodeId: r.episode_id, rewatchNo: r.rewatch_no }));
}

interface EntryRow {
  id: string;
  status: LibStatus;
  status_manual: number;
}

async function getEntry(tx: Tx, mediaId: string) {
  return tx.getOptional<EntryRow>(
    'SELECT id, status, status_manual FROM library_entry WHERE media_id = ? AND deleted_at IS NULL',
    [mediaId],
  );
}

/**
 * ID eines Bibliothekseintrags: deterministisch pro Nutzer und Titel. So ergeben zwei Geräte,
 * die offline denselben Titel hinzufügen, dieselbe Zeile statt eines Konflikts (unique user+media).
 */
export const entryId = (userId: string, mediaId: string) => `${userId}:${mediaId}`;

/** Legt einen Bibliothekseintrag an, falls er fehlt (oder belebt einen gelöschten neu). Gibt true zurück, wenn neu. */
export async function ensureEntry(ctx: Ctx, tx: Tx, mediaId: string, status: LibStatus = 'watchlist'): Promise<boolean> {
  if (await getEntry(tx, mediaId)) return false;
  const now = ctx.now().toISOString();
  const id = entryId(ctx.userId, mediaId);
  const tomb = await tx.getOptional<{ id: string }>('SELECT id FROM library_entry WHERE id = ? OR (media_id = ? AND deleted_at IS NOT NULL) LIMIT 1', [id, mediaId]);
  if (tomb) {
    // Früher entfernt: frisch beginnen (alte Sichtungen bleiben gelöscht)
    await tx.execute(
      `UPDATE library_entry SET deleted_at = NULL, status = ?, status_manual = 0, rating = NULL, is_favorite = 0, notes = NULL,
         rewatch_count = 0, up_next_boost = NULL, last_watched_at = NULL, added_at = ?, updated_at = ? WHERE id = ?`,
      [status, now, now, tomb.id],
    );
    return true;
  }
  await tx.execute(
    `INSERT INTO library_entry (id, user_id, media_id, status, status_manual, is_favorite, rewatch_count, added_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)`,
    [id, ctx.userId, mediaId, status, now, now],
  );
  return true;
}

/** Berechnet den Status neu und speichert ihn, wenn er sich ändert. */
export async function recomputeStatus(ctx: Ctx, tx: Tx, mediaId: string): Promise<LibStatus | null> {
  const entry = await getEntry(tx, mediaId);
  if (!entry) return null;
  const events = await loadEvents(tx, mediaId);
  const kind = mediaId.startsWith('tv:') ? 'tv' : 'movie';
  const media = await tx.getOptional<{ tv_status: string | null }>('SELECT tv_status FROM media_local WHERE id = ?', [mediaId]);
  const progress = kind === 'tv' ? showProgress(await loadEpisodes(tx, mediaId), events, isoDay(ctx.now())) : undefined;
  const next = deriveStatus({
    kind,
    current: entry.status,
    statusManual: entry.status_manual === 1,
    hasEvents: events.length > 0,
    progress,
    tvStatus: media?.tv_status,
  });
  if (next !== entry.status) {
    await tx.execute('UPDATE library_entry SET status = ?, updated_at = ? WHERE id = ?', [next, ctx.now().toISOString(), entry.id]);
  }
  return next;
}

async function insertEpisodeEvents(ctx: Ctx, tx: Tx, mediaId: string, eps: EpisodeRef[], rewatchNo: number) {
  const now = ctx.now().toISOString();
  for (const ep of eps) {
    await tx.execute(
      `INSERT INTO watch_event (id, user_id, media_id, episode_id, season_no, episode_no, watched_at, precision, rewatch_no, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'exact', ?, 'app', ?)`,
      [ctx.uuid(), ctx.userId, mediaId, ep.id, ep.seasonNo, ep.episodeNo, now, rewatchNo, now],
    );
  }
  if (eps.length) {
    await tx.execute(
      'UPDATE library_entry SET last_watched_at = ?, up_next_boost = NULL, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL',
      [now, now, mediaId],
    );
  }
}

/** Zur Watchlist hinzufügen (oder vorhandenen Eintrag unverändert lassen). */
export function addToWatchlist(ctx: Ctx, mediaId: string) {
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'watchlist');
    return recomputeStatus(ctx, tx, mediaId);
  });
}

/** Eintrag samt Events entfernen (Tombstones, damit Offline-Geräte die Löschung mitbekommen). */
export function removeFromLibrary(ctx: Ctx, mediaId: string) {
  return ctx.db.writeTransaction(async (tx) => {
    const now = ctx.now().toISOString();
    await tx.execute('UPDATE library_entry SET deleted_at = ?, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [now, now, mediaId]);
    await tx.execute('UPDATE watch_event SET deleted_at = ? WHERE media_id = ? AND deleted_at IS NULL', [now, mediaId]);
  });
}

/** 1-Tap: eine Episode als gesehen markieren. */
export function markEpisodeWatched(ctx: Ctx, mediaId: string, ep: EpisodeRef) {
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'watching');
    const events = await loadEvents(tx, mediaId);
    const run = currentRun(events);
    const already = events.some((e) => e.rewatchNo === run && e.episodeId === ep.id);
    if (!already) await insertEpisodeEvents(ctx, tx, mediaId, [ep], run);
    return recomputeStatus(ctx, tx, mediaId);
  });
}

/** Abhaken rückgängig machen (nur im aktuellen Durchlauf). */
export function unmarkEpisode(ctx: Ctx, mediaId: string, episodeId: number) {
  return ctx.db.writeTransaction(async (tx) => {
    const run = currentRun(await loadEvents(tx, mediaId));
    await tx.execute(
      'UPDATE watch_event SET deleted_at = ? WHERE media_id = ? AND episode_id = ? AND rewatch_no = ? AND deleted_at IS NULL',
      [ctx.now().toISOString(), mediaId, episodeId, run],
    );
    return recomputeStatus(ctx, tx, mediaId);
  });
}

/** "Bis hierhin gesehen"; mit der letzten Folge einer Staffel entspricht das "Ganze Staffel gesehen". */
export function markWatchedUpTo(ctx: Ctx, mediaId: string, until: EpisodeRef) {
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'watching');
    const events = await loadEvents(tx, mediaId);
    const eps = episodesUpTo(await loadEpisodes(tx, mediaId), events, until, isoDay(ctx.now()));
    await insertEpisodeEvents(ctx, tx, mediaId, eps, currentRun(events));
    return recomputeStatus(ctx, tx, mediaId);
  });
}

/** Neuen Durchlauf (Rewatch) einer Serie starten. */
export function startRewatch(ctx: Ctx, mediaId: string) {
  return ctx.db.writeTransaction(async (tx) => {
    const events = await loadEvents(tx, mediaId);
    const next = currentRun(events) + 1;
    // Marker-Event ohne Episode, damit der neue Durchlauf existiert, bevor die erste Folge gesehen ist.
    const now = ctx.now().toISOString();
    await tx.execute(
      `INSERT INTO watch_event (id, user_id, media_id, episode_id, watched_at, precision, rewatch_no, source, created_at)
       VALUES (?, ?, ?, NULL, NULL, 'unknown', ?, 'rewatch_start', ?)`,
      [ctx.uuid(), ctx.userId, mediaId, next, now],
    );
    await tx.execute(
      'UPDATE library_entry SET rewatch_count = rewatch_count + 1, status = ?, status_manual = 0, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL',
      ['watching', now, mediaId],
    );
    return recomputeStatus(ctx, tx, mediaId);
  });
}

/**
 * Film (oder ganze Serie) loggen. `watchedAt = null` bedeutet "irgendwann früher gesehen":
 * zählt als gesehen, erscheint aber weder in der Chronik noch in Jahresstatistiken.
 */
export function logMovie(ctx: Ctx, mediaId: string, watchedAt: string | null, precision: 'exact' | 'day' | 'unknown' = 'exact') {
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'completed');
    const prior = (await loadEvents(tx, mediaId)).filter((e) => e.episodeId === null);
    const rewatchNo = prior.length ? currentRun(prior) + 1 : 0;
    const now = ctx.now().toISOString();
    await tx.execute(
      `INSERT INTO watch_event (id, user_id, media_id, watched_at, precision, rewatch_no, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'app', ?)`,
      [ctx.uuid(), ctx.userId, mediaId, watchedAt, watchedAt ? precision : 'unknown', rewatchNo, now],
    );
    if (rewatchNo > 0) {
      await tx.execute('UPDATE library_entry SET rewatch_count = rewatch_count + 1 WHERE media_id = ? AND deleted_at IS NULL', [mediaId]);
    }
    if (watchedAt) {
      await tx.execute(
        `UPDATE library_entry SET last_watched_at = ?, updated_at = ?
          WHERE media_id = ? AND deleted_at IS NULL AND (last_watched_at IS NULL OR last_watched_at < ?)`,
        [watchedAt, now, mediaId, watchedAt],
      );
    }
    return recomputeStatus(ctx, tx, mediaId);
  });
}

/** Manueller Status (On Hold, Dropped) oder zurück zur automatischen Ableitung (`null`). */
export function setManualStatus(ctx: Ctx, mediaId: string, status: 'on_hold' | 'dropped' | null) {
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'watchlist');
    const now = ctx.now().toISOString();
    if (status) {
      await tx.execute('UPDATE library_entry SET status = ?, status_manual = 1, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [status, now, mediaId]);
      return status;
    }
    await tx.execute('UPDATE library_entry SET status_manual = 0, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [now, mediaId]);
    return recomputeStatus(ctx, tx, mediaId);
  });
}

/** Bewertung intern 1..10 (null = keine). */
export function setRating(ctx: Ctx, mediaId: string, rating: number | null) {
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) throw new Error('Bewertung muss 1..10 sein');
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'watchlist');
    await tx.execute('UPDATE library_entry SET rating = ?, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [rating, ctx.now().toISOString(), mediaId]);
  });
}

export function setNotes(ctx: Ctx, mediaId: string, notes: string) {
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'watchlist');
    await tx.execute('UPDATE library_entry SET notes = ?, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL', [notes || null, ctx.now().toISOString(), mediaId]);
  });
}

export function toggleFavorite(ctx: Ctx, mediaId: string) {
  return ctx.db.writeTransaction(async (tx) => {
    await ensureEntry(ctx, tx, mediaId, 'watchlist');
    await tx.execute(
      'UPDATE library_entry SET is_favorite = 1 - is_favorite, updated_at = ? WHERE media_id = ? AND deleted_at IS NULL',
      [ctx.now().toISOString(), mediaId],
    );
  });
}

export type FeedbackKind = 'not_interested' | 'thumbs_up' | 'thumbs_down' | 'hide';

/** Feedback zu einer Empfehlung. Der Titel verschwindet sofort aus allen Rails. */
export function giveFeedback(ctx: Ctx, mediaId: string, kind: FeedbackKind) {
  return ctx.db.writeTransaction(async (tx) => {
    const exists = await tx.getOptional('SELECT id FROM feedback WHERE media_id = ? AND kind = ?', [mediaId, kind]);
    if (!exists) {
      await tx.execute('INSERT INTO feedback (id, user_id, media_id, kind, created_at) VALUES (?, ?, ?, ?, ?)', [
        `${ctx.userId}:${mediaId}:${kind}`, ctx.userId, mediaId, kind, ctx.now().toISOString(),
      ]);
    }
  });
}

/**
 * Nach einem Episoden-Refresh: Serien, die aufgeholt waren und jetzt eine neue ausgestrahlte
 * Folge haben, werden wieder "Watching" und rücken in Up Next nach oben (Smart Sorting).
 */
export function applyNewEpisodes(ctx: Ctx, mediaId: string) {
  return ctx.db.writeTransaction(async (tx) => {
    const entry = await tx.getOptional<{ status: string }>('SELECT status FROM library_entry WHERE media_id = ? AND deleted_at IS NULL', [mediaId]);
    if (!entry) return null;
    const next = await recomputeStatus(ctx, tx, mediaId);
    if ((entry.status === 'caught_up' || entry.status === 'completed') && next === 'watching') {
      const p = showProgress(await loadEpisodes(tx, mediaId), await loadEvents(tx, mediaId), isoDay(ctx.now()));
      await tx.execute('UPDATE library_entry SET up_next_boost = ? WHERE media_id = ? AND deleted_at IS NULL', [p.next?.airDate ?? isoDay(ctx.now()), mediaId]);
    }
    return next;
  });
}
