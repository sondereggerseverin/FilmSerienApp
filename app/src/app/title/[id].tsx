import { useQuery } from '@powersync/react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Image, Modal, Pressable, ScrollView, TextInput, View } from 'react-native';
import { Button, Chip, Poster, RatingInput, Screen, T, styles, useTheme } from '../../components/ui';
import {
  logMovie,
  markEpisodeWatched,
  markWatchedUpTo,
  removeFromLibrary,
  setManualStatus,
  setNotes,
  setRating,
  startRewatch,
  toggleFavorite,
  unmarkEpisode,
} from '../../data/library';
import { cacheTitle, isStale, parseMediaId, refreshAvailability, TTL_MS } from '../../data/media';
import { currentRun, episodeCode, isAired, type EpisodeRef } from '../../data/progress';
import { addTitle } from '../../data/refresh';
import { genreName } from '../../data/genres';
import type { Offer } from '../../data/providers';
import { groupName } from '../../data/providers';
import { ctx } from '../../lib/ctx';
import { STATUS_LABEL, useEntry, useProfile, useRegion } from '../../lib/hooks';
import { img, tmdb } from '../../lib/tmdb';

interface Media {
  id: string;
  kind: 'movie' | 'tv';
  title: string;
  original_title: string | null;
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  release_date: string | null;
  runtime_min: number | null;
  tv_status: string | null;
  vote_avg: number | null;
  vote_count: number | null;
  genre_ids: string | null;
  trailer_key: string | null;
  fetched_at: string | null;
}

interface Ep {
  episode_id: number;
  season_no: number;
  episode_no: number;
  name: string | null;
  overview: string | null;
  still_path: string | null;
  air_date: string | null;
  runtime_min: number | null;
}

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('de-CH', { day: 'numeric', month: 'short', year: 'numeric' }) : 'ohne Datum');

