// Title metadata cache (memory + localStorage) and artwork prewarming.
/* ================= meta (cached; resolves via addons for non-imdb ids) ================= */
var metaMem = {},
  metaMemOrder = [];
function putMetaMem(k, m) {
  var at = metaMemOrder.indexOf(k);
  if (at >= 0) metaMemOrder.splice(at, 1);
  metaMem[k] = m;
  metaMemOrder.push(k);
  while (metaMemOrder.length > (TV_PROFILE.lowMemory ? 12 : 24)) {
    var old = metaMemOrder.shift();
    delete metaMem[old];
  }
}
function metaAddonsFor(type, id) {
  return addonsFor(remoteAddons(), 'meta', type, id).map(function (ad) {
    return ad.base;
  });
}
/* Every addon that may describe a title, in the order asked: Cinemeta for IMDb ids, the installed
   ones, then the public Kitsu addon for the ids of anime catalogs */
function metaBases(type, id) {
  var out = isImdb(id) ? [CIN] : [];
  metaAddonsFor(type, id)
    .concat(ANIME_ID.test(id) ? [ANIME_ADDON] : [])
    .forEach(function (base) {
      if (base && out.indexOf(base) < 0) out.push(base);
    });
  return out;
}
/* Addons differ in how they write a title: lists as one text ("Action, Drama"), a synopsis with
   HTML (AniList's), entries of the episode list without an id. The screens read one form. */
