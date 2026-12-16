// Vorschau-Modus: Supabase-Client ohne Server. Angemeldet als fester Test-Nutzer.
const USER_ID = '00000000-0000-4000-8000-000000000001';
let session: any = { access_token: 'preview', user: { id: USER_ID, email: 'test@example.com' } };
const subs = new Set<(e: string, s: any) => void>();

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
        subs.forEach((cb) => cb('SIGNED_OUT', null));
        return { error: null };
      },
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: async () => {
        session = { access_token: 'preview', user: { id: USER_ID, email: 'test@example.com' } };
        subs.forEach((cb) => cb('SIGNED_IN', session));
        return { data: { session }, error: null };
      },
    },
    from: () => ({ upsert: async () => ({ error: null }), update: () => ({ eq: async () => ({ error: null }) }), delete: () => ({ eq: async () => ({ error: null }) }) }),
  };
}
export type Session = any;
export type SupabaseClient = any;
