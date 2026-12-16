import { PowerSyncContext } from '@powersync/react-native';
import type { Session } from '@supabase/supabase-js';
import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SignIn } from '../components/SignIn';
import { useTheme } from '../components/ui';
import { startSession } from '../lib/lifecycle';
import { db } from '../lib/powersync/db';
import { supabase } from '../lib/supabase';

export default function RootLayout() {
  const t = useTheme();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setReady(false);
      return;
    }
    let alive = true;
    startSession(session.user.id).then(({ onboarded }) => {
      if (!alive) return;
      setReady(true);
      if (!onboarded) setTimeout(() => router.replace('/onboarding'), 0);
    });
    return () => {
      alive = false;
    };
  }, [session?.user.id]);

  if (session === undefined || (session && !ready)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg }}>
        <ActivityIndicator />
      </View>
    );
  }
  if (!session) return <SignIn />;

  return (
    <PowerSyncContext.Provider value={db}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.text,
          contentStyle: { backgroundColor: t.bg },
          headerBackButtonDisplayMode: 'minimal',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="search" options={{ title: 'Suche', presentation: 'modal' }} />
        <Stack.Screen name="title/[id]" options={{ title: '' }} />
        <Stack.Screen name="person/[id]" options={{ title: '' }} />
        <Stack.Screen name="onboarding" options={{ title: 'Willkommen', headerBackVisible: false, gestureEnabled: false }} />
        <Stack.Screen name="settings" options={{ title: 'Einstellungen' }} />
        <Stack.Screen name="import" options={{ title: 'Import' }} />
        <Stack.Screen name="about" options={{ title: 'Über die App' }} />
      </Stack>
    </PowerSyncContext.Provider>
  );
}
