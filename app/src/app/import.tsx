import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { Button, Poster, ProgressBar, Screen, T, styles, useTheme } from '../components/ui';
import { applyImport, groupItems, matchAll, parseFiles, readFiles, type ApplyResult, type MatchGroup, type ParseResult } from '../data/importers';
import { ctx } from '../lib/ctx';
import { backgroundRefresh, maybeRequestRecs } from '../lib/lifecycle';
import { tmdb } from '../lib/tmdb';

const SOURCE_LABEL: Record<string, string> = { tvtime: 'TV Time', trakt: 'Trakt', letterboxd: 'Letterboxd', imdb: 'IMDb', filmserien: 'Export dieser App' };

type Phase =
  | { k: 'start'; error?: string }
  | { k: 'parsed'; parsed: ParseResult; groups: MatchGroup[] }
  | { k: 'matching'; done: number; total: number }
  | { k: 'review'; groups: MatchGroup[] }
  | { k: 'applying'; done: number; total: number }
  | { k: 'done'; result: ApplyResult };

/** Import in vier Schritten: Datei wählen, lesen, bei TMDB zuordnen (mit Vorschau und Konflikten), übernehmen. */
export default function Import() {
  const [phase, setPhase] = useState<Phase>({ k: 'start' });

  async function pick() {
    const res = await DocumentPicker.getDocumentAsync({ type: ['application/zip', 'text/csv', 'application/json', 'text/plain', '*/*'], copyToCacheDirectory: true });
    if (res.canceled || !res.assets?.[0]) return;
    try {
      const asset = res.assets[0];
      // Web liefert ein File-Objekt, native Plattformen eine Datei-URI
      const bytes = asset.file ? new Uint8Array(await asset.file.arrayBuffer()) : await new File(asset.uri).bytes();
      const parsed = parseFiles(readFiles(asset.name, bytes));
      if (!parsed.items.length) return setPhase({ k: 'start', error: parsed.warnings.join('\n') || 'Keine Einträge gefunden.' });
      setPhase({ k: 'parsed', parsed, groups: groupItems(parsed.items) });
    } catch (e) {
      setPhase({ k: 'start', error: `Datei konnte nicht gelesen werden: ${(e as Error).message}` });
    }
  }

  async function match(groups: MatchGroup[]) {
    setPhase({ k: 'matching', done: 0, total: groups.length });
    const matched = await matchAll(tmdb, groups, (done) => setPhase({ k: 'matching', done, total: groups.length }));
    // unsichere zuerst, damit sie geprüft werden
    matched.sort((a, b) => a.confidence - b.confidence);
    setPhase({ k: 'review', groups: matched });
  }

  async function apply(groups: MatchGroup[]) {
    const chosen = groups.filter((g) => g.chosen);
    setPhase({ k: 'applying', done: 0, total: chosen.length });
    const total: ApplyResult = { titles: 0, events: 0, skippedEpisodes: 0, duplicates: 0 };
    // in kleinen Paketen, damit die Oberfläche Fortschritt zeigt
    for (let i = 0; i < chosen.length; i += 10) {
      const r = await applyImport(ctx(), tmdb, chosen.slice(i, i + 10));
      for (const k of Object.keys(total) as (keyof ApplyResult)[]) total[k] += r[k];
      setPhase({ k: 'applying', done: Math.min(i + 10, chosen.length), total: chosen.length });
    }
    setPhase({ k: 'done', result: total });
    void backgroundRefresh().then(() => maybeRequestRecs(true));
  }

  return (
    <Screen>
      {phase.k === 'start' ? (
        <View style={{ padding: 20, gap: 14 }}>
          <T variant="h2">Daten importieren</T>
          <T variant="sub">Unterstützt: TV Time (ZIP der Datenauskunft), Trakt (JSON-Export als ZIP), Letterboxd (ZIP), IMDb (Ratings- oder Watchlist-CSV) und der Export dieser App.</T>
          <T variant="small">Einträge ohne Sehdatum werden als "ohne Datum" übernommen, nie mit einem erfundenen Datum. Mehrfacher Import erzeugt keine Duplikate.</T>
          {phase.error ? <T style={{ color: '#dc2626' }}>{phase.error}</T> : null}
          <Button title="Datei auswählen" onPress={pick} />
        </View>
      ) : phase.k === 'parsed' ? (
        <View style={{ padding: 20, gap: 14 }}>
          <T variant="h2">{SOURCE_LABEL[phase.parsed.source]}</T>
          <T>{phase.parsed.items.length} Einträge zu {phase.groups.length} Titeln gefunden.</T>
          {phase.parsed.warnings.map((w) => <T key={w} variant="small">{w}</T>)}
          <Button title="Bei TMDB zuordnen" onPress={() => match(phase.groups)} />
          <Button kind="secondary" title="Andere Datei" onPress={() => setPhase({ k: 'start' })} />
        </View>
      ) : phase.k === 'matching' || phase.k === 'applying' ? (
        <View style={{ padding: 20, gap: 14 }}>
          <T variant="h3">{phase.k === 'matching' ? 'Titel werden zugeordnet…' : 'Wird übernommen…'}</T>
          <ProgressBar ratio={phase.total ? phase.done / phase.total : 0} />
          <T variant="sub">{phase.done} von {phase.total}</T>
        </View>
      ) : phase.k === 'review' ? (
        <Review groups={phase.groups} onChange={(groups) => setPhase({ k: 'review', groups })} onApply={() => apply(phase.groups)} />
      ) : (
        <View style={{ padding: 20, gap: 10 }}>
          <T variant="h2">Fertig</T>
          <T>{phase.result.titles} neue Titel, {phase.result.events} Sichtungen übernommen.</T>
          {phase.result.duplicates ? <T variant="sub">{phase.result.duplicates} bereits vorhandene Sichtungen übersprungen.</T> : null}
          {phase.result.skippedEpisodes ? <T variant="sub">{phase.result.skippedEpisodes} Folgen gibt es bei TMDB nicht (andere Staffel-Zählung) und wurden ausgelassen.</T> : null}
          <Button title="Zur Übersicht" onPress={() => router.replace('/')} />
        </View>
      )}
    </Screen>
  );
}

