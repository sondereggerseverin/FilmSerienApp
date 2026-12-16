-- Film & Serien App: Grundschema
--
-- Zwei getrennte Bereiche:
--   public.*  persönliche Daten (user_id + RLS), werden über PowerSync auf das Gerät synchronisiert
--   cache.*   geteilter TMDB-Metadaten-Cache, schreibt nur der Server (Edge Functions / Jobs)
--
-- PowerSync verlangt pro synchronisierter Tabelle eine Text-Spalte "id" als Primärschlüssel.
-- IDs werden auf dem Gerät als UUID erzeugt, damit Offline-Writes idempotent sind.

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

------------------------------------------------------------------------------
-- Enums
------------------------------------------------------------------------------
create type public.lib_status as enum
  ('watchlist', 'watching', 'caught_up', 'completed', 'on_hold', 'dropped');
create type public.date_precision as enum ('exact', 'day', 'month', 'year', 'unknown');
create type public.feedback_kind as enum ('not_interested', 'thumbs_up', 'thumbs_down', 'hide');
create type public.offer_kind as enum ('flatrate', 'free', 'ads', 'rent', 'buy');

------------------------------------------------------------------------------
-- public: persönliche Daten
------------------------------------------------------------------------------
create table public.profile (
  id               text primary key,               -- = auth.users.id
  user_id          uuid not null unique references auth.users on delete cascade,
  region           char(2) not null default 'CH',   -- ISO-3166-1
  ui_lang          text not null default 'de-CH',
  rating_scale     text not null default 'stars5' check (rating_scale in ('stars5', 'ten')),
  spoiler_protect  boolean not null default true,
  notify_episodes  boolean not null default true,
  notify_available boolean not null default true,
  updated_at       timestamptz not null default now()
);

create table public.user_provider (
  id          text primary key,
  user_id     uuid not null references auth.users on delete cascade,
  region      char(2) not null,
  provider_id int not null,                         -- TMDB-Provider-ID
  created_at  timestamptz not null default now(),
  unique (user_id, region, provider_id)
);

create table public.library_entry (
  id              text primary key,
  user_id         uuid not null references auth.users on delete cascade,
  media_id        text not null check (media_id ~ '^(movie|tv):[0-9]+$'),
  status          public.lib_status not null,
  status_manual   boolean not null default false,  -- true: on_hold/dropped vom Nutzer gesetzt
  rating          smallint check (rating between 1 and 10),
  is_favorite     boolean not null default false,
  notes           text,
  added_at        timestamptz not null default now(),
  last_watched_at timestamptz,
  up_next_boost   timestamptz,                     -- gesetzt, wenn eine neue Folge erscheint
  rewatch_count   smallint not null default 0,
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  unique (user_id, media_id)
);
create index library_entry_user_status on public.library_entry (user_id, status, last_watched_at desc);

create table public.watch_event (
  id          text primary key,
  user_id     uuid not null references auth.users on delete cascade,
  media_id    text not null check (media_id ~ '^(movie|tv):[0-9]+$'),
  episode_id  int,                                  -- null = Film
  season_no   smallint,
  episode_no  smallint,
  watched_at  timestamptz,                          -- null = "irgendwann früher gesehen"
  precision   public.date_precision not null default 'exact',
  rewatch_no  smallint not null default 0,          -- 0 = Erstsichtung
  source      text not null default 'app',          -- app, tvtime, trakt, letterboxd, imdb
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  check ((watched_at is null) = (precision = 'unknown'))
);
create index watch_event_user_media on public.watch_event (user_id, media_id, episode_id);
create index watch_event_user_time on public.watch_event (user_id, watched_at) where watched_at is not null;

create table public.user_list (
  id          text primary key,
  user_id     uuid not null references auth.users on delete cascade,
  name        text not null,
  description text,
  is_ranked   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table public.list_item (
  id         text primary key,
  user_id    uuid not null references auth.users on delete cascade,
  list_id    text not null references public.user_list on delete cascade,
  media_id   text not null,
  position   int not null default 0,
  note       text,
  added_at   timestamptz not null default now(),
  unique (list_id, media_id)
);

create table public.feedback (
  id         text primary key,
  user_id    uuid not null references auth.users on delete cascade,
  media_id   text not null,
  kind       public.feedback_kind not null,
  reason     text,
  created_at timestamptz not null default now(),
  unique (user_id, media_id, kind)
);

-- Vom Server berechnet, auf dem Gerät nur lesbar.
create table public.rec_candidate (
  id           text primary key,                    -- user_id:rail:media_id
  user_id      uuid not null references auth.users on delete cascade,
  rail         text not null,                       -- for_you, hidden_gems, because_x, ...
  media_id     text not null,
  score        real not null,
  parts        jsonb not null default '{}',
  reason       jsonb not null default '{}',
  generated_at timestamptz not null default now()
);
create index rec_candidate_user_rail on public.rec_candidate (user_id, rail, score desc);

------------------------------------------------------------------------------
-- RLS: jede Zeile gehört genau einem Nutzer
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profile', 'user_provider', 'library_entry', 'watch_event',
                           'user_list', 'list_item', 'feedback']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy own_rows on public.%I for all
                     using (user_id = (select auth.uid()))
                     with check (user_id = (select auth.uid()))$p$, t);
  end loop;
