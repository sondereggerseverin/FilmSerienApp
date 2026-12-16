import { useQuery } from '@powersync/react-native';
import { Link, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, SectionList, View } from 'react-native';
import { Button, Chip, Empty, Poster, ProgressBar, Screen, T, styles, useTheme } from '../../components/ui';
import { markEpisodeWatched, unmarkEpisode } from '../../data/library';
import { episodeCode, type EpisodeRef } from '../../data/progress';
import { libraryQuery, type LibraryRow } from '../../data/queries';
import { buildUpNext, UP_NEXT_SQL, type UpNextRow } from '../../data/upnext';
import { ctx } from '../../lib/ctx';
import { maybeRequestRecs } from '../../lib/lifecycle';

const fmtDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('de-CH', { weekday: 'short', day: 'numeric', month: 'short' });

/** Startscreen: laufende Serien mit nächster Folge und 1-Tap-Abhaken. Liest ausschließlich lokal. */
export default function UpNext() {
  const [mode, setMode] = useState<'shows' | 'movies'>('shows');
  return (
    <Screen>
      <View style={[styles.row, { paddingHorizontal: 12, paddingTop: 8 }]}>
        <Chip label="Serien" active={mode === 'shows'} onPress={() => setMode('shows')} />
        <Chip label="Film-Watchlist" active={mode === 'movies'} onPress={() => setMode('movies')} />
      </View>
      {mode === 'shows' ? <Shows /> : <Movies />}
    </Screen>
  );
}

function Shows() {
  const t = useTheme();
  const { data: entries } = useQuery(UP_NEXT_SQL.entries);
  const { data: episodes } = useQuery(UP_NEXT_SQL.episodes);
  const { data: events } = useQuery(UP_NEXT_SQL.events);
  const [undo, setUndo] = useState<{ mediaId: string; ep: EpisodeRef; title: string } | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const { active, waiting } = useMemo(() => buildUpNext(entries as any, episodes as any, events as any, today), [entries, episodes, events, today]);

  const check = async (row: UpNextRow) => {
    const ep = row.progress.next!;
    await markEpisodeWatched(ctx(), row.mediaId, ep);
    setUndo({ mediaId: row.mediaId, ep, title: `${row.title} ${episodeCode(ep)}` });
    void maybeRequestRecs();
  };

  if (!active.length && !waiting.length) {
    return (
      <Empty
        title="Noch keine laufenden Serien"
        note="Füge über die Suche eine Serie hinzu oder importiere deine Historie."
        action={
          <View style={{ gap: 8 }}>
            <Button title="Serie suchen" onPress={() => router.push('/search')} />
            <Button title="Importieren" kind="secondary" onPress={() => router.push('/import')} />
          </View>
        }
      />
    );
  }

  const sections = [
    { key: 'active', title: 'Weiterschauen', data: active },
    ...(waiting.length ? [{ key: 'waiting', title: 'Wartet auf neue Folgen', data: waiting }] : []),
  ];

  return (
    <View style={{ flex: 1 }}>
      <SectionList
        sections={sections}
        keyExtractor={(r) => r.mediaId}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        renderSectionHeader={({ section }) => <T variant="h3" style={{ marginTop: 8, marginBottom: 4 }}>{section.title}</T>}
        renderItem={({ item }) => {
          const { next, ratio, seen, aired } = item.progress;
          return (
            <Pressable onPress={() => router.push(`/title/${item.mediaId}`)} style={[styles.row, { padding: 8, borderRadius: 12, backgroundColor: t.card, gap: 12 }]}>
              <Poster path={item.posterPath} width={54} />
              <View style={{ flex: 1, gap: 4 }}>
                <T variant="h3" numberOfLines={1}>{item.title}</T>
                {next ? (
                  <T variant="sub" numberOfLines={1}>
                    {item.isNew ? 'Neu · ' : ''}{episodeCode(next)}{item.nextName ? ` · ${item.nextName}` : ''}
                  </T>
                ) : (
                  <T variant="sub">{item.nextAirDate ? `Nächste Folge: ${fmtDay(item.nextAirDate)}` : 'Kein Termin bekannt'}</T>
                )}
                <View style={[styles.row, { gap: 8 }]}>
                  <View style={{ flex: 1 }}><ProgressBar ratio={ratio} /></View>
                  <T variant="small">{seen}/{aired}</T>
                </View>
              </View>
              {next ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${episodeCode(next)} von ${item.title} als gesehen markieren`}
                  hitSlop={8}
                  onPress={() => check(item).catch(console.error)}
                  style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}
                >
                  <T style={{ color: t.accentText, fontSize: 20, fontWeight: '700' }}>✓</T>
                </Pressable>
              ) : null}
            </Pressable>
          );
        }}
      />
      {undo ? (
        <View style={[styles.row, { position: 'absolute', left: 12, right: 12, bottom: 12, padding: 12, borderRadius: 12, backgroundColor: t.accent }]}>
          <T style={{ color: t.accentText, flex: 1 }} numberOfLines={1}>Gesehen: {undo.title}</T>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void unmarkEpisode(ctx(), undo.mediaId, undo.ep.id);
              setUndo(null);
            }}
          >
            <T style={{ color: t.accentText, fontWeight: '700' }}>Rückgängig</T>
          </Pressable>
          <Pressable accessibilityLabel="Hinweis schließen" onPress={() => setUndo(null)} hitSlop={8}>
            <T style={{ color: t.accentText }}>✕</T>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function Movies() {
  const t = useTheme();
  const q = libraryQuery({ statuses: ['watchlist'], kind: 'movie', sort: 'added' });
  const { data } = useQuery<LibraryRow>(q.sql, q.params);
  if (!data.length) return <Empty title="Keine Filme auf der Watchlist" action={<Button title="Film suchen" onPress={() => router.push('/search')} />} />;
  return (
    <FlatList
      data={data}
      keyExtractor={(r) => r.media_id}
      contentContainerStyle={{ padding: 12, gap: 10 }}
      renderItem={({ item }) => (
        <Link href={`/title/${item.media_id}`} asChild>
          <Pressable style={[styles.row, { padding: 8, borderRadius: 12, backgroundColor: t.card, gap: 12 }]}>
            <Poster path={item.poster_path} width={54} />
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="h3" numberOfLines={1}>{item.title ?? 'Lädt …'}</T>
              <T variant="sub">
                {[item.release_date?.slice(0, 4), item.runtime_min ? `${item.runtime_min} Min.` : null].filter(Boolean).join(' · ')}
              </T>
              {item.on_subs ? <T variant="small">In deinen Abos</T> : null}
            </View>
          </Pressable>
        </Link>
      )}
    />
  );
}
