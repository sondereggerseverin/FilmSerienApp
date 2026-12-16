// Erfundene, aber TMDB-förmige Antworten für den Vorschau-Test im Browser (keine echten Daten).
const WORDS = ['Alpha', 'Bravo', 'Comet', 'Delta', 'Echo', 'Fjord', 'Gamma', 'Harbor', 'Iris', 'Jura', 'Kite', 'Lumen', 'Meridian', 'Nova', 'Orbit', 'Pilot', 'Quartz', 'Ridge', 'Sierra', 'Tundra'];
const name = (id) => WORDS[id % WORDS.length] + ' ' + (Math.floor(id / WORDS.length) % 7 + 1);
const today = new Date();
const day = (offset) => new Date(today.getTime() + offset * 86400e3).toISOString().slice(0, 10);

const movie = (id) => ({
  id, title: `Film ${name(id)}`, original_title: `Film ${name(id)}`, overview: `Ein erfundener Testfilm (${id}).`,
  poster_path: `/m${id}.jpg`, backdrop_path: `/bm${id}.jpg`, release_date: id % 5 === 0 ? day(3) : `20${10 + (id % 15)}-0${1 + (id % 9)}-15`,
  runtime: 85 + (id % 70), genres: [{ id: [28, 35, 18, 53, 878][id % 5], name: 'G' }, { id: 18, name: 'Drama' }],
  vote_average: 6 + (id % 30) / 10, vote_count: 100 + id * 13, popularity: 50 + (id % 40), imdb_id: `tt${1000000 + id}`,
  external_ids: { imdb_id: `tt${1000000 + id}` }, videos: { results: [{ key: 'abc', site: 'YouTube', type: 'Trailer', official: true }] },
  credits: { cast: [{ id: 501, name: 'Erika Beispiel', character: 'Heldin', profile_path: null }, { id: 502, name: 'Max Muster', character: 'Gegenspieler', profile_path: null }] },
  media_type: 'movie',
});

const show = (id) => ({
  id, name: `Serie ${name(id)}`, original_name: `Show ${name(id)}`, overview: `Eine erfundene Testserie (${id}).`,
  poster_path: `/t${id}.jpg`, backdrop_path: `/bt${id}.jpg`, first_air_date: '2022-03-01', episode_run_time: [45],
  status: 'Returning Series', next_episode_to_air: { air_date: day(2) }, genres: [{ id: 18 }, { id: 9648 }],
  vote_average: 8.1, vote_count: 900, popularity: 70, seasons: [{ season_number: 1 }, { season_number: 2 }],
  external_ids: { imdb_id: `tt${2000000 + id}`, tvdb_id: 300000 + id }, videos: { results: [] },
  aggregate_credits: { cast: [{ id: 501, name: 'Erika Beispiel', roles: [{ character: 'Kommissarin' }], profile_path: null }] },
  media_type: 'tv',
});

const season = (id, s) => ({
  episodes: Array.from({ length: s === 1 ? 4 : 3 }, (_, i) => ({
    id: id * 100 + s * 10 + i + 1, season_number: s, episode_number: i + 1, name: `Folge ${i + 1}`,
    overview: `Geheime Handlung ${s}x${i + 1}: der Mörder ist der Gärtner.`, still_path: `/s${id}${s}${i}.jpg`,
    air_date: s === 1 ? `2022-03-0${i + 1}` : day(i * 7 - 7), runtime: 45,
  })),
});

const providers = {
  results: [
    { provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg', display_priorities: { CH: 1, DE: 1 } },
    { provider_id: 1796, provider_name: 'Netflix Standard with Ads', logo_path: '/netflix.jpg', display_priorities: { CH: 9, DE: 9 } },
    { provider_id: 337, provider_name: 'Disney Plus', logo_path: '/disney.jpg', display_priorities: { CH: 2, DE: 2 } },
    { provider_id: 119, provider_name: 'Amazon Prime Video', logo_path: '/prime.jpg', display_priorities: { CH: 3, DE: 3 } },
    { provider_id: 350, provider_name: 'Apple TV Plus', logo_path: '/appletv.jpg', display_priorities: { CH: 4, DE: 4 } },
    { provider_id: 2, provider_name: 'Apple TV', logo_path: '/apple.jpg', display_priorities: { CH: 10, DE: 10 } },
  ],
};

const list = (ids) => ({ page: 1, results: ids.map((i) => (i % 2 ? movie(i) : show(i))), total_pages: 1, total_results: ids.length });

export function fakeTmdb(path, q) {
  let m;
  if (path === '/trending/all/week') return list([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  if ((m = /^\/watch\/providers\/(movie|tv)$/.exec(path))) return providers;
  if ((m = /^\/search\/(multi|movie|tv)$/.exec(path))) {
    const ids = [21, 22, 23, 24, 25, 26];
    const res = ids.map((i) => (m[1] === 'movie' ? movie(i) : m[1] === 'tv' ? show(i) : i % 2 ? movie(i) : show(i)));
    return { page: 1, results: res.filter((r) => (r.title ?? r.name).toLowerCase().includes((q.get('query') ?? '').toLowerCase()) || true) };
  }
  if ((m = /^\/discover\/(movie|tv)$/.exec(path))) return { page: 1, results: [31, 33, 35, 37].map((i) => (m[1] === 'movie' ? movie(i) : show(i + 1))) };
  if ((m = /^\/movie\/(\d+)\/watch\/providers$/.exec(path)) || (m = /^\/tv\/(\d+)\/watch\/providers$/.exec(path))) {
    const id = Number(m[1]);
    const p = providers.results;
    return { id, results: { CH: { link: `https://www.themoviedb.org/x/${id}/watch?locale=CH`, flatrate: id % 3 === 0 ? [] : [p[id % 2 ? 0 : 2]], rent: [p[5]], buy: [p[5]] } } };
  }
  if ((m = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(path))) return season(Number(m[1]), Number(m[2]));
  if ((m = /^\/movie\/(\d+)$/.exec(path))) return movie(Number(m[1]));
  if ((m = /^\/tv\/(\d+)$/.exec(path))) return show(Number(m[1]));
  if ((m = /^\/person\/(\d+)$/.exec(path))) return { id: Number(m[1]), name: 'Erika Beispiel', biography: 'Erfundene Schauspielerin für Tests.', profile_path: null, known_for_department: 'Acting' };
  if ((m = /^\/person\/(\d+)\/combined_credits$/.exec(path))) return { cast: [{ ...movie(1), character: 'Heldin' }, { ...show(2), character: 'Kommissarin', episode_count: 7 }, { ...movie(3), character: 'Nebenrolle' }], crew: [] };
  if ((m = /^\/find\//.exec(path))) return { movie_results: [movie(1)], tv_results: [] };
  return null;
}
