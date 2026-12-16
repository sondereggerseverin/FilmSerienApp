import { column, Schema, Table } from '@powersync/react-native';
import { TABLES } from '../../data/tables';

// Das PowerSync-Schema wird aus src/data/tables.ts erzeugt, damit App und Tests dieselben Tabellen nutzen.
// Synchronisierte Tabellen spiegeln public.* in Supabase; localOnly-Tabellen werden nie hochgeladen.

const tables = Object.fromEntries(
  Object.entries(TABLES).map(([name, def]) => [
    name,
    new Table(
      Object.fromEntries(Object.entries(def.columns).map(([c, t]) => [c, column[t]])),
      { localOnly: def.localOnly ?? false, indexes: def.indexes },
    ),
  ]),
);

export const AppSchema = new Schema(tables);
