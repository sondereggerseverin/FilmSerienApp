import { PowerSyncContext } from '@powersync/react-native';
import type { Session } from '@supabase/supabase-js';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SignIn } from '../components/SignIn';
import { connectSync, db } from '../lib/powersync/db';
import { supabase } from '../lib/supabase';

export default function RootLayout() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    // Die lokale DB funktioniert sofort; Sync startet im Hintergrund, sobald eine Sitzung existiert.
    if (session) connectSync().catch(console.error);
    else if (session === null) void db.disconnect();
  }, [session]);

  if (session === undefined) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }
  if (!session) return <SignIn />;

  return (
    <PowerSyncContext.Provider value={db}>
      <Stack screenOptions={{ headerShown: false }} />
    </PowerSyncContext.Provider>
  );
}
