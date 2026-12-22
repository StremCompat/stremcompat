'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var sourceHas = require('./lib/source-check').sourceHas;

var source = fs.readFileSync(path.join(__dirname, '..', 'service', 'interface.js'), 'utf8');

function element(id) {
  var el = {
    id: id || '', className: '', style: {}, value: '', innerHTML: '', textContent: '',
    children: [], offsetHeight: 100, offsetTop: 0, parentNode: null,
    appendChild: function (child) { child.parentNode = this;this.children.push(child);return child; },
    removeChild: function () {}, insertBefore: function () {}, addEventListener: function () {},
    getElementsByClassName: function (name) {
      if (name === 'navlabel') {
        if (!this._navLabel) this._navLabel = element(this.id + '-label');
        return [this._navLabel];
      }
      return [element()];
    },
    getElementsByTagName: function () { return []; },
    querySelector: function (selector) {
      if (selector === '.navlabel') {
        if (!this._navLabel) this._navLabel = element(this.id + '-label');
        return this._navLabel;
      }
      return null;
    },
    focus: function () {}, blur: function () {}, pause: function () {}, load: function () {},
    attributes: {},
    setAttribute: function (name, value) { this.attributes[name] = String(value); },
    getAttribute: function (name) { return this.attributes[name] || null; },
    removeAttribute: function (name) { delete this.attributes[name]; }
  };
  return el;
}

function run(storage, expectedScreen, missingIds, expectedLanguage) {
  var elements = {};
  var body = element('body');
  missingIds = missingIds || {};
  function get(id) { if (missingIds[id]) return null;if (!elements[id]) elements[id] = element(id);return elements[id]; }
  var document = {
    body: body, activeElement: null,
    getElementById: get,
    createElement: function (tag) { return element(tag); },
    addEventListener: function () {}
  };
  var failure = null;
  var context = {
    document: document,
    localStorage: storage,
    location: { hash: '', reload: function () {}, replace: function () {} },
    history: { state: null, pushState: function () {}, replaceState: function () {}, back: function () {} },
    navigator: { userAgent: 'QtWebEngine/5.2.1 Chrome/38.0.2125.122 WebAppManager' },
    XMLHttpRequest: function () { this.open=function(){};this.send=function(){};this.abort=function(){};this.setRequestHeader=function(){}; },
    Image: function () { return element('img'); },
    /* short timers run at once, and so does the 7 s limit of the opening screen (no catalog answers here) */
    setTimeout: function (callback, delay) { if ((delay || 0) < 500 || delay === 7000) callback();return 1; }, clearTimeout: function () {},
    setInterval: function () { return 1; }, clearInterval: function () {},
    console: console
  };
  context.window = context;
  context.window.addEventListener = function () {};
  context.window.__SC_PHASE__ = function (phase) { context.phase = phase; };
  context.window.__SC_BOOT_ERROR__ = function (message, line) { failure = String(line) + ': ' + String(message); };
  vm.runInNewContext(source, context, { filename: 'interface.js', timeout: 2000 });
  assert.strictEqual(failure, null, failure || 'unexpected startup failure');
  assert.strictEqual(context.window.__SC_BOOT_DONE__, true);
  expectedLanguage = expectedLanguage || 'en-US';
  assert.strictEqual(context.window.__SC_UI_LANGUAGE__(), expectedLanguage, 'unexpected interface language');
  assert.strictEqual(get('chipSearch').querySelector('.navlabel').textContent, expectedLanguage === 'pt-BR' ? 'Buscar' : 'Search');
  assert.strictEqual(get('chipAddons').querySelector('.navlabel').textContent, 'Addons');
  assert.strictEqual(get('lgQrTitle').textContent, expectedLanguage === 'pt-BR' ? 'Entrar pelo celular' : 'Sign in with your phone');
  var passElement = get('lgPass');
  if (passElement) assert.strictEqual(passElement.getAttribute('placeholder'), expectedLanguage === 'pt-BR' ? 'Senha' : 'Password');
  assert.ok(get('lgLang').innerHTML.indexOf(expectedLanguage === 'pt-BR' ? 'Português (Brasil)' : 'English') >= 0, 'language picker label was not localized');
  assert.ok(/\bon\b/.test(get(expectedScreen).className), expectedScreen + ' was not shown');
  assert.strictEqual(get('boot').style.display, 'none');
  if (expectedScreen === 'scrLogin') {
    assert.ok(/\blogin\b/.test(body.className), 'login body state was not enabled');
    assert.strictEqual(get('logobg').className, '', 'login watermark was not disabled');
  } else {
    assert.ok(!/\blogin\b/.test(body.className), 'login body state leaked into authenticated UI');
  }
  return { context: context, get: get, body: body };
}

function memoryStorage(initial) {
  var values = initial || {};
  return {
    get length() { return Object.keys(values).length; },
    getItem: function (key) { return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null; },
    setItem: function (key, value) { values[key] = String(value); },
    removeItem: function (key) { delete values[key]; },
    key: function (index) { return Object.keys(values)[index] || null; }
  };
}

function emptyStorage() {
  return memoryStorage();
}

function unavailableStorage() {
  var storage = { getItem: function () { throw new Error('storage unavailable'); }, setItem: function () { throw new Error('storage unavailable'); }, key: function () { throw new Error('storage unavailable'); } };
  Object.defineProperty(storage, 'length', { get: function () { throw new Error('storage unavailable'); } });
  return storage;
}

function accountStorage() {
  return memoryStorage({
    user: JSON.stringify({ _id: 'test-user', email: 'test@example.com' }),
    authKey: JSON.stringify('test-auth-key'),
    addons: '[]',
    signedInFor40: '1'
  });
}

