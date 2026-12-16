import { PowerSyncDatabase, UpdateType, type UploadMutationsOptions } from '@powersync/react-native';
import { supabase } from '../supabase';
import { AppSchema } from './schema';

export const db = new PowerSyncDatabase({
  schema: AppSchema,
  database: { dbFilename: 'filmserien.db' },
});

/** Postgres-Fehlercodes, bei denen ein erneuter Versuch nichts ändert (z. B. RLS- oder Constraint-Verletzung). */
const FATAL_PG_CODES = [/^22...$/, /^23...$/, /^42501$/];

/** SQLite kennt kein BOOLEAN; diese Spalten werden vor dem Upload von 0/1 in true/false umgewandelt. */
const BOOLEAN_COLUMNS: Record<string, string[]> = {
  profile: ['spoiler_protect', 'notify_episodes', 'notify_available'],
  library_entry: ['status_manual', 'is_favorite'],
  user_list: ['is_ranked'],
};

export function toServerRow(table: string, data: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const col of BOOLEAN_COLUMNS[table] ?? []) {
    if (col in out && out[col] !== null) out[col] = Boolean(Number(out[col]));
  }
  return out;
}

/**
 * Lädt die lokale Schreib-Queue transaktionsweise zu Supabase hoch.
 * Wirft bei Netzwerkfehlern, damit PowerSync später erneut versucht.
 * Endgültig abgelehnte Änderungen werden verworfen, damit die Queue nicht blockiert.
 */
async function uploadMutations({ database }: UploadMutationsOptions): Promise<void> {
  for (;;) {
    const tx = await database.getNextCrudTransaction();
    if (!tx) return;
    try {
      for (const op of tx.crud) {
        const table = supabase.from(op.table);
        const result =
          op.op === UpdateType.PUT
            ? await table.upsert({ ...toServerRow(op.table, op.opData), id: op.id })
            : op.op === UpdateType.PATCH
              ? await table.update(toServerRow(op.table, op.opData)).eq('id', op.id)
              : await table.delete().eq('id', op.id);
        if (result.error) throw result.error;
      }
      await tx.complete();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code && FATAL_PG_CODES.some((re) => re.test(code))) {
        console.error('Änderung vom Server abgelehnt, verworfen:', code, e);
        await tx.complete();
      } else {
        throw e;
      }
    }
  }
}

export async function connectSync(): Promise<void> {
  const endpoint = process.env.EXPO_PUBLIC_POWERSYNC_URL;
  if (!endpoint) throw new Error('EXPO_PUBLIC_POWERSYNC_URL fehlt in app/.env');
  await db.connect({
    powerSyncEndpoint: endpoint,
    authenticator: {
      async resolveCredentials() {
        const { data, error } = await supabase.auth.getSession();
        if (error || !data.session) throw error ?? new Error('Nicht angemeldet');
        return data.session.access_token;
      },
      invalidateCredentials() {
        void supabase.auth.refreshSession();
      },
    },
    upload: uploadMutations,
  });
}
