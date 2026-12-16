// Vollständiger Export der eigenen Daten (JSON und CSV), inklusive TMDB-, IMDb- und TVDB-IDs,
// damit er ohne diese App lesbar und in andere Dienste importierbar ist.

import { strToU8, zipSync } from 'fflate';
import { toCsv } from './csv.ts';
import type { Tx } from './tx.ts';

export const EXPORT_VERSION = 1;

export async function buildExport(tx: Tx, now: Date) {
  const profile = await tx.getOptional<Record<string, unknown>>('SELECT region, ui_lang, rating_scale, spoiler_protect FROM profile LIMIT 1');
  const providers = await tx.getAll<{ region: string; provider_id: number }>('SELECT region, provider_id FROM user_provider ORDER BY region, provider_id');
  const library = await tx.getAll<Record<string, unknown>>(
    `SELECT le.media_id, m.kind, m.tmdb_id, m.imdb_id, m.tvdb_id, m.title, substr(m.release_date, 1, 4) AS year,
            le.status, le.status_manual, le.rating, le.is_favorite, le.notes, le.added_at, le.last_watched_at, le.rewatch_count
       FROM library_entry le LEFT JOIN media_local m ON m.id = le.media_id
      WHERE le.deleted_at IS NULL ORDER BY le.added_at`,
  );
  const history = await tx.getAll<Record<string, unknown>>(
    `SELECT w.id, w.media_id, m.kind, m.tmdb_id, m.imdb_id, m.tvdb_id, m.title, w.season_no, w.episode_no, w.episode_id,
            w.watched_at, w.precision, w.rewatch_no, w.source
       FROM watch_event w LEFT JOIN media_local m ON m.id = w.media_id
      WHERE w.deleted_at IS NULL AND w.source <> 'rewatch_start'
      ORDER BY w.watched_at IS NULL, w.watched_at, w.created_at`,
  );
  const lists = await tx.getAll<Record<string, unknown>>('SELECT id, name, description, is_ranked, created_at FROM user_list WHERE deleted_at IS NULL');
  const listItems = await tx.getAll<Record<string, unknown>>(
    `SELECT li.list_id, li.media_id, m.title, li.position, li.note, li.added_at FROM list_item li
       LEFT JOIN media_local m ON m.id = li.media_id ORDER BY li.list_id, li.position`,
  );
  const feedback = await tx.getAll<Record<string, unknown>>('SELECT media_id, kind, created_at FROM feedback');
  return {
    format: 'filmserien-export',
    version: EXPORT_VERSION,
    exported_at: now.toISOString(),
    attribution: 'Metadaten: TMDB (themoviedb.org)',
    profile,
    providers,
    library,
    history,
    lists,
    list_items: listItems,
    feedback,
  };
}

export type ExportData = Awaited<ReturnType<typeof buildExport>>;

/** CSV-Dateien des Exports (Dateiname -> Inhalt). */
export function exportCsvFiles(data: ExportData): Record<string, string> {
  return {
    'library.csv': toCsv(data.library),
    'history.csv': toCsv(data.history),
    'lists.csv': toCsv(data.lists),
    'list_items.csv': toCsv(data.list_items),
    'feedback.csv': toCsv(data.feedback),
  };
}

/** Export als ZIP: export.json (vollständig, wieder importierbar) plus CSV-Dateien für Tabellenprogramme. */
export function exportZip(data: ExportData): Uint8Array {
  const files: Record<string, Uint8Array> = { 'export.json': strToU8(JSON.stringify(data, null, 2)) };
  for (const [name, csv] of Object.entries(exportCsvFiles(data))) files[name] = strToU8(csv);
  files['LIESMICH.txt'] = strToU8(
    'Vollständiger Export deiner Film- und Seriendaten.\n' +
      'export.json enthält alles (inkl. TMDB-, IMDb- und TVDB-IDs). Die CSV-Dateien lassen sich in Excel/Numbers öffnen.\n' +
      'Episoden ohne Datum haben precision=unknown und ein leeres watched_at.\n' +
      'Metadaten: TMDB (themoviedb.org). Diese App ist nicht von TMDB unterstützt oder zertifiziert.\n',
  );
  return zipSync(files, { level: 6 });
}
