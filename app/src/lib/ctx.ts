import { randomUUID } from 'expo-crypto';
import type { Ctx } from '../data/tx';
import { db } from './db';

let currentUser: string | null = null;
export function setCurrentUser(id: string | null) {
  currentUser = id;
}

/** Kontext für Datenaktionen: lokale DB, angemeldeter Nutzer, UUIDs, Uhr. */
export function ctx(): Ctx {
  if (!currentUser) throw new Error('Nicht angemeldet');
  return { db, userId: currentUser, uuid: randomUUID, now: () => new Date() };
}
