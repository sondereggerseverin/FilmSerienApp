// Einzige Quelle für das lokale Tabellenschema (App: expo-sqlite, Tests: better-sqlite3).
// Jede Tabelle hat zusätzlich eine TEXT-Spalte "id".

export type ColumnType = 'text' | 'integer' | 'real';

export interface TableDef {
  columns: Record<string, ColumnType>;
  localOnly?: boolean;
  indexes?: Record<string, string[]>;
}

export const TABLES: Record<string, TableDef> = {
  profile: {
    columns: {
      user_id: 'text', region: 'text', ui_lang: 'text', rating_scale: 'text', spoiler_protect: 'integer',
      notify_episodes: 'integer', notify_available: 'integer', onboarded_at: 'text', updated_at: 'text',
    },
  },
  user_provider: {
    columns: { user_id: 'text', region: 'text', provider_id: 'integer', created_at: 'text' },
    indexes: { by_region: ['region', 'provider_id'] },
  },
  push_device: {
    columns: { user_id: 'text', token: 'text', platform: 'text', updated_at: 'text' },
  },
  library_entry: {
    columns: {
      user_id: 'text', media_id: 'text', status: 'text', status_manual: 'integer', rating: 'integer',
      is_favorite: 'integer', notes: 'text', added_at: 'text', last_watched_at: 'text', up_next_boost: 'text',
      rewatch_count: 'integer', updated_at: 'text', deleted_at: 'text',
    },
    indexes: { by_media: ['media_id'], by_status: ['status', 'last_watched_at'] },
  },
  watch_event: {
    columns: {
      user_id: 'text', media_id: 'text', episode_id: 'integer', season_no: 'integer', episode_no: 'integer',
      watched_at: 'text', precision: 'text', rewatch_no: 'integer', source: 'text', created_at: 'text', deleted_at: 'text',
    },
    indexes: { by_media: ['media_id', 'episode_id'], by_time: ['watched_at'] },
  },
  user_list: {
    columns: {
      user_id: 'text', name: 'text', description: 'text', is_ranked: 'integer', created_at: 'text',
      updated_at: 'text', deleted_at: 'text',
    },
  },
  list_item: {
    columns: { user_id: 'text', list_id: 'text', media_id: 'text', position: 'integer', note: 'text', added_at: 'text' },
    indexes: { by_list: ['list_id', 'position'] },
  },
  feedback: {
    columns: { user_id: 'text', media_id: 'text', kind: 'text', reason: 'text', created_at: 'text' },
    indexes: { by_media: ['media_id'] },
  },
  rec_candidate: {
    columns: {
      user_id: 'text', rail: 'text', media_id: 'text', score: 'real', parts: 'text', reason: 'text', generated_at: 'text',
    },
    indexes: { by_rail: ['rail', 'score'] },
  },

  // --- nur lokal: Metadaten-Cache der eigenen Bibliothek und der Empfehlungen ---
  media_local: {
    localOnly: true,
    columns: {
      kind: 'text', tmdb_id: 'integer', imdb_id: 'text', tvdb_id: 'integer', title: 'text', original_title: 'text',
      overview: 'text', poster_path: 'text', backdrop_path: 'text', release_date: 'text', runtime_min: 'integer',
      tv_status: 'text', next_air_date: 'text', genre_ids: 'text', vote_avg: 'real', vote_count: 'integer',
      popularity: 'real', trailer_key: 'text', fetched_at: 'text',
    },
  },
  episode_local: {
    localOnly: true,
    columns: {
      media_id: 'text', episode_id: 'integer', season_no: 'integer', episode_no: 'integer', name: 'text',
      overview: 'text', still_path: 'text', air_date: 'text', runtime_min: 'integer',
    },
    indexes: { by_media: ['media_id', 'season_no', 'episode_no'], by_air: ['air_date'] },
  },
  my_availability: {
    localOnly: true,
    columns: {
      media_id: 'text', on_subs: 'integer', is_free: 'integer', rent_buy: 'integer', providers: 'text',
      tmdb_link: 'text', region: 'text', fetched_at: 'text',
    },
    indexes: { by_media: ['media_id'] },
  },
  provider_local: {
    localOnly: true,
    columns: { provider_id: 'integer', name: 'text', logo_path: 'text', group_name: 'text', priority: 'integer', region: 'text' },
  },
};

/** CREATE-TABLE-Anweisungen (idempotent) für die lokale SQLite in App und Tests. */
export function sqliteDdl(): string[] {
  const out: string[] = [];
  for (const [name, def] of Object.entries(TABLES)) {
    const cols = Object.entries(def.columns).map(([c, t]) => `${c} ${t.toUpperCase()}`);
    out.push(`CREATE TABLE IF NOT EXISTS ${name} (id TEXT PRIMARY KEY NOT NULL, ${cols.join(', ')})`);
    for (const [idx, idxCols] of Object.entries(def.indexes ?? {})) {
      out.push(`CREATE INDEX IF NOT EXISTS ${name}_${idx} ON ${name} (${idxCols.join(', ')})`);
    }
  }
  return out;
}

/** Fehlende Spalten nach einem App-Update ergänzen (SQLite kann nur ADD COLUMN). */
export function missingColumns(table: string, existing: string[]): string[] {
  const have = new Set(existing);
  return Object.entries(TABLES[table].columns)
    .filter(([c]) => !have.has(c))
    .map(([c, t]) => `ALTER TABLE ${table} ADD COLUMN ${c} ${t.toUpperCase()}`);
}