function plainText(text) {
  return String(text || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
function textList(value) {
  if (typeof value === 'string') return value ? value.split(/\s*,\s*/) : [];
  return value && value.length ? value : [];
}
function tidyMeta(m) {
  if (m.description) m.description = plainText(m.description);
  m.genres = textList(m.genres || m.genre);
  m.cast = textList(m.cast);
  m.director = textList(m.director);
  if (m.videos)
    m.videos = [].concat(m.videos).filter(function (v) {
      return v && v.id;
    });
  return m;
}
/* The IMDb ids the Kitsu addon knows, given to a title that another addon described without them */
function linkImdb(m, known) {
  if (!known || !known.imdb_id) return;
  m.imdb_id = known.imdb_id;
  var byEpisode = {};
  (known.videos || []).forEach(function (v) {
    byEpisode[v.episode] = v;
  });
  (m.videos || []).forEach(function (v) {
    var x = v.season > 0 && byEpisode[v.episode];
    if (!x) return;
    v.imdb_id = x.imdb_id;
    v.imdbSeason = x.imdbSeason;
    v.imdbEpisode = x.imdbEpisode;
  });
}
/* The type a title is shown as. A catalog may call it anime, or a series what is a film; and a
   film of several parts (an OVA) is listed as a series, or its parts could not be chosen. */
function titleType(type, m) {
  var said = m.type === 'movie' || m.type === 'series' ? m.type : type,
    chosen = m.behaviorHints && m.behaviorHints.defaultVideoId;
  return said === 'movie' && !chosen && m.videos && m.videos.length > 1 ? 'series' : said;
}
/* The video a film plays: its own id, unless the addon names another one (a TMDB title whose
   video is the IMDb id the source addons know) */
function filmVideo(id, m) {
  var videos = m.videos || [];
  return (m.behaviorHints && m.behaviorHints.defaultVideoId) || (videos.length === 1 && videos[0].id) || id;
}
/* the IMDb id of a video of a title already read (title-ids.js) */
function knownTwin(vid) {
  for (var i = metaMemOrder.length - 1; i >= 0; i--) {
    var m = metaMem[metaMemOrder[i]];
    if (m.id === vid || filmVideo(m.id, m) === vid || String(vid).indexOf(m.id + ':') === 0)
      return imdbTwin(m, vid);
  }
  return null;
}
/* A list of episodes this long (One Piece: 1.2 MB) is not kept on the TV: a few of them fill the
   storage the progress and the settings need. */
var KEPT_VIDEOS = 400;
function keepMeta(k, m) {
  if (m.videos && m.videos.length > KEPT_VIDEOS) return;
  lsSet('beta_meta_' + k, { t: Date.now(), l: META_TEXT_MARK, meta: m });
  capMetaCache(k);
}
function capMetaCache(k) {
  var keys = lsJson('beta_meta_keys') || [];
  var i = keys.indexOf(k);
  if (i >= 0) keys.splice(i, 1);
  keys.push(k);
  while (keys.length > 12) {
    var old = keys.shift();
    try {
      localStorage.removeItem('beta_meta_' + old);
    } catch (e) {}
  }
  lsSet('beta_meta_keys', keys);
}
/* What is already known about a title, at once: its name and artwork for the player (playback.js).
   Kitsu anime and long series such as One Piece answer the player's own lookup too late or not
   at all, and the player then had only the torrent's name and no picture. */
function knownArtwork(type, id) {
  var k = type + '_' + id,
    kept = lsJson('beta_meta_' + k),
    m = metaMem[k] || (kept && kept.meta);
  if (!m) return null;
  return { name: m.name || '', logo: m.logo || '', background: m.background || '', poster: m.poster || '' };
}
/* An addon besides Cinemeta that describes IMDb titles, such as TMDB set to Italian: the one the
   viewer installed to read titles in their language. The first in the addon order is used; the
   TMDB addon names only tmdb: ids in its manifest but answers IMDb ones too. */
var LOCAL_META_TIMEOUT_MS = 5000;
function localMetaBase(type, id) {
  var bases = metaAddonsFor(type, id).concat(metaAddonsFor(type, 'tmdb:'));
  for (var i = 0; i < bases.length; i++) if (bases[i] && bases[i].indexOf('cinemeta') < 0) return bases[i];
  return '';
}
/* Cinemeta keeps the structure (ids, episodes, ratings, genres for its own catalogs); the name,
   the synopsis and the episode titles and summaries come from that addon, then from TMDB. A title
   of another service (byTwin) has one season of the series: it keeps its own name, and its
   episodes are matched by their IMDb numbers. */
function overlayLocalText(meta, local, byTwin) {
  if (!meta || !local) return;
  if (local.name && !(byTwin && meta.type === 'series')) meta.name = local.name;
  if (local.description) meta.description = local.description;
  if (!meta.videos || !local.videos) return;
  var byNum = {},
    i,
    v,
    x;
  for (i = 0; i < local.videos.length; i++) {
    x = local.videos[i];
    byNum[x.season + ':' + x.episode] = x;
  }
  for (i = 0; i < meta.videos.length; i++) {
    v = meta.videos[i];
    x = byNum[byTwin ? v.imdbSeason + ':' + v.imdbEpisode : v.season + ':' + v.episode];
    if (!x) continue;
    if (x.name || x.title) v.name = v.title = x.name || x.title;
    if (x.overview || x.description) v.overview = v.description = x.overview || x.description;
  }
}
window.__SC_OVERLAY_LOCAL__ = overlayLocalText;
/* the details kept on the TV are used at once only when read in the interface's language */
var META_TEXT_MARK = UI_LANG + ':3';
/* how long the details wait for the episodes in the viewer's language once the rest is in;
   episodes that come later are written into the details already shown */
var LOCAL_EPISODES_WAIT_MS = 2500;
function tmdbTextUrl(type, id, brief) {
  return (
    '/tmdb-text?type=' +
    encodeURIComponent(type) +
    '&id=' +
    encodeURIComponent(id) +
    '&lang=' +
    encodeURIComponent(UI_LANG) +
    (brief ? '&brief=1' : '')
  );
}
function getMeta(type, id, cb) {
  var k = type + '_' + id;
  if (metaMem[k]) {
    cb(metaMem[k]);
    return;
  }
  var ls = lsJson('beta_meta_' + k);
  var fresh = ls && ls.t && ls.l === META_TEXT_MARK && Date.now() - ls.t < 43200000 && ls.meta;
  if (fresh) {
    putMetaMem(k, ls.meta);
    cb(ls.meta);
  }
  var bases = metaBases(type, id);
  if (!bases.length && !fresh) {
    cb(null);
    return;
  }
  /* The text in the viewer's language is asked at the same time. TMDB through the local server
     (server/tmdb.js) comes first, as in Nuvio: a metadata addon on the account often answers in
     English. Its name and synopsis come in one quick ask and are waited for up to 5 s; a series'
     episodes take longer and are not waited for long. A metadata addon besides Cinemeta fills
     what TMDB does not have. English needs none of it. */
  var asks = [],
    m = null,
    kept = false,
    episodesTimer = null;
  function ask(u, tmo, late) {
    var a = { meta: null, done: false, late: !!late };
    asks.push(a);
    xhrJson(
      u,
      function (j) {
        a.meta = j && j.meta;
        a.done = true;
        if (kept && a.meta) {
          overlayLocalText(m, a.meta, !isImdb(id));
          keepMeta(k, m);
        } else settle();
      },
      tmo
    );
  }
  var localBase = isImdb(id) ? localMetaBase(type, id) : '';
  if (localBase)
    ask(
      localBase +
        '/meta/' +
        type +
        '/' +
        encodeURIComponent(id) +
        '.json' +
        addonQueryFor(addons(), localBase),
      LOCAL_META_TIMEOUT_MS
    );
  function askTmdb(type, id) {
    if (!isImdb(id) || /^en/i.test(UI_LANG)) return;
    ask(tmdbTextUrl(type, id, true), LOCAL_META_TIMEOUT_MS);
    if (type === 'series') ask(tmdbTextUrl(type, id, false), 15000, true);
  }
  askTmdb(type, id);
  /* the addon's text first, TMDB's over it */
  function keep() {
    kept = true;
    if (episodesTimer) clearTimeout(episodesTimer);
    for (var i = 0; i < asks.length; i++) overlayLocalText(m, asks[i].meta, !isImdb(id));
    putMetaMem(k, m);
    keepMeta(k, m);
    if (!fresh) cb(m);
  }
  function settle() {
    if (!m || kept) return;
    var waitingLate = false;
    for (var i = 0; i < asks.length; i++) {
      if (asks[i].done) continue;
      if (!asks[i].late) return;
      waitingLate = true;
    }
    if (!waitingLate) return keep();
    if (!episodesTimer) episodesTimer = setTimeout(keep, LOCAL_EPISODES_WAIT_MS);
  }
  var bi = 0;
  function tryNext() {
    if (bi >= bases.length) {
      if (!fresh) cb(null);
      return;
    }
    var b = bases[bi++];
    xhrJson(
      b + '/meta/' + type + '/' + encodeURIComponent(id) + '.json' + addonQueryFor(addons(), b),
      function (j) {
        /* an addon without the title may answer with an empty one */
        if (!(j && j.meta && j.meta.name)) return tryNext();
        m = tidyMeta(j.meta);
        m.from = b;
        if (isImdb(id)) return settle();
        /* a title of another service is translated through its IMDb id */
        function linked() {
          askTmdb(titleType(type, m), m.imdb_id);
          settle();
        }
        if (m.imdb_id || b === ANIME_ADDON || !ANIME_ID.test(id)) return linked();
        xhrJson(
          ANIME_ADDON + '/meta/' + type + '/' + encodeURIComponent(id) + '.json',
          function (k) {
            linkImdb(m, k && k.meta);
            linked();
          },
          LOCAL_META_TIMEOUT_MS
        );
      }
    );
  }
  tryNext();
}
var warmed = {},
  warmedN = 0;
function prewarm(u) {
  if (!u || warmed[u]) return;
  if (warmedN > (TV_PROFILE.lowMemory ? 48 : 140)) {
    warmed = {};
    warmedN = 0;
  } /* keep the book-keeping map tiny */
  warmed[u] = 1;
  warmedN++;
  var im = new Image();
  im.src = u;
}
function prewarmNeighbors(row) {
  if (!row || !row.items) return;
  if (accel.cnt >= 2) return; /* moving at all: no precache — every large texture costs us on this GPU */
  /* warm ONLY the focused item's backdrop + logo (what the hero shows next); neighbours'
     full-screen backdrops were the RAM/GPU hog that made scrolling sluggish. */
  var it = row.items[row.col];
  if (!it) return;
  prewarm(bgMid(it));
  if (!TV_PROFILE.lowMemory && isImdb(it.id)) prewarm(logoOf(it));
}