var firstRun = run(emptyStorage(), 'scrLogin', null, 'en-US');
/* the first start of 4.0: two questions, and skipping keeps what the TV had */
(function () {
  function setup(stored, lowMemory) {
    var data = Object.assign({}, stored), els = {}, body = { className: '' };
    var ctx = {
      TV_PROFILE: { lowMemory: !!lowMemory },
      lsRaw: function (k, d) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : d; },
      lsRawSet: function (k, v) { data[k] = String(v); },
      user: function () { return { _id: 'u' }; },
      profilePanel: { open: false },
      tx: function (k) { return k; },
      $: function (id) { return els[id] || (els[id] = { style: {}, innerHTML: '', textContent: '', appendChild: function () {} }); },
      document: { createElement: function () { return { appendChild: function () {}, style: {} }; }, body: body },
      setF: function () {},
      bodyAdd: function (n) { if ((' ' + body.className + ' ').indexOf(' ' + n + ' ') < 0) body.className = (body.className + ' ' + n).trim(); },
      bodyRemove: function (n) { body.className = (' ' + body.className + ' ').replace(' ' + n + ' ', ' ').trim(); }
    };
    /* uiLook lives with the artwork sizes it decides (data/artwork.js) */
    vm.createContext(ctx);
    ['data/artwork.js', 'core/smoothness.js', 'views/setup.js'].forEach(function (file) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', file), 'utf8'), ctx);
    });
    ctx.data = data;
    ctx.body = body;
    return ctx;
  }
  var fresh = setup({});
  fresh.setupPanel.maybeShow();
  assert.strictEqual(fresh.setupPanel.open, true, 'the first start of 4.0 did not ask anything');
  fresh.setupPanel.choose(0);
  fresh.setupPanel.choose(1);
  assert.strictEqual(fresh.data.uiMode, 'simple', 'Simple was not kept');
  assert.strictEqual(fresh.data.uiLook, 'light', 'Light was not kept');
  assert.strictEqual(fresh.setupPanel.open, false, 'the questions did not close after the second answer');
  assert.ok(/\blite\b/.test(fresh.body.className) && fresh.TV_PROFILE.lowMemory, 'Light did not take effect at once');
  var oldModern = setup({ uiLook: 'modern' });
  oldModern.applyLook();
  assert.ok(oldModern.uiLook() === 'standard' && !/lite/.test(oldModern.body.className), 'a TV that chose the removed modern look did not get the standard one');
  assert.strictEqual(setup({}).uiLook(), 'standard', 'a TV that never chose did not keep the standard look');
  var again = setup({ setupDone: '1' });
  again.setupPanel.maybeShow();
  assert.strictEqual(again.setupPanel.open, false, 'the questions came back after being answered');
  var skipped = setup({}, true);
  skipped.setupPanel.maybeShow();
  skipped.setupPanel.choose(2);
  assert.strictEqual(skipped.data.uiMode, undefined, 'skipping changed how the app is used');
  assert.strictEqual(skipped.uiLook(), 'light', 'a small TV that skipped lost its light look');
  assert.strictEqual(skipped.simpleMode(), false, 'skipping did not keep the complete mode');
  assert.strictEqual(skipped.data.setupDone, '1', 'skipping did not count as answered');
  /* motion that fits the TV: a TV that cannot keep up drops only the transitions of the standard look */
  var slowTv = setup({});
  slowTv.applyLook();
  slowTv.smooth.frames = 100; slowTv.smooth.late = 20;
  slowTv.checkCalm();
  assert.ok(!/\bcalm\b/.test(slowTv.body.className), 'a TV that keeps up lost its motion');
  slowTv.smooth.frames = 110; slowTv.smooth.late = 60;
  slowTv.checkCalm();
  assert.ok(/\bcalm\b/.test(slowTv.body.className) && slowTv.data.calmMotion === '1', 'a TV that cannot keep up kept its transitions');
  var calmLater = setup({ calmMotion: '1' });
  calmLater.applyLook();
  assert.ok(/\bcalm\b/.test(calmLater.body.className), 'the calmer motion was not kept for the next start');
  calmLater.lookChosen();
  assert.ok(!/\bcalm\b/.test(calmLater.body.className) && calmLater.data.calmMotion === '', 'choosing a look again did not measure anew');
})();
/* going back to a season returns to the episode it was left on */
(function () {
  var ctx = { detail: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'views', 'detail-episodes.js'), 'utf8'), ctx);
  var d = ctx.detail;
  d.id = 'tt3'; d.episodeMode = 'season'; d.seasonIdx = 0; d.epIdx = 6;
  d.buildEps = function () { d.eps = new Array(d.seasonIdx === 0 ? 10 : 4); d.epIdx = 0; };
  d.switchEpisodeList(function () { d.seasonIdx = 1; });
  assert.strictEqual(d.epIdx, 0, 'a season never opened did not start at its first episode');
  d.epIdx = 3;
  d.switchEpisodeList(function () { d.seasonIdx = 0; });
  assert.strictEqual(d.epIdx, 6, 'going back to a season lost the episode it was left on');
  d.switchEpisodeList(function () { d.seasonIdx = 1; });
  assert.strictEqual(d.epIdx, 3, 'the other season lost its episode');
})();
/* an episode's rating, as the metadata addon gives it, and none without one (episodes.js) */
(function () {
  var ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'data', 'episodes.js'), 'utf8'), ctx);
  assert.strictEqual(ctx.episodeRating({ rating: '7.6' }), '7.6', 'the episode rating was not shown');
  assert.strictEqual(ctx.episodeRating({ rating: 8 }), '8.0', 'a whole rating did not keep its decimal');
  assert.strictEqual(ctx.episodeRating({}), '', 'an episode without a rating showed one');
  assert.strictEqual(ctx.episodeRating({ rating: 'N/A' }), '', 'a rating that is not a number was shown');
})();
/* Continue plays the source the server still has, and offers the sources when it is gone (playback.js) */
(function () {
  var asked = [], went = [], alive = true;
  var ctx = {
    window: {}, matchingNextSource: function () {}, localStorage: { getItem: function () { return null; } },
    xhrJson: function (u, cb) { asked.push(u); cb({ alive: alive }); },
    openPlayerPage: function (u) { went.push(u); },
    appUrl: function (u) { return u; }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'data', 'playback.js'), 'utf8'), ctx);
  var gone = 0;
  ctx.playStored('?ref=abc&type=series&id=tt1&vid=tt1:1:2&back=x', 'beta#detail/series/tt1', function () { gone++; });
  assert.strictEqual(asked[0], '/streamref-alive?ref=abc', 'Continue did not ask whether its source is still there');
  assert.deepStrictEqual(went, ['/play?ref=abc&type=series&id=tt1&vid=tt1:1:2&back=' + encodeURIComponent('beta#detail/series/tt1')], 'a source still there was not played');
  alive = false;
  ctx.playStored('?ref=abc&type=series&id=tt1&vid=tt1:1:2', 'beta#detail/series/tt1', function () { gone++; });
  assert.strictEqual(went.length, 1, 'a source the server no longer has was opened, and the player went back');
  assert.strictEqual(gone, 1, 'a source the server no longer has did not offer the sources');
})();
/* the cover to the player and back: the title's picture, and gone after (opening.js) */
(function () {
  var els = { boot: element('boot'), bg: element('bg') }, went = [], shown = [];
  els.bg.className = 'on'; els.bg.style.backgroundImage = 'url("small")';
  var ctx = {
    window: {}, $: function (id) { return els[id]; }, on: function (w, n, f) { ctx.pageshow = f; }, uiLook: function () { return ctx.look || 'standard'; }, TV_PROFILE: {}, lsRaw: function (k, d) { return d; },
    location: { assign: function (u) { went.push(u); shown.push(els.boot.style.display + '|' + els.boot.className + '|' + els.boot.style.backgroundImage); } },
    setTimeout: function (f) { ctx.later = f; return 1; }, clearTimeout: function () {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ui', 'opening.js'), 'utf8'), ctx);
  ctx.openPlayerPage('/play?ref=1', 'big');
  assert.deepStrictEqual(went, ['/play?ref=1'], 'the player was not opened');
  assert.strictEqual(shown[0], '|back|url("big"),url("small")', 'the way to the player does not show the title\'s picture');
  ctx.pageshow({ persisted: true });
  assert.ok(/\bout\b/.test(els.boot.className), 'the cover does not fade');
  ctx.later();
  assert.strictEqual(els.boot.style.display + els.boot.style.backgroundImage, 'none', 'the cover stayed, or kept its picture in memory');
  ctx.look = 'light';
  ctx.openPlayerPage('/play?ref=2');
  ctx.hideCover();
  assert.strictEqual(els.boot.style.display, 'none', 'the light look waited for a fade');
})();
/* a title opens at once with what its card knew, before its metadata comes (detail.js) */
(function () {
  var els = {};
  function el(id) {
    return els[id] || (els[id] = { id: id, style: {}, textContent: '', innerHTML: '', src: '', className: '', scrollHeight: 0, clientHeight: 0 });
  }
  var ctx = {
    window: {}, $: el, BLANK_IMG: '', SCR: 'detail', Image: function () {},
    getMeta: function () {}, heroMetaHtml: function (m) { return 'meta:' + m.releaseInfo; }, esc: function (t) { return t; },
    setBg: function (u) { ctx.bg = u; }, bgOf: function () { return ''; }, bodyRemove: function () {}, TV_PROFILE: {},
    document: { addEventListener: function (n, f) { ctx.arrived = f; } }
  };
  vm.runInNewContext(['ui/text-pages.js', 'ui/skeleton.js', 'views/detail.js'].map(function (f) { return fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', f), 'utf8'); }).join('\n'), ctx);
  ctx.detail.enter({ type: 'series', id: 'tt9', preview: { name: 'Quiet Signal', releaseInfo: '2014', description: 'Plot.', background: 'https://x/bg.jpg' } });
  assert.strictEqual(els.dTitle.textContent, 'Quiet Signal', 'the title page stayed empty until its metadata came');
  assert.strictEqual(els.dDesc.textContent, 'Plot.', 'the synopsis the card knew was not shown');
  assert.strictEqual(els.dMeta.innerHTML, 'meta:2014', 'the line of facts the card knew was not shown');
  assert.strictEqual(ctx.bg, 'https://x/bg.jpg', 'the picture the card knew was not put behind');
  /* what it did not know keeps its place in grey, and keys meanwhile do not draw the title before */
  assert.ok(/skel/.test(els.dBtns.innerHTML) && /skel/.test(els.dEpsInner.innerHTML) && els.dEps.style.display === 'block', 'the buttons and episodes still loading have no place');
  assert.ok(!/skel/.test(els.dDesc.innerHTML), 'the synopsis the card knew was covered in grey');
  ctx.detail.baseMeta = 'another title';
  ctx.detail.paint();
  assert.strictEqual(els.dMeta.innerHTML, 'meta:2014', 'a key while loading drew the title seen before');
  ctx.detail.enter({ type: 'movie', id: 'tt8', preview: { name: 'No plot yet' } });
  assert.ok(/skel/.test(els.dDesc.innerHTML) && els.dEps.style.display === 'none', 'a film still loading has no grey synopsis, or has episodes');
  /* a picture comes in over its card once, never the blank one */
  var picture = { tagName: 'IMG', src: 'x', className: '', parentNode: { className: 'card' } };
  ctx.arrived({ target: picture });
  ctx.arrived({ target: picture });
  assert.strictEqual(picture.className, ' arrived', 'a picture did not come in once');
})();
/* the titles of anime catalogs: who describes them, in what form, and the page when nobody does */
(function () {
  function read(f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }
  function addon(host, manifest) { return { transportUrl: 'https://' + host + '/manifest.json', manifest: manifest }; }
  function setup(answers, addons, language) {
    var kept = {}, asked = [], els = {};
    var ctx = {
      window: {}, SCR: 'detail', PRE: 'lib_', UI_LANG: language || 'en', CIN: 'https://cinemeta', TV_PROFILE: {}, BLANK_IMG: '', ICON: {}, LIVE_TYPES: [],
      Image: function () {}, setTimeout: function () { return 1; }, clearTimeout: function () {}, kept: kept, asked: asked, els: els,
      $: function (id) { return els[id] || (els[id] = element(id)); },
      document: { createElement: function (tag) { return element(tag); }, addEventListener: function () {}, documentElement: { clientHeight: 1080 } },
      lsJson: function (k) { return kept[k] ? JSON.parse(kept[k]) : null; }, lsRaw: function (k, d) { return d; },
      lsSet: function (k, v) { kept[k] = JSON.stringify(v); },
      remoteAddons: function () { return addons || []; }, addons: function () { return addons || []; }, addonQueryFor: function () { return ''; },
      isImdb: function (id) { return /^tt/.test(id || ''); }, simpleMode: function () { return false; },
      xhrJson: function (u, cb) { asked.push(u); var j = answers[u]; cb(j || null, j ? null : 'unavailable'); },
      heroMetaHtml: function () { return ''; }, titleFacts: function () { return ''; }, esc: String, tx: function (k) { return k; }, toast: function () {},
      setBg: function () {}, bgOf: function () { return ''; }, bgSmall: function () { return ''; }, posterOf: function () { return ''; }, setF: function () {}, setImgNear: function () {}, contentWidth: function () { return 1700; },
      bodyAdd: function () {}, bodyRemove: function () {}, genreNames: function (g) { return g; }, spoilerMode: function () { return 'off'; }, watchFinished: function () { return false; },
      resumeInfoFor: function () { return null; }, resumeLabel: function (c) { return 'play ' + c.videoId; }, upNextPointer: function () { return ''; }, episodeDay: String, episodeBadge: function () { return ''; }, episodeMetaLine: function () { return ''; },
      hasRetryRequest: function () { return false; }, hasNextSourcePreference: function () { return false; },
      firstUnwatched: function (se) { return se[0] && se[0].eps[0].id; }, streamsUI: { show: function (t, i, v) { ctx.shown = v; } }
    };
    vm.runInNewContext(['service/server/title-ids.js', 'src/shared/stream-addons.js', 'src/ui/data/meta.js', 'src/ui/data/episodes.js', 'src/ui/ui/text-pages.js', 'src/ui/ui/skeleton.js', 'src/ui/views/detail.js', 'src/ui/views/detail-episodes.js'].map(read).join('\n'), ctx);
    ctx.labels = function () { return ctx.detail.btnEls.map(function (b) { return b.innerHTML.replace(/<[^>]*>/g, '').replace('undefined', ''); }).join(','); };
    return ctx;
  }
  var KITSU = 'https://anime-kitsu.strem.fun/meta/series/kitsu%3A7.json';
  function videos(n) { var v = []; for (var i = 1; i <= n; i++) v.push({ id: 'kitsu:7:' + i, season: 1, episode: i, title: 'E' + i, imdb_id: 'tt7', imdbSeason: 2, imdbEpisode: i }); return v; }

  /* a catalog that lists Kitsu ids without describing them */
  var answers = {}; answers[KITSU.replace('series', 'anime')] = { meta: { id: 'kitsu:7', type: 'series', name: 'Long', director: 'A, B', genres: 'Action, Drama', description: 'One<br><i>two</i> &amp; three', videos: videos(1421) } };
  var c = setup(answers);
  c.detail.enter({ type: 'anime', id: 'kitsu:7', preview: { name: 'Long' } });
  assert.strictEqual(c.detail.type, 'series', 'a title the catalog calls anime was not shown as a series');
  assert.strictEqual(c.detail.meta.description, 'One two & three', 'the synopsis kept its HTML');
  assert.strictEqual(c.detail.meta.genres.join('|') + c.detail.meta.director.join('|'), 'Action|DramaA|B', 'a list written as one text was not read');
  assert.strictEqual(c.labels().split(',')[0], 'play kitsu:7:1', 'an anime no installed addon describes has no way to play');
  /* 1,421 episodes in one season: a part at a time */
  assert.strictEqual(c.detail.epEls.length, 50, 'a long season drew all of its episodes at once');
  assert.strictEqual(c.detail.seasons.length, 29, 'a long season lost episodes in its parts');
  assert.ok(/1–50$/.test(c.detail.seasonEls[2].textContent), 'the part of the season is not named');
  c.detail.selectEpisode('kitsu:7:1421', true);
  assert.strictEqual(c.detail.eps[c.detail.epIdx].id, 'kitsu:7:1421', 'the last episode of a long season cannot be reached');
  assert.ok(!Object.keys(c.kept).some(function (k) { return /beta_meta_series/.test(k); }), 'a huge list of episodes filled the TV\'s storage');

  /* the resource says its own types; an empty answer leads to the next addon */
  var nami = addon('nami', { name: 'Nami', types: ['movie'], idPrefixes: ['tt'], resources: [{ name: 'meta', types: ['series'], idPrefixes: ['anilist:', 'kitsu:'] }] });
  c = setup({ 'https://nami/meta/series/anilist%3A3.json': { meta: { id: 'anilist:3', type: 'series', name: 'New', videos: [] } } }, [nami]);
  c.detail.enter({ type: 'series', id: 'anilist:3', preview: { name: 'New' } });
  assert.strictEqual(c.labels(), 'watch,playBest,similar,libraryButton', 'a series without episodes yet has nothing to press');
  assert.strictEqual(c.shown, undefined, 'a series without episodes opened its sources by itself');
  var empty = addon('empty', { name: 'E', types: ['series'], idPrefixes: ['kitsu'], resources: ['meta'] }), both = { 'https://empty/meta/series/kitsu%3A7.json': { meta: {} } };
  both[KITSU] = { meta: { id: 'kitsu:7', type: 'series', name: 'Short', videos: videos(3) } };
  c = setup(both, [empty]);
  c.detail.enter({ type: 'series', id: 'kitsu:7' });
  assert.strictEqual(c.detail.meta.name, 'Short', 'an empty answer was taken for the title');

  /* nobody describes it: the page of what the card knew, and asking again */
  c = setup({});
  c.detail.enter({ type: 'series', id: 'anilist:9', preview: { name: 'Known', poster: 'p' } });
  assert.strictEqual(c.labels(), 'retry,watch,playBest,libraryButton', 'a title nobody describes left a page with nothing to press');
  assert.strictEqual(c.els.dTitle.textContent, 'Known', 'what the card knew was lost');
  c = setup({ 'https://cinemeta/meta/series/tt9.json': { meta: { id: 'tt9', type: 'series', name: 'By IMDb', videos: [{ id: 'tt9:1:1', season: 1, episode: 1 }] } } });
  c.detail.enter({ type: 'series', id: 'tmdb:9', preview: { name: 'Known', imdb_id: 'tt9' } });
  assert.strictEqual(c.detail.id + c.detail.meta.name, 'tt9By IMDb', 'the IMDb id the catalog gave was not tried');

  /* films: a special of several parts is chosen from; the video the addon names is the one played */
  assert.strictEqual(c.titleType('movie', { type: 'movie', videos: videos(3) }), 'series', 'the parts of a film cannot be chosen');
  assert.strictEqual(c.titleType('series', { type: 'movie', videos: videos(1) }), 'movie', 'a film the catalog calls a series was not shown as a film');
  assert.strictEqual(c.filmVideo('tmdb:1', { behaviorHints: { defaultVideoId: 'tt1' } }), 'tt1', 'the video the addon names was not used');
  assert.strictEqual(c.filmVideo('tt1', { videos: [] }), 'tt1', 'a film lost its own id');

  /* in Portuguese: the synopsis and the episodes through the IMDb id, the season keeps its name */
  var pt = {}; pt[KITSU] = { meta: { id: 'kitsu:7', type: 'series', name: 'Show Season 2', description: 'English', imdb_id: 'tt7', videos: videos(2) } };
  pt['/tmdb-text?type=series&id=tt7&lang=pt-BR&brief=1'] = { meta: { name: 'Série', description: 'Português' } };
  pt['/tmdb-text?type=series&id=tt7&lang=pt-BR'] = { meta: { name: 'Série', description: 'Português', videos: [{ season: 1, episode: 1, name: 'Errado' }, { season: 2, episode: 1, name: 'Certo' }] } };
  c = setup(pt, [], 'pt-BR');
  var translated;
  c.getMeta('series', 'kitsu:7', function (m) { translated = m; });
  assert.strictEqual([translated.name, translated.description, translated.videos[0].name].join('|'), 'Show Season 2|Português|Certo', 'an anime was not translated through its IMDb id');
  /* described by another addon, without IMDb ids: Kitsu's are added */
  var plain = videos(2).map(function (v) { return { id: v.id, season: 1, episode: v.episode, title: v.title }; });
  pt['https://empty/meta/series/kitsu%3A7.json'] = { meta: { id: 'kitsu:7', type: 'series', name: 'Other', videos: plain } };
  c = setup(pt, [empty], 'pt-BR');
  c.getMeta('series', 'kitsu:7', function (m) { translated = m; });
  assert.strictEqual([translated.name, translated.description, translated.videos[0].name].join('|'), 'Other|Português|Certo', 'an anime described by another addon was not translated');
  assert.strictEqual(JSON.stringify(c.knownTwin('kitsu:7:2')), '{"type":"series","id":"tt7:2:2"}', 'the IMDb id of the episode on screen is not known');
})();
/* a long synopsis turns a page of whole lines at a time and goes back to its start after the last page (text-pages.js) */
(function () {
  var timers = [], span = { style: {}, offsetHeight: 300 };
  var el = { id: 'd', style: {}, className: '', textContent: '', scrollHeight: 300, clientHeight: 90, offsetHeight: 90 };
  Object.defineProperty(el, 'innerHTML', { set: function () { el.firstChild = span; }, get: function () { return ''; } });
  var ctx = {
    $: function () { return el; }, esc: function (t) { return t; },
    setTimeout: function (f, ms) { timers.push({ f: f, ms: ms }); return timers.length; }, clearTimeout: function () {},
    window: { getComputedStyle: function () { return { lineHeight: '30px' }; } }, Math: Math
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ui', 'text-pages.js'), 'utf8') + ';this.pages=new TextPages("d");', ctx);
  var words = new Array(61).join('word ');
  ctx.pages.show(words);
  assert.strictEqual(timers.length, 1, 'a synopsis longer than its box did not wait to turn its page');
  assert.ok(timers[0].ms >= 4000, 'the first page was not left long enough to read');
  timers.shift().f();
  assert.strictEqual(el.style.height, '90px', 'the box was not a whole number of lines');
  assert.strictEqual(span.style.transform, 'translateY(-90px)', 'the second page did not start on a whole line');
  timers.shift().f();
  timers.shift().f();
  assert.strictEqual(span.style.transform, 'translateY(-210px)', 'the last page did not end on the last line');
  assert.strictEqual(timers.length, 1, 'the last page did not wait to go back to the start');
  timers.shift().f();
  assert.strictEqual(span.style.transform, 'translateY(-0px)', 'the synopsis did not go back to its start after the last page');
  ctx.pages.show(words);
  assert.strictEqual(timers.length, 1, 'the same synopsis started over');
})();
/* the remote meter in Diagnostics: the typical and slowest answer, and late frames */
(function () {
  var frames = [], clock = 0;
  var meter = { window: {}, uiLook: function () { return 'light'; }, performance: { now: function () { return clock; } }, Date: { now: function () { return clock; } }, Math: Math,
    tx: function (k, a, b, c) { return [a, b, c].join(' '); } };
  meter.window.requestAnimationFrame = meter.requestAnimationFrame = function (f) { frames.push(f); };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'core', 'smoothness.js'), 'utf8'), meter);
  assert.strictEqual(meter.smoothnessLine(), '', 'the meter spoke before any key');
  [40, 60, 300].forEach(function (wait) {
    clock += 1000;
    meter.noteKey();
    var start = clock;
    /* the frames that answer the key, then the frame watch runs out */
    for (var f = 0; frames.length && f < 200; f++) { clock = f < 3 ? start + wait : clock + 17; frames.shift()(clock); }
  });
  assert.strictEqual(meter.smoothnessLine().split(' ').slice(0, 2).join(' '), '60 300', 'the typical and slowest answers are wrong');
})();
assert.strictEqual(typeof firstRun.context.__SC_RESUME_CHECK__, 'function', 'runtime resume recovery hook is missing');
assert.strictEqual(typeof firstRun.context.__SC_MANUAL_RECOVER__, 'function', 'manual recovery hook is missing');
assert.deepStrictEqual(JSON.parse(JSON.stringify(firstRun.context.__SC_STREAM_COMPAT__({ title: 'AV1 2160p' }))), { labels: ['AV1'], rank: 3 });
assert.deepStrictEqual(JSON.parse(JSON.stringify(firstRun.context.__SC_STREAM_COMPAT__({ title: 'Dolby Vision HDR10 HEVC Main10 DTS' }))), { labels: ['Dolby Vision', 'HEVC 10-bit', 'DTS'], rank: 0 });
var manySources = [], qualities = ['4K', '1080p', '720p', 'SD', 'Other'];
for (var si = 0; si < 80; si++) manySources.push({
  url: 'https://media.example/' + si, quality: qualities[si % qualities.length],
  seeders: 80 - si, compatRank: si % 13 === 0 ? 2 : 0, _seq: si
});
var compacted = firstRun.context.__SC_COMPACT_SOURCES__(manySources, 12);
assert.ok(compacted.items.length <= 12, 'global source budget was exceeded');
qualities.forEach(function (quality) {
  assert.ok(compacted.items.some(function (item) { return item.quality === quality; }), 'source sampling lost ' + quality);
});
/* a torrent addon with many seeded sources leaves room for a debrid addon, whose links have no seeders */
var mixedSources = [];
for (var mi = 0; mi < 90; mi++) mixedSources.push({ url: 'https://t.example/' + mi, quality: '1080p', seeders: 500 - mi, addon: 'Torrents', _seq: mi });
for (mi = 0; mi < 12; mi++) mixedSources.push({ url: 'https://d.example/' + mi, quality: '1080p', addon: 'Debrid', _seq: 100 + mi });
var mixed = firstRun.context.__SC_COMPACT_SOURCES__(mixedSources, 60).items;
assert.strictEqual(mixed.length, 60, 'the source budget was not used');
assert.ok(mixed.filter(function (item) { return item.addon === 'Debrid'; }).length >= 12, 'a debrid addon was pushed off the source list');
/* a torrent addon with hundreds of results no longer pushes a smaller addon with seeders off the list
   (only Torrentio showed): each keeps its share, and the rest still goes by rank */
var seededOnly = mixedSources.slice(0, 90).concat(mixedSources.slice(0, 40).map(function (item, n) { return { url: 'https://u.example/' + n, quality: '1080p', seeders: 10, addon: 'Other', _seq: 200 + n }; }));
var seededKept = firstRun.context.__SC_COMPACT_SOURCES__(seededOnly, 60).items;
assert.strictEqual(seededKept.filter(function (item) { return item.addon === 'Other'; }).length, 15, 'a smaller addon with seeders was pushed off the source list');
assert.strictEqual(seededKept.filter(function (item) { return item.addon === 'Torrents'; }).length, 45, 'the rest of the list did not go by rank');
assert.ok(!sourceHas(source, "location.assign('/play?u='"), 'beta player fallback leaked a source URL into browser history');
assert.ok(!sourceHas(source, 'self.poll=setInterval'), 'QR polling still allows overlapping interval requests');
assert.ok(sourceHas(source, "if(!this.series)this.addBtn(tx(simpleMode()?'sourcesButton':'watch')"), 'movie details do not expose an explicit Watch action, or the whole list in Simple');
assert.ok(sourceHas(source, 'detail.head===m&&detail.id===mediaId'), 'late detail artwork can overwrite the current title');
assert.ok(sourceHas(source, 'function queuePointerHover(target)'), 'Magic Remote hover navigation is not debounced');
assert.ok(sourceHas(source, "def.k==='__reload'"), 'Settings recovery action is not wired');
assert.ok(sourceHas(source, "$('bg2').style.backgroundImage='none'"), 'inactive backdrop texture is not released');
var episodeModel = firstRun.context.__SC_EPISODE_MODEL__([
  { id:'show:2:2',season:2,episode:2,title:'Later' },
  { id:'show:0:1',season:0,episode:1,title:'Special' },
  { id:'show:1:2',season:1,episode:2,title:'Second' },
  { id:'show:1:1',season:1,episode:1,title:'First' },
  { id:'show:2:1',season:2,episode:1,title:'Third',absoluteEpisode:101 }
]);
assert.strictEqual(episodeModel.seasons[0].n, 1, 'regular seasons were not sorted before specials');
assert.strictEqual(episodeModel.seasons[episodeModel.seasons.length-1].n, 0, 'specials were not placed last');
assert.strictEqual(episodeModel.linear.length, 4, 'specials leaked into continuous episode order');
assert.strictEqual(episodeModel.linear[0]._stremAbsolute, 1, 'continuous numbering did not start at one');
assert.strictEqual(episodeModel.linear[2]._stremAbsolute, 101, 'provider absolute episode number was not preserved');
assert.strictEqual(firstRun.context.__SC_EPISODE_INDEX__(episodeModel.linear,101),2,'overall episode lookup did not find the requested episode');
assert.strictEqual(firstRun.context.__SC_EPISODE_INDEX__(episodeModel.linear,999),-1,'overall episode lookup accepted a missing episode');
var longSeason = [];
for (var le = 0; le < 30; le++) longSeason.push({ id:'long:1:x' + le, season:1, title:'Untitled ' + le });
longSeason.push({ id:'long:1:x3', season:1, title:'Duplicate of 3' });
longSeason.unshift({ id:'long:1:2', season:1, episode:2 }, { id:'long:1:1', season:1, episode:1 });
var longModel = firstRun.context.__SC_EPISODE_MODEL__(longSeason);
assert.strictEqual(longModel.linear.length, 32, 'a video listed twice was counted twice');
assert.strictEqual(longModel.linear[0].id, 'long:1:1', 'numbered episodes did not come first');
assert.strictEqual(longModel.linear[2].id, 'long:1:x0', 'unnumbered episodes lost the order the addon sent');
assert.strictEqual(longModel.linear[31].id, 'long:1:x29', 'unnumbered episodes were reordered');
assert.strictEqual(longModel.linear[2]._stremSeasonEpisode, 3, 'an unnumbered episode reused an existing number');
assert.strictEqual(longModel.linear[31]._stremAbsolute, 32, 'overall numbering skipped or repeated an episode');
var flatModel = firstRun.context.__SC_EPISODE_MODEL__([{ id:'ch:a', title:'A' }, { id:'ch:b', title:'B' }]);
assert.strictEqual(flatModel.linear.length, 2, 'a series without seasons had no overall numbering');
assert.strictEqual(flatModel.seasons[0].n, 1, 'a series without seasons was shown as specials');
assert.ok(!sourceHas(source, 'window.prompt('),'episode jump still depends on an unsupported browser prompt');
assert.strictEqual(typeof firstRun.context.__SC_EPISODE_JUMP__,'object','in-app episode keypad is missing');
firstRun.context.__SC_EPISODE_JUMP__.show(12);
firstRun.context.__SC_EPISODE_JUMP__.press(6);
firstRun.context.__SC_EPISODE_JUMP__.press(10);
assert.strictEqual(firstRun.context.__SC_EPISODE_JUMP__.value,'70','episode keypad did not replace the suggested number and append digits');
firstRun.context.__SC_EPISODE_JUMP__.close();
var cwCard = firstRun.context.__SC_CW_CARD__;
var ep22 = 22 * 60000, movie = 120 * 60000;
var watching = cwCard({ _id:'tt5', type:'series', name:'Show', state:{ video_id:'tt5:2:5', timeOffset:10 * 60000, duration:ep22 } });
assert.strictEqual(watching.minutesLeft, 12, 'Continue Watching minutes left are wrong');
assert.strictEqual(watching.upNext, false, 'an episode in progress was treated as finished');
firstRun.context.localStorage.setItem('tvnext_tt5_tt5:2:5', 'tt5:2:6');
var done = cwCard({ _id:'tt5', type:'series', name:'Show', state:{ video_id:'tt5:2:5', timeOffset:ep22 - 90000, duration:ep22 } });
assert.strictEqual(done.upNext && done.videoId, 'tt5:2:6', 'a finished episode did not become its next episode');
assert.strictEqual(cwCard({ _id:'m', type:'movie', state:{ video_id:'m', timeOffset:movie - 10 * 60000, duration:movie } }).upNext, false, 'ten minutes before the end of a film counted as finished');
assert.strictEqual(cwCard({ _id:'c', type:'movie', state:{ video_id:'c', timeOffset:65000, duration:600000 } }).minutesLeft, 9, 'minutes left were not rounded');
var pointer = cwCard({ _id:'tt8', type:'series', name:'Other', state:{ video_id:'tt8:1:4', timeOffset:1, duration:0 } });
assert.strictEqual(pointer.upNext && pointer.videoId, 'tt8:1:4', 'the next episode set by another Stremio app was not offered');
assert.strictEqual(cwCard({ _id:'m2', type:'movie', state:{ video_id:'m2', timeOffset:1, duration:0 } }).upNext, false, 'a film at the start became an up next card');
var tagText = firstRun.context.__SC_SOURCE_TAGS__({ name:'Torrentio 4k', title:'Show.2160p.WEB-DL.DDP5.1.DV.HDR10.HEVC 24.5 GB', quality:'4K', seeders:532 }).map(function (x) { return x.t; }).join(',');
assert.strictEqual(tagText, '4K,WEB-DL,DOLBY VISION,HDR,5.1,24.5 GB,532 seeds', 'source tags were not read from the stream text');
var tagsOf = function (s) { return firstRun.context.__SC_SOURCE_TAGS__(s).map(function (x) { return x.t + ':' + (x.c || ''); }).join(','); };
assert.strictEqual(tagsOf({ name:'X', title:'Film.2023.HDCAM.x264', quality:'720p', cached:'RD' }), 'RD:cached,720p:q,CAM:warn', 'a cached source or a camera copy was not marked');
var sourceOf = firstRun.context.__SC_SOURCE_ITEM__;
assert.deepStrictEqual([sourceOf({ name:'Torrentio\n[RD+] 1080p', title:'a', url:'http://x' }).cached, sourceOf({ name:'Comet [TORBOX\u26A1]', title:'a', url:'http://x' }).cached, sourceOf({ name:'Torrentio\n[RD download]', title:'a', url:'http://x' }).cached, sourceOf({ name:'MediaFusion \u26A1', title:'a', url:'http://x' }).cached], ['RD', 'TB', '', 'debrid'], 'the debrid cache was not read from the addon\'s name');
var hi10 = sourceOf({ name:'X', title:'Anime.S01E01.1080p.Hi10P.x264', url:'http://x' });
assert.deepStrictEqual([hi10.compatRank, hi10.compatLabels.join()], [2, 'H.264 10-bit'], '10-bit H.264 was not marked as one to check, below the formats that cannot play');
var text = firstRun.context.__SC_SOURCE_TEXT__;
assert.strictEqual(text({ title:'Show.S01E01.1080p.WEB\n\uD83D\uDC64 120 \uD83D\uDCBE 1.4 GB \u2699\uFE0F ThePirateBay\n\uD83C\uDDEC\uD83C\uDDE7 / \uD83C\uDDE7\uD83C\uDDF7' }), 'Show.S01E01.1080p.WEB', 'the source text still repeats what the badges say');
var premium = firstRun.context.__SC_SOURCE_TAGS__({ name:'X', title:'Film.2160p.IMAX.REMUX.TrueHD.Atmos.7.1 60 GB', quality:'4K' }).map(function (x) { return x.t; }).join(',');
assert.strictEqual(premium, '4K,ATMOS,IMAX,REMUX,7.1,60 GB', 'Atmos, IMAX, Remux or 7.1 were not shown');
var filterIn = firstRun.context.__SC_IN_LANG_FILTER__;
assert.deepStrictEqual([filterIn({ langs:['pt-BR'] }, 'a:pt'), filterIn({ langs:[], subLangs:['pt-BR'] }, 'a:pt'), filterIn({ langs:[], subLangs:['pt-BR'] }, 's:pt'), filterIn({ langs:[], subLangs:['pt-BR'] }, 'a:none'), filterIn({ langs:['en'], subLangs:['pt-BR'] }, 's:pt')], [true, false, true, true, true], 'a source with only Portuguese subtitles was filtered as Portuguese audio');
assert.strictEqual(firstRun.context.__SC_STREAM_COMPAT__({ title:'Show.S01.1080p RAR' }).rank + '|' + firstRun.context.__SC_STREAM_COMPAT__({ title:'Show.S01.1080p.RARBG' }).rank, '4|0', 'a debrid RAR was not moved to the end, or RARBG was taken for one');
var langsOf = function (title, name) { return firstRun.context.__SC_STREAM_LANGUAGES__({ name: name || 'Torrentio', title: title }).join(','); };
assert.strictEqual(langsOf('Show.S01E01.1080p\n👤 12 💾 1.2 GB\nMulti Audio / 🇬🇧 / 🇮🇹'), 'en,it,multi', 'flags and multi audio were not read');
assert.strictEqual(langsOf('Filme.2023.1080p.WEB-DL.DUAL.5.1 Dublado'), 'pt-BR,multi', 'a Brazilian dubbed release was not detected');
assert.strictEqual(langsOf('Pelicula 1080p 🇲🇽 Latino', 'Latam'), 'es-419', 'Latin American Spanish was not detected');
assert.strictEqual(langsOf('The.Movie.2160p.WEB-DL.DDP5.1.HEVC'), '', 'a release without language words got a language');
assert.strictEqual(langsOf('Lost.Italy.Germany.1080p'), '', 'country names in a title were read as languages');
/* Audio and subtitles told apart from the name: words that name each, and Torrentio's flags,
   which are audio with Multi/Dual Audio, subtitles with Multi Subs, and past two flags only the
   first is audio (streaming rips with many subtitle tracks). Cases from real Torrentio answers. */
var languageInfo = firstRun.context.__SC_LANGUAGE_INFO__;
[  ["[Erai-raws] One Piece - 1180 [1080p CR WEBRip HEVC AAC][MultiSub]\n167 710 MB NyaaSi Multi Subs / \ud83c\uddec\ud83c\udde7 / \ud83c\udde7\ud83c\uddf7 / \ud83c\uddea\ud83c\uddf8 / \ud83c\uddeb\ud83c\uddf7 / \ud83c\udde9\ud83c\uddea", "", "en,pt-BR,es,fr,de"],
  ["Show.S01E01.1080p\nMulti Audio / \ud83c\uddec\ud83c\udde7 / \ud83c\uddee\ud83c\uddf9", "en,it,multi", ""],
  ["Filme.2023.1080p.WEB-DL.DUAL.5.1 Dublado", "pt-BR,multi", ""],
  ["Anime 1080p Multi-Subs Dual Audio / \ud83c\uddef\ud83c\uddf5 / \ud83c\uddfa\ud83c\uddf8", "ja,en,multi", "multi"],
  ["The Simpsons S19E05 1080p DSNP WEB-DL DD 5 1\n\ud83c\uddec\ud83c\udde7 / \ud83c\uddef\ud83c\uddf5 / \ud83c\uddee\ud83c\uddf9 / \ud83c\uddf5\ud83c\uddf9 / \ud83c\uddea\ud83c\uddf8 / \ud83c\uddf0\ud83c\uddf7 / \ud83c\udde8\ud83c\uddf3 / \ud83c\uddeb\ud83c\uddf7 / \ud83c\udde9\ud83c\uddea / \ud83c\uddf3\ud83c\uddf1", "en", "ja,it,pt,es,ko,zh,fr,de,nl"],
  ["I Simpson - Stagione 1-34 [720p x264 ITA E-AC3/AAC ENG E-AC3 SUB ITA ENG] MIRCrew", "en,it", "it,en"],
  ["I Simpson Stagioni 1 - 36 [1080p H264 Eng EAC3 Multisub]", "en", "multi"],
  ["Simpsons DVO (2x2) + Dub (Ukr) + Sub (rus eng)", "uk", "ru,en"],
  ["Serie.S01E01.1080p.WEB-DL.Legendado / \ud83c\uddf5\ud83c\uddf9", "", "pt-BR"],
  ["Film.2019.VOSTFR.1080p", "", "fr"],
  ["Film.2019.1080p.WEB.ESub", "", "en"],
  ["The.Movie.2023.2160p.WEB-DL.DDP5.1.HEVC", "", ""],
  ["Lost.Italy.Germany.1080p", "", ""],
  /* flags an addon labels: globe for the audio, speech balloon for the subtitles (Meteor), and Comet's */
  ["Film.2160p.mkv\n\ud83c\udf10 \ud83c\uddf7\ud83c\uddfa \ud83c\uddfa\ud83c\udde6 \ud83c\uddec\ud83c\udde7\n\ud83d\udcac \ud83c\uddfa\ud83c\udde6 \ud83c\uddec\ud83c\udde7 \ud83c\udde7\ud83c\uddf7", "ru,uk,en", "uk,en,pt-BR"],
  ["Film.1080p.mkv\n\ud83c\udf10 \ud83c\uddec\ud83c\udde7\n\ud83d\udcac \ud83c\uddec\ud83c\udde7", "en", "en"],
  ["Film.1080p.mkv\n\ud83c\udf0e/\ud83c\uddec\ud83c\udde7/\ud83c\uddea\ud83c\uddf8/\ud83c\uddf5\ud83c\uddf9", "en,es,pt", "", "[TORRENT] Comet 1080p"],
  ["Film.1080p.mkv\n\ud83c\udf0e/\ud83c\uddec\ud83c\udde7/\ud83d\udc83\ud83c\udffb", "en,es-419", "", "[TORRENT] Comet 1080p"],
  ["Pelicula [Castellano-Ingles+Subs]\n\ud83c\uddea\ud83c\uddf8\n1 GB \ud83c\udf10 Peerflix", "es,en", ""],
  ["Serie [HDTV][Spanish_English].avi", "es,en", ""],
  ["Serie HDTV S01e01 legendado PT-br\n\ud83c\uddf5\ud83c\uddf9", "", "pt-BR"],
  ["Serie.S01E01.SUBPortugu\u00eas.HDTV.PT-BR", "", "pt-BR"],
  ["Filme 1080p Dublado e Legendado PT-BR", "pt-BR", "pt-BR"],
  ["Filme.720p.LEG.mp4\n\ud83c\uddf5\ud83c\uddf9", "", "pt-BR"],
  ["Film.2024.PLDUB.720p.XviD-PT.avi\n\ud83c\udf0e/\ud83c\uddf5\ud83c\uddf9/\ud83c\uddf5\ud83c\uddf1", "pl", "", "[TORRENT] Comet 720p"],
  ["The.Italian.Job.2003.1080p", "", ""],
  ["\u6743\u529b[\u4e2d\u6587\u5b57\u5e55][1080P]", "", "zh"]
].forEach(function (sample) {
  var info = languageInfo({ name: sample[3] || 'Torrentio', title: sample[0] });
  assert.strictEqual(info.audio.join(',') + ' | ' + info.subs.join(','), sample[1] + ' | ' + sample[2], 'audio and subtitles misread for: ' + sample[0]);
});
/* a dub with few seeders survives the cut of a long list, and the same file from another addon gives
   the languages one of them does not say */
var longList = [];
for (var many = 0; many < 600; many++) longList.push({ addon: 'A', url: 'http://x/' + many, quality: '1080p', seeders: 1000 - many, langs: many > 590 ? ['pt-BR'] : ['en'], subLangs: [] });
var cutList = firstRun.context.__SC_COMPACT_SOURCES__(longList, 400).items;
assert.deepStrictEqual([cutList.length, cutList.filter(function (s) { return s.langs[0] === 'pt-BR'; }).length], [400, 9], 'the cut of a long list left out the dubs');
var sameFile = firstRun.context.__SC_COMPACT_SOURCES__([{ addon: 'A', url: 'http://x/1', quality: '1080p', seeders: 9, langs: [], subLangs: [] }, { addon: 'B', url: 'http://x/1', quality: '1080p', seeders: 1, langs: ['pt'], subLangs: ['en'] }], 400).items;
assert.strictEqual(sameFile.length + ':' + sameFile[0].langs.join() + ':' + sameFile[0].subLangs.join(), '1:pt:en', 'the languages another addon gave to the same file were lost');
assert.strictEqual(firstRun.context.__SC_BEST_SOURCE__([{ title: 'Film 1080p HDCAM', quality: '1080p', seeders: 90, langs: [] }, { title: 'Film 1080p WEB-DL', quality: '1080p', seeders: 20, langs: [], compatRank: 0, compatLabels: ['E-AC-3'] }], 'Auto', 'Auto').title, 'Film 1080p WEB-DL', 'a camera copy was taken over a release that only has a warning');
assert.strictEqual(firstRun.context.__SC_SOURCE_TAGS__({ title: '', quality: '1080p', langs: ['en', 'fr', 'pt-BR'] }, 'a:pt')[1].t, 'PT-BR \u00b7 EN +1', 'the language filtered by was left out of the badge');
/* the counts of the filter are of what the list shows, and the last source has no language */
var filterPool = [{ stored: {}, quality: 'Recent' }, { addon: 'A', quality: '4K', langs: ['pt-BR'], subLangs: ['en'] }, { addon: 'B', quality: '1080p', langs: ['pt'], subLangs: [] }, { addon: 'B', quality: '1080p', langs: ['pl'], subLangs: ['pt'] }];
var filterChoice = firstRun.context.__SC_LANGUAGE_CHOICES__(filterPool, '1080p', 'B');
assert.strictEqual(filterChoice.keys.join(), 'All,a:pt,a:pl,s:en,s:pt', 'the languages of the filter are out of order');
assert.strictEqual(filterChoice.keys.slice(1).map(function (key) { return filterChoice.counts[key]; }).join(), '1,1,0,1', 'the language counts are not those of the list shown');
assert.strictEqual(firstRun.context.__SC_ORDERED_SOURCES__(filterPool, 'All', 'a:pt', 'All').items.length + '|' + firstRun.context.__SC_ORDERED_SOURCES__(filterPool, 'All', 'All', 'All').items.length, '2|4', 'the last source stayed under a language filter');
var subTags = firstRun.context.__SC_SOURCE_TAGS__({ name: 'Torrentio', title: '1080p', quality: '1080p', langs: [], subLangs: ['en', 'pt-BR', 'es', 'multi'] });
assert.strictEqual(subTags[1].c + ':' + subTags[1].t, 'sublang:SUBS EN · PT-BR +1', 'Multi Subs flags were not tagged as subtitles');
var heroHtml = firstRun.context.__SC_HERO_META__({ runtime: '109 min', year: '2026', imdbRating: '7.8' });
assert.ok(/109 min.*2026.*7\.8.*IMDb/.test(heroHtml), 'the hero info line is out of order: ' + heroHtml);
assert.strictEqual(firstRun.context.__SC_HERO_META__({ runtime: '<b>' }).indexOf('<b>'), -1, 'hero metadata was not escaped');
var compatOf = firstRun.context.__SC_STREAM_COMPAT__;
var rarSource = compatOf({ name: 'Torrentio', title: 'Movie.2020.1080p.WEB', filename: 'Movie.2020.1080p.WEB.rar', url: 'http://127.0.0.1:11470/abc/0' });
assert.ok(rarSource.rank === 4 && rarSource.labels.indexOf('RAR') >= 0, 'a .rar source was not moved to the end with a warning');
assert.strictEqual(compatOf({ name: 'Debrid', title: 'Show pack', url: 'https://cdn.example/files/show.part1.zip?token=1' }).rank, 4, 'a .zip link was not recognised');
var rarbg = compatOf({ name: 'Torrentio', title: 'Movie.2020.1080p.WEBRip.x264-RARBG', filename: 'Movie.2020.1080p.WEBRip.x264-RARBG.mp4' });
assert.ok(rarbg.rank === 0 && rarbg.labels.indexOf('RAR') < 0, 'a RARBG release was mistaken for an archive');
var afterFail = firstRun.context.__SC_NEXT_AFTER_FAILURE__([
  { stored:'q', addon:'Last' },
  { addon:'Torrentio', name:'A', title:'broken' },
  { addon:'Torrentio', name:'B', title:'good' }
], { addon:'Torrentio', text:'A broken' });
assert.strictEqual(afterFail && afterFail.name, 'B', 'the failed source was offered again');
var afterFailLines = firstRun.context.__SC_NEXT_AFTER_FAILURE__([
  { addon:'Torrentio', name:'Torrentio\n1080p', title:'file\n2 GB' },
  { addon:'Torrentio', name:'Torrentio\n720p', title:'other' }
], { addon:'Torrentio', text:'Torrentio 1080p file 2 GB' });
assert.strictEqual(afterFailLines && afterFailLines.title, 'other', 'a source with line breaks in its name was offered again after failing');
var afterTwo = firstRun.context.__SC_NEXT_AFTER_FAILURE__([
  { addon:'Torrentio', name:'A', title:'stalled' },
  { addon:'Torrentio', name:'B', title:'broken' },
  { addon:'Torrentio', name:'C', title:'good' }
], { addon:'Torrentio', text:'B broken', failed: [{ addon:'Torrentio', text:'A stalled' }] });
assert.strictEqual(afterTwo && afterTwo.name, 'C', 'a source that failed before the last one was offered again (A, B, A)');
var newEp = firstRun.context.__SC_FIRST_NEW_EPISODE__({ videos: [
  { id:'s:1:1', season:1, episode:1, released:'2020-01-01T00:00:00Z' },
  { id:'s:2:1', season:2, episode:1, released:'2021-03-01T00:00:00Z' },
  { id:'s:2:2', season:2, episode:2, released:'2021-03-08T00:00:00Z' },
  { id:'s:0:5', season:0, episode:5, released:'2021-03-02T00:00:00Z' },
  { id:'s:2:3', season:2, episode:3, released:'2999-01-01T00:00:00Z' }
] }, { lastWatched:'2021-02-01T00:00:00Z', watchedEpisodes:['s:2:1'] });
assert.strictEqual(newEp && newEp.id, 's:2:2', 'new episodes ignored watched, special or unaired rules');
assert.strictEqual(newEp.count, 1, 'new episode count is wrong');
var mtimeMs = firstRun.context.__SC_MTIME_MS__;
assert.strictEqual(mtimeMs('2026-10-28T12:00:00.000Z'), Date.parse('2026-10-28T12:00:00.000Z'), 'an ISO library time was not read as a time');
assert.strictEqual(mtimeMs(1793000000000), 1793000000000, 'a millisecond library time from datastoreMeta was changed');
assert.ok(mtimeMs('2026-10-28T12:00:00.000Z') > mtimeMs(1700000000000), 'library times are still compared as text');
var fromBits = firstRun.context.__SC_WATCHED_FROM_BITS__;
var bitVideos = [{ id:'s:1:1', season:1, episode:1 }, { id:'s:1:2', season:1, episode:2 }, { id:'s:1:3', season:1, episode:3 }, { id:'s:0:1', season:0, episode:1 }];
assert.strictEqual(Object.keys(fromBits({ anchor:'s:1:2', alen:3, bits:[0,1,1,0] }, bitVideos)).sort().join(), 's:1:1,s:1:2', 'watched episodes from other Stremio apps were not read');
bitVideos.push({ id:'s:0:2', season:0, episode:2 });
assert.strictEqual(Object.keys(fromBits({ anchor:'s:1:2', alen:3, bits:[0,1,1,0] }, bitVideos)).sort().join(), 's:1:1,s:1:2', 'the watched field was not shifted to its anchor episode');
assert.strictEqual(Object.keys(fromBits({ anchor:'gone', alen:3, bits:[1,1,1] }, bitVideos)).length, 0, 'an unknown anchor marked episodes as watched');
var baseEpisodes={videos:[{id:'show:1:1',season:1,episode:1}]};
assert.strictEqual(firstRun.context.__SC_MERGE_EPISODES__(baseEpisodes,{videos:[{id:'show:1:1',season:1,episode:1,thumbnail:'/still.jpg',overview:'Overview'}]}),true,'metadata enrichment did not report a change');
assert.strictEqual(baseEpisodes.videos[0].thumbnail,'/still.jpg','metadata enrichment did not fill a missing thumbnail');
var nextMatch = firstRun.context.__SC_MATCH_NEXT_SOURCE__([
  { addon:'Other',quality:'1080p',title:'H264 AAC',seeders:900,compatRank:0 },
  { addon:'Torrentio',quality:'4K',title:'HEVC 10bit DDP WEB-DL',seeders:20,compatRank:0 },
  { addon:'Torrentio',quality:'4K',title:'H264 AAC',seeders:200,compatRank:0 }
],{addon:'Torrentio',quality:'4K',text:'HEVC 10bit DDP WEB-DL',compat:'HEVC 10-bit'});
assert.strictEqual(nextMatch.title,'HEVC 10bit DDP WEB-DL','next episode did not prefer the closest safe source traits');
firstRun.context.localStorage.setItem('noHistory', 'true');
firstRun.context.__SC_REMEMBER_SEARCH__('private title');
assert.ok(String(firstRun.context.localStorage.getItem('recentSearches') || '').indexOf('private title') < 0, 'a search was remembered with Do not save history on');
firstRun.context.localStorage.removeItem('noHistory');
var srvPanel = firstRun.context.__SC_SERVER_PANEL__;
srvPanel.show('http://192.168.0.5:11470', function () {});
assert.strictEqual(srvPanel.text, '192.168.0.5:11470', 'the current address was not offered for editing');
srvPanel.key(40);
assert.strictEqual(srvPanel.idx, 10, 'Down did not move one row of keys');
srvPanel.idx = 39;
srvPanel.key(39);
assert.strictEqual(srvPanel.idx, 39, 'Right left the row of keys');
srvPanel.key(40);
assert.strictEqual(srvPanel.idx, 43, 'Down did not reach the actions from the last key');
srvPanel.key(38);
assert.strictEqual(srvPanel.idx, 37, 'Up did not return to the keys from the actions');
srvPanel.idx = 0;
srvPanel.press(0);
assert.strictEqual(srvPanel.text, '192.168.0.5:114701', 'a key did not type');
srvPanel.key(55);
assert.strictEqual(srvPanel.text, '192.168.0.5:1147017', 'a number key of the remote did not type');
srvPanel.press(40);
srvPanel.press(40);
assert.strictEqual(srvPanel.text, '192.168.0.5:11470', 'Delete did not remove the last character');
srvPanel.press(41);
assert.strictEqual(srvPanel.text, '', 'Clear did not empty the address');
srvPanel.close();
var matchNext = firstRun.context.__SC_MATCH_NEXT_SOURCE__;
var pack = { addon:'Torrentio',quality:'720p',title:'Other',seeders:1,compatRank:0,bingeGroup:'torrentio|pack' };
var strongEn = { addon:'Torrentio',quality:'1080p',title:'English',seeders:900,compatRank:0,langs:['en'] };
var weakBr = { addon:'Torrentio',quality:'1080p',title:'Dublado',seeders:2,compatRank:0,langs:['pt-BR'] };
var multiAudio = { addon:'Torrentio',quality:'1080p',title:'Multi',seeders:50,compatRank:0,langs:['multi'] };
var plain = { addon:'Torrentio',quality:'1080p',title:'Plain',seeders:40,compatRank:0,langs:[] };
assert.strictEqual(matchNext([strongEn,pack],{addon:'Torrentio',quality:'1080p',binge:'torrentio|pack'}),pack,'the same release marker did not settle the next source');
assert.strictEqual(matchNext([strongEn,weakBr],{addon:'Torrentio',quality:'1080p',langs:['pt-BR']}),weakBr,'seeders beat the language being watched');
assert.strictEqual(matchNext([strongEn],{addon:'Torrentio',quality:'1080p',langs:['pt-BR']}),null,'a source in another language was chosen for the next episode');
assert.strictEqual(matchNext([plain],{addon:'Torrentio',quality:'1080p',langs:['pt-BR']}),null,'a source with no named language replaced a dub');
assert.strictEqual(matchNext([strongEn,multiAudio],{addon:'Torrentio',quality:'1080p',langs:['pt-BR']}),multiAudio,'multi audio was not accepted for a named language');
assert.strictEqual(matchNext([strongEn,plain],{addon:'Torrentio',quality:'1080p',langs:[]}),plain,'a dub replaced a source that names no language');
assert.strictEqual(matchNext([strongEn],{addon:'Torrentio',quality:'1080p'}).title,'English','an older saved preference was judged by language');
assert.strictEqual(matchNext([{ addon:'Torrentio',quality:'1080p',title:'x.rar',compatRank:4,langs:[] }],{addon:'Torrentio',quality:'1080p',langs:[]}),null,'an archive was chosen for the next episode');
(function bestSourceRules() {
  var best = firstRun.context.__SC_BEST_SOURCE__;
  var fourK = { addon: 'a', quality: '4K', compatRank: 0 };
  var unknown = { addon: 'a', quality: 'Other', compatRank: 0 };
  var low = { addon: 'a', quality: 'SD', compatRank: 0 };
  var fullHd = { addon: 'a', quality: '1080p', compatRank: 0 };
  var hevc = { addon: 'a', quality: '1080p', compatRank: 2, compatLabels: ['HEVC 10-bit'] };
  var archive = { addon: 'a', quality: '1080p', compatRank: 4 };
  var stored = { addon: 'a', stored: '?x', quality: 'Recent' };
  assert.strictEqual(best([stored, fourK, fullHd]), fullHd, '1080p did not come before 4K when no quality was asked for');
  assert.strictEqual(best([fourK]), fourK, 'the only good source was not chosen');
  var seeded720 = { addon: 'a', quality: '720p', compatRank: 0, seeders: 300 };
  var healthy1080 = { addon: 'a', quality: '1080p', compatRank: 0, seeders: 120 };
  var weak1080 = { addon: 'a', quality: '1080p', compatRank: 0, seeders: 2 };
  var cached1080 = { addon: 'a', quality: '1080p', compatRank: 0, seeders: 0, cached: 'RD' };
  assert.strictEqual(best([seeded720, healthy1080]), healthy1080, 'the most seeded 720p won over a healthy 1080p');
  assert.strictEqual(best([seeded720, weak1080]), seeded720, 'a 1080p with almost no seeders won over a healthy 720p');
  var uncounted1080 = { addon: 'a', quality: '1080p', compatRank: 0, url: 'http://127.0.0.1:11470/' + 'c'.repeat(40) + '/0' };
  assert.strictEqual(best([seeded720, uncounted1080]), seeded720, 'a torrent with no seeder count won over a healthy 720p');
  assert.strictEqual(best([seeded720, cached1080]), cached1080, 'a cached 1080p did not count as healthy');
  assert.strictEqual(best([unknown, low, fullHd]), fullHd, 'an unknown or low quality won over a known one');
  assert.strictEqual(best([unknown, hevc]), unknown, 'a warning lost to nothing better without one');
  assert.strictEqual(best([fourK, fullHd], '1080p'), fullHd, 'the quality asked for was not chosen');
  assert.strictEqual(best([unknown, low], 'SD'), low, 'a low quality asked for was not chosen');
  assert.strictEqual(best([fourK], '720p'), fourK, 'without the quality asked for, nothing was chosen');
  assert.strictEqual(best([hevc, fullHd]), fullHd, 'a source with a warning won over one without');
  assert.strictEqual(best([archive, hevc]), hevc, 'an archive was chosen over a source with a warning');
  assert.strictEqual(best([archive, stored]), null, 'something that cannot play was chosen');
  /* the text of an addon in the viewer's language over Cinemeta's, which keeps its ids */
  var cine = { id: 'tt1', name: 'The Dark Knight', description: 'EN', genres: ['Action'], videos: [{ id: 'tt1:1:1', season: 1, episode: 1, name: 'Pilot', overview: 'EN' }] };
  firstRun.context.__SC_OVERLAY_LOCAL__(cine, { name: 'Il cavaliere oscuro', description: 'IT', genres: ['Azione'], videos: [{ id: 'x', season: 1, episode: 1, name: 'Episodio pilota', overview: 'IT' }] });
  assert.deepStrictEqual([cine.name, cine.description, cine.genres[0], cine.videos[0].id, cine.videos[0].name, cine.videos[0].overview], ['Il cavaliere oscuro', 'IT', 'Action', 'tt1:1:1', 'Episodio pilota', 'IT'], 'the text in the viewer\'s language did not replace Cinemeta\'s, or the ids changed');
  var english = { addon: 'a', quality: '1080p', compatRank: 0, seeders: 1300, langs: ['en'] };
  var weakDub = { addon: 'a', quality: '1080p', compatRank: 0, seeders: 3, langs: ['pt-BR'] };
  var dub = { addon: 'a', quality: '1080p', compatRank: 0, seeders: 40, langs: ['pt-BR'] };
  assert.strictEqual(best([english, weakDub], '1080p', 'pt'), english, 'a dub with almost no seeders won over a healthy source');
  assert.strictEqual(best([english, weakDub, dub], '1080p', 'pt'), dub, 'a healthy dub did not win');
})();
(function languageFiles() {
  var english = {};
  function languageOf(tv, stored) {
    var context = { navigator: { language: tv }, localStorage: { getItem: function () { return stored || null; } } };
    require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'strings.js'), 'utf8') + ';this.lang=UI_LANG;', context);
    return context.lang;
  }
  assert.strictEqual(languageOf('pt-PT'), 'pt-BR', 'a TV in Portuguese did not open in Portuguese');
  assert.strictEqual(languageOf('fr-FR'), 'fr', 'a TV in French did not open in French');
  assert.strictEqual(languageOf('es-MX'), 'es-419', 'a TV in Mexican Spanish did not open in Latin American Spanish');
  assert.strictEqual(languageOf('es-ES'), 'es', 'a TV in Spain did not open in Spanish from Spain');
  assert.strictEqual(languageOf('ja-JP'), 'ja', 'a TV in Japanese did not open in Japanese');
  assert.strictEqual(languageOf('zh-CN'), 'zh', 'a TV in Chinese did not open in Chinese');
  assert.strictEqual(languageOf('nl-NL'), 'en-US', 'a language the app does not have did not fall back to English');
  assert.strictEqual(languageOf('pt-BR', 'de'), 'de', 'the language of the TV won over the viewer\'s choice');
  var stringsContext = { localStorage: { getItem: function () { return null; } } };
  require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'strings.js'), 'utf8'), stringsContext);
  english = stringsContext.UI_TEXT['en-US'];
  function holes(text) { return (String(text).match(/\{\d+\}/g) || []).sort().join(); }
  function compare(base, other, name) {
    Object.keys(base).forEach(function (key) {
      if (typeof base[key] === 'object') return compare(base[key], other[key] || {}, name);
      assert.ok(other[key], name + ' lacks ' + key);
      assert.strictEqual(holes(other[key]), holes(base[key]), name + ': placeholders of ' + key);
    });
  }
  Object.keys(stringsContext.UI_LANGUAGES).filter(function (code) { return !stringsContext.UI_TEXT[code]; }).forEach(function (code) {
    compare(english, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'service', 'lang', code + '.json'), 'utf8')), code);
  });
})();
/* Home's featured titles: the first catalog that answered, Left, Right, Down and OK, and nothing
   passing by itself on a TV with little memory */
