// Minimale Datenbank-Schnittstelle, die sowohl expo-sqlite (App) als auch better-sqlite3 (Tests) erfüllen.

export interface Tx {
  execute(sql: string, params?: unknown[]): Promise<unknown>;
  getAll<T>(sql: string, params?: unknown[]): Promise<T[]>;
  getOptional<T>(sql: string, params?: unknown[]): Promise<T | null>;
}

export interface Db extends Tx {
  writeTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** Kontext für schreibende Aktionen: Datenbank, angemeldeter Nutzer, ID-Erzeugung, Uhr. */
export interface Ctx {
  db: Db;
  userId: string;
  uuid(): string;
  now(): Date;
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
