import { useQuery } from '@powersync/react-native';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Switch, View } from 'react-native';
import { Button, Chip, Empty, Poster, Screen, T, styles, useTheme } from '../../components/ui';
import { MOODS, moodParams } from '../../data/genres';
import { giveFeedback, type FeedbackKind } from '../../data/library';
import { cacheListItem } from '../../data/media';
import { RAILS_SQL, railQuery, type RecRow } from '../../data/queries';
import { addTitle } from '../../data/refresh';
import { ctx } from '../../lib/ctx';
import { useMyProviders, useRegion } from '../../lib/hooks';
import { maybeRequestRecs } from '../../lib/lifecycle';
import { tmdb } from '../../lib/tmdb';

interface Reason {
  kind: 'graph' | 'content' | 'gem' | 'popular';
  text: string;
  availability?: string | null;
  match?: number | null;
  title?: string;
  posterPath?: string | null;
}

const CARD = 128;

export default function Discover() {
  const region = useRegion();
  const mine = useMyProviders(region);
  const [onlySubs, setOnlySubs] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [mood, setMood] = useState<string | null>(null);
  const { data: rails } = useQuery<{ rail: string; n: number; generated_at: string }>(RAILS_SQL);
  const { data: libCount } = useQuery<{ n: number }>('SELECT COUNT(*) AS n FROM library_entry WHERE deleted_at IS NULL');

  async function refresh() {
    setRefreshing(true);
    try {
      await maybeRequestRecs(true);
    } finally {
      setRefreshing(false);
    }
  }

  const hasRecs = rails.length > 0;

  return (
    <Screen>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />} contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={[styles.row, { paddingHorizontal: 16, paddingTop: 12, justifyContent: 'space-between' }]}>
          <View style={{ flex: 1 }}>
            <T variant="h3">Nur in meinen Abos</T>
            <T variant="small">{mine.size ? 'Zeigt nur, was du ohne Zusatzkosten schauen kannst' : 'Wähle deine Abos in den Einstellungen'}</T>
          </View>
          <Switch value={onlySubs} onValueChange={setOnlySubs} disabled={!mine.size} accessibilityLabel="Nur in meinen Abos" />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingVertical: 12 }}>
          <Chip label="Für mich" active={mood === null} onPress={() => setMood(null)} />
          {MOODS.map((m) => <Chip key={m.key} label={m.label} active={mood === m.key} onPress={() => setMood(m.key)} />)}
        </ScrollView>

        {mood ? (
          <>
            <MoodRail moodKey={mood} kind="movie" region={region} providers={[...mine]} onlySubs={onlySubs} />
            <MoodRail moodKey={mood} kind="tv" region={region} providers={[...mine]} onlySubs={onlySubs} />
          </>
        ) : hasRecs ? (
          rails.map((r) => <Rail key={r.rail} rail={r.rail} onlySubs={onlySubs} />)
        ) : (
          <View style={{ gap: 8 }}>
            <Empty
              title={libCount[0]?.n ? 'Empfehlungen werden vorbereitet' : 'Noch keine Empfehlungen'}
              note={libCount[0]?.n ? 'Zieh nach unten, um sie jetzt zu berechnen.' : 'Bewerte ein paar Titel oder importiere deine Daten. Bis dahin: Was gerade beliebt ist.'}
              action={<Button small kind="secondary" title="Jetzt berechnen" loading={refreshing} onPress={refresh} />}
            />
            <TrendingRail region={region} />
          </View>
        )}
        <T variant="small" style={{ textAlign: 'center', marginTop: 16, paddingHorizontal: 24 }}>
          Streaming-Angebote: JustWatch über TMDB
        </T>
      </ScrollView>
    </Screen>
  );
}

