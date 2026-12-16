import { useQuery } from '@powersync/react-native';
import { useMemo } from 'react';
import { FlatList, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { episodeCode, showProgress, sortUpNext, type EpisodeRef, type WatchEventRef } from '../../domain/progress';
import { markEpisodeWatched } from '../../lib/library';
import { TMDB_IMAGE } from '../../lib/tmdb';

interface EntryRow {
  media_id: string;
  status: string;
  last_watched_at: string | null;
  up_next_boost: string | null;
  title: string | null;
  poster_path: string | null;
}

/** Startscreen: laufende Serien mit nächster Folge und 1-Tap-Abhaken. Liest ausschließlich lokal. */
export default function UpNext() {
  const { data: entries } = useQuery<EntryRow>(
    `SELECT le.media_id, le.status, le.last_watched_at, le.up_next_boost, m.title, m.poster_path
       FROM library_entry le LEFT JOIN media_local m ON m.id = le.media_id
      WHERE le.deleted_at IS NULL AND le.media_id LIKE 'tv:%' AND le.status IN ('watching', 'caught_up')`,
  );
  const { data: episodes } = useQuery<{ media_id: string; episode_id: number; season_no: number; episode_no: number; air_date: string | null; name: string | null }>(
    `SELECT e.media_id, e.episode_id, e.season_no, e.episode_no, e.air_date, e.name FROM episode_local e
      WHERE e.media_id IN (SELECT media_id FROM library_entry WHERE deleted_at IS NULL AND status IN ('watching', 'caught_up'))`,
  );
  const { data: events } = useQuery<{ media_id: string; episode_id: number | null; rewatch_no: number }>(
    `SELECT media_id, episode_id, rewatch_no FROM watch_event
      WHERE deleted_at IS NULL AND media_id IN (SELECT media_id FROM library_entry WHERE deleted_at IS NULL AND status IN ('watching', 'caught_up'))`,
  );

  const rows = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const epsBy = new Map<string, (EpisodeRef & { name: string | null })[]>();
    for (const e of episodes) {
      const list = epsBy.get(e.media_id) ?? [];
      list.push({ id: e.episode_id, seasonNo: e.season_no, episodeNo: e.episode_no, airDate: e.air_date, name: e.name });
      epsBy.set(e.media_id, list);
    }
    const evBy = new Map<string, WatchEventRef[]>();
    for (const e of events) {
      const list = evBy.get(e.media_id) ?? [];
      list.push({ episodeId: e.episode_id, rewatchNo: e.rewatch_no });
      evBy.set(e.media_id, list);
    }
    const items = entries.map((en) => ({
      mediaId: en.media_id,
      title: en.title ?? en.media_id,
      posterPath: en.poster_path,
      lastWatchedAt: en.last_watched_at,
      upNextBoost: en.up_next_boost,
      progress: showProgress(epsBy.get(en.media_id) ?? [], evBy.get(en.media_id) ?? [], today),
    }));
    // Serien mit offener Folge zuerst (Smart Sorting), aufgeholte ("wartet auf neue Folgen") darunter.
    return [...sortUpNext(items.filter((i) => i.progress.next)), ...items.filter((i) => !i.progress.next)];
  }, [entries, episodes, events]);

  if (rows.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>Noch keine laufenden Serien. Füge über die Suche eine Serie hinzu.</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.mediaId}
      contentContainerStyle={{ padding: 12, gap: 12 }}
      renderItem={({ item }) => {
        const { next, ratio, seen, aired } = item.progress;
        return (
          <View style={styles.card}>
            {item.posterPath ? (
              <Image source={{ uri: `${TMDB_IMAGE}/w154${item.posterPath}` }} style={styles.poster} />
            ) : (
              <View style={[styles.poster, styles.posterEmpty]} />
            )}
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
              <Text style={styles.sub}>
                {next ? `Nächste: ${episodeCode(next)}` : 'Aufgeholt, wartet auf neue Folgen'} · {seen}/{aired}
              </Text>
              <View style={styles.bar}>
                <View style={[styles.barFill, { width: `${Math.round(ratio * 100)}%` }]} />
              </View>
            </View>
            {next && (
              <Pressable
                accessibilityLabel={`${episodeCode(next)} als gesehen markieren`}
                style={styles.check}
                onPress={() => markEpisodeWatched(item.mediaId, next).catch(console.error)}
              >
                <Text style={styles.checkText}>✓</Text>
              </Pressable>
            )}
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { color: '#666', textAlign: 'center' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderRadius: 12, backgroundColor: '#f4f4f5' },
  poster: { width: 54, height: 81, borderRadius: 6 },
  posterEmpty: { backgroundColor: '#ddd' },
  title: { fontSize: 16, fontWeight: '600' },
  sub: { color: '#555' },
  bar: { height: 4, backgroundColor: '#ddd', borderRadius: 2, overflow: 'hidden' },
  barFill: { height: 4, backgroundColor: '#111' },
  check: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  checkText: { color: '#fff', fontSize: 20, fontWeight: '700' },
});
