-- Eigene Synchronisierung (ohne PowerSync-Dienst): Das Gerät holt Änderungen seit einem Cursor.
-- updated_at wird immer serverseitig gesetzt (Server-Uhr), damit der Cursor nicht von Gerätezeiten abhängt.

alter table public.user_provider add column if not exists updated_at timestamptz not null default now();
alter table public.watch_event   add column if not exists updated_at timestamptz not null default now();
alter table public.list_item     add column if not exists updated_at timestamptz not null default now();
alter table public.feedback      add column if not exists updated_at timestamptz not null default now();

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['profile', 'user_provider', 'push_device', 'library_entry', 'watch_event',
                           'user_list', 'list_item', 'feedback']
  loop
    execute format('create or replace trigger touch before insert or update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

create index if not exists library_entry_sync on public.library_entry (user_id, updated_at);
create index if not exists watch_event_sync on public.watch_event (user_id, updated_at);