function Rail({ rail, onlySubs }: { rail: string; onlySubs: boolean }) {
  const q = railQuery(rail, onlySubs);
  const { data } = useQuery<RecRow>(q.sql, q.params);
  const seedId = rail.startsWith('because:') ? rail.slice('because:'.length) : null;
  const { data: seed } = useQuery<{ title: string }>('SELECT title FROM media_local WHERE id = ?', [seedId ?? '']);
  if (!data.length) return null;
  const title = rail === 'for_you' ? 'Für dich' : rail === 'hidden_gems' ? 'Versteckte Perlen' : `Weil du ${seed[0]?.title ?? 'einen Titel'} mochtest`;
  return (
    <View style={{ marginBottom: 18 }}>
      <T variant="h2" style={{ paddingHorizontal: 16, marginBottom: 8 }}>{title}</T>
      <FlatList
        horizontal
        data={data}
        keyExtractor={(r) => r.media_id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
        renderItem={({ item }) => <RecCard row={item} />}
      />
    </View>
  );
}

function RecCard({ row }: { row: RecRow }) {
  const t = useTheme();
  const region = useRegion();
  const reason = useMemo(() => {
    try {
      return JSON.parse(row.reason) as Reason;
    } catch {
      return null;
    }
  }, [row.reason]);
  const title = row.title ?? reason?.title ?? '';
  const poster = row.poster_path ?? reason?.posterPath ?? null;

  const act = (kind: FeedbackKind | 'add') => async () => {
    const c = ctx();
    if (kind === 'add') await addTitle(c, tmdb, row.media_id, region);
    else await giveFeedback(c, row.media_id, kind);
  };

  return (
    <View style={{ width: CARD, gap: 4 }}>
      <Pressable onPress={() => router.push(`/title/${row.media_id}`)} accessibilityLabel={title}>
        <Poster path={poster} width={CARD} />
        {reason?.match ? (
          <View style={{ position: 'absolute', top: 6, left: 6, backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
            <T variant="small" style={{ color: '#fff', fontWeight: '700' }}>{Math.round(reason.match * 100)} %</T>
          </View>
        ) : null}
      </Pressable>
      <T variant="small" numberOfLines={1} style={{ fontWeight: '600', color: t.text }}>{title}</T>
      {reason ? <T variant="small" numberOfLines={2}>{reason.text}</T> : null}
      {reason?.availability ? <T variant="small" numberOfLines={1} style={{ color: t.text }}>{reason.availability}</T> : null}
      <View style={[styles.row, { justifyContent: 'space-between', marginTop: 2 }]}>
        {([['add', '+', 'Auf die Watchlist'], ['thumbs_up', '👍', 'Mehr davon'], ['thumbs_down', '👎', 'Weniger davon'], ['hide', '✕', 'Ausblenden']] as const).map(([k, g, label]) => (
          <Pressable
            key={k}
            accessibilityLabel={`${label}: ${title}`}
            hitSlop={4}
            onPress={act(k)}
            style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: t.card }}
          >
            <T variant="small" style={{ color: t.text }}>{g}</T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

interface ListItem {
  id: number;
  media_type?: 'movie' | 'tv' | 'person';
  title?: string;
  name?: string;
  poster_path: string | null;
  vote_average?: number;
}

function useExcluded() {
  const { data } = useQuery<{ media_id: string }>(
    `SELECT media_id FROM library_entry WHERE deleted_at IS NULL UNION SELECT media_id FROM feedback WHERE kind IN ('hide', 'not_interested', 'thumbs_down')`,
  );
  return useMemo(() => new Set(data.map((d) => d.media_id)), [data]);
}

function LiveRail({ title, kind, load, deps }: { title: string; kind?: 'movie' | 'tv'; load: () => Promise<ListItem[]>; deps: unknown[] }) {
  const [items, setItems] = useState<ListItem[] | null>(null);
  const [error, setError] = useState(false);
  const excluded = useExcluded();
  useEffect(() => {
    let alive = true;
    setItems(null);
    setError(false);
    load()
      .then((r) => alive && setItems(r))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = (items ?? []).filter((i) => !excluded.has(`${kind ?? i.media_type}:${i.id}`) && (kind || i.media_type !== 'person'));
  return (
    <View style={{ marginBottom: 18 }}>
      <T variant="h2" style={{ paddingHorizontal: 16, marginBottom: 8 }}>{title}</T>
      {error ? <T variant="sub" style={{ paddingHorizontal: 16 }}>Offline: nicht verfügbar.</T> : !items ? <ActivityIndicator /> : !visible.length ? <T variant="sub" style={{ paddingHorizontal: 16 }}>Nichts gefunden.</T> : (
        <FlatList
          horizontal
          data={visible}
          keyExtractor={(i) => `${kind ?? i.media_type}:${i.id}`}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
          renderItem={({ item }) => {
            const k = (kind ?? item.media_type) as 'movie' | 'tv';
            return (
              <Pressable
                style={{ width: 110, gap: 4 }}
                onPress={async () => {
                  await cacheListItem(ctx(), k, item);
                  router.push(`/title/${k}:${item.id}`);
                }}
              >
                <Poster path={item.poster_path} width={110} />
                <T variant="small" numberOfLines={2}>{item.title ?? item.name}</T>
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

function MoodRail({ moodKey, kind, region, providers, onlySubs }: { moodKey: string; kind: 'movie' | 'tv'; region: string; providers: number[]; onlySubs: boolean }) {
  const mood = MOODS.find((m) => m.key === moodKey)!;
  const key = providers.sort().join(',');
  return (
    <LiveRail
      title={kind === 'movie' ? 'Filme' : 'Serien'}
      kind={kind}
      deps={[moodKey, kind, region, key, onlySubs]}
      load={() => tmdb<{ results: ListItem[] }>(`/discover/${kind}`, moodParams(mood, kind, region, providers, onlySubs)).then((r) => r.results)}
    />
  );
}

function TrendingRail({ region }: { region: string }) {
  return <LiveRail title="Diese Woche beliebt" deps={[region]} load={() => tmdb<{ results: ListItem[] }>('/trending/all/week').then((r) => r.results)} />;
}
