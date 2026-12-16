// Vorschau-Modus: Supabase-Client ohne Server. Angemeldet als fester Test-Nutzer; die Datenbank-API
// verhält sich wie "offline" (Fehler), damit die App lokal arbeitet und die Outbox stehen bleibt.
const USER_ID = '00000000-0000-4000-8000-000000000001';
const mk = (email = 'test@example.com') => ({ access_token: 'preview', user: { id: USER_ID, email } });
let session: any = mk();
const subs = new Set<(e: string, s: any) => void>();
const emit = (e: string) => subs.forEach((cb) => cb(e, session));
const offline = { data: null, error: { message: 'Vorschau: offline' } };

function query(): any {
  const q: any = new Proxy(
    {},
    {
      get: (_t, prop) => (prop === 'then' ? (res: (v: unknown) => void) => res(offline) : () => q),
    },
  );
  return q;
}

export function createClient(_url: string, _key: string, _opts?: unknown) {
  return {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: (cb: (e: string, s: any) => void) => {
        subs.add(cb);
        return { data: { subscription: { unsubscribe: () => subs.delete(cb) } } };
      },
      signOut: async () => {
        session = null;
        emit('SIGNED_OUT');
        return { error: null };
      },
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        if (password.length < 8) return { data: { session: null }, error: { message: 'Invalid login credentials' } };
        session = mk(email);
        emit('SIGNED_IN');
        return { data: { session }, error: null };
      },
    },
    from: () => query(),
  };
}
export type Session = any;
export type SupabaseClient = any;
