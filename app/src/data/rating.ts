// Bewertungs-Eingabe: Sterne-Skala (0,5–5) auf interne Skala 1–10.

export function nextStarValue(current: number | null, star: number): number | null {
  const full = star * 2;
  if (current === full) return full - 1;
  if (current === full - 1) return null;
  return full;
}

/** Anzeige einer internen Bewertung in der gewählten Skala. */
export function formatRating(v: number | null, scale: 'stars5' | 'ten'): string {
  if (v === null) return '–';
  return scale === 'stars5' ? `${(v / 2).toLocaleString('de-CH')} / 5` : `${v} / 10`;
}
