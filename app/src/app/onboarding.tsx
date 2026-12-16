import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { ProviderPicker, RegionPicker } from '../components/ProviderPicker';
import { Button, Poster, Screen, T, styles, useTheme } from '../components/ui';
import { giveFeedback, type FeedbackKind } from '../data/library';
import { cacheListItem } from '../data/media';
import { completeOnboarding, setProviders } from '../data/profile';
import { addTitle } from '../data/refresh';
import { ctx } from '../lib/ctx';
import { backgroundRefresh, maybeRequestRecs } from '../lib/lifecycle';
import { registerForPush } from '../lib/push';
import { tmdb } from '../lib/tmdb';

interface Trend {
  id: number;
  media_type: 'movie' | 'tv';
  title?: string;
  name?: string;
  poster_path: string | null;
}

type Choice = FeedbackKind | 'watchlist';

/** Drei kurze Schritte: Region, Abos, optional Geschmack. Alles ist später in den Einstellungen änderbar. */
export default function Onboarding() {
  const [step, setStep] = useState(0);
  const [region, setRegion] = useState('CH');
  const [providers, setProv] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  async function finish() {
    setBusy(true);
    const c = ctx();
    try {
      await setProviders(c, region, providers);
      await completeOnboarding(c, region);
      void registerForPush(c.userId);
      void backgroundRefresh(true).then(() => maybeRequestRecs(true));
      router.replace('/');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 40 }}>
        <T variant="small">Schritt {step + 1} von 3</T>
        {step === 0 ? (
          <>
            <T variant="h1">Wo schaust du?</T>
            <T variant="sub">Die Region bestimmt, welche Streaming-Angebote angezeigt werden.</T>
            <RegionPicker value={region} onChange={setRegion} />
            <Button title="Weiter" onPress={() => setStep(1)} />
          </>
        ) : step === 1 ? (
          <>
            <T variant="h1">Deine Abos</T>
            <T variant="sub">Wähle die Dienste, die du hast. Damit filtern wir auf "Läuft in meinen Abos". Kannst du auch überspringen.</T>
            <ProviderPicker region={region} selected={providers} onChange={setProv} />
            <View style={styles.row}>
              <View style={{ flex: 1 }}><Button kind="secondary" title="Zurück" onPress={() => setStep(0)} /></View>
              <View style={{ flex: 1 }}><Button title={providers.size ? 'Weiter' : 'Überspringen'} onPress={() => setStep(2)} /></View>
            </View>
          </>
        ) : (
          <>
            <T variant="h1">Was magst du?</T>
            <T variant="sub">Optional: Ein paar Daumen helfen den Empfehlungen sofort. Bestehende Daten kannst du danach aus TV Time, Trakt, Letterboxd oder IMDb importieren.</T>
            <Taste region={region} />
            <View style={styles.row}>
              <View style={{ flex: 1 }}><Button kind="secondary" title="Zurück" onPress={() => setStep(1)} /></View>
              <View style={{ flex: 1 }}><Button title="Los geht's" loading={busy} onPress={finish} /></View>
            </View>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function Taste({ region }: { region: string }) {
  const t = useTheme();
  const [items, setItems] = useState<Trend[] | null>(null);
  const [choice, setChoice] = useState<Record<string, Choice>>({});

  useEffect(() => {
    tmdb<{ results: Trend[] }>('/trending/all/week')
      .then((r) => setItems(r.results.filter((x) => x.media_type === 'movie' || x.media_type === 'tv').slice(0, 20)))
      .catch(() => setItems([]));
  }, []);

  if (!items) return <ActivityIndicator />;
  if (!items.length) return <T variant="sub">Gerade offline. Du kannst das später nachholen.</T>;

  async function pick(item: Trend, c: Choice) {
    const id = `${item.media_type}:${item.id}`;
    if (choice[id]) return; // einmalig, damit keine widersprüchlichen Signale entstehen
    setChoice((s) => ({ ...s, [id]: c }));
    const cx = ctx();
    await cacheListItem(cx, item.media_type, item);
    if (c === 'watchlist') await addTitle(cx, tmdb, id, region);
    else await giveFeedback(cx, id, c);
  }

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between' }}>
      {items.map((it) => {
        const id = `${it.media_type}:${it.id}`;
        const c = choice[id];
        return (
          <View key={id} style={{ width: '47%', gap: 6, opacity: c ? 0.6 : 1 }}>
            <Poster path={it.poster_path} width={150} style={{ width: '100%', height: undefined, aspectRatio: 2 / 3 }} />
            <T variant="sub" numberOfLines={1}>{it.title ?? it.name}</T>
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              {([['thumbs_up', '👍', 'Mag ich'], ['thumbs_down', '👎', 'Nicht meins'], ['watchlist', '+', 'Merken']] as const).map(([k, glyph, label]) => (
                <Pressable
                  key={k}
                  accessibilityLabel={`${label}: ${it.title ?? it.name}`}
                  onPress={() => pick(it, k)}
                  style={{ flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: 8, backgroundColor: c === k ? t.accent : t.card }}
                >
                  <T style={{ color: c === k ? t.accentText : t.text }}>{glyph}</T>
                </Pressable>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}
