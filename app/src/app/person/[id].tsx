import { useQuery } from '@powersync/react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import { Chip, Empty, Poster, Screen, T, styles, useTheme } from '../../components/ui';
import { tmdb } from '../../lib/tmdb';

interface Credit {
  id: number;
  media_type: 'movie' | 'tv';
  title?: string;
  name?: string;
  character?: string;
  job?: string;
  poster_path: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_count?: number;
  episode_count?: number;
  genre_ids?: number[];
}

interface Person {
  name: string;
  biography: string;
  profile_path: string | null;
  known_for_department: string;
}

/** Filmografie einer Person, eigene Titel markiert. */
export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const [person, setPerson] = useState<Person | null>(null);
  const [credits, setCredits] = useState<{ cast: Credit[]; crew: Credit[] } | null>(null);
  const [error, setError] = useState(false);
  const [mode, setMode] = useState<'cast' | 'crew'>('cast');
  const [bioOpen, setBioOpen] = useState(false);
  const { data: lib } = useQuery<{ media_id: string; status: string }>('SELECT media_id, status FROM library_entry WHERE deleted_at IS NULL');
  const inLib = useMemo(() => new Map(lib.map((l) => [l.media_id, l.status])), [lib]);

  useEffect(() => {
    Promise.all([tmdb<Person>(`/person/${id}`), tmdb<{ cast: Credit[]; crew: Credit[] }>(`/person/${id}/combined_credits`)])
      .then(([p, c]) => {
        setPerson(p);
        setCredits(c);
        if (p.known_for_department && p.known_for_department !== 'Acting') setMode('crew');
      })
      .catch(() => setError(true));
  }, [id]);

  const list = useMemo(() => {
    const src = credits?.[mode] ?? [];
    // gleiche Titel (mehrere Rollen/Jobs) zusammenfassen, neueste zuerst
    const by = new Map<string, Credit & { roles: string[] }>();
    for (const c of src) {
      // Talkshows, Nachrichten und Auftritte "als sich selbst" gehören nicht zur Filmografie
      if (/^(self|himself|herself|themselves)\b/i.test(c.character ?? '') || c.genre_ids?.some((g) => g === 10767 || g === 10763)) continue;
      const key = `${c.media_type}:${c.id}`;
      const role = c.character || c.job || '';
      const prev = by.get(key);
      if (prev) {
        if (role && !prev.roles.includes(role)) prev.roles.push(role);
      } else by.set(key, { ...c, roles: role ? [role] : [] });
    }
    const date = (c: Credit) => c.release_date || c.first_air_date || '9999';
    return [...by.values()].sort((a, b) => date(b).localeCompare(date(a)));
  }, [credits, mode]);

  if (error) return <Screen><Empty title="Person konnte nicht geladen werden" note="Bist du online?" /></Screen>;
  if (!person) return <Screen><ActivityIndicator style={{ marginTop: 40 }} /></Screen>;

  return (
    <Screen>
      <Stack.Screen options={{ title: person.name }} />
      <FlatList
        data={list}
        keyExtractor={(c) => `${c.media_type}:${c.id}`}
        contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 40 }}
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 8 }}>
            <View style={[styles.row, { gap: 14, alignItems: 'flex-start' }]}>
              <Poster path={person.profile_path} width={96} />
              <View style={{ flex: 1, gap: 4 }}>
                <T variant="h2">{person.name}</T>
                <T variant="sub">{person.known_for_department}</T>
              </View>
            </View>
            {person.biography ? (
              <Pressable onPress={() => setBioOpen(!bioOpen)}>
                <T variant="sub" numberOfLines={bioOpen ? undefined : 4}>{person.biography}</T>
              </Pressable>
            ) : null}
            <View style={styles.row}>
              <Chip label={`Rollen (${credits?.cast.length ?? 0})`} active={mode === 'cast'} onPress={() => setMode('cast')} />
              <Chip label={`Hinter der Kamera (${credits?.crew.length ?? 0})`} active={mode === 'crew'} onPress={() => setMode('crew')} />
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const mid = `${item.media_type}:${item.id}`;
          const st = inLib.get(mid);
          return (
            <Pressable onPress={() => router.push(`/title/${mid}`)} style={[styles.row, { gap: 12, padding: 6, borderRadius: 10, backgroundColor: t.card }]}>
              <Poster path={item.poster_path} width={40} />
              <View style={{ flex: 1 }}>
                <T variant="h3" numberOfLines={1}>{item.title ?? item.name}</T>
                <T variant="small" numberOfLines={1}>
                  {[(item.release_date || item.first_air_date || '').slice(0, 4), item.media_type === 'tv' ? 'Serie' : 'Film', item.roles.join(', ')].filter(Boolean).join(' · ')}
                </T>
              </View>
              {st ? <T variant="small">✓</T> : null}
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}
