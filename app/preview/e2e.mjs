// Klickt die echte App-Oberfläche im Browser durch (Vorschau-Build mit In-Memory-DB und erfundenen TMDB-Daten).
// Aufruf: npm run e2e   (baut vorher mit PREVIEW=1 nach dist-preview/)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fakeTmdb } from './fake-tmdb.mjs';

// Playwright lokal oder global installiert (die Cloud-Umgebung hat es global)
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  const req = createRequire(path.join(execSync('npm root -g').toString().trim(), 'noop.js'));
  ({ chromium } = req('playwright'));
}

const ROOT = path.resolve(process.argv[2] ?? 'dist-preview');
const SHOTS = path.resolve(process.argv[3] ?? '/tmp/shots');
fs.mkdirSync(SHOTS, { recursive: true });

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, 'index.html');
  const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
  res.writeHead(200, { 'content-type': type });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource|aria-hidden|props.pointerEvents|shadow\*|textShadow|useNativeDriver/.test(m.text())) errors.push(`console: ${m.text()}`);
});
const tmdbCalls = [];
await page.route('http://preview.local/functions/v1/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname.endsWith('/recs')) return route.fulfill({ status: 200, body: '{}' });
  const p = url.searchParams.get('path');
  tmdbCalls.push(p);
  const body = fakeTmdb(p, url.searchParams);
  if (!body) return route.fulfill({ status: 404, body: '{}' });
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
});
await page.route('https://image.tmdb.org/**', (route) => {
  const h = [...route.request().url()].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="hsl(${h % 360},45%,45%)"/></svg>`;
  return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg });
});

let n = 0;
const shot = async (name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, `${String(++n).padStart(2, '0')}-${name}.png`) });
};
const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(`ok   ${name}`);
  } catch (e) {
    results.push(`FAIL ${name}: ${e.message.split('\n')[0]}`);
    await shot(`FAIL-${name.replace(/\W+/g, '_')}`);
  }
}
const db = (sql, params = []) => page.evaluate(([s, p]) => globalThis.__previewDb.all(s, p), [sql, params]);
const text = (t) => page.getByText(t, { exact: true }).first();
const label = (l) => page.getByLabel(l, { exact: true }).first();

await step('Start leitet zum Onboarding', async () => {
  await page.goto(base);
  await text('Wo schaust du?').waitFor({ timeout: 20000 });
  await shot('onboarding-region');
});

await step('Onboarding: Region, Abos (gruppiert), Geschmack', async () => {
  await text('Deutschland').click();
  await text('Schweiz').click();
  await text('Weiter').click();
  await label('Netflix').waitFor();
  if (await page.getByLabel('Netflix Standard with Ads').count()) throw new Error('Netflix-Varianten nicht gruppiert');
  await label('Netflix').click();
  await label('Disney Plus').click();
  await shot('onboarding-abos');
  await text('Weiter').click();
  await text('Was magst du?').waitFor();
  await page.getByLabel(/^Mag ich: /).first().click();
  await page.getByLabel(/^Merken: /).nth(1).click();
  await page.getByLabel(/^Nicht meins: /).nth(2).click();
  await shot('onboarding-geschmack');
  await text("Los geht's").click();
  await text('Up Next').first().waitFor();
  const prof = await db('SELECT region, onboarded_at FROM profile');
  if (prof[0]?.region !== 'CH' || !prof[0]?.onboarded_at) throw new Error('Profil nicht gespeichert: ' + JSON.stringify(prof));
  const prov = await db('SELECT provider_id FROM user_provider ORDER BY provider_id');
  if (prov.map((p) => p.provider_id).join(',') !== '8,337,1796') throw new Error('Abos falsch: ' + JSON.stringify(prov));
  const fb = await db('SELECT kind FROM feedback ORDER BY kind');
  if (fb.length !== 2) throw new Error('Feedback fehlt: ' + JSON.stringify(fb));
});

await step('Suche und Hinzufügen', async () => {
  await label('Suche').click();
  await page.getByPlaceholder('Film, Serie oder Person').fill('Serie');
  await page.getByLabel('Zur Watchlist hinzufügen').first().waitFor();
  await shot('suche');
  await page.getByLabel('Zur Watchlist hinzufügen').first().click();
  await page.getByLabel('Bereits in der Bibliothek').first().waitFor();
  await page.goBack();
});

await step('Serie öffnen, Spoilerschutz, Folgen abhaken', async () => {
  await page.goto(`${base}/title/tv:2`);
  await text('Serie Comet 1').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  await shot('detail-serie');
  const spoilerVisible = await page.getByText(/der Mörder ist der Gärtner/).count();
  if (spoilerVisible) throw new Error('Spoiler-Text ungesehener Folgen sichtbar');
  await page.getByLabel(/S01E01.*gesehen|Folge 1.*abhaken|S01E01/).first().click();
  await page.waitForTimeout(300);
  const ev = await db("SELECT episode_id FROM watch_event WHERE media_id = 'tv:2'");
  if (ev.length !== 1) throw new Error(`Erwartet 1 Event, gefunden ${ev.length}`);
  await shot('detail-serie-abgehakt');
});

await step('Up Next zeigt nächste Folge, 1-Tap abhaken', async () => {
  await page.goto(base);
  await page.getByText('Serie Comet 1').first().waitFor({ timeout: 10000 });
  await shot('upnext');
  await page.getByLabel(/als gesehen markieren/).first().click();
  await page.waitForTimeout(500);
  const ev = await db("SELECT COUNT(*) AS n FROM watch_event WHERE media_id = 'tv:2' AND deleted_at IS NULL");
  if (ev[0].n !== 2) throw new Error(`Erwartet 2 Events, gefunden ${ev[0].n}`);
  await shot('upnext-nach-tap');
});

await step('Film ohne Datum loggen', async () => {
  await page.goto(`${base}/title/movie:1`);
  await text('Film Bravo 1').first().waitFor({ timeout: 15000 });
  await shot('detail-film');
  await page.getByText(/Gesehen/).first().click();
  await page.getByText(/ohne Datum/i).first().click();
  await page.waitForTimeout(400);
  const ev = await db("SELECT watched_at, precision FROM watch_event WHERE media_id = 'movie:1'");
  if (ev.length !== 1 || ev[0].watched_at !== null || ev[0].precision !== 'unknown') throw new Error(JSON.stringify(ev));
  await shot('detail-film-geloggt');
});

await step('Bibliothek mit Filtern und Zufall', async () => {
  await page.goto(base);
  await page.getByRole('tab', { name: /Bibliothek/ }).click().catch(async () => text('Bibliothek').click());
  await text('Watchlist').first().waitFor();
  await shot('bibliothek');
  await page.getByLabel(/^Filter/).first().click().catch(() => page.getByText(/^Filter/).first().click());
  await text('In meinen Abos').click();
  await shot('bibliothek-filter');
  await text('Alle').first().click();
});

await step('Entdecken mit Empfehlungen (erklärbar, ohne Bibliothekstitel)', async () => {
  await page.evaluate(async () => {
    const d = globalThis.__previewDb;
    const mk = (id, rail, score, text, title, onSubs) =>
      d.exec('INSERT INTO rec_candidate (id, user_id, rail, media_id, score, parts, reason, generated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        `${rail}:${id}`, 'u', rail, id, score, JSON.stringify({ onSubs }), JSON.stringify({ kind: 'graph', text, title, posterPath: '/x' + id + '.jpg', availability: onSubs ? 'Verfügbar auf Netflix' : null, match: 0.87 }), new Date().toISOString(),
      ]);
    await mk('movie:41', 'for_you', 0.9, 'Weil dir Serie Comet 1 gefallen hat', 'Film Bravo 3', true);
    await mk('movie:43', 'for_you', 0.8, 'Du magst Thriller und Krimi', 'Film Delta 3', false);
    await mk('movie:1', 'for_you', 0.95, 'sollte fehlen', 'Bereits gesehen', true);
    await mk('tv:44', 'hidden_gems', 0.7, 'Versteckte Perle: 8.4 bei nur 120 Stimmen', 'Serie Echo 3', true);
    d.notify();
  });
  await page.goto(`${base}/discover`);
  await text('Für dich').waitFor({ timeout: 10000 });
  if (await page.getByText('Bereits gesehen').count()) throw new Error('Titel aus der Bibliothek wird empfohlen');
  await page.getByText('Weil dir Serie Comet 1 gefallen hat').waitFor();
  await shot('entdecken');
  await label('Nur in meinen Abos').click();
  await page.waitForTimeout(400);
  if (await page.getByText('Du magst Thriller und Krimi').count()) throw new Error('Abo-Filter greift nicht');
  await page.getByLabel(/^Ausblenden: Film Bravo 3/).click();
  await page.waitForTimeout(400);
  if (await page.getByText('Weil dir Serie Comet 1 gefallen hat').count()) throw new Error('Ausblenden greift nicht');
  await text('Spannend').click();
  await text('Filme').waitFor();
  await shot('entdecken-stimmung');
});

await step('Kalender zeigt kommende Folgen', async () => {
  await page.goto(`${base}/calendar`);
  await text('Diese Woche').waitFor();
  await shot('kalender');
  await label('Nächste Woche').click();
  await shot('kalender-naechste');
});

await step('Person mit Filmografie', async () => {
  await page.goto(`${base}/person/501`);
  await text('Erika Beispiel').first().waitFor({ timeout: 10000 });
  await shot('person');
});

await step('Einstellungen: Spoilerschutz umschalten', async () => {
  await page.goto(`${base}/settings`);
  await text('Meine Abos').waitFor();
  await shot('einstellungen');
  await label('Spoilerschutz').click();
  await page.waitForTimeout(300);
  const p = await db('SELECT spoiler_protect FROM profile');
  if (p[0].spoiler_protect !== 0) throw new Error('Spoilerschutz nicht gespeichert');
  await label('Spoilerschutz').click();
});

await step('Import: Trakt-ZIP auswählen, zuordnen, übernehmen', async () => {
  await page.goto(`${base}/import`);
  await text('Datei auswählen').waitFor();
  const chooser = page.waitForEvent('filechooser');
  await text('Datei auswählen').click();
  await (await chooser).setFiles(path.resolve('preview/trakt-test.zip'));
  await text('Trakt').waitFor({ timeout: 10000 });
  await shot('import-erkannt');
  await text('Bei TMDB zuordnen').click();
  await text('Vorschau').waitFor({ timeout: 15000 });
  await shot('import-vorschau');
  await page.getByText(/Titel übernehmen$/).first().click();
  await text('Fertig').waitFor({ timeout: 20000 });
  await shot('import-fertig');
});

await page.setViewportSize({ width: 400, height: 860 });
await page.emulateMedia({ colorScheme: 'dark' });
await step('Dunkelmodus Up Next', async () => {
  await page.goto(base);
  await page.getByText('Serie Comet 1').first().waitFor({ timeout: 10000 });
  await shot('upnext-dunkel');
});

console.log(results.join('\n'));
console.log(`TMDB-Aufrufe: ${tmdbCalls.length}`);
if (errors.length) console.log('Fehler im Browser:\n' + [...new Set(errors)].slice(0, 30).join('\n'));
await browser.close();
server.close();
process.exit(results.some((r) => r.startsWith('FAIL')) || errors.some((e) => e.startsWith('pageerror')) ? 1 : 0);
