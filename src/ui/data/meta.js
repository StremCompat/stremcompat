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
  var out = [],
    a = remoteAddons();
  for (var i = 0; i < a.length; i++) {
    var m = a[i] && a[i].manifest;
    if (!m) continue;
    var res = m.resources || [],
      has = false;
    for (var r = 0; r < res.length; r++) {
      var rr = res[r];
      if (rr === 'meta' || (rr && rr.name === 'meta')) has = true;
    }
    if (!has) continue;
    var types = m.types || [];
    if (types.length && types.indexOf(type) < 0) continue;
    var ok = !m.idPrefixes || !m.idPrefixes.length;
    if (m.idPrefixes)
      for (var p = 0; p < m.idPrefixes.length; p++) if (String(id).indexOf(m.idPrefixes[p]) === 0) ok = true;
    if (!ok) {
      for (var r2 = 0; r2 < res.length; r2++) {
        var rr2 = res[r2];
        if (rr2 && rr2.name === 'meta' && rr2.idPrefixes)
          for (var p2 = 0; p2 < rr2.idPrefixes.length; p2++)
            if (String(id).indexOf(rr2.idPrefixes[p2]) === 0) ok = true;
      }
    }
    if (ok) out.push(addonBase(a[i]));
  }
  return out;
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
   the synopsis and the episode titles and summaries come from that addon, then from TMDB */
function overlayLocalText(meta, local) {
  if (!meta || !local) return;
  if (local.name) meta.name = local.name;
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
    x = byNum[v.season + ':' + v.episode];
    if (!x) continue;
    if (x.name || x.title) v.name = v.title = x.name || x.title;
    if (x.overview || x.description) v.overview = v.description = x.overview || x.description;
  }
}
window.__SC_OVERLAY_LOCAL__ = overlayLocalText;
/* the details kept on the TV are used at once only when read in the interface's language */
var META_TEXT_MARK = UI_LANG + ':2';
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
  var bases = isImdb(id) ? [CIN] : metaAddonsFor(type, id);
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
          overlayLocalText(m, a.meta);
          lsSet('beta_meta_' + k, { t: Date.now(), l: META_TEXT_MARK, meta: m });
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
  if (isImdb(id) && !/^en/i.test(UI_LANG)) {
    ask(tmdbTextUrl(type, id, true), LOCAL_META_TIMEOUT_MS);
    if (type === 'series') ask(tmdbTextUrl(type, id, false), 15000, true);
  }
  /* the addon's text first, TMDB's over it */
  function keep() {
    kept = true;
    if (episodesTimer) clearTimeout(episodesTimer);
    for (var i = 0; i < asks.length; i++) overlayLocalText(m, asks[i].meta);
    putMetaMem(k, m);
    lsSet('beta_meta_' + k, { t: Date.now(), l: META_TEXT_MARK, meta: m });
    capMetaCache(k);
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
        if (!(j && j.meta)) return tryNext();
        m = j.meta;
        settle();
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
