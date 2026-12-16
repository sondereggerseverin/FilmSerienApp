-- Onboarding-Status, Push-Geräte, Benachrichtigungs-Protokoll

alter table public.profile add column onboarded_at timestamptz;

create table public.push_device (
  id         text primary key,                       -- Expo-Push-Token als ID (eindeutig pro Gerät)
  user_id    uuid not null references auth.users on delete cascade,
  token      text not null,
  platform   text not null check (platform in ('ios', 'android', 'web')),
  updated_at timestamptz not null default now()
);
alter table public.push_device enable row level security;
create policy own_rows on public.push_device for all
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter publication powersync add table public.push_device;

-- Welche Benachrichtigung schon raus ist (z. B. 'ep:tv:1399:S02E05'), damit nichts doppelt kommt.
create table cache.notification_sent (
  user_id uuid not null,
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Zuletzt bekannter Episodenstand pro Serie, damit der Job neue Folgen erkennt.
create table cache.show_state (
  media_id        text primary key,
  last_air_date   date,
  next_air_date   date,
  tv_status       text,
  checked_at      timestamptz not null default now()
);
