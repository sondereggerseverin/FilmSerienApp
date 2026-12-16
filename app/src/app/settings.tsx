import { router } from 'expo-router';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, Switch, View } from 'react-native';
import { ProviderPicker, RegionPicker } from '../components/ProviderPicker';
import { Button, Chip, Screen, T, styles, useTheme } from '../components/ui';
import { buildExport, exportZip } from '../data/exporter';
import { saveProfile, setProviders } from '../data/profile';
import { ctx } from '../lib/ctx';
import { useMyProviders, useProfile } from '../lib/hooks';
import { backgroundRefresh, endSession } from '../lib/lifecycle';
import { db } from '../lib/powersync/db';
import { registerForPush } from '../lib/push';
import { supabase } from '../lib/supabase';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: 10, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: t.border }}>
      <T variant="h3">{title}</T>
      {children}
    </View>
  );
}

function Toggle({ label, note, value, onChange }: { label: string; note?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={[styles.row, { justifyContent: 'space-between' }]}>
      <View style={{ flex: 1 }}>
        <T>{label}</T>
        {note ? <T variant="small">{note}</T> : null}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

export default function Settings() {
  const profile = useProfile();
  const region = profile?.region ?? 'CH';
  const mine = useMyProviders(region);
  const [providers, setProv] = useState<Set<number>>(mine);
  const [exporting, setExporting] = useState(false);
  const mineKey = [...mine].sort().join(',');

  useEffect(() => setProv(new Set(mine)), [mineKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!profile) return <Screen />;

  async function changeRegion(code: string) {
    await saveProfile(ctx(), { region: code });
    void backgroundRefresh(true); // Verfügbarkeit für die neue Region laden
  }

  async function changeProviders(ids: Set<number>) {
    setProv(ids);
    await setProviders(ctx(), region, ids);
  }

  async function doExport() {
    setExporting(true);
    try {
      const data = await db.readTransaction((tx) => buildExport(tx as any, new Date()));
      const file = new File(Paths.cache, `filmserien-export-${new Date().toISOString().slice(0, 10)}.zip`);
      if (file.exists) file.delete();
      file.create();
      file.write(exportZip(data));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/zip', dialogTitle: 'Export speichern' });
      else Alert.alert('Export erstellt', file.uri);
    } catch (e) {
      Alert.alert('Export fehlgeschlagen', (e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  function logout() {
    Alert.alert('Abmelden?', 'Deine Daten bleiben im Konto gespeichert. Auf diesem Gerät werden sie entfernt.', [
      { text: 'Abbrechen', style: 'cancel' },
      {
        text: 'Abmelden',
        style: 'destructive',
        onPress: async () => {
          await endSession();
          await supabase.auth.signOut();
        },
      },
    ]);
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48 }}>
        <Section title="Region">
          <RegionPicker value={region} onChange={changeRegion} />
        </Section>
        <Section title="Meine Abos">
          <T variant="small">Steuert den Filter "In meinen Abos" in Bibliothek, Watchlist und Empfehlungen.</T>
          <ProviderPicker region={region} selected={providers} onChange={changeProviders} />
        </Section>
        <Section title="Anzeige">
          <T variant="sub">Bewertungsskala</T>
          <View style={styles.row}>
            <Chip label="5 Sterne (Halbe)" active={profile.rating_scale === 'stars5'} onPress={() => saveProfile(ctx(), { rating_scale: 'stars5' })} />
            <Chip label="1–10" active={profile.rating_scale === 'ten'} onPress={() => saveProfile(ctx(), { rating_scale: 'ten' })} />
          </View>
          <Toggle
            label="Spoilerschutz"
            note="Bilder und Beschreibungen ungesehener Folgen verbergen"
            value={!!profile.spoiler_protect}
            onChange={(v) => saveProfile(ctx(), { spoiler_protect: v })}
          />
        </Section>
        <Section title="Benachrichtigungen">
          <Toggle
            label="Neue Folgen"
            note="Ruhezeit 22–8 Uhr"
            value={!!profile.notify_episodes}
            onChange={async (v) => {
              await saveProfile(ctx(), { notify_episodes: v });
              if (v) void registerForPush(ctx().userId);
            }}
          />
        </Section>
        <Section title="Daten">
          <T variant="small">Der Export ist vollständig und kostenlos: JSON plus CSV, mit TMDB-, IMDb- und TVDB-IDs. Er lässt sich hier wieder importieren.</T>
          <Button title="Alles exportieren" kind="secondary" loading={exporting} onPress={doExport} />
          <Button title="Importieren (TV Time, Trakt, Letterboxd, IMDb)" kind="secondary" onPress={() => router.push('/import')} />
        </Section>
        <Section title="Konto">
          <Button title="Über die App und Datenquellen" kind="secondary" onPress={() => router.push('/about')} />
          <Button title="Abmelden" kind="danger" onPress={logout} />
        </Section>
      </ScrollView>
    </Screen>
  );
}
