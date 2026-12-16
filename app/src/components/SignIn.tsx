import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { supabase } from '../lib/supabase';

/** Anmeldung per E-Mail-Code (kein Passwort). Apple/Google folgen in Woche 12. */
export function SignIn() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setError(null);
    const { error: e } = await supabase.auth.signInWithOtp({ email: email.trim() });
    if (e) setError(e.message);
    else setSent(true);
  }

  async function verify() {
    setError(null);
    const { error: e } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    if (e) setError(e.message);
  }

  return (
    <View style={styles.root}>
      <Text style={styles.title}>Anmelden</Text>
      <TextInput
        style={styles.input}
        placeholder="E-Mail"
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      {sent && (
        <TextInput style={styles.input} placeholder="6-stelliger Code" keyboardType="number-pad" value={code} onChangeText={setCode} />
      )}
      <Pressable style={styles.button} onPress={sent ? verify : send}>
        <Text style={styles.buttonText}>{sent ? 'Code bestätigen' : 'Code senden'}</Text>
      </Pressable>
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 28, fontWeight: '700', marginBottom: 8 },
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 12, fontSize: 16 },
  button: { backgroundColor: '#111', borderRadius: 8, padding: 14, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  error: { color: '#b00020' },
});
