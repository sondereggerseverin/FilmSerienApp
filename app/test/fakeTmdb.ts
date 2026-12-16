// Nachgebaute TMDB-Antworten (Struktur wie TMDB API v3, Inhalte erfunden) für Tests ohne Netz.
import type { TmdbFetch } from '../src/data/media.ts';

export const FIXTURES: Record<string, unknown> = {
  '/tv/100': {
    id: 100,
    name: 'Testserie',
    original_name: 'Test Series',
    overview: 'Eine Kleinstadt, ein Geheimnis.',
    poster_path: '/p100.jpg',
    backdrop_path: '/b100.jpg',
    first_air_date: '2017-12-01',
    episode_run_time: [52],
    status: 'Returning Series',
    next_episode_to_air: { air_date: '2026-12-20' },
    genres: [{ id: 18 }, { id: 9648 }],
    vote_average: 8.4,
    vote_count: 6000,
    popularity: 80,
    seasons: [{ season_number: 0 }, { season_number: 1 }, { season_number: 2 }],
    external_ids: { imdb_id: 'tt5753856', tvdb_id: 334824 },
    videos: { results: [{ key: 'teaser1', site: 'YouTube', type: 'Teaser' }, { key: 'trailer1', site: 'YouTube', type: 'Trailer', official: true }] },
  },
  '/tv/100/season/0': { episodes: [{ id: 1000, season_number: 0, episode_number: 1, name: 'Special', air_date: '2018-01-01' }] },
  '/tv/100/season/1': {
    episodes: [
      { id: 1011, season_number: 1, episode_number: 1, name: 'Folge 1', overview: 'Spoiler 1', still_path: '/s1.jpg', air_date: '2017-12-01', runtime: 50 },
      { id: 1012, season_number: 1, episode_number: 2, name: 'Folge 2', overview: 'Spoiler 2', still_path: '/s2.jpg', air_date: '2017-12-01', runtime: 52 },
    ],
  },
  '/tv/100/season/2': {
    episodes: [
      { id: 1021, season_number: 2, episode_number: 1, name: 'Folge 3', overview: '', air_date: '2026-12-20', runtime: null },
    ],
  },
  '/movie/200': {
    id: 200,
    title: 'Testfilm',
    original_title: 'Test Movie',
    overview: 'Ein Thriller.',
    poster_path: '/p200.jpg',
    release_date: '2014-11-05',
    runtime: 169,
    genres: [{ id: 878 }, { id: 18 }],
    vote_average: 8.5,
    vote_count: 37000,
    popularity: 120,
    imdb_id: 'tt0816692',
    external_ids: { imdb_id: 'tt0816692' },
    videos: { results: [] },
  },
  '/movie/200/watch/providers': {
    results: {
      CH: {
        link: 'https://www.themoviedb.org/movie/200/watch?locale=CH',
        flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.jpg' }],
        rent: [{ provider_id: 2, provider_name: 'Apple TV', logo_path: '/a.jpg' }],
      },
      DE: { flatrate: [{ provider_id: 9, provider_name: 'Amazon Prime Video', logo_path: '/pv.jpg' }] },
    },
  },
};

export function fakeTmdb(extra: Record<string, unknown> = {}): TmdbFetch & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (path: string) => {
    calls.push(path);
    const body = extra[path] ?? FIXTURES[path];
    if (body === undefined) throw new Error(`Keine Fixture für ${path}`);
    return structuredClone(body);
  }) as TmdbFetch & { calls: string[] };
  fn.calls = calls;
  return fn;
}
