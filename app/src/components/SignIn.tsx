import { useState } from 'react';
import { KeyboardAvoidingView, Platform, TextInput, View } from 'react-native';
import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from '../lib/supabase';
import { Button, Screen, T, useTheme } from './ui';

/** Anmeldung mit E-Mail und Passwort. Neue Konten werden ohne Bestätigungs-Mail angelegt. */
export function SignIn() {
  const t = useTheme();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      if (mode === 'signup') {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok && res.status !== 409) throw new Error(body.error ?? 'Konto konnte nicht angelegt werden.');
      }
      const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (e) throw new Error(/invalid/i.test(e.message) ? 'E-Mail oder Passwort stimmt nicht.' : e.message);
    } catch (e) {
      setError(/network|fetch/i.test((e as Error).message) ? 'Keine Verbindung. Bist du online?' : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const input = { borderWidth: 1, borderColor: t.border, borderRadius: 10, padding: 14, fontSize: 16, color: t.text };
  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
        <View style={{ gap: 12 }}>
          <T variant="h1">Film & Serien</T>
          <T variant="sub">{mode === 'login' ? 'Melde dich an, um deine Listen auf allen Geräten zu haben.' : 'Neues Konto anlegen. Kein Abo, keine Werbung.'}</T>
          <TextInput style={input} placeholder="E-Mail" placeholderTextColor={t.sub} autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail} accessibilityLabel="E-Mail" />
          <TextInput style={input} placeholder="Passwort (mind. 8 Zeichen)" placeholderTextColor={t.sub} secureTextEntry autoComplete={mode === 'login' ? 'password' : 'new-password'} value={password} onChangeText={setPassword} onSubmitEditing={submit} accessibilityLabel="Passwort" />
          {error ? <T style={{ color: t.danger }}>{error}</T> : null}
          <Button title={mode === 'login' ? 'Anmelden' : 'Konto erstellen'} loading={busy} disabled={!email || password.length < (mode === 'signup' ? 8 : 1)} onPress={submit} />
          <Button kind="secondary" title={mode === 'login' ? 'Noch kein Konto? Registrieren' : 'Schon ein Konto? Anmelden'} onPress={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(null); }} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}
