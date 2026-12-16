import { column, Schema, Table } from '@powersync/react-native';

// Synchronisierte Tabellen: Spiegel von public.* in Supabase (siehe supabase/migrations).
// PowerSync legt die Spalte "id" (TEXT) automatisch an.

const profile = new Table({
  user_id: column.text,
  region: column.text,
  ui_lang: column.text,
  rating_scale: column.text,
  spoiler_protect: column.integer,
  notify_episodes: column.integer,
  notify_available: column.integer,
  updated_at: column.text,
});

const user_provider = new Table(
  { user_id: column.text, region: column.text, provider_id: column.integer, created_at: column.text },
  { indexes: { by_region: ['region', 'provider_id'] } },
);

const library_entry = new Table(
  {
    user_id: column.text,
    media_id: column.text,
    status: column.text,
    status_manual: column.integer,
    rating: column.integer,
    is_favorite: column.integer,
    notes: column.text,
    added_at: column.text,
    last_watched_at: column.text,
    up_next_boost: column.text,
    rewatch_count: column.integer,
    updated_at: column.text,
    deleted_at: column.text,
  },
  { indexes: { by_media: ['media_id'], by_status: ['status', 'last_watched_at'] } },
);

const watch_event = new Table(
  {
    user_id: column.text,
    media_id: column.text,
    episode_id: column.integer,
    season_no: column.integer,
    episode_no: column.integer,
    watched_at: column.text,
    precision: column.text,
    rewatch_no: column.integer,
    source: column.text,
    created_at: column.text,
    deleted_at: column.text,
  },
  { indexes: { by_media: ['media_id', 'episode_id'], by_time: ['watched_at'] } },
);

const user_list = new Table({
  user_id: column.text,
  name: column.text,
  description: column.text,
  is_ranked: column.integer,
  created_at: column.text,
  updated_at: column.text,
  deleted_at: column.text,
});

const list_item = new Table(
  {
    user_id: column.text,
    list_id: column.text,
    media_id: column.text,
    position: column.integer,
    note: column.text,
    added_at: column.text,
  },
  { indexes: { by_list: ['list_id', 'position'] } },
);

const feedback = new Table(
  { user_id: column.text, media_id: column.text, kind: column.text, reason: column.text, created_at: column.text },
  { indexes: { by_media: ['media_id'] } },
);

const rec_candidate = new Table(
  {
    user_id: column.text,
    rail: column.text,
    media_id: column.text,
    score: column.real,
    parts: column.text, // JSON
    reason: column.text, // JSON
    generated_at: column.text,
  },
  { indexes: { by_rail: ['rail', 'score'] } },
);

// Lokale Tabellen (localOnly): Metadaten-Cache der eigenen Bibliothek, gefüllt über den TMDB-Proxy.
// Sie werden nie hochgeladen und überleben Neustarts, damit die App offline vollständig ist.

const media_local = new Table(
  {
    kind: column.text, // movie | tv
    tmdb_id: column.integer,
    imdb_id: column.text,
    tvdb_id: column.integer,
    title: column.text,
    overview: column.text,
    poster_path: column.text,
    backdrop_path: column.text,
    release_date: column.text,
    runtime_min: column.integer,
    tv_status: column.text,
    next_air_date: column.text,
    genre_ids: column.text, // JSON-Array
    vote_avg: column.real,
    vote_count: column.integer,
    fetched_at: column.text,
  },
  { localOnly: true },
);

const episode_local = new Table(
  {
    media_id: column.text,
    episode_id: column.integer,
    season_no: column.integer,
    episode_no: column.integer,
    name: column.text,
    overview: column.text,
    still_path: column.text,
    air_date: column.text,
    runtime_min: column.integer,
  },
  { localOnly: true, indexes: { by_media: ['media_id', 'season_no', 'episode_no'], by_air: ['air_date'] } },
);

// Vorberechnete Verfügbarkeit für den 1-Tap-Filter (neu geschrieben nach Provider-Refresh oder Abo-Änderung).
const my_availability = new Table(
  {
    media_id: column.text,
    on_subs: column.integer,
    is_free: column.integer,
    rent_buy: column.integer,
    providers: column.text, // JSON für die Anbieter-Leiste
    tmdb_link: column.text,
    fetched_at: column.text,
  },
  { localOnly: true, indexes: { by_media: ['media_id'] } },
);

export const AppSchema = new Schema({
  profile,
  user_provider,
  library_entry,
  watch_event,
  user_list,
  list_item,
  feedback,
  rec_candidate,
  media_local,
  episode_local,
  my_availability,
});

export type Database = (typeof AppSchema)['types'];
export type LibraryEntryRow = Database['library_entry'];
export type WatchEventRow = Database['watch_event'];
export type MediaRow = Database['media_local'];
export type EpisodeRow = Database['episode_local'];
