import { useQuery } from '@powersync/react-native';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, SectionList, View } from 'react-native';
import { Button, Empty, Poster, Screen, T, styles, useTheme } from '../../components/ui';
import { episodeCode } from '../../data/progress';
import { calendarQuery, movieReleasesQuery, type CalendarRow } from '../../data/queries';

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400e3);

/** Montag der Woche (lokale Zeit) als Datum um 12 Uhr, damit Sommerzeit keine Tage verschiebt. */
function monday(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
  const wd = (x.getDay() + 6) % 7;
  return addDays(x, -wd);
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

interface Item {
  key: string;
  mediaId: string;
  title: string;
  sub: string;
  poster: string | null;
  seen: boolean;
}

export default function Calendar() {
  const t = useTheme();
  const [offset, setOffset] = useState(0);
  const start = useMemo(() => addDays(monday(new Date()), offset * 7), [offset]);
  const from = localDay(start);
  const to = localDay(addDays(start, 6));
  const eq = calendarQuery(from, to);
  const mq = movieReleasesQuery(from, to);
  const { data: eps } = useQuery<CalendarRow>(eq.sql, eq.params);
  const { data: movies } = useQuery<{ media_id: string; title: string; poster_path: string | null; release_date: string }>(mq.sql, mq.params);
  const today = localDay(new Date());

  const sections = useMemo(() => {
    const byDay = new Map<string, Item[]>();
    // mehrere Folgen derselben Serie am selben Tag (Staffel-Drop) zusammenfassen
    const grouped = new Map<string, CalendarRow[]>();
    for (const e of eps) {
      const k = `${e.air_date}|${e.media_id}`;
      grouped.set(k, [...(grouped.get(k) ?? []), e]);
    }
    for (const [k, list] of grouped) {
      const [day] = k.split('|');
      const first = list[0];
      const last = list[list.length - 1];
      const sub = list.length === 1 ? `${episodeCode({ seasonNo: first.season_no, episodeNo: first.episode_no })}${first.name ? ` · ${first.name}` : ''}` : `${episodeCode({ seasonNo: first.season_no, episodeNo: first.episode_no })}–${episodeCode({ seasonNo: last.season_no, episodeNo: last.episode_no })} (${list.length} Folgen)`;
      byDay.set(day, [...(byDay.get(day) ?? []), { key: k, mediaId: first.media_id, title: first.title ?? '…', sub, poster: first.poster_path, seen: list.every((x) => !!x.seen) }]);
    }
    for (const m of movies) {
      const day = m.release_date.slice(0, 10);
      byDay.set(day, [...(byDay.get(day) ?? []), { key: m.media_id, mediaId: m.media_id, title: m.title, sub: 'Film · Erscheinungstermin', poster: m.poster_path, seen: false }]);
    }
    return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, data]) => ({ day, data }));
  }, [eps, movies]);

  const label = (day: string) => {
    const d = new Date(`${day}T12:00:00`);
    const name = d.toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });
    return day === today ? `Heute · ${name}` : name;
  };

  return (
    <Screen>
      <View style={[styles.row, { justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 }]}>
        <Button small kind="secondary" title="‹" accessibilityLabel="Vorherige Woche" onPress={() => setOffset(offset - 1)} />
        <Pressable onPress={() => setOffset(0)} accessibilityLabel="Zur aktuellen Woche">
          <T variant="h3">{offset === 0 ? 'Diese Woche' : offset === 1 ? 'Nächste Woche' : offset === -1 ? 'Letzte Woche' : `${start.toLocaleDateString('de-CH', { day: 'numeric', month: 'short' })} – ${addDays(start, 6).toLocaleDateString('de-CH', { day: 'numeric', month: 'short' })}`}</T>
        </Pressable>
        <Button small kind="secondary" title="›" accessibilityLabel="Nächste Woche" onPress={() => setOffset(offset + 1)} />
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(i) => i.key}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, flexGrow: 1 }}
        stickySectionHeadersEnabled={false}
        ListEmptyComponent={<Empty title="Nichts in dieser Woche" note="Hier erscheinen neue Folgen deiner Serien und Filmstarts deiner Watchlist." />}
        renderSectionHeader={({ section }) => <T variant="h3" style={{ marginTop: 16, marginBottom: 6 }}>{label(section.day)}</T>}
        renderItem={({ item }) => (
          <Pressable onPress={() => router.push(`/title/${item.mediaId}`)} style={[styles.row, { gap: 12, padding: 6, marginBottom: 6, borderRadius: 10, backgroundColor: t.card, opacity: item.seen ? 0.5 : 1 }]}>
            <Poster path={item.poster} width={40} />
            <View style={{ flex: 1 }}>
              <T variant="h3" numberOfLines={1}>{item.title}</T>
              <T variant="small" numberOfLines={1}>{item.sub}</T>
            </View>
            {item.seen ? <T variant="small">✓</T> : null}
          </Pressable>
        )}
      />
    </Screen>
  );
}