export default function TitleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const mediaId = String(id);
  const { kind, tmdbId } = parseMediaId(mediaId);
  const t = useTheme();
  const region = useRegion();
  const profile = useProfile();
  const entry = useEntry(mediaId);
  const { data: mediaRows } = useQuery<Media>('SELECT * FROM media_local WHERE id = ?', [mediaId]);
  const media = mediaRows[0];
  const { data: avail } = useQuery<{ providers: string; tmdb_link: string | null; region: string }>('SELECT providers, tmdb_link, region FROM my_availability WHERE media_id = ?', [mediaId]);
  const [cast, setCast] = useState<{ id: number; name: string; character: string; profile_path: string | null }[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);

  // Metadaten frisch halten (lokal zuerst, Netz im Hintergrund)
  useEffect(() => {
    const ttl = kind === 'tv' ? TTL_MS.dynamic : TTL_MS.static;
    if (!media || isStale(media.fetched_at, ttl, new Date())) {
      cacheTitle(ctx(), tmdb, mediaId).catch(() => setLoadError(media ? null : 'Offline: Details sind noch nicht geladen.'));
    }
    if (!avail[0] || avail[0].region !== region) refreshAvailability(ctx(), tmdb, mediaId, region).catch(() => {});
    tmdb<any>(`/${kind}/${tmdbId}`, { append_to_response: kind === 'tv' ? 'aggregate_credits' : 'credits' })
      .then((d) => {
        const c = kind === 'tv' ? d.aggregate_credits : d.credits;
        setCast((c?.cast ?? []).slice(0, 15).map((p: any) => ({ id: p.id, name: p.name, character: p.character ?? p.roles?.[0]?.character ?? '', profile_path: p.profile_path })));
        setGenres((d.genres ?? []).map((g: any) => g.name || genreName(g.id)).filter(Boolean));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId, region]);

  const offers: Offer[] = useMemo(() => (avail[0] ? JSON.parse(avail[0].providers) : []), [avail]);
  const inLib = !!entry;
  const scale = profile?.rating_scale ?? 'stars5';

  if (!media) {
    return (
      <Screen style={{ alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <T variant="sub">{loadError ?? 'Lädt …'}</T>
      </Screen>
    );
  }

  const year = media.release_date?.slice(0, 4);
  return (
    <Screen>
      <Stack.Screen options={{ title: media.title }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {media.backdrop_path ? <Image source={{ uri: img(media.backdrop_path, 'w780') }} style={{ width: '100%', aspectRatio: 16 / 9 }} /> : null}
        <View style={{ padding: 16, gap: 12 }}>
          <View style={[styles.row, { alignItems: 'flex-start', gap: 14 }]}>
            <Poster path={media.poster_path} width={100} />
            <View style={{ flex: 1, gap: 4 }}>
              <T variant="h2">{media.title}</T>
              {media.original_title && media.original_title !== media.title ? <T variant="sub">{media.original_title}</T> : null}
              <T variant="sub">
                {[kind === 'movie' ? 'Film' : 'Serie', year, media.runtime_min ? `${media.runtime_min} Min.` : null, media.tv_status === 'Ended' ? 'beendet' : null]
                  .filter(Boolean)
                  .join(' · ')}
              </T>
              {genres.length ? <T variant="sub">{genres.join(', ')}</T> : null}
              {media.vote_avg ? <T variant="sub">TMDB {media.vote_avg.toFixed(1)} ({media.vote_count?.toLocaleString('de-CH')} Stimmen)</T> : null}
              {entry ? <T variant="small">Status: {STATUS_LABEL[entry.status]}{entry.status_manual ? ' (manuell)' : ''}</T> : null}
            </View>
          </View>

          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            {!inLib ? <Button title="+ Watchlist" onPress={() => addTitle(ctx(), tmdb, mediaId, region)} /> : null}
            {kind === 'movie' ? <Button title="Gesehen …" kind={inLib ? 'primary' : 'secondary'} onPress={() => setLogOpen(true)} /> : null}
            {inLib ? <Button title={entry!.is_favorite ? '♥ Favorit' : '♡ Favorit'} kind="secondary" onPress={() => toggleFavorite(ctx(), mediaId)} /> : null}
            {media.trailer_key ? (
              <Button title="▶ Trailer" kind="secondary" onPress={() => WebBrowser.openBrowserAsync(`https://www.youtube.com/watch?v=${media.trailer_key}`)} />
            ) : null}
          </View>

          <ProviderBar offers={offers} link={avail[0]?.tmdb_link ?? null} />

          {media.overview ? <T>{media.overview}</T> : null}

          {inLib ? (
            <View style={{ gap: 8 }}>
              <T variant="h3">Deine Bewertung</T>
              <RatingInput value={entry!.rating} scale={scale} onChange={(v) => setRating(ctx(), mediaId, v)} />
            </View>
          ) : null}

          {inLib ? <StatusControls mediaId={mediaId} kind={kind} status={entry!.status} manual={!!entry!.status_manual} /> : null}

          {kind === 'tv' ? <Seasons mediaId={mediaId} spoiler={(profile?.spoiler_protect ?? 1) === 1} /> : <MovieHistory mediaId={mediaId} />}

          {inLib ? <Notes mediaId={mediaId} initial={entry!.notes ?? ''} /> : null}

          {cast.length ? (
            <View style={{ gap: 8 }}>
              <T variant="h3">Besetzung</T>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                {cast.map((p) => (
                  <Pressable key={p.id} onPress={() => router.push(`/person/${p.id}`)} style={{ width: 84 }}>
                    <Poster path={p.profile_path} width={84} />
                    <T variant="small" numberOfLines={1} style={{ color: t.text, marginTop: 4 }}>{p.name}</T>
                    <T variant="small" numberOfLines={1}>{p.character}</T>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {inLib ? (
            <Button
              title="Aus Bibliothek entfernen"
              kind="danger"
              onPress={() =>
                Alert.alert('Entfernen?', 'Der Titel und sein Verlauf werden aus deiner Bibliothek gelöscht.', [
                  { text: 'Abbrechen', style: 'cancel' },
                  { text: 'Entfernen', style: 'destructive', onPress: () => removeFromLibrary(ctx(), mediaId) },
                ])
              }
            />
          ) : null}
        </View>
      </ScrollView>
      <LogSheet visible={logOpen} onClose={() => setLogOpen(false)} mediaId={mediaId} />
    </Screen>
  );
}

function ProviderBar({ offers, link }: { offers: Offer[]; link: string | null }) {
  const t = useTheme();
  const KIND: Record<string, string> = { flatrate: 'Abo', free: 'Gratis', ads: 'Mit Werbung', rent: 'Leihen', buy: 'Kaufen' };
  if (!offers.length) return <T variant="small">Keine Streaming-Angebote in deiner Region bekannt.</T>;
  // Je Anbieter-Gruppe und Angebotsart nur einmal zeigen
  const seen = new Set<string>();
  const unique = offers.filter((o) => {
    const k = `${groupName(o.name)}|${o.kind}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <View style={{ gap: 6 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {unique.map((o) => (
          <Pressable
            key={`${o.providerId}-${o.kind}`}
            disabled={!link}
            onPress={() => link && WebBrowser.openBrowserAsync(link)}
            style={[styles.row, { padding: 6, paddingRight: 10, borderRadius: 10, borderWidth: o.mine ? 2 : 1, borderColor: o.mine ? t.accent : t.border, gap: 6 }]}
          >
            {o.logoPath ? <Image source={{ uri: img(o.logoPath, 'w92') }} style={{ width: 28, height: 28, borderRadius: 6 }} /> : null}
            <View>
              <T variant="small" style={{ color: t.text }}>{groupName(o.name)}</T>
              <T variant="small">{KIND[o.kind]}{o.mine ? ' · dein Abo' : ''}</T>
            </View>
          </Pressable>
        ))}
      </ScrollView>
      <T variant="small">Verfügbarkeit: JustWatch über TMDB. Tippen öffnet die Anbieterübersicht.</T>
    </View>
  );
}

function StatusControls({ mediaId, kind, status, manual }: { mediaId: string; kind: string; status: string; manual: boolean }) {
  return (
    <View style={{ gap: 8 }}>
      <T variant="h3">Status</T>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        <Chip label="Automatisch" active={!manual} onPress={() => setManualStatus(ctx(), mediaId, null)} />
        <Chip label="Pausiert" active={manual && status === 'on_hold'} onPress={() => setManualStatus(ctx(), mediaId, 'on_hold')} />
        <Chip label="Abgebrochen" active={manual && status === 'dropped'} onPress={() => setManualStatus(ctx(), mediaId, 'dropped')} />
        {kind === 'tv' && (status === 'completed' || status === 'caught_up') ? <Chip label="Rewatch starten" onPress={() => startRewatch(ctx(), mediaId)} /> : null}
      </View>
    </View>
  );
}

function Seasons({ mediaId, spoiler }: { mediaId: string; spoiler: boolean }) {
  const t = useTheme();
  const { data: eps } = useQuery<Ep>('SELECT * FROM episode_local WHERE media_id = ? ORDER BY season_no, episode_no', [mediaId]);
  const { data: events } = useQuery<{ episode_id: number | null; rewatch_no: number }>(
    'SELECT episode_id, rewatch_no FROM watch_event WHERE media_id = ? AND deleted_at IS NULL',
    [mediaId],
  );
  const run = currentRun(events.map((e) => ({ episodeId: e.episode_id, rewatchNo: e.rewatch_no })));
  const seen = new Set(events.filter((e) => e.rewatch_no === run && e.episode_id !== null).map((e) => e.episode_id!));
  const seasons = [...new Set(eps.map((e) => e.season_no))].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
  // Standardmäßig die Staffel mit der nächsten ungesehenen Folge aufklappen
  const nextSeason = eps.find((e) => e.season_no > 0 && !seen.has(e.episode_id) && isAired(toRef(e), new Date().toISOString().slice(0, 10)))?.season_no ?? null;
  const [openState, setOpen] = useState<number | null | undefined>(undefined);
  const open = openState === undefined ? nextSeason : openState;
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const today = new Date().toISOString().slice(0, 10);

  if (!eps.length) return <T variant="sub">Episoden werden geladen …</T>;
  return (
    <View style={{ gap: 8 }}>
      <T variant="h3">Staffeln</T>
      {seasons.map((s) => {
        const list = eps.filter((e) => e.season_no === s);
        const aired = list.filter((e) => isAired(toRef(e), today));
        const done = aired.filter((e) => seen.has(e.episode_id)).length;
        const last = aired[aired.length - 1];
        return (
          <View key={s} style={{ borderRadius: 12, backgroundColor: t.card }}>
            <Pressable onPress={() => setOpen(open === s ? null : s)} style={[styles.row, { padding: 12, justifyContent: 'space-between' }]}>
              <T variant="h3">{s === 0 ? 'Specials' : `Staffel ${s}`}</T>
              <T variant="sub">{done}/{aired.length} gesehen {open === s ? '▲' : '▼'}</T>
            </Pressable>
            {open === s ? (
              <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 10 }}>
                {last && done < aired.length ? (
                  <Button small kind="secondary" title="Ganze Staffel gesehen" onPress={() => markWatchedUpTo(ctx(), mediaId, toRef(last))} />
                ) : null}
                {list.map((e) => {
                  const ref = toRef(e);
                  const isSeen = seen.has(e.episode_id);
                  const airedNow = isAired(ref, today);
                  const hide = spoiler && !isSeen && !revealed.has(e.episode_id);
                  return (
                    <View key={e.episode_id} style={[styles.row, { alignItems: 'flex-start', gap: 10 }]}>
                      <Pressable
                        onPress={() => setRevealed(new Set(revealed).add(e.episode_id))}
                        accessibilityLabel={hide ? 'Spoiler anzeigen' : undefined}
                        style={{ width: 96, height: 54, borderRadius: 6, overflow: 'hidden', backgroundColor: t.border }}
                      >
                        {e.still_path ? <Image source={{ uri: img(e.still_path, 'w185') }} style={{ width: 96, height: 54 }} blurRadius={hide ? 18 : 0} /> : null}
                      </Pressable>
                      <View style={{ flex: 1 }}>
                        <T variant="body" numberOfLines={1} style={{ fontWeight: '600' }}>
                          {episodeCode(ref)} · {e.name ?? 'Folge'}
                        </T>
                        <T variant="small">{e.air_date ? fmtDate(e.air_date) : 'Termin offen'}{e.runtime_min ? ` · ${e.runtime_min} Min.` : ''}</T>
                        {e.overview ? (
                          hide ? (
                            <Pressable onPress={() => setRevealed(new Set(revealed).add(e.episode_id))}>
                              <T variant="small" style={{ fontStyle: 'italic' }}>Beschreibung verborgen (Spoiler). Tippen zum Anzeigen.</T>
                            </Pressable>
                          ) : (
                            <T variant="small" numberOfLines={3}>{e.overview}</T>
                          )
                        ) : null}
                      </View>
                      {airedNow ? (
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: isSeen }}
                          accessibilityLabel={`${episodeCode(ref)} gesehen`}
                          onPress={() => (isSeen ? unmarkEpisode(ctx(), mediaId, e.episode_id) : markEpisodeWatched(ctx(), mediaId, ref))}
                          onLongPress={() =>
                            Alert.alert('Bis hierhin gesehen?', `Alle Folgen bis ${episodeCode(ref)} als gesehen markieren.`, [
                              { text: 'Abbrechen', style: 'cancel' },
                              { text: 'Markieren', onPress: () => markWatchedUpTo(ctx(), mediaId, ref) },
                            ])
                          }
                          hitSlop={8}
                          style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: t.accent, backgroundColor: isSeen ? t.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}
                        >
                          {isSeen ? <T style={{ color: t.accentText, fontWeight: '700' }}>✓</T> : null}
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
                <T variant="small">Lange auf einen Haken drücken: „Bis hierhin gesehen“.</T>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const toRef = (e: Ep): EpisodeRef => ({ id: e.episode_id, seasonNo: e.season_no, episodeNo: e.episode_no, airDate: e.air_date });

function MovieHistory({ mediaId }: { mediaId: string }) {
  const { data } = useQuery<{ id: string; watched_at: string | null; source: string }>(
    "SELECT id, watched_at, source FROM watch_event WHERE media_id = ? AND deleted_at IS NULL AND episode_id IS NULL ORDER BY watched_at IS NULL, watched_at DESC",
    [mediaId],
  );
  if (!data.length) return null;
  return (
    <View style={{ gap: 4 }}>
      <T variant="h3">Gesehen ({data.length}×)</T>
      {data.map((e) => (
        <T key={e.id} variant="sub">· {fmtDate(e.watched_at)}{e.source !== 'app' ? ` (Import ${e.source})` : ''}</T>
      ))}
    </View>
  );
}

function Notes({ mediaId, initial }: { mediaId: string; initial: string }) {
  const t = useTheme();
  const [text, setText] = useState(initial);
  useEffect(() => setText(initial), [initial]);
  return (
    <View style={{ gap: 6 }}>
      <T variant="h3">Notizen</T>
      <TextInput
        multiline
        value={text}
        onChangeText={setText}
        onBlur={() => text !== initial && setNotes(ctx(), mediaId, text)}
        placeholder="Eigene Gedanken, mit wem gesehen …"
        placeholderTextColor={t.sub}
        style={{ minHeight: 70, borderWidth: 1, borderColor: t.border, borderRadius: 10, padding: 10, color: t.text, textAlignVertical: 'top' }}
      />
    </View>
  );
}

/** Film loggen: heute, an einem bestimmten Tag oder "irgendwann früher" (ohne Datum). */
function LogSheet({ visible, onClose, mediaId }: { visible: boolean; onClose: () => void; mediaId: string }) {
  const t = useTheme();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && date <= new Date().toISOString().slice(0, 10);
  const log = async (watchedAt: string | null, precision: 'exact' | 'day' | 'unknown') => {
    await logMovie(ctx(), mediaId, watchedAt, precision);
    onClose();
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: '#0008' }} onPress={onClose} />
      <View style={{ backgroundColor: t.bg, padding: 20, gap: 12, borderTopLeftRadius: 16, borderTopRightRadius: 16 }}>
        <T variant="h2">Wann gesehen?</T>
        <Button title="Gerade eben" onPress={() => log(new Date().toISOString(), 'exact')} />
        <View style={[styles.row]}>
          <TextInput
            value={date}
            onChangeText={setDate}
            placeholder="JJJJ-MM-TT"
            placeholderTextColor={t.sub}
            style={{ flex: 1, borderWidth: 1, borderColor: valid ? t.border : t.danger, borderRadius: 10, padding: 10, color: t.text }}
          />
          <Button title="An diesem Tag" kind="secondary" disabled={!valid} onPress={() => log(`${date}T12:00:00.000Z`, 'day')} />
        </View>
        <Button title="Irgendwann früher (ohne Datum)" kind="secondary" onPress={() => log(null, 'unknown')} />
        <T variant="small">„Ohne Datum“ zählt als gesehen, erscheint aber nicht in Chronik und Jahresstatistik.</T>
      </View>
    </Modal>
  );
}
