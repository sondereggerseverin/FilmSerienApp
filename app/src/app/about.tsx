import * as WebBrowser from 'expo-web-browser';
import { ScrollView, View } from 'react-native';
import { Button, Screen, T } from '../components/ui';

/** Pflicht-Attribution für TMDB und JustWatch (Streaming-Angebote). */
export default function About() {
  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <T variant="h2">Film & Serien</T>
        <T variant="sub">Deine Daten gehören dir: lokal gespeichert, synchronisiert, jederzeit vollständig exportierbar.</T>
        <View style={{ gap: 6 }}>
          <T variant="h3">Datenquellen</T>
          <T>Diese App verwendet die TMDB-API, ist aber nicht von TMDB unterstützt oder zertifiziert.</T>
          <Button kind="secondary" title="themoviedb.org" onPress={() => WebBrowser.openBrowserAsync('https://www.themoviedb.org')} />
        </View>
        <View style={{ gap: 6 }}>
          <T>Streaming-Angebote: Daten von JustWatch, bereitgestellt über TMDB. Angebote können sich ändern; Ablaufdaten sind nicht bekannt.</T>
          <Button kind="secondary" title="justwatch.com" onPress={() => WebBrowser.openBrowserAsync('https://www.justwatch.com')} />
        </View>
      </ScrollView>
    </Screen>
  );
}
