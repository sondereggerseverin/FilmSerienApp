import { useQuery } from '@powersync/react-native';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, TextInput, useWindowDimensions, View } from 'react-native';
import { Button, Chip, Empty, Poster, Screen, T, styles, useTheme } from '../../components/ui';
import { genreName, topGenres } from '../../data/genres';
import type { LibStatus } from '../../data/progress';
import { availabilityLabel, groupName, type Offer } from '../../data/providers';
import { libraryQuery, pickRandom, type Availability, type LibraryFilter, type LibraryRow, type LibrarySort } from '../../data/queries';
import { STATUS_LABEL } from '../../lib/hooks';

const STATUS_TABS: { key: string; label: string; statuses?: LibStatus[] }[] = [
  { key: 'watchlist', label: 'Watchlist', statuses: ['watchlist'] },
  { key: 'watching', label: 'Am Schauen', statuses: ['watching', 'caught_up'] },
  { key: 'completed', label: 'Abgeschlossen', statuses: ['completed'] },
  { key: 'on_hold', label: 'Pausiert', statuses: ['on_hold'] },
  { key: 'dropped', label: 'Abgebrochen', statuses: ['dropped'] },
  { key: 'all', label: 'Alle' },
];

const SORTS: { key: LibrarySort; label: string }[] = [
  { key: 'added', label: 'Hinzugefügt' },
  { key: 'last_watched', label: 'Zuletzt gesehen' },
  { key: 'title', label: 'Titel' },
  { key: 'rating', label: 'Bewertung' },
  { key: 'release', label: 'Erscheinung' },
  { key: 'runtime', label: 'Laufzeit' },
];

