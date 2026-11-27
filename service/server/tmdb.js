// Titles' and episodes' names and synopses in the interface's language, from TMDB, for IMDb titles:
// answered like a metadata addon's meta ({meta: {name, description, videos}}), so the interface lays
// it over Cinemeta's the same way (data/meta.js overlayLocalText). Only when no metadata addon in
// that language is installed; English is not asked. "This product uses the TMDB API but is not
// endorsed or certified by TMDB" (Settings > About).

var { fetchJson, sendJson } = require('./http-util');

var API = process.env.SC_TMDB_URL || 'https://api.themoviedb.org/3';
var KEY = '25a673b8c9c2ddc66edecec23f2ece2f';
/* the interface's languages as TMDB names them */
var LANGUAGES = {
  'pt-BR': 'pt-BR',
  'pt-PT': 'pt-PT',
  es: 'es-ES',
  'es-419': 'es-MX',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
  ru: 'ru-RU',
  ko: 'ko-KR',
  ja: 'ja-JP',
  zh: 'zh-CN'
};
/* TMDB gives every season of a series in one answer up to this many */
var SEASONS_PER_ASK = 20;
var LOGO_URL = 'https://image.tmdb.org/t/p/w500';
var CACHE_SIZE = 150;
var known = {},
  knownOrder = [];

function remember(key, meta) {
  if (!known[key]) knownOrder.push(key);
  known[key] = meta;
  while (knownOrder.length > CACHE_SIZE) delete known[knownOrder.shift()];
}

function ask(path, language, cb) {
  fetchJson(
    API + path + (path.indexOf('?') < 0 ? '?' : '&') + 'api_key=' + KEY + '&language=' + language,
    cb
  );
}

/* the episodes of every season in the answer, as a metadata addon lists its videos */
function episodesOf(answer) {
  var videos = [];
  Object.keys(answer || {}).forEach(function (key) {
    if (!/^season\/\d+$/.test(key)) return;
    ((answer[key] && answer[key].episodes) || []).forEach(function (ep) {
      videos.push({
        season: ep.season_number,
        episode: ep.episode_number,
        name: ep.name || '',
        overview: ep.overview || ''
      });
    });
  });
  return videos;
}

/* the title's logo with its name in that language, when TMDB has one ('' otherwise: the
   interface keeps its own) */
function localLogo(kind, id, language, cb) {
  var base = language.split('-')[0];
  ask('/' + kind + '/' + id + '/images?include_image_language=' + base, language, function (images) {
    var logos = ((images && images.logos) || []).filter(function (l) {
      return l.iso_639_1 === base && l.file_path;
    });
    cb(logos.length ? LOGO_URL + logos[0].file_path : '');
  });
}

/* /tmdb-text?type=series&id=tt0903747&lang=pt-BR; with brief=1 only the name and the synopsis
   (one ask instead of the seasons), and with logo=1 also the logo in that language, for the
   title under the focus on Home */
function tmdbText(req, res, q) {
  var language = LANGUAGES[q.lang],
    series = q.type === 'series',
    brief = q.brief === '1',
    withLogo = brief && q.logo === '1',
    key = q.type + '|' + q.id + '|' + language + (brief ? '|brief' : '') + (withLogo ? '|logo' : '');
  if (!language || !/^tt\d+$/.test(q.id || '')) return sendJson(res, { meta: null });
  if (known[key]) return sendJson(res, { meta: known[key] });
  /* nothing found is kept too; a TMDB that did not answer is asked again next time */
  function answer(meta, keep) {
    if (keep) remember(key, meta);
    sendJson(res, { meta: meta });
  }
  ask('/find/' + q.id + '?external_source=imdb_id', language, function (found) {
    if (!found) return answer(null, false);
    var hit = (found[series ? 'tv_results' : 'movie_results'] || [])[0];
    if (!hit) return answer(null, true);
    if (brief && !withLogo)
      return answer({ name: hit.title || hit.name || '', description: hit.overview || '' }, true);
    if (brief)
      return localLogo(series ? 'tv' : 'movie', hit.id, language, function (logo) {
        answer({ name: hit.title || hit.name || '', description: hit.overview || '', logo: logo }, true);
      });
    if (!series) return answer({ name: hit.title || '', description: hit.overview || '' }, true);
    ask('/tv/' + hit.id, language, function (show) {
      if (!show) return answer(null, false);
      var seasons = [];
      for (var n = 1; n <= Math.min(show.number_of_seasons || 0, SEASONS_PER_ASK); n++)
        seasons.push('season/' + n);
      var meta = { name: show.name || '', description: show.overview || '', videos: [] };
      if (!seasons.length) return answer(meta, true);
      ask('/tv/' + hit.id + '?append_to_response=' + seasons.join(','), language, function (all) {
        meta.videos = episodesOf(all);
        answer(meta, !!all);
      });
    });
  });
}

module.exports = { tmdbText: tmdbText, episodesOf: episodesOf };