(function featuredTitles() {
  function load(lowMemory) {
    var tick = null, opened = [], applied = [], els = {}, body = { className: '' };
    function title(id) { return { id: id, name: id }; }
    var ctx = {
      SCR: 'home', homeFilled: false, TV_PROFILE: { lowMemory: lowMemory }, lastIn: 0, bgv: null,
      streamsUI: { open: false }, cwMenu: { open: false },
      topNav: { active: false, focused: false, focus: function () { this.focused = true; } },
      uiLook: function () { return 'standard'; }, tx: function (k) { return k; }, bgMid: function () { return ''; },
      isImdb: function () { return false; }, prewarm: function () {}, on: function () {},
      openItem: function (it) { opened.push(it.id); },
      bodyAdd: function (c) { body.className += ' ' + c; },
      bodyRemove: function (c) { body.className = body.className.split(' ' + c).join(''); },
      $: function (id) { return els[id] || (els[id] = { style: {}, innerHTML: '', textContent: '', appendChild: function () {} }); },
      document: { createElement: function () { return {}; } },
      setInterval: function (f) { tick = f; return 1; },
      home: {
        top: true, _loadGen: 1,
        rows: [
          { items: [title('cw1'), title('cw2'), title('cw3')], wide: true },
          { items: [title('mine1'), title('mine2'), title('mine3')] },
          { catalog: {}, answered: false, items: [] },
          { catalog: {}, answered: true, items: [title('a'), title('b'), title('c'), { more: true }] }
        ],
        rowReady: function (row) { return row.items.length > 0; }, focusedItem: function () { return ctx.featuredItem(); },
        paint: function () {}, hero: function () {}, heroApply: function (it) { applied.push(it.id); }
      }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'features', 'spotlight.js'), 'utf8'), ctx);
    return { ctx: ctx, tick: function () { tick(); }, opened: opened, applied: applied, body: body };
  }
  var t = load(false);
  assert.strictEqual(t.ctx.featuredShown(), false, 'a catalog still loading was passed over');
  t.ctx.paintFeatured();
  assert.ok(t.ctx.homeWaiting() && /featured/.test(t.body.className) && /heroload/.test(t.body.className), 'the featured titles have no place while their catalog loads');
  t.ctx.home.top = false;
  assert.strictEqual(t.ctx.homeWaiting(), false, 'a key did not give the rows already there');
  t.ctx.home.top = true;
  t.ctx.homeFilled = true;
  assert.strictEqual(t.ctx.homeWaiting(), false, 'a slow first catalog held Home');
  t.ctx.homeFilled = false;
  t.ctx.home.rows[2].answered = true;
  assert.strictEqual(t.ctx.featuredShown(), true, 'the featured titles did not wait for the first catalog');
  t.ctx.home.heroItem = {};
  t.ctx.paintFeatured();
  assert.ok(!/heroload/.test(t.body.className), 'the grey title stayed over the real one');
  assert.deepStrictEqual(t.ctx.featuredItems().map(function (it) { return it.id; }), ['a', 'b', 'c'], 'Continue watching, My list or See all were featured');
  t.ctx.featuredKey(39);
  assert.strictEqual(t.applied.pop(), 'b', 'Right did not show the next title');
  assert.ok(/featured/.test(t.body.className), 'the featured look was not on');
  t.ctx.featuredKey(37);
  t.ctx.featuredKey(37);
  assert.strictEqual(t.ctx.topNav.focused, true, 'Left on the first title did not go to the menu');
  t.ctx.featuredKey(13);
  assert.deepStrictEqual(t.opened, ['a'], 'OK did not open the title shown');
  t.ctx.featured.shownAt = 0;
  t.tick();
  assert.strictEqual(t.applied.pop(), 'b', 'the next title did not pass by itself');
  t.ctx.home.rowIdx = 4;
  t.ctx.featuredKey(40);
  assert.strictEqual(t.ctx.home.rowIdx, 0, 'Down skipped to the row that was ready first');
  assert.strictEqual(t.ctx.home.top, false, 'Down did not go to the rows');
  var small = load(true);
  small.ctx.featured.shownAt = 0;
  small.tick();
  assert.strictEqual(small.applied.length, 0, 'the titles passed by themselves on a TV with little memory');
})();
/* Nuvio Collections: pinned first, a folder row per installed addon catalog, None as no genre,
   TMDB/Trakt folders kept with an unavailable tab, tiles in Nuvio's shape, and Home mixing
   collections and catalogs in the order Nuvio keeps */
