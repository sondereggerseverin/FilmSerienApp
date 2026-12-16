// Konto anlegen ohne Bestätigungs-Mail: legt den Nutzer serverseitig als bestätigt an.
// Danach meldet sich die App normal mit E-Mail und Passwort an.
//  POST /functions/v1/signup  { email, password }  (mit anon-Key; verify_jwt)

import { CORS, json } from '../_shared/http.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

export function validate(email: unknown, password: unknown): string | null {
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return 'Bitte eine gültige E-Mail-Adresse eingeben.';
  if (typeof password !== 'string' || password.length < 8) return 'Das Passwort braucht mindestens 8 Zeichen.';
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  let body: { email?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Ungültige Anfrage.' }, 400);
  }
  const invalid = validate(body.email, body.password);
  if (invalid) return json({ error: invalid }, 400);
  const res = await fetch(`${URL_}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: String(body.email).trim().toLowerCase(), password: body.password, email_confirm: true }),
  });
  if (res.ok) return json({ ok: true });
  const err = await res.json().catch(() => ({}));
  const msg = String(err.msg ?? err.message ?? err.error_description ?? '');
  if (res.status === 422 || /already|exists|registered/i.test(msg)) return json({ error: 'Für diese E-Mail gibt es schon ein Konto. Bitte anmelden.' }, 409);
  console.error('signup failed', res.status, msg);
  return json({ error: 'Konto konnte nicht angelegt werden.' }, 500);
});