function Review({ groups, onChange, onApply }: { groups: MatchGroup[]; onChange: (g: MatchGroup[]) => void; onApply: () => void }) {
  const t = useTheme();
  const unsure = groups.filter((g) => g.confidence < 0.8).length;
  const chosen = groups.filter((g) => g.chosen).length;
  const set = (key: string, chosenId: string | null) =>
    onChange(groups.map((g) => (g.key === key ? { ...g, chosen: chosenId, confidence: chosenId ? 1 : g.confidence } : g)));

  return (
    <FlatList
      data={groups}
      keyExtractor={(g) => g.key}
      contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }}
      ListHeaderComponent={
        <View style={{ gap: 8, marginBottom: 6 }}>
          <T variant="h2">Vorschau</T>
          <T variant="sub">{chosen} von {groups.length} Titeln zugeordnet{unsure ? `, ${unsure} bitte prüfen (oben)` : ''}.</T>
          <Button title={`${chosen} Titel übernehmen`} disabled={!chosen} onPress={onApply} />
        </View>
      }
      renderItem={({ item: g }) => {
        const warn = g.confidence < 0.8;
        return (
          <View style={{ padding: 10, borderRadius: 12, gap: 8, backgroundColor: t.card, borderWidth: warn ? 1 : 0, borderColor: '#f59e0b' }}>
            <T variant="h3">{g.title}{g.year ? ` (${g.year})` : ''}</T>
            <T variant="small">{g.items.length} Einträge{warn ? (g.candidates.length ? ' · unsicher, bitte wählen' : ' · nicht gefunden') : ''}</T>
            {warn || g.candidates.length > 1 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {g.candidates.map((c) => (
                  <Pressable
                    key={c.mediaId}
                    accessibilityLabel={`${c.title} ${c.year ?? ''} wählen`}
                    onPress={() => set(g.key, c.mediaId)}
                    style={[styles.row, { padding: 6, borderRadius: 8, borderWidth: 2, borderColor: g.chosen === c.mediaId ? t.accent : t.border, maxWidth: '100%' }]}
                  >
                    <Poster path={c.posterPath} width={28} />
                    <T variant="small" numberOfLines={2} style={{ flexShrink: 1 }}>{c.title}{c.year ? ` (${c.year})` : ''} · {c.mediaId.startsWith('tv') ? 'Serie' : 'Film'}</T>
                  </Pressable>
                ))}
                <Pressable onPress={() => set(g.key, null)} style={{ padding: 6, borderRadius: 8, borderWidth: 2, borderColor: g.chosen === null ? t.accent : t.border }}>
                  <T variant="small">Überspringen</T>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      }}
    />
  );
}
