/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx } from '../../test/sqlite.ts';
import { completeOnboarding, saveProfile, setProviders } from './profile.ts';

test('Profil wird beim ersten Speichern mit Defaults angelegt, danach nur geändert', async () => {
  const ctx = testCtx();
  await saveProfile(ctx, { region: 'DE' });
  let p = await ctx.db.getOptional<any>('SELECT * FROM profile');
  assert.equal(p.id, ctx.userId);
  assert.equal(p.user_id, ctx.userId);
  assert.equal(p.region, 'DE');
  assert.equal(p.rating_scale, 'stars5');
  assert.equal(p.spoiler_protect, 1);
  await saveProfile(ctx, { spoiler_protect: false, rating_scale: 'ten' });
  p = await ctx.db.getOptional<any>('SELECT * FROM profile');
  assert.equal(p.region, 'DE');
  assert.equal(p.spoiler_protect, 0);
  assert.equal(p.rating_scale, 'ten');
  assert.equal((await ctx.db.getAll('SELECT id FROM profile')).length, 1);
  await assert.rejects(saveProfile(ctx, { region: 'schweiz' }));
});

test('Onboarding setzt Region und Zeitstempel', async () => {
  const ctx = testCtx('2026-12-16T10:00:00.000Z');
  await completeOnboarding(ctx, 'AT');
  const p = await ctx.db.getOptional<any>('SELECT region, onboarded_at FROM profile');
  assert.deepEqual({ ...p }, { region: 'AT', onboarded_at: '2026-12-16T10:00:00.000Z' });
});

test('Abos setzen ist idempotent und aktualisiert die Verfügbarkeit offline', async () => {
  const ctx = testCtx();
  await ctx.db.execute(
    `INSERT INTO my_availability (id, media_id, on_subs, is_free, rent_buy, providers, region) VALUES ('movie:1', 'movie:1', 0, 0, 0, ?, 'CH')`,
    [JSON.stringify([{ providerId: 8, name: 'Netflix', kind: 'flatrate', mine: false }])],
  );
  await setProviders(ctx, 'CH', [8, 1796]);
  await setProviders(ctx, 'CH', [8, 1796]);
  assert.equal((await ctx.db.getAll('SELECT id FROM user_provider')).length, 2);
  let a = await ctx.db.getOptional<any>('SELECT on_subs FROM my_availability');
  assert.equal(a.on_subs, 1);
  await setProviders(ctx, 'CH', []);
  assert.equal((await ctx.db.getAll('SELECT id FROM user_provider')).length, 0);
  a = await ctx.db.getOptional<any>('SELECT on_subs FROM my_availability');
  assert.equal(a.on_subs, 0);
});

test('Anbieter aus Film- und Serienliste werden zusammengeführt und gruppiert', async () => {
  const { loadProviderGroups } = await import('./profile.ts');
  const fetch = (async (path: string) =>
    path.endsWith('/movie')
      ? { results: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png', display_priorities: { CH: 1 } }, { provider_id: 1796, provider_name: 'Netflix Standard with Ads', logo_path: '/n2.png', display_priorities: { CH: 5 } }] }
      : { results: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png', display_priorities: { CH: 1 } }, { provider_id: 337, provider_name: 'Disney Plus', logo_path: '/d.png', display_priorities: { CH: 2 } }] }) as any;
  const groups = await loadProviderGroups(fetch, 'CH');
  assert.deepEqual(groups.map((g) => [g.name, g.ids]), [['Netflix', [8, 1796]], ['Disney Plus', [337]]]);
});

test('Echte TMDB-Varianten (Stand 12/2026, Region CH) werden zu einem Dienst zusammengefasst', async () => {
  const { groupName } = await import('./providers.ts');
  assert.equal(groupName('Netflix Kids'), 'Netflix');
  assert.equal(groupName('Netflix Standard with Ads'), 'Netflix');
  assert.equal(groupName('Amazon Prime Video with Ads'), 'Amazon Prime Video');
  assert.equal(groupName('Play Suisse'), 'Play Suisse');
});