export default function Library() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const cols = width > 700 ? 5 : 3;
  const tile = (width - 16 * 2 - 10 * (cols - 1)) / cols;

  const [tab, setTab] = useState('watchlist');
  const [kind, setKind] = useState<'movie' | 'tv' | undefined>();
  const [availability, setAvailability] = useState<Availability>('all');
  const [service, setService] = useState<string | undefined>();
  const [maxRuntime, setMaxRuntime] = useState<number | undefined>();
  const [genreId, setGenreId] = useState<number | undefined>();
  const [minVote, setMinVote] = useState<number | undefined>();
  const [favoritesOnly, setFav] = useState(false);
  const [sort, setSort] = useState<LibrarySort>('added');
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  const base = libraryQuery({ statuses: STATUS_TABS.find((s) => s.key === tab)?.statuses, kind });
  const { data: baseRows } = useQuery<LibraryRow>(base.sql, base.params);
  // eigene Dienste aus den gespeicherten Angeboten, Varianten zusammengefasst
  const myProviders = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const r of baseRows) {
      if (!r.providers) continue;
      for (const o of JSON.parse(r.providers) as Offer[]) {
        if (!o.mine || o.kind !== 'flatrate') continue;
        const ids = m.get(groupName(o.name)) ?? [];
        if (!ids.includes(o.providerId)) ids.push(o.providerId);
        m.set(groupName(o.name), ids);
      }
    }
    return new Map([...m.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  }, [baseRows]);

  const statuses = STATUS_TABS.find((s) => s.key === tab)?.statuses;
  const filter: LibraryFilter = { statuses, kind, availability, providerIds: availability === 'subs' && service ? myProviders.get(service) : undefined, maxRuntime, genreId, minVote, favoritesOnly, search, sort };
  const q = libraryQuery(filter);
  const { data: rows } = useQuery<LibraryRow>(q.sql, q.params);

  const genres = useMemo(() => topGenres(baseRows), [baseRows]);

  const activeFilters = [kind, availability !== 'all', maxRuntime, genreId, minVote, favoritesOnly].filter(Boolean).length;

  function random() {
    const r = pickRandom(rows);
    if (r) router.push(`/title/${r.media_id}`);
  }

  return (
    <Screen>
      <View style={{ paddingTop: 8, gap: 8 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
          {STATUS_TABS.map((s) => <Chip key={s.key} label={s.label} active={tab === s.key} onPress={() => setTab(s.key)} />)}
        </ScrollView>
        <View style={[styles.row, { paddingHorizontal: 16 }]}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="In Bibliothek suchen"
            placeholderTextColor={t.sub}
            style={{ flex: 1, borderWidth: 1, borderColor: t.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, color: t.text }}
          />
          <Button small kind="secondary" title={activeFilters ? `Filter (${activeFilters})` : 'Filter'} onPress={() => setShowFilters(!showFilters)} />
          <Button small kind="secondary" title="🎲" accessibilityLabel="Zufälligen Titel vorschlagen" disabled={!rows.length} onPress={random} />
        </View>
        {showFilters ? (
          <View style={{ gap: 8, paddingHorizontal: 16 }}>
            <FilterRow label="Art">
              <Chip label="Alle" active={!kind} onPress={() => setKind(undefined)} />
              <Chip label="Filme" active={kind === 'movie'} onPress={() => setKind('movie')} />
              <Chip label="Serien" active={kind === 'tv'} onPress={() => setKind('tv')} />
              <Chip label="★ Favoriten" active={favoritesOnly} onPress={() => setFav(!favoritesOnly)} />
            </FilterRow>
            <FilterRow label="Verfügbar">
              <Chip label="Egal" active={availability === 'all'} onPress={() => setAvailability('all')} />
              <Chip label="In meinen Abos" active={availability === 'subs' && service === undefined} onPress={() => { setAvailability('subs'); setService(undefined); }} />
              {[...myProviders.keys()].map((name) => (
                <Chip key={name} label={name} active={availability === 'subs' && service === name} onPress={() => { setAvailability('subs'); setService(name); }} />
              ))}
              <Chip label="Gratis" active={availability === 'free'} onPress={() => setAvailability('free')} />
              <Chip label="Leihen/Kaufen" active={availability === 'rent_buy'} onPress={() => setAvailability('rent_buy')} />
            </FilterRow>
            <FilterRow label="Dauer">
              {[undefined, 90, 120, 150].map((m) => <Chip key={m ?? 0} label={m ? `≤ ${m} min` : 'Egal'} active={maxRuntime === m} onPress={() => setMaxRuntime(m)} />)}
            </FilterRow>
            <FilterRow label="TMDB">
              {[undefined, 6, 7, 8].map((v) => <Chip key={v ?? 0} label={v ? `≥ ${v}` : 'Egal'} active={minVote === v} onPress={() => setMinVote(v)} />)}
            </FilterRow>
            {genres.length ? (
              <FilterRow label="Genre">
                <Chip label="Alle" active={genreId === undefined} onPress={() => setGenreId(undefined)} />
                {genres.map((g) => <Chip key={g} label={genreName(g)} active={genreId === g} onPress={() => setGenreId(g)} />)}
              </FilterRow>
            ) : null}
            <FilterRow label="Sortierung">
              {SORTS.map((s) => <Chip key={s.key} label={s.label} active={sort === s.key} onPress={() => setSort(s.key)} />)}
            </FilterRow>
          </View>
        ) : null}
      </View>
      <FlatList
        key={cols}
        data={rows}
        numColumns={cols}
        keyExtractor={(r) => r.media_id}
        columnWrapperStyle={{ gap: 10 }}
        contentContainerStyle={{ padding: 16, gap: 14, flexGrow: 1 }}
        ListEmptyComponent={
          baseRows.length ? (
            <Empty title="Nichts passt zu den Filtern" action={<Button kind="secondary" title="Filter zurücksetzen" onPress={() => { setKind(undefined); setAvailability('all'); setMaxRuntime(undefined); setGenreId(undefined); setMinVote(undefined); setFav(false); setSearch(''); }} />} />
          ) : (
            <Empty title="Noch leer" note="Füge Titel über die Suche hinzu oder importiere deine Daten." action={<Button title="Suchen" onPress={() => router.push('/search')} />} />
          )
        }
        renderItem={({ item }) => <Tile row={item} width={tile} showStatus={tab === 'all' || tab === 'watching'} />}
      />
    </Screen>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <T variant="small">{label}</T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>{children}</ScrollView>
    </View>
  );
}

function Tile({ row, width, showStatus }: { row: LibraryRow; width: number; showStatus: boolean }) {
  const offers = row.providers ? (JSON.parse(row.providers) as Offer[]) : [];
  const label = availabilityLabel({ offers });
  return (
    <Pressable onPress={() => router.push(`/title/${row.media_id}`)} style={{ width, gap: 4 }} accessibilityLabel={row.title ?? row.media_id}>
      <Poster path={row.poster_path} width={width} />
      <T variant="small" numberOfLines={1} style={{ fontWeight: '600' }}>{row.is_favorite ? '★ ' : ''}{row.title ?? '…'}</T>
      <T variant="small" numberOfLines={1}>
        {showStatus ? STATUS_LABEL[row.status] : label ?? (row.release_date ?? '').slice(0, 4)}
      </T>
    </Pressable>
  );
}
