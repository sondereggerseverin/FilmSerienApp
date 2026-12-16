import { useQuery } from '@powersync/react-native';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, TextInput, View } from 'react-native';
import { Chip, Empty, Poster, Screen, T, styles, useTheme } from '../components/ui';
import { addTitle } from '../data/refresh';
import { ctx } from '../lib/ctx';
import { useRegion } from '../lib/hooks';
import { tmdb } from '../lib/tmdb';

interface Result {
  id: number;
  media_type: 'movie' | 'tv' | 'person';
  title?: string;
  name?: string;
  poster_path?: string | null;
  profile_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  known_for_department?: string;
}

/** Globale Suche über TMDB (online). Eigene Bibliothek wird markiert. */
export default function Search() {
  const t = useTheme();
  const region = useRegion();
  const [q, setQ] = useState('');
  const [type, setType] = useState<'multi' | 'movie' | 'tv'>('multi');
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const { data: lib } = useQuery<{ media_id: string }>('SELECT media_id FROM library_entry WHERE deleted_at IS NULL');
  const inLib = new Set(lib.map((l) => l.media_id));

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults([]);
      return;
    }
    const my = ++seq.current;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await tmdb<{ results: Result[] }>(`/search/${type}`, { query, include_adult: 'false' });
        if (my !== seq.current) return;
        setResults(res.results.map((r) => ({ ...r, media_type: type === 'multi' ? r.media_type : type })).filter((r) => r.media_type !== 'person' || type === 'multi'));
      } catch (e) {
        if (my === seq.current) setError('Suche nicht möglich. Bist du online?');
      } finally {
        if (my === seq.current) setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [q, type]);

  return (
    <Screen>
      <View style={{ padding: 12, gap: 8 }}>
        <TextInput
          autoFocus
          value={q}
          onChangeText={setQ}
          placeholder="Film, Serie oder Person"
          placeholderTextColor={t.sub}
          returnKeyType="search"
          style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, padding: 12, fontSize: 16, color: t.text }}
        />
        <View style={styles.row}>
          <Chip label="Alles" active={type === 'multi'} onPress={() => setType('multi')} />
          <Chip label="Filme" active={type === 'movie'} onPress={() => setType('movie')} />
          <Chip label="Serien" active={type === 'tv'} onPress={() => setType('tv')} />
        </View>
      </View>
      {loading ? <ActivityIndicator style={{ marginTop: 16 }} /> : null}
      {error ? <Empty title={error} /> : null}
      {!loading && !error && q.trim().length >= 2 && !results.length ? <Empty title="Nichts gefunden" /> : null}
      <FlatList
        data={results}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(r) => `${r.media_type}:${r.id}`}
        contentContainerStyle={{ paddingHorizontal: 12, gap: 8, paddingBottom: 24 }}
        renderItem={({ item }) => {
          const id = `${item.media_type}:${item.id}`;
          const year = (item.release_date ?? item.first_air_date ?? '').slice(0, 4);
          const kindLabel = item.media_type === 'movie' ? 'Film' : item.media_type === 'tv' ? 'Serie' : item.known_for_department ?? 'Person';
          const own = inLib.has(id);
          return (
            <Pressable
              onPress={() => router.push(item.media_type === 'person' ? `/person/${item.id}` : `/title/${id}`)}
              style={[styles.row, { padding: 8, borderRadius: 12, backgroundColor: t.card, gap: 12 }]}
            >
              <Poster path={item.poster_path ?? item.profile_path} width={46} />
              <View style={{ flex: 1 }}>
                <T variant="h3" numberOfLines={2}>{item.title ?? item.name}</T>
                <T variant="sub">{[kindLabel, year].filter(Boolean).join(' · ')}</T>
              </View>
              {item.media_type !== 'person' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={own ? 'Bereits in der Bibliothek' : 'Zur Watchlist hinzufügen'}
                  disabled={own}
                  hitSlop={8}
                  onPress={() => addTitle(ctx(), tmdb, id, region)}
                  style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: t.border, alignItems: 'center', justifyContent: 'center' }}
                >
                  <T variant="h3">{own ? '✓' : '+'}</T>
                </Pressable>
              ) : null}
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}