(function nuvioCollections() {
  var addon = { transportUrl: 'https://a.example/manifest.json', manifest: { id: 'a', catalogs: [{ type: 'movie', id: 'top', name: 'Top' }, { type: 'anime', id: 'mal.top', name: 'Top anime' }] } };
  var homeOrder = [{ key: 'a:movie:top', enabled: true, order: 0, title: 'My top' }, { key: 'collection_c1', enabled: true, order: 1 }];
  var hidden = [];
  var ctx = {
    window: {}, CIN: 'https://cin.example', TV_PROFILE: {}, tx: function (k) { return k; }, addonBase: function () { return 'https://a.example'; }, addonQuery: function () { return ''; },
    remoteAddons: function () { return [addon]; },
    lsJson: function (k) {
      if (k === 'nuvioHome') return { items: homeOrder };
      return k === 'homeLayout' ? { hidden: hidden } : null;
    },
    nuvioCollections: function () {
      return [
        { id: 'c1', title: 'Later', folders: [{ id: 'f1', title: 'Films', tileShape: 'landscape', sources: [{ provider: 'addon', addonId: 'a', type: 'movie', catalogId: 'top', genre: 'None' }] }] },
        { title: 'Pinned', pinToTop: true, folders: [{ id: 'f2', title: 'Kids', sources: [{ provider: 'addon', addonId: 'a', type: 'movie', catalogId: 'top', genre: 'Animation' }] }, { id: 'f3', title: 'Lists', sources: [{ provider: 'trakt' }] }] },
        { id: 'p', title: 'Pack', folders: [
          { id: 'p1', title: 'Wide', tileShape: 'LANDSCAPE', sources: [{ addonId: 'a', type: 'series', catalogId: 'mal.top' }] },
          { id: 'p2', title: 'Missing', tileShape: 'POSTER', sources: [{ addonId: 'aio-metadata', type: 'movie', catalogId: 'tmdb.top' }] }
        ] }
      ];
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'data', 'catalogs.js'), 'utf8'), ctx);
  var rows = ctx.collectionTileDefs();
  assert.strictEqual(rows.map(function (r) { return r.title + ':' + r.tiles.length; }).join(), 'Pinned:2,Later:1,Pack:2', 'collections out of order');
  assert.strictEqual(rows[0].tiles[0].shape, 'square', 'a folder with no shape is not square, as in Nuvio');
  assert.strictEqual(rows[2].tiles.map(function (f) { return f.shape; }).join(), 'wide,poster', 'a pack folder lost its shape');
  assert.ok(!ctx.folderSources(rows[2].tiles[0].folder)[0].unavailable, 'a catalog kept under another type was not found');
  var missing = ctx.folderSources(rows[2].tiles[1].folder)[0];
  assert.ok(missing.unavailable && missing.missing && missing.title === 'aio-metadata', 'a folder whose addon is missing did not say so');
  assert.ok(ctx.folderView(rows[0].tiles[1].folder).sources[0].unavailable, 'a Trakt folder did not say its source is unavailable');
  assert.strictEqual(rows[1].tiles[0].shape + rows[0].tiles[0].glyph, 'wideKI', 'a tile lost its shape or its letters');
  var home = ctx.nuvioHomeOrder(rows, [{ title: 'Top', key: 'k', nkey: 'a:movie:top' }]);
  assert.strictEqual(home.map(function (h) { return h.title; }).join(), 'Pinned,My top,Later,Pack', "Home is not in Nuvio's order");
  ctx.TV_PROFILE.catalogRowsCap = 1;
  homeOrder[0].enabled = false;
  homeOrder.push({ key: 'a:anime:mal.top', enabled: true, order: 2 });
  assert.strictEqual(ctx.homeDefs().map(function (r) { return r.title; }).join(), 'Pinned,Later,Top anime · anime,Pack', 'a disabled catalog consumed the Home catalog limit');
  var kids = ctx.folderRowDefs(rows[0].tiles[0].folder)[0], films = ctx.folderRowDefs(rows[1].tiles[0].folder)[0];
  assert.strictEqual(kids.url, 'https://a.example/catalog/movie/top/genre=Animation.json', 'a folder genre was not asked of the addon');
  assert.strictEqual(films.url, 'https://a.example/catalog/movie/top.json', 'Nuvio\'s None was taken as a genre');
  hidden = ctx.boardCatalogs().map(function (r) { return r.key; });
  assert.ok(ctx.homeDefs().every(function (r) { return r.tiles; }), 'fallback catalogs replaced catalogs explicitly hidden in Home settings');
  ctx.remoteAddons = function () { return []; };
  assert.ok(ctx.homeDefs().some(function (r) { return r.key === 'cin_m_top'; }), 'collections hid the fallback catalogs when no addon catalogs were available');
  ctx.cwItems = ctx.libGridItems = function () { return []; };
  ctx.newEpisodeItems = function () { return [{ id: 'both', videoId: 'aired', fresh: true }]; };
  ctx.upcomingItems = function () {
    return [{ id: 'both', videoId: 'future', airsAt: 1 }, { id: 'soon', videoId: 'soon', airsAt: 2 }];
  };
  var episodes = ctx.homeLibraryRows();
  assert.strictEqual(episodes.length, 1, 'new and upcoming episodes must share a row');
  assert.strictEqual(episodes[0].items.map(function (it) { return it.videoId; }).join(), 'aired,soon', 'an upcoming episode duplicated or replaced a newly aired episode');
  /* a series taken out of the row stays out as an upcoming one, and a new episode watched since leaves it */
  var store = {
    beta_calendar: { at: 1, items: [{ id: 'gone', released: 9e15, videoId: 'g1' }, { id: 'kept', released: 9e15, videoId: 'k1' }] },
    newEpisodesHidden: ['gone'],
    newEpisodes: { items: [{ id: 'seen', videoId: 'seen:1:3' }, { id: 'kept', videoId: 'kept:1:2' }] },
    lib_seen: { state: { watchedEpisodes: ['seen:1:3'] } }
  };
  var epCtx = { PRE: 'lib_', TV_PROFILE: {}, window: {}, lsJson: function (k) { return store[k] || null; }, lsSet: function () {} };
  vm.runInNewContext(['new-episodes.js', 'calendar.js'].map(function (f) { return fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'data', f), 'utf8'); }).join('\n'), epCtx);
  assert.strictEqual(epCtx.upcomingItems().map(function (it) { return it.id; }).join(), 'kept', 'a series taken out of the episodes row came back as an upcoming episode');
  assert.strictEqual(epCtx.newEpisodeItems().map(function (it) { return it.id; }).join(), 'kept', 'a new episode watched since stayed in the episodes row');
})();
firstRun.context.__SC_SET_UI_LANGUAGE__('pt-BR');
assert.strictEqual(firstRun.context.__SC_UI_LANGUAGE__(), 'pt-BR');
assert.strictEqual(firstRun.context.localStorage.getItem('uiLanguage'), 'pt-BR', 'language preference was not persisted');
assert.strictEqual(firstRun.get('chipSearch').querySelector('.navlabel').textContent, 'Buscar', 'language change was not applied immediately');
run(unavailableStorage(), 'scrLogin');
run(accountStorage(), 'scrBoard');
var animeRun = run(memoryStorage({
  user: JSON.stringify({ _id: 'anime-user', email: 'anime@example.com' }),
  authKey: JSON.stringify('anime-auth-key'),
  signedInFor40: '1',
  addons: JSON.stringify([{ transportUrl: 'https://anime.example/manifest.json', manifest: { id: 'anime.test', name: 'Anime Test', catalogs: [{ type: 'anime', id: 'popular', name: 'Popular Anime' }] } }])
}), 'scrBoard');
var discoverTypes = JSON.parse(JSON.stringify(animeRun.context.__SC_DISCOVER_TYPES__()));
assert.ok(discoverTypes.some(function (type) { return type.value === 'anime' && type.label === 'Anime'; }), 'Discover did not expose an installed anime catalog type');
run(memoryStorage({ uiLanguage: 'pt-BR' }), 'scrLogin', null, 'pt-BR');
run(memoryStorage({ uiLanguage: 'unsupported-locale' }), 'scrLogin', null, 'en-US');
run(emptyStorage(), 'scrLogin', { lgEmail: true, lgPass: true });
/* genres and Cinemeta's catalog names in the interface's language; others as given (catalogs.js) */
(function () {
  var ctx = { tx: function (k) { return { genreSciFi: 'Ficção científica', genreRealityTv: 'Reality show', catPopular: 'Populares' }[k] || k; }, window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'data', 'catalogs.js'), 'utf8'), ctx);
  assert.strictEqual(ctx.genreName('Sci-Fi'), 'Ficção científica', 'a Cinemeta genre stayed in English');
  assert.strictEqual(ctx.genreName('Science Fiction'), 'Ficção científica', "a TMDB addon's genre stayed in English");
  assert.strictEqual(ctx.genreName('Reality-TV'), 'Reality show', 'a genre with a dash stayed in English');
  assert.strictEqual(ctx.genreName('Isekai'), 'Isekai', 'an unknown genre was changed');
  assert.strictEqual(ctx.catalogName('Popular'), 'Populares', "Cinemeta's catalog name stayed in English");
})();
/* Stremio's profiles as stremio-core reads them: getUser's premiumPrefs.userProfiles, a map of
   profile id to its data, the owner first; each one, the owner's too, opened with
   premiumPrefs/authenticateProfile (the owner's key, the profile, its PIN or ''), which gives its own
   key and user. A wrong PIN or an answer of another shape leaves the account as it was. */
