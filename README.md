# Film & Serien

Local-first Tracking-App für Filme und Serien mit Streaming-Anbieter-Filter und erklärbaren Empfehlungen.
Architektur und Roadmap: [Architektur & MVP-Plan](https://claude.ai/artifact/738jVZvYuPunbjQo5y9CnU).

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `app/` | Expo-App (React Native, TypeScript, Expo Router). Lokale SQLite über PowerSync. |
| `supabase/migrations/` | Postgres-Schema: `public.*` persönliche Daten mit RLS, `cache.*` geteilter TMDB-Cache |
| `supabase/functions/tmdb/` | TMDB-Proxy (Edge Function): Token serverseitig, Postgres-Cache mit stale-while-revalidate, Drossel 30 req/s, Sprach-Fallback de-CH → de-DE → en-US |
| `powersync/sync-rules.yaml` | Sync Rules: ein Bucket pro Nutzer mit allen eigenen Zeilen |

Grundregel: Die UI liest und schreibt ausschließlich die lokale Datenbank. Netzwerk wird nur für Suche,
fremde Detailseiten und Discovery gebraucht. Metadaten der eigenen Bibliothek liegen in lokalen
Tabellen (`media_local`, `episode_local`) und werden über den Proxy gefüllt (`cacheShow`).

## Einrichtung

1. **Supabase-Projekt** anlegen (Region EU), dann mit der [Supabase CLI](https://supabase.com/docs/guides/cli):
   ```sh
   supabase link --project-ref <ref>
   supabase db push
   supabase secrets set TMDB_READ_TOKEN=<TMDB API Read Access Token>
   supabase functions deploy tmdb
   ```
   Den TMDB-Token gibt es unter themoviedb.org → Einstellungen → API („API Read Access Token“).
2. **PowerSync-Instanz** anlegen, mit der Supabase-Datenbank verbinden (Publication `powersync` existiert
   bereits aus der Migration), Supabase-Auth als JWT-Quelle aktivieren und `powersync/sync-rules.yaml` deployen.
3. **App**:
   ```sh
   cd app
   cp .env.example .env   # Werte eintragen
   npm install
   npx expo run:ios       # oder run:android; op-sqlite braucht einen Development Build, kein Expo Go
   ```

## Prüfen

```sh
cd app && npm run typecheck && npm test           # Typen + Tracking-Logik
node --test supabase/functions/_shared/tmdb-policy.test.ts   # Proxy-Logik (aus dem Repo-Root)
```

## Attribution

Metadaten von [TMDB](https://www.themoviedb.org/). Streaming-Verfügbarkeiten von JustWatch über TMDB.
Diese App nutzt die TMDB API, ist aber nicht von TMDB unterstützt oder zertifiziert.