end $$;

alter table public.rec_candidate enable row level security;
create policy own_rows_read on public.rec_candidate for select using (user_id = (select auth.uid()));

-- updated_at serverseitig pflegen (Last-Writer-Wins pro Zeile)
create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger touch before update on public.profile for each row execute function public.touch_updated_at();
create trigger touch before update on public.library_entry for each row execute function public.touch_updated_at();
create trigger touch before update on public.user_list for each row execute function public.touch_updated_at();

-- Publication für die PowerSync-Replikation
create publication powersync for table
  public.profile, public.user_provider, public.library_entry, public.watch_event,
  public.user_list, public.list_item, public.feedback, public.rec_candidate;

------------------------------------------------------------------------------
-- cache: geteilter TMDB-Cache (nicht über die REST-API erreichbar)
------------------------------------------------------------------------------
create schema cache;
revoke all on schema cache from anon, authenticated;

-- Roh-Antworten des Proxys (stale-while-revalidate)
create table cache.tmdb_response (
  cache_key   text primary key,                     -- Pfad + sortierte Query, ohne api_key
  body        jsonb not null,
  fetched_at  timestamptz not null default now(),
  stale_after timestamptz not null
);
create index tmdb_response_stale on cache.tmdb_response (stale_after);

create table cache.media (
  media_id          text primary key,                -- 'movie:603' | 'tv:1399'
  kind              text not null check (kind in ('movie', 'tv')),
  tmdb_id           int not null,
  imdb_id           text,
  tvdb_id           int,
  original_title    text,
  original_language text,
  release_date      date,
  runtime_min       smallint,
  tv_status         text,
  next_air_date     date,
  collection_id     int,
  genre_ids         int[] not null default '{}',
  keyword_ids       int[] not null default '{}',
  popularity        real,
  vote_avg          real,
  vote_count        int,
  fetched_at        timestamptz not null default now(),
  stale_after       timestamptz not null,
  unique (kind, tmdb_id)
);
create index media_imdb on cache.media (imdb_id);
create index media_genres on cache.media using gin (genre_ids);
create index media_keywords on cache.media using gin (keyword_ids);

create table cache.media_i18n (
  media_id      text not null references cache.media on delete cascade,
  lang          text not null,
  title         text,
  overview      text,
  tagline       text,
  poster_path   text,
  backdrop_path text,
  primary key (media_id, lang)
);
create index media_i18n_title_trgm on cache.media_i18n using gin (title extensions.gin_trgm_ops);  -- Import-Matching

create table cache.episode (
  episode_id  int primary key,
  media_id    text not null references cache.media on delete cascade,
  season_no   smallint not null,
  episode_no  smallint not null,
  air_date    date,
  runtime_min smallint,
  still_path  text,
  unique (media_id, season_no, episode_no)
);
create index episode_air_date on cache.episode (air_date);

create table cache.provider (
  provider_id      int primary key,
  name             text not null,
  logo_path        text,
  group_id         int,                              -- fasst Varianten (mit Werbung, Channels) zusammen
  display_priority int
);

create table cache.provider_availability (
  media_id    text not null,
  region      char(2) not null,
  provider_id int not null,
  kind        public.offer_kind not null,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  primary key (media_id, region, provider_id, kind)
);
create index provider_availability_filter on cache.provider_availability (region, provider_id, kind, media_id);

-- Eine Zeile pro Titel und Region, Anbieter als Arrays: schneller Filter mit &&
create table cache.media_offer (
  media_id   text not null,
  region     char(2) not null,
  flatrate   int[] not null default '{}',
  free       int[] not null default '{}',
  rent_buy   int[] not null default '{}',
  tmdb_link  text,
  fetched_at timestamptz not null default now(),
  primary key (media_id, region)
);
create index media_offer_flatrate on cache.media_offer using gin (flatrate);
create index media_offer_free on cache.media_offer using gin (free);

create table cache.availability_event (
  id          bigint generated always as identity primary key,
  media_id    text not null,
  region      char(2) not null,
  provider_id int not null,
  kind        public.offer_kind not null,
  change      text not null check (change in ('added', 'removed')),
  detected_at timestamptz not null default now()
);
create index availability_event_recent on cache.availability_event (detected_at desc);
