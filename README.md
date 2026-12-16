# Film & Serien

Local-first Tracking-App für Filme und Serien mit Streaming-Anbieter-Filter und erklärbaren Empfehlungen.
Architektur und Roadmap: [Architektur & MVP-Plan](https://claude.ai/artifact/738jVZvYuPunbjQo5y9CnU).

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `app/` | Expo-App (React Native, TypeScript, Expo Router). Lokale SQLite (expo-sqlite) mit eigener Synchronisierung (Outbox + Cursor). |
| `supabase/migrations/` | Postgres-Schema: `public.*` persönliche Daten mit RLS, `cache.*` geteilter TMDB-Cache |
| `supabase/functions/tmdb/` | TMDB-Proxy (Edge Function): Schlüssel serverseitig (Vault), Postgres-Cache mit stale-while-revalidate, Drossel, Sprach-Fallback de-CH → de-DE → en-US |
| `supabase/functions/recs/` | Empfehlungen (hybrid, MMR, Hidden Gems, Kaltstart) und geplante Jobs: neue Folgen + Push, nächtliche Empfehlungen, Cache-Aufräumen |
| `supabase/functions/signup/` | Konto mit E-Mail und Passwort anlegen (ohne Bestätigungs-Mail) |
| `supabase/cron.sql` | pg_cron-Zeitpläne für die Jobs (Secrets aus dem Supabase Vault) |

Grundregel: Die UI liest und schreibt ausschließlich die lokale Datenbank. Netzwerk wird nur für Suche,
fremde Detailseiten und Discovery gebraucht. Metadaten der eigenen Bibliothek liegen in lokalen
Tabellen (`media_local`, `episode_local`) und werden über den Proxy gefüllt (`cacheShow`).

## App starten (Expo Go)

Das Backend läuft bereits (Supabase-Projekt `filmserienapp`, Region Zürich). Die App kennt URL und
öffentlichen Schlüssel, es muss nichts eingerichtet werden.

```sh
cd app
npm install
npx expo start
```

QR-Code mit der Kamera (iPhone) bzw. der Expo-Go-App (Android) scannen, Konto mit E-Mail und Passwort
anlegen, fertig. Die Daten liegen lokal auf dem Gerät und werden mit dem Konto synchronisiert.

Push-Benachrichtigungen für neue Folgen brauchen einen Development Build bzw. eine EAS-Projekt-ID
(`npx eas init`); in Expo Go funktioniert alles andere.

## Backend (nur bei einem eigenen Supabase-Projekt nötig)

1. `supabase link --project-ref <ref>` und `supabase db push`
2. Im Vault `tmdb_api_key` (TMDB API Key oder Read Access Token), `cron_secret`, `project_url`, `anon_key` anlegen,
   dann `supabase/cron.sql` ausführen.
3. `supabase functions deploy tmdb recs` und `supabase functions deploy signup --no-verify-jwt`
   (ohne CLI: `scripts/bundle-functions.sh` erzeugt Einzeldateien für den Upload).
4. In der App `EXPO_PUBLIC_SUPABASE_URL` und `EXPO_PUBLIC_SUPABASE_ANON_KEY` setzen (siehe `app/.env.example`).

## Prüfen

```sh
cd app && npm run typecheck && npm test   # Typen, Tracking-Logik, Import/Export, Sync
cd app && npm run e2e                     # Oberfläche im Browser durchklicken (Playwright, ohne Backend)
scripts/test-db.sh && npm test            # Server: Proxy, Empfehlungen, Jobs, RLS (lokales Postgres)
```

## Attribution

Metadaten von [TMDB](https://www.themoviedb.org/). Streaming-Verfügbarkeiten von JustWatch über TMDB.
Diese App nutzt die TMDB API, ist aber nicht von TMDB unterstützt oder zertifiziert.