(function stremioProfilesSwitch() {
  var owner = {
    _id: 'm', email: 'a@b.c', parent_id: null,
    premiumPrefs: { userProfiles: { k: { name: 'Kids', hasPin: true, avatar: 3 }, m: { name: 'Owner', hasPin: false } } }
  };
  function sandbox(answers) {
    var store = { authKey: 'owner-key', user: owner };
    var ctx = {
      API: 'https://api', asked: [], cleared: 0, on: function () {}, $: function () { return null; },
      isNuvioAccount: function () { return false; },
      lsJson: function (k) { return store[k]; },
      lsSet: function (k, v) { store[k] = v; },
      localStorage: { removeItem: function (k) { delete store[k]; } },
      authKey: function () { return store.authKey; },
      user: function () { return store.user; },
      tx: function (k) { return k; },
      forgetProfileData: function () { ctx.cleared++; },
      postJson: function (u, body, cb) { ctx.asked.push([u, body]); cb(answers(u, body)); }
    };
    ctx.store = store;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'views', 'profiles.js'), 'utf8') + ';this.sp=stremioProfiles;this.has=hasStremioProfiles;this.allowed=stremioAddonsAllowed;', ctx);
    return ctx;
  }
  var kid = { _id: 'k', email: 'a@b.c', parent_id: 'm' };
  var ctx = sandbox(function (u, body) {
    if (/getUser$/.test(u)) return { result: owner };
    if (body.profileId === 'k') return body.pin === '1234' ? { result: { authKey: 'kid-key', user: kid } } : { error: { message: 'wrong pin' } };
    return body.pin === '' ? { result: { authKey: 'owner-key-2', user: owner } } : { error: { message: 'no pin here' } };
  });
  assert.ok(ctx.has(), 'an account with two profiles did not ask who is watching');
  var list;
  ctx.sp.list(function (l) { list = l; });
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(list.map(function (p) { return [p.index, p.name, p.locked, p.current, p.master, p.avatar]; }))),
    [['m', 'Owner', false, true, true, ''], ['k', 'Kids', true, false, false, 'https://www.stremio.com/images/avatars/avatar-3.png']],
    'the profiles were not listed as Stremio lists them'
  );
  var result;
  ctx.sp.use(list[1], '0000', function (ok, wrong) { result = [ok, wrong]; });
  assert.deepStrictEqual(result, [false, true], 'a wrong PIN was not told apart');
  assert.strictEqual(ctx.store.authKey, 'owner-key', 'a wrong PIN changed the account');
  ctx.sp.use(list[1], '1234', function (ok) { result = ok; });
  assert.ok(result && ctx.store.authKey === 'kid-key' && ctx.store.user === kid && ctx.store.stremioMasterKey === 'owner-key' && ctx.cleared === 1, 'the profile was not opened with its own key and user');
  assert.ok(ctx.has(), 'a profile in use did not keep the way back to the others');
  ctx.sp.list(function (l) { list = l; });
  assert.strictEqual(ctx.asked[ctx.asked.length - 1][1].authKey, 'owner-key', 'the profiles were not listed with the owner key');
  assert.strictEqual(list[1].current, true, 'the profile in use was not the one marked');
  ctx.sp.use(list[0], '', function (ok) { result = ok; });
  var back = ctx.asked[ctx.asked.length - 1];
  assert.ok(/authenticateProfile$/.test(back[0]) && back[1].profileId === 'm' && back[1].pin === '', 'going back to the owner was not asked as Stremio asks it');
  assert.ok(result && ctx.store.authKey === 'owner-key-2' && ctx.store.user === owner && !('stremioMasterKey' in ctx.store), 'going back to the owner did not take its key and user');
  ctx.store.user = { _id: 'k', parent_id: 'm', premiumPrefs: { userProfiles: { k: { name: 'Kids', canManageAddons: false } } } };
  assert.strictEqual(ctx.allowed(), false, 'a profile kept from changing addons was let change them');
  ctx.store.user = owner;
  assert.strictEqual(ctx.allowed(), true, 'the owner was kept from changing addons');
  var odd = sandbox(function () { return { result: { _id: 'm', premiumPrefs: { userProfiles: [{ _id: 'x' }, { _id: 'y' }] } } }; });
  odd.sp.list(function (l) { list = l; });
  assert.strictEqual(list.length, 0, 'an answer of another shape was shown as profiles');
  assert.strictEqual(odd.store.authKey, 'owner-key', 'an answer of another shape changed the account');
})();
// ---- the app that ended without being closed (shared/run-record.js) ----
(function () {
  function start(store, now, hidden) {
    var told = [], listeners = {}, listen = function (name, fn) { listeners[name] = fn; };
    var ctx = {
      localStorage: { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = v; }, removeItem: function (k) { delete store[k]; } },
      document: { hidden: !!hidden, addEventListener: listen }, window: { addEventListener: listen },
      Date: { now: function () { return now; } }, setInterval: function () {}, told: told
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'run-record.js'), 'utf8') + ';keepRunRecord(function(){return "home"},function(w){told.push(w)});', ctx);
    return { told: told, fire: function (name, hide) { ctx.document.hidden = !!hide; listeners[name](); } };
  }
  var store = {};
  assert.strictEqual(start(store, 1000).told.length, 0, 'the first start told of an end');
  assert.deepStrictEqual(start(store, 9000).told, ['home'], 'an app that ended by itself was not told of');
  start(store, 10000).fire('pagehide');
  assert.strictEqual(start(store, 11000).told.length, 0, 'an app that was closed passed for one that ended by itself');
  start(store, 12000).fire('visibilitychange', true);
  assert.strictEqual(start(store, 13000).told.length, 0, 'an app ended in the background passed for one that ended in use');
  assert.strictEqual(start(store, 900000).told.length, 0, 'an old record passed for an end just now');
})();
/* Continue Watching coming in above moves the rows down: the focus stays on its row and card */
(function () {
  var ctx = {};
  vm.createContext(ctx);
  var loaders = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'views', 'board-loaders.js'), 'utf8');
  vm.runInContext(loaders.slice(loaders.indexOf('function rowKey'), loaders.indexOf('/* generic catalog-backed board loader')), ctx);
  function row(title, key, col, n) { return { title: title, catalog: key && { key: key }, col: col, items: new Array(n) }; }
  var before = [row('Popular', 'a', 0, 9), row('Popular', 'b', 4, 9)];
  var board = { rows: [row('Continue', '', 0, 1), row('Popular', 'a', 0, 9), row('Popular', 'b', 0, 9)] };
  ctx.restoreRowFocus(board, before, 1);
  assert.ok(board.rowIdx === 2 && board.rows[2].col === 4, 'the library coming in took the focus to another row');
  board = { rows: [row('Popular', 'a', 0, 9)] };
  ctx.restoreRowFocus(board, before, 1);
  assert.strictEqual(board.rowIdx, 0, 'a row that is gone left the focus outside the list');
})();
console.log('OK: Chromium 38 startup keeps English as the fallback, persists Brazilian Portuguese and reaches login or home.');
