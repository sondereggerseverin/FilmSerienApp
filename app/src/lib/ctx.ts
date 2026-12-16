import { randomUUID } from 'expo-crypto';
import type { Ctx, Db } from '../data/tx';
import { db } from './powersync/db';

let currentUser: string | null = null;
export function setCurrentUser(id: string | null) {
  currentUser = id;
}

/** Kontext für Datenaktionen: lokale DB, angemeldeter Nutzer, UUIDs, Uhr. */
export function ctx(): Ctx {
  if (!currentUser) throw new Error('Nicht angemeldet');
  return { db: db as unknown as Db, userId: currentUser, uuid: randomUUID, now: () => new Date() };
}
