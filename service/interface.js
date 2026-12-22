try{
(function(){
'use strict';
window.__SC_MAIN_PARSED__=true;
window.__SC_PHASE__('M0');
// What differs between TV platforms, LG webOS here. src/platform/tizen has the same functions;
// the build picks one folder per platform, in both the interface and the player.
/* FFmpeg and FFprobe run on this platform: reduced artwork, technical badges, seek previews
   and subtitle extraction are available */
var HAS_MEDIA_TOOLS = true;
/* where a path of the app really is; on webOS the pages come from the local server */
function appUrl(path) {
  return path;
}
/* Back on the remote, for text boxes too (where 8 is the Delete key of the keyboard) */
function isRemoteBack(k) {
  return k === 461 || k === 27;
}
function isBackKey(k) {
  return isRemoteBack(k) || k === 8;
}
/* cb(true) when the system answered, cb(false) if it did not; the service may need a moment
   more before it listens */
function startService(serviceId, cb) {
  var done = false,
    bridge = null;
  function finish(ok) {
    if (done) return;
    done = true;
    bridge = null;
    cb(ok);
  }
  try {
    if (typeof PalmServiceBridge === 'undefined') {
      finish(false);
      return;
    }
    bridge = new PalmServiceBridge();
    bridge.onservicecallback = function () {
      finish(true);
    };
    bridge.call('luna://' + serviceId + '/start', '{}');
    setTimeout(function () {
      finish(false);
    }, 2600);
  } catch (e) {
    finish(false);
  }
}
// Interface side of the LG platform.
function exitApp() {
  try {
    window.close();
  } catch (e) {}
}
/* A newer package installed by the Homebrew Channel's service, which downloads it and checks its
   checksum. onStatus(text, percent) while it works; done(ok) at the end. The TV closes the app
   while it replaces it, so on success it is opened again. */
function installUpdate(info, onStatus, done) {
  var ended = false;
  function end(ok) {
    if (ended) return;
    ended = true;
    done(ok);
  }
  try {
    if (typeof PalmServiceBridge === 'undefined' || !info.ipkUrl || !info.sha256) return end(false);
    var bridge = new PalmServiceBridge();
    bridge.onservicecallback = function (raw) {
      var r = {};
      try {
        r = JSON.parse(raw);
      } catch (e) {}
      if (r.finished) {
        end(true);
        relaunchApp();
      } else if (r.returnValue === false || r.errorText || r.errorCode) end(false);
      else if (r.statusText) onStatus(r.statusText, r.progress);
    };
    bridge.call(
      'luna://org.webosbrew.hbchannel.service/install',
      JSON.stringify({ ipkUrl: info.ipkUrl, ipkHash: info.sha256, id: 'io.github.alexesmm.legacytv' })
    );
  } catch (e) {
    end(false);
  }
}
function launchApp(id, params) {
  try {
    if (typeof PalmServiceBridge === 'undefined') return false;
    new PalmServiceBridge().call(
      'luna://com.webos.applicationManager/launch',
      JSON.stringify({ id: id, params: params || {} })
    );
    return true;
  } catch (e) {
    return false;
  }
}
function relaunchApp() {
  launchApp('io.github.alexesmm.legacytv');
}
/* where updates are installed by hand when the app cannot do it */
function openUpdater() {
  return launchApp('org.webosbrew.hbchannel');
}
/* a trailer this app cannot play opens in the TV's own YouTube app; false when it cannot */
function openYoutubeApp(videoId) {
  try {
    if (typeof PalmServiceBridge === 'undefined') return false;
    return launchApp('youtube.leanback.v4', { contentTarget: 'https://www.youtube.com/tv?v=' + videoId });
  } catch (e) {
    return false;
  }
}
/* the TV's own player can draw a subtitle track of the file, on request (player.js) */
var TV_DRAWS_SUBTITLES = true;
// Service endpoints, the build profile, viewport metrics and DOM/event helpers.
/* ================= utils ================= */
var CIN = 'https://v3-cinemeta.strem.io';
var API = 'https://api.strem.io';
/* Injected by local-server.js from the build profile; the fallback is the webOS 4 1920x1080 profile. */
var TV_PROFILE = window.__SC_PROFILE__ || {
  id: 'um4-armv7',
  serviceId: 'io.github.alexesmm.legacytv.server',
  lowMemory: false,
  sourceCap: 400,
  libraryCap: 1000,
  catalogCap: 16,
  catalogRowsCap: 24,
  discoverCap: 80
};
function $(id) {
  return document.getElementById(id);
}
function viewportWidth() {
  var d = document.documentElement;
  return Math.max(640, (d && d.clientWidth) || window.innerWidth || 1920);
}
function contentWidth() {
  var d = document.documentElement,
    h = (d && d.clientHeight) || window.innerHeight || 1080;
  return viewportWidth() - (h <= 800 ? 112 : 176);
}
function on(target, name, handler, capture) {
  if (!target) return false;
  try {
    if (typeof target.addEventListener === 'function') {
      target.addEventListener(name, handler, !!capture);
      return true;
    }
    if (typeof target.attachEvent === 'function') {
      target.attachEvent('on' + name, function () {
        handler(window.event);
      });
      return true;
    }
    target['on' + name] = handler;
    return true;
  } catch (e) {
    try {
      target['on' + name] = handler;
      return true;
    } catch (ignore) {
      return false;
    }
  }
}
function bodyHas(name) {
  return (' ' + document.body.className + ' ').indexOf(' ' + name + ' ') >= 0;
}
function bodyAdd(name) {
  if (!bodyHas(name)) document.body.className += (document.body.className ? ' ' : '') + name;
}
function bodyRemove(name) {
  document.body.className = (' ' + document.body.className + ' ')
    .replace(new RegExp(' ' + name + ' ', 'g'), ' ')
    .replace(/^\s+|\s+$/g, '');
}
// XHR helpers. Addon GETs and Stremio API POSTs go through the local bridges in local-server.js.
/* The TV's browser opens at most six connections to one address, and a stream addon can take 45 s
   to answer. Requests that may wait that long take a second lane: the same local server under its
   other loopback name (localhost for 127.0.0.1), so pages and pictures never queue behind them.
   When that name does not work on a TV, the lane is dropped for the rest of the session. */
var slowLaneOff = false;
function slowLane() {
  if (slowLaneOff || typeof location === 'undefined' || !location.port) return '';
  var other =
    location.hostname === '127.0.0.1' ? 'localhost' : location.hostname === 'localhost' ? '127.0.0.1' : '';
  return other ? location.protocol + '//' + other + ':' + location.port : '';
}
function xhrGetUrl(u, lane) {
  return /^https?:\/\//i.test(String(u || '')) ? (lane || '') + '/addon?u=' + encodeURIComponent(u) : u;
}
/* cb(json, failure, status): failure is null on success, otherwise 'timeout', 'offline'
   (the local service did not answer), 'unavailable' (HTTP error, e.g. the addon
   bridge's 502) or 'invalid' (the body was not JSON); status is the HTTP status. slow sends it by
   the second lane (slowLane). */
function xhrJson(u, cb, tmo, slow) {
  var done = false,
    lane = slow ? slowLane() : '';
  try {
    var x = new XMLHttpRequest();
    x.open('GET', xhrGetUrl(u, lane), true);
    x.onreadystatechange = function () {
      if (x.readyState === 4 && !done) {
        done = true;
        /* the other name did not reach the server: the usual way, from now on */
        if (lane && !x.status) {
          slowLaneOff = true;
          xhrJson(u, cb, tmo);
          return;
        }
        var j = null,
          failure = null;
        if (!x.status) failure = 'offline';
        else if (x.status >= 400) failure = 'unavailable';
        try {
          j = JSON.parse(x.responseText);
        } catch (e) {
          failure = failure || 'invalid';
        }
        cb(failure ? null : j, failure, x.status);
      }
    };
    x.send();
    setTimeout(function () {
      if (!done) {
        done = true;
        try {
          x.abort();
        } catch (e) {}
        cb(null, 'timeout');
      }
    }, tmo || 14000);
    return x;
  } catch (e) {
    cb(null, 'offline');
    return null;
  }
}
/* After a request failed: asks the local server whether Stremio answers at all, so the
   screen can say the TV has no connection instead of a vague error. cb(code) gets the
   network error (such as ENOTFOUND or ETIMEDOUT), or '' when Stremio is reachable or
   the local server itself did not answer. Never runs while things work. */
function checkConnection(cb) {
  xhrJson(
    '/netcheck',
    function (j) {
      cb(j && j.ok === false ? String(j.code || 'ERROR') : '');
    },
    15000
  );
}
function apiPostUrl(u) {
  var p = API + '/api/';
  return String(u || '').indexOf(p) === 0
    ? '/stremioapi?path=' + encodeURIComponent(String(u).slice(API.length))
    : u;
}
function postJson(u, body, cb, tmo) {
  var done = false;
  try {
    var x = new XMLHttpRequest();
    x.open('POST', apiPostUrl(u), true);
    x.setRequestHeader('Content-Type', 'application/json');
    x.onreadystatechange = function () {
      if (x.readyState === 4 && !done) {
        done = true;
        var j = null;
        try {
          j = JSON.parse(x.responseText);
        } catch (e) {}
        cb(j);
      }
    };
    x.send(JSON.stringify(body));
    setTimeout(function () {
      if (!done) {
        done = true;
        try {
          x.abort();
        } catch (e) {}
        cb(null);
      }
    }, tmo || 14000);
  } catch (e) {
    cb(null);
  }
}
// localStorage access that never throws (storage can be unavailable on old webOS).
function lsJson(k) {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null');
  } catch (e) {
    return null;
  }
}
function lsSet(k, v) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch (e) {}
}
function lsRaw(k, d) {
  try {
    var v = localStorage.getItem(k);
    return v == null ? d : v;
  } catch (e) {
    return d;
  }
}
function lsRawSet(k, v) {
  try {
    localStorage.setItem(k, v);
  } catch (e) {}
}
function storageKeys() {
  var out = [];
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k != null) out.push(k);
    }
  } catch (e) {}
  return out;
}
/* The saved copies of catalogs and Discover pages are good for a week; older ones are dropped,
   once a day, so the TV's storage never fills up (a full storage loses settings too) */
var CACHE_KEEP_MS = 7 * 24 * 3600 * 1000;
function pruneCaches() {
  if (Date.now() - parseInt(lsRaw('cachesPruned', '0'), 10) < 24 * 3600 * 1000) return;
  lsRawSet('cachesPruned', String(Date.now()));
  var keys = storageKeys();
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].indexOf('beta_cat_') !== 0 && keys[i].indexOf('beta_discover_v3_') !== 0) continue;
    var v = lsJson(keys[i]);
    if (!v || !v.t || Date.now() - v.t > CACHE_KEEP_MS)
      try {
        localStorage.removeItem(keys[i]);
      } catch (e) {}
  }
}
// Interface and player strings, shared by both bundles. English and Portuguese are built in; the
// others are service/lang/<code>.json, read only when chosen, so a TV holds just its own language.
/* Adding a language means adding its file and its name in UI_LANGUAGES: the interface reads it
   with tx(), the player through playerText() in src/player/strings.js. */
/* Interface language is deliberately local to the television. It does not follow
   the Stremio account and it does not change subtitle/audio preferences. English is
   the reliable first-run and fallback language; Portuguese remains an explicit choice. */
var UI_LANG_KEY = 'uiLanguage';
var UI_TEXT = {
  'en-US': {
    navSearch: 'Search',
    navHome: 'Home',
    navDiscover: 'Discover',
    navLibrary: 'Library',
    navAddons: 'Addons',
    navSettings: 'Settings',
    searchPlaceholder: 'Search movies and series',
    searchHint: 'Type with the keyboard; results appear as you type',
    searching: 'Searching…',
    noResults: 'No results for “{0}”',
    movies: 'Movies',
    series: 'Series',
    anime: 'Anime',
    movie: 'Movie',
    seriesOne: 'Series',
    other: 'Other',
    all: 'All',
    recent: 'Recent',
    recentSearches: 'Recent searches',
    seeAll: 'See all ›',
    seeAllHint: 'Open the whole catalog in Discover',
    keySpace: 'space',
    keyDelete: 'delete',
    keyClear: 'clear',
    clearHistory: 'Clear history',
    removeFromCw: 'Remove from Continue watching',
    exitTitle: 'Leave StremCompat?',
    exitSub: 'Choose an option',
    exitStay: 'Stay',
    exitLeave: 'Leave the app',
    removedFromCw: 'Removed from Continue watching',
    torrentsNeedServer: 'This TV cannot run torrents by itself. Set a server in Settings > Streaming server.',
    serverAddress: 'Address',
    serverHere: 'This TV',
    serverTitle: 'Streaming server address',
    serverHint: 'Used for torrents. Example: 192.168.0.10:11470',
    serverDelete: 'Delete',
    serverClear: 'Clear',
    serverUseTv: 'Use this TV',
    serverSave: 'Test and save',
    serverTesting: 'Testing the connection…',
    serverSaved: 'Streaming server saved',
    serverLocal: 'Using the server on this TV',
    serverInvalid: 'Check the address',
    serverUnreachable: 'No streaming server answered at this address',
    serverDisk: 'Could not save the address',
    historyGroup: 'History',
    noHistory: 'Do not save history',
    episodeAirDates: 'Air dates on episodes',
    clearSearches: 'Clear recent searches',
    clearCw: 'Clear Continue watching',
    confirmAgain: 'Press OK again to confirm',
    searchesCleared: 'Recent searches cleared',
    cwCleared: 'Continue watching cleared ({0})',
    nothingToClear: 'Nothing to clear',
    holdOkHint: 'Tip: hold OK on a title for more options',
    discoverTitle: 'Discover',
    popular: 'Popular',
    topRated: 'Top rated',
    allGenres: 'All genres',
    popularMovies: 'Popular · Movies',
    popularSeries: 'Popular · Series',
    topMovies: 'Top rated · Movies',
    topSeries: 'Top rated · Series',
    continueWatching: 'Continue watching',
    myList: 'My list',
    episodeUpdates: 'Episodes from your shows',
    newEpisodeTag: 'New · S{0} E{1}',
    cwUpNext: 'Up next · S{0} E{1}',
    cwEpisode: 'S{0} E{1}',
    cwLeft: '{0} min left',
    badgeSoon: 'Coming soon',
    badgeNew: 'New',
    emptyLibraryTitle: 'Your library is empty',
    emptyLibraryHint: 'Hold OK on any title and choose Add to Library.',
    nothingFoundHint: 'Try another catalog or genre.',
    similarEmptyHint: 'This title has no similar suggestions yet.',
    noResultsHint: 'Try another name, fewer words or the original title.',
    interfaceTextSize: 'Interface text',
    textNormal: 'Normal',
    textLarge: 'Larger',
    loadingTrailer: 'Loading trailer…',
    trailerUnavailable: 'Trailer unavailable',
    trailerInYoutube: 'Opening the trailer in the YouTube app',
    noTrailer: 'No trailer available',
    continueLabel: 'Continue',
    continueEpisode: 'Continue S{0} E{1}',
    playEpisode: 'Play S{0} E{1}',
    watch: 'Watch',
    details: 'Details',
    similarTitles: 'More like this',
    trailer: 'Trailer',
    markWatched: 'Mark as watched',
    markedWatched: 'Marked as watched',
    markUnwatched: 'Mark as unwatched',
    markedUnwatched: 'Marked as unwatched',
    markSeasonWatched: 'Mark season as watched',
    markSeasonUnwatched: 'Mark season as unwatched',
    removeLibrary: 'Remove from Library',
    addLibrary: 'Add to Library',
    removedLibrary: 'Removed from Library',
    addedLibrary: 'Added to Library',
    inLibrary: 'In Library',
    libraryButton: 'Library',
    similar: 'Similar',
    similarTo: 'More like {0}',
    nothingFound: 'Nothing found.',
    couldNotLoad: 'Could not load title',
    specials: 'Specials',
    season: 'Season {0}',
    episode: 'Episode {0}',
    seasonEpisode: 'Season {0} · Episode {1}',
    absoluteEpisode: 'Episode {0} overall',
    seasonAbsoluteEpisode: 'Season {0} · Episode {1} · Episode {2} overall',
    seasonOrder: 'By season',
    continuousOrder: 'Continuous order',
    previous: 'Previous',
    next: 'Next',
    episodeRange: 'Episodes {0}–{1}',
    goToEpisode: 'Go to episode',
    episodeNumberPrompt: 'Enter the overall episode number',
    episodeNotFound: 'Episode not found',
    jumpDelete: 'Delete',
    jumpGo: 'Go',
    jumpHint: 'Use the arrows and OK. Back cancels.',
    sources: 'Sources',
    findingSources: 'Finding sources…',
    noSources: 'No sources found.',
    noSourcesFilter: 'No sources match these filters.',
    addonsNoAnswer: 'No answer from: {0}',
    tryingNextSource: 'Trying the next source…',
    noOtherSource: 'No other source to try',
    catalogsFailed: 'No catalog could be loaded. Check the connection and your addons.',
    playBest: 'Best source',
    directedBy: 'Directed by {0}',
    sourceLanguageRow: 'Audio: {0}',
    bestAudioHint: 'Sources with {0} audio first. Subtitles are chosen later, in the player.',
    bestAudioAny: 'Any audio language. Subtitles are chosen later, in the player.',
    audioLanguageTitle: 'Audio language',
    audioLanguageSub:
      'Sources dubbed in this language come first. Subtitles are chosen later, in the player.',
    anyAudioLanguage: 'Any language',
    sourcesButton: 'All sources',
    seeDetails: 'See details',
    playingBest: 'Playing the best source: {0}',
    updateAvailable: 'StremCompat {0} is available. Update it in the Homebrew Channel.',
    updateNav: 'Update',
    updateTitle: 'StremCompat {0} is available',
    updateSub: 'It installs over this version and keeps your account and settings.',
    updateNow: 'Update now',
    updateLater: 'Later',
    updateStarting: 'Downloading the update…',
    updateProgress: 'Downloading the update… {0}%',
    updateInstalling: 'Installing the update. StremCompat will close and open again.',
    updateElsewhere: 'Could not update from here. Update StremCompat in the Homebrew Channel.',
    whatsNew: 'Updated to StremCompat {0}.',
    lastStartStopped:
      'The last time, StremCompat stopped while starting (step {0}). If it happens again, mention this step in your report.',
    setupUseQuestion: 'How do you want to use StremCompat?',
    modeSimple: 'Simple',
    modeSimpleHint: 'Only the essentials in Settings and in the player. The best source in one press.',
    modeFull: 'Complete',
    modeFullHint: 'Every option, as before.',
    setupLookQuestion: 'Which look?',
    lookLight: 'Light',
    lookLightHint: 'No effects and smaller images. Best for webOS 3 and TVs with little memory.',
    setupSkip: 'Skip',
    setupHint: 'You can change this later in Settings.',
    uiModeLabel: 'Options shown',
    uiLookLabel: 'Effects and images',
    lookStandard: 'Standard',
    lookStandardHint: 'Recommended for most TVs. The look of earlier versions.',
    providerNuvio: 'Nuvio',
    whoIsWatching: 'Who is watching?',
    profileNumber: 'Profile {0}',
    profileLocked: 'Protected with a PIN',
    addProfile: 'Add profile',
    editProfile: 'Edit profile',
    profileName: 'Name',
    profileNameNeeded: 'Give the profile a name',
    profileNotSaved: 'Could not save the profile on Nuvio',
    pinEnter: 'Enter the PIN for {0}',
    pinWrong: 'Wrong PIN',
    pinWait: 'Too many tries. Try again in {0} s',
    pinNew: 'Choose a 4-digit PIN',
    pinCurrent: 'Enter the current PIN',
    pinSet: 'Set PIN',
    pinRemove: 'Remove PIN',
    pinSaved: 'PIN saved',
    pinRemoved: 'PIN removed',
    pinNotSaved: 'Could not change the PIN on Nuvio',
    watchAgain: 'Watch again',
    retry: 'Try again',
    nothingHere: 'Nothing here yet',
    moreText: 'More',
    titleUnavailable: "This title couldn't be loaded",
    watchedShort: 'Watched',
    episodesTitle: 'Episodes',
    searchInSources: 'Search in sources',
    copyLink: 'Copy link',
    linkCopied: 'Link copied',
    openInOtherApp: 'Open in another app',
    loadingText: 'Loading…',
    sortBy: 'Sort',
    sortRecent: 'Recently added',
    sortAZ: 'Name (A–Z)',
    upcomingShort: 'Upcoming',
    emptyLibraryPhone: 'Press and hold any title and choose Add to Library.',
    phoneLoginHint: 'Sign in to see your library and addons.',
    continueInBrowser: 'Continue in the browser',
    browserApproveHint: 'Approve on the page that opens, then come back',
    phoneGroup: 'Phone',
    accentColor: 'Accent color',
    accent_violet: 'Violet',
    accent_crimson: 'Crimson',
    accent_ocean: 'Ocean',
    accent_emerald: 'Emerald',
    accent_amber: 'Amber',
    accent_rose: 'Rose',
    accent_white: 'White',
    playBestAutomatically: 'Play the best source automatically',
    playerChoice: 'Player',
    playerBuiltIn: 'Built in',
    playerExternal: 'Another app (VLC, MX Player…)',
    phoneSearchTitle: 'Search on the TV',
    phoneSearchHint: 'Scan to type the search on your phone',
    screensaverSetting: 'Screensaver',
    minutesN: '{0} minutes',
    filterCached: 'Cached',
    filterHdr: 'HDR',
    filterAtmos: 'Atmos',
    filterRemux: 'Remux',
    filterNoCam: 'No CAM',
    markSeriesWatched: 'Mark series as watched',
    markSeriesUnwatched: 'Mark series as unwatched',
    spoilersSetting: 'Spoilers',
    spoilersShow: 'Show everything',
    spoilersPictures: 'Blur unwatched pictures',
    spoilersAll: 'Hide pictures and synopses',
    spoilerHidden: 'Synopsis hidden until you watch this episode.',
    upcomingTag: 'S{0} E{1} · {2}',
    forcedSubsSetting: 'Forced subtitles only',
    skipIntroSetting: 'Skip intro and recap',
    skipOnOk: 'With OK',
    skipByItself: 'By itself',
    endsAt: 'Ends at {0}',
    nextCardHint: 'OK to play it now · Back to keep watching',
    cachedTag: 'Cached',
    audioNotPlayable: "This TV can't play this audio. Try another audio track or source.",
    addonsLeft: 'Still answering: {0}',
    notOnThisTv: "Didn't play on this TV: {0}",
    folderAddonMissing: 'Install the {0} addon in Nuvio to see this list.',
    folderLists: '{0} lists',
    folderExplore: 'OK to explore',
    discoverMaxLabel: 'Titles in Discover',
    discoverMax80: '80 (weaker TVs)',
    discoverMax200: '200 (standard)',
    discoverMax500: '500 (TVs with more memory)',
    pointerLabel: 'Magic Remote pointer',
    folderAll: 'All',
    folderSourceUnavailable: 'This source comes from TMDB or Trakt, which only Nuvio’s own app can open.',
    store_all: 'All',
    store_streams: 'Movies and series',
    store_channels: 'Channels',
    store_subtitles: 'Subtitles',
    store_catalogs: 'Catalogs',
    storeConfigure: 'Configure on your phone',
    storeConfigureHint:
      'This addon has to be set up first. Scan the code, set it up on your phone, then add it here with "Add by address" (the phone can send the address too).',
    m3uManage: 'Manage lists',
    noLists: 'No M3U list added yet',
    liveLabel: 'LIVE',
    m3uRemovedOne: 'List removed',
    m3uRefreshed: 'List updated: {0} channels',
    suggestCountry: 'Free channels from Brazil (iptv-org)',
    suggestLanguage: 'Free channels in Portuguese (iptv-org)',
    suggestWorld: 'Free channels from the whole world (iptv-org, large)',
    suggestedLists: 'Suggested lists',
    phoneTitle: 'Send to the TV',
    phoneSend: 'Send to the TV',
    phoneSent: 'Sent. You can close this page.',
    phoneInvalid: 'Paste an address starting with http:// or https://',
    phoneScan: 'Or scan with your phone, on the same Wi-Fi, and paste the address there',
    phoneUnavailable: 'The TV could not open the page for the phone. Type the address here.',
    channelSearch: 'Search channel',
    channelRecent: 'Recent',
    channelNext: 'Next: {0}',
    noChannels: 'No channels here',
    m3uListInfo: '{0} channels · updated {1}',
    m3uRefreshAll: 'Update the lists now',
    removeListConfirm: 'Press OK again to remove this list',
    organizeCatalogs: 'Organize catalogs',
    rowsHint: 'OK on a name to move it with up and down. Right to show or hide it.',
    rowShown: 'Shown',
    rowHidden: 'Hidden',
    noRows: 'Install addons with catalogs to organize Home.',
    addonStore: 'Addon store',
    addAddon: 'Add by address',
    addonUrlHint: 'Type or paste the addon address (manifest.json)',
    addonInstalled: 'Addon installed',
    addonRemoved: 'Addon removed',
    addonNotChanged: 'Could not change the addons on your account',
    installAddon: 'Install',
    removeAddon: 'Remove',
    removeAddonConfirm: 'Press OK again to remove',
    storeUnavailable: 'The store did not answer. Try again later.',
    addonsHint: 'Addons are saved on your account and show up on every device.',
    profilesHint: 'OK chooses · Down edits the profile',
    profilesHintStremio: 'OK chooses · Profiles are managed in Stremio on the phone or the web',
    addonsProfileLocked: "This profile cannot change addons; the account's owner can allow it in Stremio",
    profileEditHint: 'OK on the name opens the keyboard · Back returns',
    hideNewEpisodes: 'Hide from Episodes from your shows',
    newEpisodesHidden: 'This series no longer appears in Episodes from your shows',
    showHiddenNewEpisodes: 'Bring back series removed from New episodes',
    newEpisodesShown: '{0} series back in New episodes',
    save: 'Save',
    cancel: 'Cancel',
    saving: 'Saving…',
    nuvioProfile: 'Nuvio profile',
    profilesUnavailable: 'Could not read the Nuvio profiles',
    becauseYouWatched: 'Because you watched {0}',
    syncSiteNote: 'Copy addons and library between Stremio and Nuvio: addons-sync.vercel.app',
    recommendedSource: 'Likely the best choice',
    pressOkRetry: 'Press OK to try again',
    noConnection:
      "Can't reach Stremio. Check the TV's internet connection. If other apps work, turn off IPv6 in the TV's network settings. ({0})",
    noConnectionShort: 'No connection to Stremio',
    evNoNetwork: 'Stremio could not be reached',
    evAppEnded: 'The app ended without being closed',
    lastSource: 'Last source',
    continuePlayback: 'Continue playback',
    sameSource: 'The same source used previously',
    seeders: 'seeders',
    seedsTag: '{0} seeds',
    compatibilityCheck: 'Check compatibility: {0}',
    sourcePrepareFailed: 'Could not prepare this source. Please try again.',
    runtimeRestoring: 'Restoring the local service…',
    runtimeUnavailable: 'Could not restore the local service',
    interfaceGroup: 'Interface',
    interfaceLanguage: 'Interface language',
    english: 'English',
    portugueseBrazil: 'Português (Brasil)',
    maintenanceGroup: 'Recovery',
    reloadApp: 'Reload StremCompat',
    diagnostics: 'Diagnostics',
    diagLoading: 'Reading…',
    diagUnavailable: 'The local service did not answer',
    diagServer: 'Local server: {0} MB in use (JS {1} MB) · running for {2} min',
    diagTv: 'Television: {0} MB free of {1} MB · CPU load {2}',
    diagDisk: 'Storage: {0} MB free of {1} MB',
    diagStreaming: 'Streaming server: {0}',
    diagStreamFailed: 'not available ({0})',
    torrentsUnavailable:
      'The torrent engine is not available on this TV. Debrid and direct sources still work.',
    diagEngineReady: 'Ready, starts with the first torrent',
    torrentsNoRoom: 'Not enough free space on the TV for torrents. Debrid and direct sources still work.',
    assStyle: 'Keep the position, italics and colours of the file',
    diagOnUsb: 'on the USB drive',
    diagCache: 'cache {0} of {1} MB',
    clearTorrentCache: 'Clear torrent cache',
    torrentsOnUsb: 'Always keep torrents on the USB drive',
    cacheCleared: '{0} MB of torrent cache cleared',
    cacheInUse: 'A torrent is playing. Try again when it stops.',
    testConnection: 'Test connection',
    testingConnection: 'Testing the connection…',
    connectionLatency: 'Stremio answers in {0} ms',
    connectionSpeed: 'last source {0} Mbit/s ({1})',
    connectionFailed: 'Stremio did not answer ({0})',
    diagRunning: 'running',
    diagStopped: 'stopped',
    diagInterface: 'Interface: {0} MB of JS · Home on screen in {1} s · catalogs in {2} s',
    diagPeak: 'Since start: local server peak {0} MB · lowest TV free memory {1} MB',
    diagRemote: 'Remote: {0} ms typical · {1} ms slowest · {2} % of frames late',
    diagRecent: 'Recent problems:',
    diagNoProblems: 'No problems recorded since start',
    evMediaError: 'Source would not play',
    evSlowStart: 'Source was slow to start, retried',
    evPrepareFailed: 'Source could not be prepared',
    evPlayRejected: 'Playback was refused',
    evAddonDown: 'Addon did not answer',
    reloadingApp: 'Reloading StremCompat…',
    supportGroup: 'Support',
    supportCoffee: 'Buy me a coffee',
    supportText:
      'StremCompat is free and made by one person. If it helps you, a coffee keeps it going. Scan the code with your phone:',
    preferredQuality: 'Preferred quality',
    qualityAsk: 'Ask',
    whichQuality: 'Which quality?',
    preferredLanguage: 'Audio language of sources',
    anyLanguage: 'Any',
    langFilter: 'Audio: {0}',
    subsFilter: 'Subtitles: {0}',
    langChipAll: 'Filter by language',
    langFilterTitle: 'Filter by language',
    langFilterSub:
      'Audio: the source has sound in that language. Subtitles: it has subtitles in it inside. Many sources do not say their language.',
    filterByAudio: 'By audio',
    filterBySubs: 'By embedded subtitles',
    clearLangFilter: 'Remove the filter (show all sources)',
    langOther: 'Not stated',
    subsTag: 'SUBS',
    automatic: 'Automatic',
    subtitlesGroup: 'Subtitles',
    subtitleLookGroup: 'Subtitle style',
    torrentsGroup: 'Torrents',
    subtitlePreview: 'Subtitle example',
    optionsAll: 'All',
    optionsEssential: 'Only the essential ones',
    subtitleSize: 'Subtitle size',
    defaultLanguage: 'Default language',
    backupLanguage: 'Backup language',
    subtitleColor: 'Subtitle color',
    subtitleOutline: 'Subtitle outline',
    subtitleBackground: 'Subtitle background',
    embeddedSubtitles: 'Embedded subtitles',
    audioGroup: 'Audio',
    autoAudio: 'Select audio automatically',
    defaultAudio: 'Default audio language',
    playbackGroup: 'Playback',
    seekInterval: 'Seek interval',
    nextEpisode: 'Play next episode',
    backgroundTrailers: 'Background trailers',
    scrubPreview: 'Seek preview',
    addonsGroup: 'Addons',
    addonsHelp: 'Addons synchronized with your Stremio account',
    syncAddons: 'Sync addons now',
    syncShort: 'Sync',
    noAddons: 'No addons are installed in this account.',
    accountGroup: 'Account',
    signOut: 'Sign out',
    disabled: 'Disabled',
    enabled: 'Enabled',
    white: 'White',
    yellow: 'Yellow',
    cyan: 'Cyan',
    green: 'Green',
    lightGray: 'Light gray',
    black: 'Black',
    none: 'None',
    solid: 'Solid',
    transparent: 'Transparent',
    light: 'Light',
    thin: 'Thin',
    normal: 'Normal',
    thick: 'Thick',
    subtitleOutlineWidth: 'Subtitle outline width',
    subtitleShadow: 'Subtitle shadow',
    subtitlePosition: 'Subtitle position',
    subtitleOpacity: 'Subtitle opacity',
    subtitleNoSdh: 'Hide sounds and speaker names',
    tmdbNotice: 'This product uses the TMDB API but is not endorsed or certified by TMDB',
    low: 'Low',
    middle: 'Middle',
    high: 'High',
    extractRecommended: 'Extract (recommended)',
    tvNative: 'TV native',
    french: 'French',
    spanish: 'Spanish',
    italian: 'Italian',
    german: 'German',
    arabic: 'Arabic',
    russian: 'Russian',
    turkish: 'Turkish',
    polish: 'Polish',
    dutch: 'Dutch',
    swedish: 'Swedish',
    greek: 'Greek',
    romanian: 'Romanian',
    czech: 'Czech',
    danish: 'Danish',
    finnish: 'Finnish',
    norwegian: 'Norwegian',
    hungarian: 'Hungarian',
    bulgarian: 'Bulgarian',
    ukrainian: 'Ukrainian',
    serbian: 'Serbian',
    croatian: 'Croatian',
    slovak: 'Slovak',
    slovenian: 'Slovenian',
    hebrew: 'Hebrew',
    hindi: 'Hindi',
    japanese: 'Japanese',
    korean: 'Korean',
    chinese: 'Chinese',
    connectedAccount: 'Connected account',
    freeAccount: 'Free account',
    nuvioAccountLabel: 'Nuvio account',
    premiumUntil: 'Premium until {0}',
    settingsHint: 'Press OK to edit · Left returns to the menu',
    settingsEditing: 'Left/Right changes · OK confirms · Back cancels',
    syncing: 'Syncing…',
    addonsUpdated: 'Addons updated',
    addonsCurrent: 'Addons are already up to date',
    signingOut: 'Signing out…',
    phoneSignIn: 'Sign in with your phone',
    scanCode: 'Scan the code with your camera',
    generatingCode: 'Generating code',
    emailSignIn: 'Or use your email',
    email: 'Email',
    password: 'Password',
    keyboardSpace: 'Space',
    keyboardDone: 'Done',
    navCalendar: 'Calendar',
    calendarEmpty: 'No episodes of your series in the coming weeks',
    calendarToday: 'Today',
    calendarTomorrow: 'Tomorrow',
    navChannels: 'Channels',
    channelsEmpty: 'No channels yet: install an addon with TV channels, or add an M3U list in Settings',
    m3uAdd: 'Add an M3U list',
    m3uRemove: 'Remove the M3U lists',
    m3uAddress: 'Address of the M3U list',
    m3uAdded: 'List added: {0} channels',
    m3uFailed: 'Could not read that list',
    m3uRemoved: 'M3U lists removed',
    liveNow: 'Now',
    updateDownloading: 'Downloading the update…',
    updateFailed: 'The update could not be installed: {0}',
    signIn: 'Sign in',
    qrUnavailable: 'QR unavailable — use email',
    waitingPhone: 'Waiting for your phone',
    usePhoneCode: 'Use the access code on your phone',
    enterCredentials: 'Enter your email and password',
    signingIn: 'Signing in',
    signInFailed: 'Could not sign in',
    accountNote: 'No account? Create one for free at stremio.com/register or nuvio.tv',
    unofficialNote: 'Unofficial client. Not affiliated with Stremio, Nuvio or LG.',
    accountConnected: 'Account connected! Loading',
    genreAction: 'Action',
    genreComedy: 'Comedy',
    genreSciFi: 'Sci-Fi',
    genreDrama: 'Drama',
    genreHorror: 'Horror',
    genreAdventure: 'Adventure',
    genreAnimation: 'Animation',
    genreBiography: 'Biography',
    genreCrime: 'Crime',
    genreDocumentary: 'Documentary',
    genreFamily: 'Family',
    genreFantasy: 'Fantasy',
    genreHistory: 'History',
    genreMystery: 'Mystery',
    genreRomance: 'Romance',
    genreSport: 'Sport',
    genreThriller: 'Thriller',
    genreWar: 'War',
    genreWestern: 'Western',
    genreRealityTv: 'Reality TV',
    genreTalkShow: 'Talk show',
    genreGameShow: 'Game show',
    genreMusic: 'Music',
    genreNews: 'News',
    genreKids: 'Kids',
    genreSoap: 'Soap',
    genreTvMovie: 'TV movie',
    genreActionAdventure: 'Action & Adventure',
    genreSciFiFantasy: 'Sci-Fi & Fantasy',
    genreWarPolitics: 'War & Politics',
    catPopular: 'Popular',
    catNew: 'New',
    catFeatured: 'Featured',
    player: {
      paused: 'Paused',
      nextEpisode: 'Next episode',
      playNext: 'Play next',
      playNextIn: 'Next episode in {0}',
      sourceFailed: 'This source could not be played',
      tryAnother: 'Try another source',
      failHint: 'OK: try another · Back: leave',
      countdownHint: 'OK: play now · Back: cancel',
      stillWatching: 'Are you still watching?',
      keepWatching: 'Continue watching',
      dismissHint: 'Up: select · Back: dismiss',
      liked: 'Liked this?',
      similar: 'Watch something similar',
      findSimilar: 'Find similar',
      playbackError: 'Playback error',
      retrying: 'Retrying this source…',
      resuming: 'Resuming from ',
      restartHint: 'OK: start over',
      fromStart: 'Playing from the start',
      nextLoading: 'Next episode…',
      moreLanguages: 'More languages',
      higher: 'Move up',
      lower: 'Move down',
      opacity: 'Opacity',
      episodes: 'Episodes',
      chapters: 'Chapters',
      files: 'Files in this torrent',
      picture: 'Picture',
      pictureFit: 'Whole picture',
      pictureZoom: 'Fill the screen',
      skipIntro: 'Skip intro',
      skipRecap: 'Skip recap',
      skipCredits: 'Skip credits',
      skipToPostCredits: 'Skip to the scene after the credits',
      audioSubs: 'Audio and subtitles',
      sources: 'Sources',
      speed: 'Speed',
      speedRefused: 'This TV does not change the speed of this video',
      subtitlesReady: 'Subtitles ready',
      subtitleFailed: 'Subtitle extraction failed',
      nativeSubs: 'Native subtitles on',
      tvDrawsSubs: 'Read by the TV: this file is too heavy to extract from',
      noNative: 'No native track — extracting…',
      preparingSubs: 'Preparing subtitles…',
      loadingSubtitle: 'Loading subtitles…',
      noHistoryOn: 'History is not being saved',
      noEmbedded: 'No embedded subtitles',
      defaultAudio: 'Default',
      off: 'Off',
      embedded: 'Embedded',
      external: 'External',
      selected: 'Selected',
      settings: 'Settings',
      audio: 'Audio',
      subtitles: 'Subtitles',
      none: 'None',
      readingTracks: 'Reading tracks…',
      tracksStillLoading: 'The file is still loading. Try again in a few seconds.',
      tryAgain: 'Try again',
      style: 'Style',
      delay: 'Delay',
      later: 'Later (+0.1s)',
      earlier: 'Earlier (-0.1s)',
      reset: 'Reset',
      bigger: 'Text bigger',
      smaller: 'Text smaller',
      colour: 'Colour',
      background: 'Background',
      on: 'On',
      white: 'White',
      yellow: 'Yellow',
      cyan: 'Cyan',
      green: 'Green',
      lightGray: 'Light gray',
      outlineWidth: 'Outline',
      thin: 'Thin',
      normal: 'Normal',
      thick: 'Thick',
      shadow: 'Shadow',
      syncByEar: 'Sync by ear: press OK when you hear a line',
      syncNowSee: 'Now press OK when its subtitle appears',
      couldNotResume: 'Could not resume playback',
      controlUnavailable: 'Playback control unavailable',
      inactive: 'Playback paused while the TV was inactive',
      restoring: 'Restoring the local service…',
      restoreFailed: 'Could not restore the local service',
      ready: 'Subtitles ready',
      loaded: 'Subtitles loaded',
      extracting: 'extracting'
    }
  },
  'pt-BR': {
    navSearch: 'Buscar',
    navHome: 'Início',
    navDiscover: 'Descobrir',
    navLibrary: 'Biblioteca',
    navAddons: 'Addons',
    navSettings: 'Ajustes',
    searchPlaceholder: 'Buscar filmes e séries',
    searchHint: 'Digite pelo teclado; os resultados aparecem enquanto você digita',
    searching: 'Buscando…',
    noResults: 'Nenhum resultado para “{0}”',
    movies: 'Filmes',
    series: 'Séries',
    anime: 'Anime',
    movie: 'Filme',
    seriesOne: 'Série',
    other: 'Outras',
    all: 'Todas',
    recent: 'Recente',
    recentSearches: 'Buscas recentes',
    seeAll: 'Ver tudo ›',
    seeAllHint: 'Abrir o catálogo completo em Descobrir',
    keySpace: 'espaço',
    keyDelete: 'apagar',
    keyClear: 'limpar',
    clearHistory: 'Limpar histórico',
    removeFromCw: 'Remover de Continuar assistindo',
    exitTitle: 'Sair do StremCompat?',
    exitSub: 'Escolha uma opção',
    exitStay: 'Continuar no app',
    exitLeave: 'Sair do app',
    removedFromCw: 'Removido de Continuar assistindo',
    torrentsNeedServer:
      'Esta TV não roda torrents sozinha. Defina um servidor em Configurações > Servidor de streaming.',
    serverAddress: 'Endereço',
    serverHere: 'Esta TV',
    serverTitle: 'Endereço do servidor de streaming',
    serverHint: 'Usado para torrents. Exemplo: 192.168.0.10:11470',
    serverDelete: 'Apagar',
    serverClear: 'Limpar',
    serverUseTv: 'Usar esta TV',
    serverSave: 'Testar e salvar',
    serverTesting: 'Testando a conexão…',
    serverSaved: 'Servidor de streaming salvo',
    serverLocal: 'Usando o servidor desta TV',
    serverInvalid: 'Confira o endereço',
    serverUnreachable: 'Nenhum servidor de streaming respondeu nesse endereço',
    serverDisk: 'Não foi possível salvar o endereço',
    historyGroup: 'Histórico',
    noHistory: 'Não salvar histórico',
    episodeAirDates: 'Datas de exibição nos episódios',
    clearSearches: 'Limpar buscas recentes',
    clearCw: 'Limpar Continuar assistindo',
    confirmAgain: 'Pressione OK de novo para confirmar',
    searchesCleared: 'Buscas recentes apagadas',
    cwCleared: 'Continuar assistindo limpo ({0})',
    nothingToClear: 'Nada para limpar',
    holdOkHint: 'Dica: segure OK em um título para mais opções',
    discoverTitle: 'Descobrir',
    popular: 'Populares',
    topRated: 'Mais bem avaliados',
    allGenres: 'Todos os gêneros',
    popularMovies: 'Populares · Filmes',
    popularSeries: 'Populares · Séries',
    topMovies: 'Mais bem avaliados · Filmes',
    topSeries: 'Mais bem avaliadas · Séries',
    continueWatching: 'Continuar assistindo',
    myList: 'Minha lista',
    episodeUpdates: 'Episódios das suas séries',
    newEpisodeTag: 'Novo · T{0} E{1}',
    cwUpNext: 'Próximo · T{0} E{1}',
    cwEpisode: 'T{0} E{1}',
    cwLeft: 'faltam {0} min',
    badgeSoon: 'Em breve',
    badgeNew: 'Novo',
    emptyLibraryTitle: 'Sua biblioteca está vazia',
    emptyLibraryHint: 'Segure OK em qualquer título e escolha Adicionar à Biblioteca.',
    nothingFoundHint: 'Tente outro catálogo ou gênero.',
    similarEmptyHint: 'Este título ainda não tem sugestões parecidas.',
    noResultsHint: 'Tente outro nome, menos palavras ou o título original.',
    interfaceTextSize: 'Texto da interface',
    textNormal: 'Normal',
    textLarge: 'Maior',
    loadingTrailer: 'Carregando trailer…',
    trailerUnavailable: 'Trailer indisponível',
    trailerInYoutube: 'Abrindo o trailer no app do YouTube',
    noTrailer: 'Trailer indisponível',
    continueLabel: 'Continuar',
    continueEpisode: 'Continuar T{0} E{1}',
    playEpisode: 'Assistir T{0} E{1}',
    watch: 'Assistir',
    details: 'Detalhes',
    similarTitles: 'Ver títulos parecidos',
    trailer: 'Trailer',
    markWatched: 'Marcar como assistido',
    markedWatched: 'Marcado como assistido',
    markUnwatched: 'Marcar como não assistido',
    markedUnwatched: 'Marcado como não assistido',
    markSeasonWatched: 'Marcar temporada como assistida',
    markSeasonUnwatched: 'Marcar temporada como não assistida',
    removeLibrary: 'Remover da Biblioteca',
    addLibrary: 'Adicionar à Biblioteca',
    removedLibrary: 'Removido da Biblioteca',
    addedLibrary: 'Adicionado à Biblioteca',
    inLibrary: 'Na Biblioteca',
    libraryButton: 'Biblioteca',
    similar: 'Parecidos',
    similarTo: 'Parecidos com {0}',
    nothingFound: 'Nada encontrado.',
    couldNotLoad: 'Não foi possível carregar o título',
    specials: 'Especiais',
    season: 'Temporada {0}',
    episode: 'Episódio {0}',
    seasonEpisode: 'Temporada {0} · Episódio {1}',
    absoluteEpisode: 'Episódio geral {0}',
    seasonAbsoluteEpisode: 'Temporada {0} · Episódio {1} · Episódio geral {2}',
    seasonOrder: 'Por temporada',
    continuousOrder: 'Ordem contínua',
    previous: 'Anterior',
    next: 'Próximo',
    episodeRange: 'Episódios {0}–{1}',
    goToEpisode: 'Ir para episódio',
    episodeNumberPrompt: 'Digite o número geral do episódio',
    episodeNotFound: 'Episódio não encontrado',
    jumpDelete: 'Apagar',
    jumpGo: 'Ir',
    jumpHint: 'Use as setas e OK. Voltar cancela.',
    sources: 'Fontes',
    findingSources: 'Buscando fontes…',
    noSources: 'Nenhuma fonte encontrada.',
    noSourcesFilter: 'Nenhuma fonte com esses filtros.',
    addonsNoAnswer: 'Sem resposta de: {0}',
    tryingNextSource: 'Tentando a próxima fonte…',
    noOtherSource: 'Não há outra fonte para tentar',
    catalogsFailed: 'Nenhum catálogo pôde ser carregado. Verifique a conexão e seus addons.',
    playBest: 'Melhor fonte',
    directedBy: 'Direção: {0}',
    sourceLanguageRow: 'Áudio: {0}',
    bestAudioHint: 'Fontes com áudio em {0} primeiro. A legenda você escolhe depois, no player.',
    bestAudioAny: 'Qualquer idioma de áudio. A legenda você escolhe depois, no player.',
    audioLanguageTitle: 'Idioma do áudio',
    audioLanguageSub: 'Fontes dubladas nesse idioma vêm primeiro. A legenda você escolhe depois, no player.',
    anyAudioLanguage: 'Qualquer idioma',
    sourcesButton: 'Todas as fontes',
    seeDetails: 'Ver detalhes',
    playingBest: 'Tocando a melhor fonte: {0}',
    updateAvailable: 'StremCompat {0} disponível. Atualize pelo Homebrew Channel.',
    updateNav: 'Atualizar',
    updateTitle: 'O StremCompat {0} está disponível',
    updateSub: 'Ele é instalado por cima desta versão e mantém sua conta e seus ajustes.',
    updateNow: 'Atualizar agora',
    updateLater: 'Depois',
    updateStarting: 'Baixando a atualização…',
    updateProgress: 'Baixando a atualização… {0}%',
    updateInstalling: 'Instalando a atualização. O StremCompat vai fechar e abrir de novo.',
    updateElsewhere: 'Não foi possível atualizar por aqui. Atualize o StremCompat no Homebrew Channel.',
    whatsNew: 'Atualizado para o StremCompat {0}.',
    lastStartStopped:
      'Da última vez, o StremCompat parou enquanto abria (etapa {0}). Se acontecer de novo, cite essa etapa no seu relato.',
    setupUseQuestion: 'Como você quer usar o StremCompat?',
    modeSimple: 'Simples',
    modeSimpleHint: 'Só o essencial nas configurações e no player. A melhor fonte em um botão.',
    modeFull: 'Completo',
    modeFullHint: 'Todas as opções, como até agora.',
    setupLookQuestion: 'Qual visual?',
    lookLight: 'Leve',
    lookLightHint: 'Sem efeitos e com imagens menores. Melhor para webOS 3 e TVs com pouca memória.',
    setupSkip: 'Pular',
    setupHint: 'Dá para mudar depois em Configurações.',
    uiModeLabel: 'Opções mostradas',
    uiLookLabel: 'Efeitos e imagens',
    lookStandard: 'Padrão',
    lookStandardHint: 'Recomendado para a maioria das TVs. O visual das versões anteriores.',
    providerNuvio: 'Nuvio',
    whoIsWatching: 'Quem está assistindo?',
    profileNumber: 'Perfil {0}',
    profileLocked: 'Protegido por PIN',
    addProfile: 'Adicionar perfil',
    editProfile: 'Editar perfil',
    profileName: 'Nome',
    profileNameNeeded: 'Dê um nome ao perfil',
    profileNotSaved: 'Não foi possível salvar o perfil no Nuvio',
    pinEnter: 'Digite o PIN de {0}',
    pinWrong: 'PIN errado',
    pinWait: 'Muitas tentativas. Tente de novo em {0} s',
    pinNew: 'Escolha um PIN de 4 números',
    pinCurrent: 'Digite o PIN atual',
    pinSet: 'Definir PIN',
    pinRemove: 'Remover PIN',
    pinSaved: 'PIN salvo',
    pinRemoved: 'PIN removido',
    pinNotSaved: 'Não foi possível mudar o PIN no Nuvio',
    watchAgain: 'Assistir de novo',
    retry: 'Tentar de novo',
    nothingHere: 'Nada aqui ainda',
    moreText: 'Mais',
    titleUnavailable: 'Não foi possível abrir este título',
    watchedShort: 'Assistido',
    episodesTitle: 'Episódios',
    searchInSources: 'Buscar nas fontes',
    copyLink: 'Copiar link',
    linkCopied: 'Link copiado',
    openInOtherApp: 'Abrir em outro app',
    loadingText: 'Carregando…',
    sortBy: 'Ordenar',
    sortRecent: 'Adicionados recentemente',
    sortAZ: 'Nome (A–Z)',
    upcomingShort: 'Em breve',
    emptyLibraryPhone: 'Toque e segure em um título e escolha Adicionar à Biblioteca.',
    phoneLoginHint: 'Entre para ver sua biblioteca e seus addons.',
    continueInBrowser: 'Continuar no navegador',
    browserApproveHint: 'Aprove na página que abrir e volte aqui',
    phoneGroup: 'Celular',
    accentColor: 'Cor de destaque',
    accent_violet: 'Violeta',
    accent_crimson: 'Carmesim',
    accent_ocean: 'Oceano',
    accent_emerald: 'Esmeralda',
    accent_amber: 'Âmbar',
    accent_rose: 'Rosa',
    accent_white: 'Branco',
    playBestAutomatically: 'Tocar a melhor fonte automaticamente',
    playerChoice: 'Player',
    playerBuiltIn: 'Do app',
    playerExternal: 'Outro app (VLC, MX Player…)',
    phoneSearchTitle: 'Buscar na TV',
    phoneSearchHint: 'Escaneie para digitar a busca no celular',
    screensaverSetting: 'Proteção de tela',
    minutesN: '{0} minutos',
    filterCached: 'Em cache',
    filterHdr: 'HDR',
    filterAtmos: 'Atmos',
    filterRemux: 'Remux',
    filterNoCam: 'Sem CAM',
    markSeriesWatched: 'Marcar série como assistida',
    markSeriesUnwatched: 'Marcar série como não assistida',
    spoilersSetting: 'Spoilers',
    spoilersShow: 'Mostrar tudo',
    spoilersPictures: 'Desfocar imagens não vistas',
    spoilersAll: 'Ocultar imagens e sinopses',
    spoilerHidden: 'Sinopse oculta até você assistir a este episódio.',
    upcomingTag: 'T{0} E{1} · {2}',
    forcedSubsSetting: 'Só legendas forçadas',
    skipIntroSetting: 'Pular abertura e recapitulação',
    skipOnOk: 'Com OK',
    skipByItself: 'Sozinho',
    endsAt: 'Termina às {0}',
    nextCardHint: 'OK para assistir agora · Voltar para continuar aqui',
    cachedTag: 'Em cache',
    audioNotPlayable: 'Esta TV não toca este áudio. Tente outra faixa de áudio ou outra fonte.',
    addonsLeft: 'Ainda respondendo: {0}',
    notOnThisTv: 'Não tocou nesta TV: {0}',
    folderAddonMissing: 'Instale o addon {0} no Nuvio para ver esta lista.',
    folderLists: '{0} listas',
    folderExplore: 'OK para explorar',
    discoverMaxLabel: 'Títulos no Descobrir',
    discoverMax80: '80 (TVs mais fracas)',
    discoverMax200: '200 (padrão)',
    discoverMax500: '500 (TVs com mais memória)',
    pointerLabel: 'Ponteiro do Magic Remote',
    folderAll: 'Todos',
    folderSourceUnavailable: 'Esta fonte vem do TMDB ou do Trakt, que só o app do Nuvio consegue abrir.',
    store_all: 'Todos',
    store_streams: 'Filmes e séries',
    store_channels: 'Canais',
    store_subtitles: 'Legendas',
    store_catalogs: 'Catálogos',
    storeConfigure: 'Configurar no celular',
    storeConfigureHint:
      'Este addon precisa ser configurado antes. Escaneie o código, configure no celular e depois adicione aqui em "Adicionar por endereço" (o celular também pode enviar o endereço).',
    m3uManage: 'Gerenciar listas',
    noLists: 'Nenhuma lista M3U adicionada ainda',
    liveLabel: 'AO VIVO',
    m3uRemovedOne: 'Lista removida',
    m3uRefreshed: 'Lista atualizada: {0} canais',
    suggestCountry: 'Canais abertos do Brasil (iptv-org)',
    suggestLanguage: 'Canais abertos em português (iptv-org)',
    suggestWorld: 'Canais abertos do mundo todo (iptv-org, grande)',
    suggestedLists: 'Listas sugeridas',
    phoneTitle: 'Enviar para a TV',
    phoneSend: 'Enviar para a TV',
    phoneSent: 'Enviado. Pode fechar esta página.',
    phoneInvalid: 'Cole um endereço que comece com http:// ou https://',
    phoneScan: 'Ou escaneie com o celular, no mesmo Wi-Fi, e cole o endereço por lá',
    phoneUnavailable: 'A TV não conseguiu abrir a página para o celular. Digite o endereço aqui.',
    channelSearch: 'Buscar canal',
    channelRecent: 'Recentes',
    channelNext: 'A seguir: {0}',
    noChannels: 'Nenhum canal aqui',
    m3uListInfo: '{0} canais · atualizada {1}',
    m3uRefreshAll: 'Atualizar as listas agora',
    removeListConfirm: 'Aperte OK de novo para remover esta lista',
    organizeCatalogs: 'Organizar catálogos',
    rowsHint: 'OK no nome para mover com cima e baixo. Direita para mostrar ou ocultar.',
    rowShown: 'Visível',
    rowHidden: 'Oculto',
    noRows: 'Instale addons com catálogos para organizar a Home.',
    addonStore: 'Loja de addons',
    addAddon: 'Adicionar por endereço',
    addonUrlHint: 'Digite ou cole o endereço do addon (manifest.json)',
    addonInstalled: 'Addon instalado',
    addonRemoved: 'Addon removido',
    addonNotChanged: 'Não foi possível mudar os addons da sua conta',
    installAddon: 'Instalar',
    removeAddon: 'Remover',
    removeAddonConfirm: 'Aperte OK de novo para remover',
    storeUnavailable: 'A loja não respondeu. Tente mais tarde.',
    addonsHint: 'Os addons ficam salvos na sua conta e aparecem em todos os aparelhos.',
    profilesHint: 'OK escolhe · Para baixo edita o perfil',
    profilesHintStremio: 'OK escolhe · Os perfis são gerenciados no Stremio pelo celular ou pelo site',
    addonsProfileLocked: 'Este perfil não pode mudar os addons; o dono da conta pode permitir no Stremio',
    profileEditHint: 'OK no nome abre o teclado · Voltar retorna',
    hideNewEpisodes: 'Não mostrar em Episódios das suas séries',
    newEpisodesHidden: 'Esta série não aparece mais em Episódios das suas séries',
    showHiddenNewEpisodes: 'Trazer de volta séries tiradas de Novos episódios',
    newEpisodesShown: '{0} série(s) de volta em Novos episódios',
    save: 'Salvar',
    cancel: 'Cancelar',
    saving: 'Salvando…',
    nuvioProfile: 'Perfil do Nuvio',
    profilesUnavailable: 'Não foi possível ler os perfis do Nuvio',
    becauseYouWatched: 'Porque você assistiu {0}',
    syncSiteNote: 'Copie addons e biblioteca entre Stremio e Nuvio: addons-sync.vercel.app',
    recommendedSource: 'Provável melhor opção',
    pressOkRetry: 'Pressione OK para tentar de novo',
    noConnection:
      'Não foi possível conectar ao Stremio. Verifique a internet da TV. Se outros apps funcionam, desative o IPv6 nas configurações de rede da TV. ({0})',
    noConnectionShort: 'Sem conexão com o Stremio',
    evNoNetwork: 'O Stremio não pôde ser alcançado',
    evAppEnded: 'O app encerrou sem ser fechado',
    lastSource: 'Última fonte',
    continuePlayback: 'Continuar reprodução',
    sameSource: 'A mesma fonte usada anteriormente',
    seeders: 'seeders',
    seedsTag: '{0} seeds',
    compatibilityCheck: 'Verifique a compatibilidade: {0}',
    sourcePrepareFailed: 'Não foi possível preparar esta fonte. Tente novamente.',
    runtimeRestoring: 'Restaurando o serviço local…',
    runtimeUnavailable: 'Não foi possível restaurar o serviço local',
    interfaceGroup: 'Interface',
    interfaceLanguage: 'Idioma da interface',
    english: 'English',
    portugueseBrazil: 'Português (Brasil)',
    maintenanceGroup: 'Recuperação',
    reloadApp: 'Recarregar StremCompat',
    diagnostics: 'Diagnóstico',
    diagLoading: 'Lendo…',
    diagUnavailable: 'O serviço local não respondeu',
    diagServer: 'Servidor local: {0} MB em uso (JS {1} MB) · ativo há {2} min',
    diagTv: 'TV: {0} MB livres de {1} MB · carga da CPU {2}',
    diagDisk: 'Armazenamento: {0} MB livres de {1} MB',
    diagStreaming: 'Servidor de streaming: {0}',
    diagStreamFailed: 'indisponível ({0})',
    torrentsUnavailable:
      'O motor de torrents não está disponível nesta TV. Fontes debrid e diretas continuam funcionando.',
    diagEngineReady: 'Pronto, inicia com o primeiro torrent',
    torrentsNoRoom:
      'Não há espaço livre suficiente na TV para torrents. Fontes debrid e diretas continuam funcionando.',
    assStyle: 'Manter posição, itálico e cores do arquivo',
    diagOnUsb: 'no pendrive',
    diagCache: 'cache {0} de {1} MB',
    clearTorrentCache: 'Limpar cache de torrents',
    torrentsOnUsb: 'Guardar torrents sempre no pen drive',
    cacheCleared: '{0} MB de cache de torrents apagados',
    cacheInUse: 'Um torrent está tocando. Tente de novo quando ele parar.',
    testConnection: 'Testar conexão',
    testingConnection: 'Testando a conexão…',
    connectionLatency: 'O Stremio responde em {0} ms',
    connectionSpeed: 'última fonte {0} Mbit/s ({1})',
    connectionFailed: 'O Stremio não respondeu ({0})',
    diagRunning: 'ativo',
    diagStopped: 'parado',
    diagInterface: 'Interface: {0} MB de JS · Início na tela em {1} s · catálogos em {2} s',
    diagPeak: 'Desde o início: pico do servidor local {0} MB · menor memória livre da TV {1} MB',
    diagRemote: 'Controle: {0} ms normalmente · {1} ms no pior caso · {2} % dos quadros atrasados',
    diagRecent: 'Problemas recentes:',
    diagNoProblems: 'Nenhum problema registrado desde o início',
    evMediaError: 'A fonte não reproduziu',
    evSlowStart: 'A fonte demorou a iniciar, tentou de novo',
    evPrepareFailed: 'A fonte não pôde ser preparada',
    evPlayRejected: 'A reprodução foi recusada',
    evAddonDown: 'O addon não respondeu',
    reloadingApp: 'Recarregando o StremCompat…',
    supportGroup: 'Apoiar',
    supportCoffee: 'Pague um café ao desenvolvedor',
    supportText:
      'O StremCompat é gratuito e feito por uma pessoa só. Se ele te ajuda, um café ajuda a continuar. Aponte a câmera do celular para o código:',
    preferredQuality: 'Qualidade preferida',
    qualityAsk: 'Perguntar',
    whichQuality: 'Qual qualidade?',
    preferredLanguage: 'Idioma do áudio das fontes',
    anyLanguage: 'Qualquer',
    langFilter: 'Áudio: {0}',
    subsFilter: 'Legenda: {0}',
    langChipAll: 'Filtrar idioma',
    langFilterTitle: 'Filtrar por idioma',
    langFilterSub:
      'Áudio: a fonte tem som nesse idioma. Legenda: ela traz legenda nesse idioma. Muitas fontes não informam o idioma.',
    filterByAudio: 'Por áudio',
    filterBySubs: 'Por legenda embutida',
    clearLangFilter: 'Tirar o filtro (mostrar todas as fontes)',
    langOther: 'Não informado',
    subsTag: 'LEG',
    automatic: 'Automática',
    subtitlesGroup: 'Legendas',
    subtitleLookGroup: 'Estilo das legendas',
    torrentsGroup: 'Torrents',
    subtitlePreview: 'Exemplo de legenda',
    optionsAll: 'Todas',
    optionsEssential: 'Só as essenciais',
    subtitleSize: 'Tamanho da legenda',
    defaultLanguage: 'Idioma padrão',
    backupLanguage: 'Idioma de reserva',
    subtitleColor: 'Cor da legenda',
    subtitleOutline: 'Contorno da legenda',
    subtitleBackground: 'Fundo da legenda',
    embeddedSubtitles: 'Legendas incorporadas',
    audioGroup: 'Áudio',
    autoAudio: 'Selecionar áudio automaticamente',
    defaultAudio: 'Idioma de áudio padrão',
    playbackGroup: 'Reprodução',
    seekInterval: 'Intervalo de avanço',
    nextEpisode: 'Reproduzir próximo episódio',
    backgroundTrailers: 'Trailers em segundo plano',
    scrubPreview: 'Prévia ao avançar',
    addonsGroup: 'Addons',
    addonsHelp: 'Addons sincronizados com sua conta Stremio',
    syncAddons: 'Sincronizar addons agora',
    syncShort: 'Sincronizar',
    noAddons: 'Nenhum addon instalado nesta conta.',
    accountGroup: 'Conta',
    signOut: 'Sair',
    disabled: 'Desativado',
    enabled: 'Ativado',
    white: 'Branco',
    yellow: 'Amarelo',
    cyan: 'Ciano',
    green: 'Verde',
    lightGray: 'Cinza-claro',
    black: 'Preto',
    none: 'Nenhum',
    solid: 'Sólido',
    transparent: 'Transparente',
    light: 'Leve',
    thin: 'Fino',
    normal: 'Normal',
    thick: 'Grosso',
    subtitleOutlineWidth: 'Espessura do contorno',
    subtitleShadow: 'Sombra da legenda',
    subtitlePosition: 'Posição da legenda',
    subtitleOpacity: 'Opacidade da legenda',
    subtitleNoSdh: 'Esconder sons e nomes de quem fala',
    tmdbNotice: 'Este produto usa a API do TMDB, mas não é endossado nem certificado pelo TMDB',
    low: 'Baixa',
    middle: 'No meio',
    high: 'Alta',
    extractRecommended: 'Extrair (recomendado)',
    tvNative: 'Nativo da TV',
    french: 'Francês',
    spanish: 'Espanhol',
    italian: 'Italiano',
    german: 'Alemão',
    arabic: 'Árabe',
    russian: 'Russo',
    turkish: 'Turco',
    polish: 'Polonês',
    dutch: 'Holandês',
    swedish: 'Sueco',
    greek: 'Grego',
    romanian: 'Romeno',
    czech: 'Tcheco',
    danish: 'Dinamarquês',
    finnish: 'Finlandês',
    norwegian: 'Norueguês',
    hungarian: 'Húngaro',
    bulgarian: 'Búlgaro',
    ukrainian: 'Ucraniano',
    serbian: 'Sérvio',
    croatian: 'Croata',
    slovak: 'Eslovaco',
    slovenian: 'Esloveno',
    hebrew: 'Hebraico',
    hindi: 'Hindi',
    japanese: 'Japonês',
    korean: 'Coreano',
    chinese: 'Chinês',
    connectedAccount: 'Conta conectada',
    freeAccount: 'Conta gratuita',
    nuvioAccountLabel: 'Conta Nuvio',
    premiumUntil: 'Premium até {0}',
    settingsHint: 'Pressione OK para editar · esquerda volta ao menu',
    settingsEditing: 'Esquerda/direita altera · OK confirma · Voltar cancela',
    syncing: 'Sincronizando…',
    addonsUpdated: 'Addons atualizados',
    addonsCurrent: 'Addons já estão atualizados',
    signingOut: 'Saindo…',
    phoneSignIn: 'Entrar pelo celular',
    scanCode: 'Escaneie o código com a câmera',
    generatingCode: 'Gerando código',
    emailSignIn: 'Ou use seu e-mail',
    email: 'Email',
    password: 'Senha',
    keyboardSpace: 'Espaço',
    keyboardDone: 'Concluir',
    navCalendar: 'Calendário',
    calendarEmpty: 'Nenhum episódio das suas séries nas próximas semanas',
    calendarToday: 'Hoje',
    calendarTomorrow: 'Amanhã',
    navChannels: 'Canais',
    channelsEmpty:
      'Nenhum canal ainda: instale um addon com canais de TV ou adicione uma lista M3U em Ajustes',
    m3uAdd: 'Adicionar lista M3U',
    m3uRemove: 'Remover as listas M3U',
    m3uAddress: 'Endereço da lista M3U',
    m3uAdded: 'Lista adicionada: {0} canais',
    m3uFailed: 'Não foi possível ler essa lista',
    m3uRemoved: 'Listas M3U removidas',
    liveNow: 'Agora',
    updateDownloading: 'Baixando a atualização…',
    updateFailed: 'Não foi possível instalar a atualização: {0}',
    signIn: 'Entrar',
    qrUnavailable: 'QR indisponível — use o e-mail',
    waitingPhone: 'Aguardando seu celular',
    usePhoneCode: 'Use o código de acesso pelo celular',
    enterCredentials: 'Digite e-mail e senha',
    signingIn: 'Entrando',
    signInFailed: 'Não foi possível entrar',
    accountNote: 'Não tem conta? Crie grátis em stremio.com/register ou nuvio.tv',
    unofficialNote: 'Cliente não oficial. Sem vínculo com o Stremio, o Nuvio ou a LG.',
    accountConnected: 'Conta conectada! Carregando',
    genreAction: 'Ação',
    genreComedy: 'Comédia',
    genreSciFi: 'Ficção científica',
    genreDrama: 'Drama',
    genreHorror: 'Terror',
    genreAdventure: 'Aventura',
    genreAnimation: 'Animação',
    genreBiography: 'Biografia',
    genreCrime: 'Crime',
    genreDocumentary: 'Documentário',
    genreFamily: 'Família',
    genreFantasy: 'Fantasia',
    genreHistory: 'História',
    genreMystery: 'Mistério',
    genreRomance: 'Romance',
    genreSport: 'Esporte',
    genreThriller: 'Suspense',
    genreWar: 'Guerra',
    genreWestern: 'Faroeste',
    genreRealityTv: 'Reality show',
    genreTalkShow: 'Talk show',
    genreGameShow: 'Game show',
    genreMusic: 'Música',
    genreNews: 'Notícias',
    genreKids: 'Infantil',
    genreSoap: 'Novela',
    genreTvMovie: 'Filme para TV',
    genreActionAdventure: 'Ação e aventura',
    genreSciFiFantasy: 'Ficção científica e fantasia',
    genreWarPolitics: 'Guerra e política',
    catPopular: 'Populares',
    catNew: 'Novidades',
    catFeatured: 'Em destaque',
    player: {
      paused: 'Pausado',
      nextEpisode: 'Próximo episódio',
      playNext: 'Reproduzir próximo',
      playNextIn: 'Próximo episódio em {0}',
      sourceFailed: 'Não foi possível reproduzir esta fonte',
      tryAnother: 'Tentar outra fonte',
      failHint: 'OK: tentar outra · Voltar: sair',
      countdownHint: 'OK: assistir agora · Voltar: cancelar',
      stillWatching: 'Você ainda está assistindo?',
      keepWatching: 'Continuar assistindo',
      dismissHint: 'Cima: selecionar · Voltar: fechar',
      liked: 'Gostou?',
      similar: 'Ver algo parecido',
      findSimilar: 'Encontrar parecidos',
      playbackError: 'Erro de reprodução',
      retrying: 'Tentando iniciar a fonte novamente…',
      resuming: 'Continuando de ',
      restartHint: 'OK: recomeçar',
      fromStart: 'Reproduzindo do início',
      nextLoading: 'Próximo episódio…',
      moreLanguages: 'Mais idiomas',
      higher: 'Mais para cima',
      lower: 'Mais para baixo',
      opacity: 'Opacidade',
      episodes: 'Episódios',
      chapters: 'Capítulos',
      files: 'Arquivos deste torrent',
      picture: 'Imagem',
      pictureFit: 'Imagem inteira',
      pictureZoom: 'Preencher a tela',
      skipIntro: 'Pular abertura',
      skipRecap: 'Pular recapitulação',
      skipCredits: 'Pular créditos',
      skipToPostCredits: 'Pular para a cena pós-créditos',
      audioSubs: 'Áudio e legendas',
      sources: 'Fontes',
      speed: 'Velocidade',
      speedRefused: 'Esta TV não muda a velocidade deste vídeo',
      subtitlesReady: 'Legendas prontas',
      subtitleFailed: 'Falha ao extrair legendas',
      nativeSubs: 'Legendas nativas ativadas',
      tvDrawsSubs: 'Lida pela TV: arquivo pesado demais para extrair',
      noNative: 'Faixa nativa indisponível — extraindo…',
      preparingSubs: 'Preparando legendas…',
      loadingSubtitle: 'Carregando legenda…',
      noHistoryOn: 'O histórico não está sendo salvo',
      noEmbedded: 'Nenhuma legenda incorporada',
      defaultAudio: 'Padrão',
      off: 'Desativadas',
      embedded: 'Incorporadas',
      external: 'Externas',
      selected: 'Selecionada',
      settings: 'Ajustes',
      audio: 'Áudio',
      subtitles: 'Legendas',
      none: 'Nenhuma',
      readingTracks: 'Lendo faixas…',
      tracksStillLoading: 'O arquivo ainda está carregando. Tente de novo em alguns segundos.',
      tryAgain: 'Tentar de novo',
      style: 'Estilo',
      delay: 'Atraso',
      later: 'Mais tarde (+0,1s)',
      earlier: 'Mais cedo (-0,1s)',
      reset: 'Redefinir',
      bigger: 'Aumentar texto',
      smaller: 'Diminuir texto',
      colour: 'Cor',
      background: 'Fundo',
      on: 'Ativado',
      white: 'Branco',
      yellow: 'Amarelo',
      cyan: 'Ciano',
      green: 'Verde',
      lightGray: 'Cinza-claro',
      outlineWidth: 'Contorno',
      thin: 'Fino',
      normal: 'Normal',
      thick: 'Grosso',
      shadow: 'Sombra',
      syncByEar: 'Sincronizar ouvindo: aperte OK quando ouvir uma fala',
      syncNowSee: 'Agora aperte OK quando a legenda dela aparecer',
      couldNotResume: 'Não foi possível continuar',
      controlUnavailable: 'Controle de reprodução indisponível',
      inactive: 'Reprodução pausada enquanto a TV estava inativa',
      restoring: 'Restaurando o serviço local…',
      restoreFailed: 'Não foi possível restaurar o serviço local',
      ready: 'Prontas',
      loaded: 'Legendas carregadas',
      extracting: 'extraindo'
    }
  }
};
/* in the language itself, whichever one the interface is in */
var UI_LANGUAGES = {
  'en-US': 'English',
  'pt-BR': 'Português (Brasil)',
  es: 'Español (España)',
  'es-419': 'Español (Latinoamérica)',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  ru: 'Русский',
  ko: '한국어',
  ja: '日本語',
  zh: '中文（简体）'
};
function normalizeUILanguage(value) {
  return Object.prototype.hasOwnProperty.call(UI_LANGUAGES, value) ? value : 'en-US';
}
/* the TV's language, when the app has it */
function tvLanguage() {
  var full = String((typeof navigator !== 'undefined' && navigator.language) || '').toLowerCase(),
    base = full.split('-')[0];
  if (base === 'pt') return 'pt-BR';
  /* Spanish outside Spain is the Latin American one */
  if (base === 'es') return full === 'es' || full === 'es-es' ? 'es' : 'es-419';
  return base;
}
/* what the file does not have, or a file that cannot be read, falls back to English */
function loadUILanguage(code) {
  if (UI_TEXT[code]) return;
  try {
    var request = new XMLHttpRequest();
    request.open('GET', '/lang/' + code + '.json', false);
    request.send();
    if (request.status === 200) UI_TEXT[code] = JSON.parse(request.responseText);
  } catch (e) {}
}
var UI_LANG = normalizeUILanguage(
  (function () {
    try {
      return localStorage.getItem(UI_LANG_KEY) || tvLanguage();
    } catch (e) {
      return tvLanguage();
    }
  })()
);
loadUILanguage(UI_LANG);
/* the language of audio and subtitles until the viewer picks one */
function defaultMediaLanguage() {
  return (
    {
      'pt-BR': 'por',
      es: 'spa',
      'es-419': 'spa',
      fr: 'fre',
      de: 'ger',
      it: 'ita',
      ru: 'rus',
      ko: 'kor',
      ja: 'jpn',
      zh: 'chi'
    }[UI_LANG] || 'eng'
  );
}
function tx(key) {
  var args = arguments,
    text = (UI_TEXT[UI_LANG] && UI_TEXT[UI_LANG][key]) || UI_TEXT['en-US'][key] || key;
  return String(text).replace(/\{(\d+)\}/g, function (all, index) {
    var at = parseInt(index, 10) + 1;
    return args[at] == null ? '' : String(args[at]);
  });
}
// When a title counts as finished, shared by the interface and the player.
/* As the official Stremio apps (stremio-core): finished once the position passes 90 %,
   where credits usually start. Continue Watching, the resume offer and the next episode
   all use this rule; the player marks a video watched at 70 % really played. */
var CREDITS_THRESHOLD = 0.9;
function watchFinished(offsetMs, durationMs) {
  return durationMs > 0 && offsetMs > durationMs * CREDITS_THRESHOLD;
}
// The ids addons give titles and videos; the same file runs in the interface, the player and the
// local server (src/ui/modules.json, src/player/modules.json), so it stays in ES5.

/* Titles the public Kitsu addon describes, for the catalogs that list anime by these ids without
   describing them (Torrent Catalogs) */
var ANIME_ADDON = 'https://anime-kitsu.strem.fun';
var ANIME_ID = /^(kitsu|mal|anilist|anidb):\d+/;
/* kitsu:7442:5 is episode 5 of the title kitsu:7442, not of season 7442; these services give each
   season a title of its own */
var SEASONLESS_EPISODE = /^(?:kitsu(?:-nsfw)?|mal|anilist|anidb|simkl|tmdb|tvdb|trakt):\d+:(\d+)$/;

/* { season, episode } of a video id, or null when it names none */
function episodeOfId(vid) {
  var id = String(vid || ''),
    m = id.match(SEASONLESS_EPISODE);
  if (m) return { season: 1, episode: parseInt(m[1], 10) };
  m = id.match(/:(\d+):(\d+)$/);
  return m ? { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) } : null;
}
/* The same video by its IMDb id ({ type, id }), where the addon that describes the title says it
   (Kitsu does), for the addons that only know IMDb ids; null without one */
function imdbTwin(meta, vid) {
  if (!meta || /^tt/.test(vid)) return null;
  var videos = meta.videos || [];
  if (meta.type === 'movie' && videos.length < 2)
    return /^tt\d/.test(meta.imdb_id || '') ? { type: 'movie', id: meta.imdb_id } : null;
  for (var i = 0; i < videos.length; i++) {
    var v = videos[i];
    if (!v || v.id !== vid) continue;
    return /^tt\d/.test(v.imdb_id || '') && v.imdbSeason != null && v.imdbEpisode > 0
      ? { type: 'series', id: v.imdb_id + ':' + v.imdbSeason + ':' + v.imdbEpisode }
      : null;
  }
  return null;
}

if (typeof module === 'object' && module.exports)
  module.exports = {
    ANIME_ADDON: ANIME_ADDON,
    ANIME_ID: ANIME_ID,
    episodeOfId: episodeOfId,
    imdbTwin: imdbTwin
  };
// Which installed addons answer stream requests; shared by the interface and the player.
function addonBase(a) {
  return String(a.transportUrl || '').replace(/\/manifest\.json.*$/, '');
}
/* Whatever follows /manifest.json in the installed link (a ?key=... some addons give each
   user). Official Stremio replaces only /manifest.json when it builds a request, so the
   query string reaches every catalog, meta and stream request (stremio-core
   http_transport.rs); dropping it made such addons answer nothing here. */
function addonQuery(a) {
  var m = String((a && a.transportUrl) || '').match(/\/manifest\.json(\?[^#]*)/);
  return m ? m[1] : '';
}
/* The installed addons that answer `resource` ('stream', 'subtitles') for `type`, as Stremio
   picks them: the resource may be a name (manifest types apply) or an object with its own
   types and idPrefixes. With an `id`, idPrefixes are checked too (a subtitle addon for IMDb
   ids is not asked about a Kitsu episode). */
function addonsFor(a, resource, type, id) {
  var out = [];
  a = a || [];
  for (var i = 0; i < a.length; i++) {
    var m = a[i] && a[i].manifest;
    if (!m) continue;
    var res = m.resources || [],
      entry = null;
    for (var r = 0; r < res.length; r++) {
      var rr = res[r];
      if (rr === resource || (rr && rr.name === resource)) entry = rr;
    }
    if (!entry) continue;
    var types = m.types || [],
      own = typeof entry === 'object' ? entry.types || [] : null;
    /* the manifest types, or the resource object's own types; an object with no types
       means "any type" */
    if (types.length && types.indexOf(type) < 0 && !(own && (!own.length || own.indexOf(type) >= 0)))
      continue;
    var prefixes = (typeof entry === 'object' && entry.idPrefixes) || m.idPrefixes;
    if (id && prefixes && prefixes.length) {
      var okId = false;
      for (var p = 0; p < prefixes.length; p++) if (String(id).indexOf(prefixes[p]) === 0) okId = true;
      if (!okId) continue;
    }
    out.push({ name: m.name || 'Addon', base: addonBase(a[i]), query: addonQuery(a[i]) });
  }
  return out;
}
/* Who is asked about a video, and by which id: each addon that knows `vid` by it, and the ones that
   only know IMDb ids by the video's IMDb id (twin, title-ids.js), when it has one */
function addonsForVideo(a, resource, type, vid, twin) {
  var out = [],
    seen = {};
  function add(list, askType, askId) {
    for (var i = 0; i < list.length; i++) {
      var key = list[i].base + list[i].query;
      if (seen[key]) continue;
      seen[key] = 1;
      list[i].type = askType;
      list[i].vid = askId;
      out.push(list[i]);
    }
  }
  add(addonsFor(a, resource, type, vid), type, vid);
  if (twin) add(addonsFor(a, resource, twin.type, twin.id), twin.type, twin.id);
  return out;
}
/* <base>/<resource>/<type>/<id>[/<extra>].json<query>, extra as Stremio encodes it:
   videoHash=..&videoSize=..&filename=.. */
function addonResourceUrl(ad, resource, type, id, extra) {
  var parts = [];
  for (var k in extra || {})
    if (Object.prototype.hasOwnProperty.call(extra, k) && extra[k] !== '' && extra[k] != null)
      parts.push(k + '=' + encodeURIComponent(extra[k]));
  return (
    ad.base +
    '/' +
    resource +
    '/' +
    type +
    '/' +
    encodeURIComponent(id) +
    (parts.length ? '/' + parts.join('&') : '') +
    '.json' +
    (ad.query || '')
  );
}
function streamUrl(ad, type, vid) {
  return addonResourceUrl(ad, 'stream', type, vid);
}
// Reading a source from an addon's answer and matching it across episodes; shared by the
// interface (source list) and the player (next episode).
function streamText(s) {
  return String(
    (s.name || '') +
      ' ' +
      (s.title || '') +
      ' ' +
      (s.description || '') +
      ' ' +
      ((s.behaviorHints && s.behaviorHints.filename) || '')
  );
}
function streamQuality(s) {
  var t = streamText(s).toLowerCase();
  if (/\b(2160p?|4k|uhd)\b/.test(t)) return '4K';
  if (/\b(1440p?|2k|qhd)\b/.test(t)) return '1440p';
  if (/\b(1080p?|fhd)\b/.test(t)) return '1080p';
  if (/\b720p?\b/.test(t)) return '720p';
  if (/\b(576p?|540p?|480p?|360p?|sd)\b/.test(t)) return 'SD';
  return 'Other';
}
function streamSeeders(s) {
  var t = streamText(s),
    m;
  m = t.match(/(?:seeders?|seeds?)\s*[:\-]?\s*(\d+)/i);
  if (m) return parseInt(m[1], 10) || 0;
  m = t.match(/(\d+)\s*(?:seeders?|seeds?)/i);
  if (m) return parseInt(m[1], 10) || 0;
  m = t.match(/(?:\uD83D\uDC65|\uD83D\uDC64)\s*(\d+)/);
  if (m) return parseInt(m[1], 10) || 0;
  return -1;
}
/* Filename/title hints are advisory: addons do not expose a reliable codec schema.
   Only AV1 and Dolby Vision without an advertised HDR fallback affect ordering;
   audio and 10-bit hints remain visible without hiding a potentially playable source. */
function streamCompatibility(s) {
  var t = streamText(s).toLowerCase(),
    labels = [],
    rank = 0;
  function add(label) {
    for (var i = 0; i < labels.length; i++) if (labels[i] === label) return;
    labels.push(label);
  }
  if (/\b(av1|av01)\b/.test(t)) {
    add('AV1');
    rank = 3;
  }
  var dv = /(dolby[ ._-]?vision|\bdovi\b|\bdv\b)/.test(t);
  if (dv) {
    add('Dolby Vision');
    if (!/(hdr10\+?|\bhdr\b)/.test(t)) rank = Math.max(rank, 2);
  }
  if (/\b(hevc|h[ ._-]?265|x265)\b/.test(t) && /\b(10[ ._-]?bit|main[ ._-]?10)\b/.test(t)) add('HEVC 10-bit');
  /* 10-bit H.264 (Hi10P, common in anime releases): many TVs have no hardware decoder for it, some
     do, and VLC on a phone plays it. A warning that moves it a little down, as Dolby Vision
     without HDR, never with the formats that cannot play. */
  if (/\bhi10p?\b/.test(t) || (/\b(h[ ._-]?264|x264|avc)\b/.test(t) && /\b10[ ._-]?bit\b/.test(t))) {
    add('H.264 10-bit');
    rank = Math.max(rank, 2);
  }
  if (/\b(true[ ._-]?hd)\b/.test(t)) add('TrueHD');
  else if (/\b(dts[ ._-]?hd|dts)\b/.test(t)) add('DTS');
  if (/\b(e[ ._-]?ac[ ._-]?3|eac3|ddp|dd\+)\b/.test(t)) add('E-AC-3');
  /* A link or torrent file that is a .rar/.zip/.7z archive cannot play: the TV would have to
     unpack it. Only a real file extension counts ("RARBG" is a release group), and such a
     source is moved to the end and never recommended rather than hidden. */
  var file = (
      String(s.filename || '') +
      ' ' +
      String(s.url || '').replace(/[?#].*$/, '') +
      ' ' +
      t
    ).toLowerCase(),
    archive = file.match(/\.(rar|zip|7z)(?![a-z0-9])/);
  if (archive) {
    add(archive[1].toUpperCase());
    rank = Math.max(rank, 4);
  } else if (/\brar\b/.test(t)) {
    /* debrid services that keep a torrent packed say only "RAR" (RARBG is a word of its own) */
    add('RAR');
    rank = Math.max(rank, 4);
  }
  return { labels: labels, rank: rank };
}
/* ---- the audio and subtitle languages of a source, read once when the addon answers ----
   Some addons say it: a line of flags after a globe is the audio and one after a speech balloon
   the subtitles (Meteor), and Comet's flags are the audio. For the others only the name says it,
   so the clues are weighed:
   - words that name the audio ("Dublado", "Latino", "Castellano", "VFF", "iTA", "ENG") and words
     that name subtitles ("Legendado", "VOSTFR", "Sub ITA ENG", "Eng Subs", "MultiSub");
   - the flags Torrentio lists, which mix audio and subtitles: they are audio with "Multi Audio"
     or "Dual Audio", subtitles with "Multi Subs" alone, and when a release lists three or more
     with neither, only the first (or one a word names) is audio and the rest are subtitles,
     as in streaming rips that carry many subtitle tracks.
   Codes are ISO 639-1, with pt-BR and es-419 (Latin American Spanish) apart from pt and es,
   plus 'multi' for multi or dual audio (or many subtitles). */
var FLAG_LANG = {
  BR: 'pt-BR',
  PT: 'pt',
  ES: 'es',
  MX: 'es-419',
  AR: 'es-419',
  CO: 'es-419',
  CL: 'es-419',
  PE: 'es-419',
  VE: 'es-419',
  UY: 'es-419',
  US: 'en',
  GB: 'en',
  FR: 'fr',
  IT: 'it',
  DE: 'de',
  JP: 'ja',
  KR: 'ko',
  CN: 'zh',
  TW: 'zh',
  HK: 'zh',
  RU: 'ru',
  IN: 'hi',
  PL: 'pl',
  UA: 'uk',
  TR: 'tr',
  NL: 'nl',
  CZ: 'cs',
  SK: 'sk',
  HU: 'hu',
  RO: 'ro',
  BG: 'bg',
  GR: 'el',
  SE: 'sv',
  NO: 'no',
  DK: 'da',
  FI: 'fi',
  HR: 'hr',
  RS: 'sr',
  SI: 'sl',
  LT: 'lt',
  LV: 'lv',
  EE: 'et',
  SA: 'ar',
  AE: 'ar',
  EG: 'ar',
  IL: 'he',
  IR: 'fa',
  TH: 'th',
  VN: 'vi',
  ID: 'id',
  MY: 'ms'
};
/* words that name the audio */
var WORD_LANG = [
  ['pt-BR', /\b(dublad[oa]s?|dublagem|pt[ .-]?br|brazilian|[aá]udio nacional)\b/],
  ['pt', /\b(portugu[eê]se?|portugu[eê]s|(eng|ing)[ .+&-]+por|por[ .+&-]+(eng|ing))\b/],
  ['es-419', /\b(latino|latam)\b/],
  ['es', /\b(castellano|spanish|espa[nñ]ol|esp)\b/],
  ['en', /\b(english|eng|ingl[eéê]s)\b/],
  ['fr', /\b(french|truefrench|vff|vf2?)\b/],
  ['it', /\b(ita|italian|italiano)\b/],
  ['de', /\b(german|deutsch|ger)\b/],
  ['ja', /\b(japanese|jpn)\b/],
  ['ko', /\b(korean|kor)\b/],
  ['zh', /\b(chinese|mandarin|cantonese)\b/],
  ['ru', /\b(russian|rus)\b/],
  ['hi', /\b(hindi|hin)\b/],
  ['pl', /\b(polish|pldub|pl[ .-]dub(bed|bing)?|lektor)\b/],
  ['uk', /\b(ukrainian|ukr)\b/],
  ['tr', /\b(turkish)\b/],
  ['hu', /\b(hungarian|hun)\b/],
  ['cs', /\b(czech|cz)\b/],
  ['ar', /\b(arabic)\b/]
];
/* "The Italian Job", "The French Dispatch": a title, not a language */
var TITLE_WORD =
  /\bthe[ .-](english|french|spanish|italian|german|japanese|korean|chinese|russian|polish|turkish|mandarin)\b/g;
/* a language as subtitle lists write it: "SUB ITA ENG", "Sub (rus eng)", "Subs: spa, por" */
var SUB_TOKEN = {
  en: 'en',
  eng: 'en',
  english: 'en',
  it: 'it',
  ita: 'it',
  italian: 'it',
  es: 'es',
  esp: 'es',
  spa: 'es',
  spanish: 'es',
  lat: 'es-419',
  pt: 'pt-BR',
  por: 'pt-BR',
  ptbr: 'pt-BR',
  bra: 'pt-BR',
  portuguese: 'pt-BR',
  fr: 'fr',
  fre: 'fr',
  fra: 'fr',
  french: 'fr',
  de: 'de',
  ger: 'de',
  deu: 'de',
  german: 'de',
  ja: 'ja',
  jap: 'ja',
  jpn: 'ja',
  japanese: 'ja',
  ko: 'ko',
  kor: 'ko',
  korean: 'ko',
  zh: 'zh',
  chi: 'zh',
  chs: 'zh',
  cht: 'zh',
  chinese: 'zh',
  ru: 'ru',
  rus: 'ru',
  russian: 'ru',
  hi: 'hi',
  hin: 'hi',
  hindi: 'hi',
  pl: 'pl',
  pol: 'pl',
  polish: 'pl',
  ukr: 'uk',
  ukrainian: 'uk',
  tr: 'tr',
  tur: 'tr',
  turkish: 'tr',
  nl: 'nl',
  dut: 'nl',
  dutch: 'nl',
  cz: 'cs',
  cze: 'cs',
  czech: 'cs',
  hun: 'hu',
  ara: 'ar',
  arabic: 'ar'
};
/* the subtitle phrases of a name: their languages, and the name without them */
function subtitlePhrases(low) {
  var subs = [];
  function add(code) {
    if (code && subs.indexOf(code) < 0) subs.push(code);
    return ' ';
  }
  low = low.replace(/\b(legendad[oa]s?|sub[ .-]?portugu[eê]s)\b/g, function () {
    return add('pt-BR');
  });
  /* "sub ita eng", "subs: spa, por", "subtitles (rus eng)" */
  var after = /\b(?:subs?|subtitles?|legendas?)\b[\s._:(\[-]*((?:[a-z]{2,10}(?:[\s._,+/&)\]-]+|$)){1,10})/g;
  low = low.replace(after, function (all, list) {
    var words = list.split(/[^a-z]+/),
      used = 0;
    for (var i = 0; i < words.length; i++) {
      if (!words[i]) continue;
      if (!SUB_TOKEN[words[i]]) break;
      add(SUB_TOKEN[words[i]]);
      used++;
    }
    return used ? ' ' : all;
  });
  /* "eng subs", "spa sub", "esub" */
  low = low.replace(/\b([a-z]{2,10})[ ._-]?subs?\b/g, function (all, word) {
    if (word === 'e') return all;
    return SUB_TOKEN[word] ? add(SUB_TOKEN[word]) : all;
  });
  low = low.replace(/\be[ ._-]?subs?\b/g, function () {
    return add('en');
  });
  low = low.replace(/\b(vostfr|vost)\b/g, function () {
    return add('fr');
  });
  /* Chinese releases: "中文字幕", "中字" */
  if (/\u4E2D\u6587\u5B57\u5E55|\u4E2D\u5B57/.test(low)) add('zh');
  return { subs: subs, rest: low };
}
function addLanguage(list, code) {
  if (code && list.indexOf(code) < 0) list.push(code);
}
/* the languages of the flags in a text, each once */
function flagLanguages(text) {
  var out = [],
    flag = /\uD83C([\uDDE6-\uDDFF])\uD83C([\uDDE6-\uDDFF])/g,
    m;
  while ((m = flag.exec(text)))
    addLanguage(
      out,
      FLAG_LANG[String.fromCharCode(m[1].charCodeAt(0) - 0xdde6 + 65, m[2].charCodeAt(0) - 0xdde6 + 65)]
    );
  return out;
}
/* The flags an addon labels: a globe before them says audio, a speech balloon subtitles. Comet
   puts the globe only on some of its lines (and a dancer for Latin American Spanish), but its flags
   are always the audio. Other addons put their own name after the globe: no flag, no label. */
var AUDIO_FLAGS = /^\s*(\uD83C[\uDF0D-\uDF10])\uFE0F?[\s\/|]*(?=\uD83C[\uDDE6-\uDDFF]|\uD83D\uDC83)/,
  SUB_FLAGS = /^\s*\uD83D\uDCAC\uFE0F?\s*(?=\uD83C[\uDDE6-\uDDFF])/;
function labelledFlags(s, text) {
  var out = { audio: [], subs: [] },
    comet = /\bcomet\b/i.test(s.name || ''),
    lines = text.split('\n');
  function addAll(list, line) {
    flagLanguages(line).forEach(function (code) {
      addLanguage(list, code);
    });
  }
  for (var i = 0; i < lines.length; i++) {
    if (SUB_FLAGS.test(lines[i])) addAll(out.subs, lines[i]);
    else if (comet || AUDIO_FLAGS.test(lines[i])) {
      addAll(out.audio, lines[i]);
      if (/\uD83D\uDC83/.test(lines[i])) addLanguage(out.audio, 'es-419');
    }
  }
  return out;
}
function streamLanguageInfo(s) {
  var t = streamText(s),
    /* "Spanish_English": to a regular expression the underscore is a letter */
    phrases = subtitlePhrases(t.toLowerCase().replace(/_/g, ' ')),
    low = phrases.rest.replace(TITLE_WORD, ' '),
    subs = phrases.subs.slice(),
    named = [],
    labelled = labelledFlags(s, t),
    said = labelled.audio.length > 0,
    flags = said || labelled.subs.length ? [] : flagLanguages(t),
    i;
  /* a Polish dub by the group "PT", which addons take for Portuguese */
  var polishGroup = /\b(pldub|pl[ .-]dub)/.test(low) && /-PT\b/.test(t);
  /* "LEG" in capitals: subtitled, in Brazilian releases */
  if (/(^|[ ._\[(-])LEG(?=[ ._\])-]|$)/.test(t)) {
    addLanguage(subs, 'pt-BR');
    addLanguage(phrases.subs, 'pt-BR');
  }
  for (i = 0; i < WORD_LANG.length; i++) if (WORD_LANG[i][1].test(low)) addLanguage(named, WORD_LANG[i][0]);
  var multiSubs = /\bmulti[ ._-]?subs?\b|\bmultisubs?\b/.test(low),
    multiAudio =
      /\b(multi[ ._-]?audio|dual[ ._-]?audio|dual)\b/.test(low) || /\bmulti\b(?![ ._-]?subs?)/.test(low),
    audio = named.concat();
  labelled.audio.forEach(function (code) {
    addLanguage(audio, code);
  });
  labelled.subs.forEach(function (code) {
    addLanguage(subs, code);
  });
  for (i = 0; i < flags.length; i++) {
    if (multiAudio) addLanguage(audio, flags[i]);
    else if (multiSubs) addLanguage(subs, flags[i]);
    else if (flags.length < 3) addLanguage(audio, flags[i]);
    /* many flags, nothing about audio: the first (or one a word names) is the audio */ else if (
      audio.indexOf(flags[i]) < 0
    )
      addLanguage(!audio.length && i === 0 ? audio : subs, flags[i]);
  }
  if (multiSubs && !subs.length) subs.push('multi');
  /* A language whose subtitles a word names, which no word gives as audio, is not the audio; "PT-BR"
     beside "Legendado" is that of the subtitles, unless "Dublado" is there too. Flags labelled as
     audio beside labelled subtitles leave nothing to guess. */
  var subBases = phrases.subs.map(langBase),
    dubbed = /\bdubla(d[oa]s?|gem)\b/.test(low),
    namedBases = named.map(langBase).filter(function (base) {
      return base !== 'pt' || dubbed;
    }),
    certain = multiAudio || (said && labelled.subs.length > 0);
  for (i = audio.length - 1; i >= 0; i--) {
    var base = langBase(audio[i]);
    if (polishGroup && base === 'pt' && !dubbed) audio.splice(i, 1);
    else if (!certain && subBases.indexOf(base) >= 0 && namedBases.indexOf(base) < 0) {
      addLanguage(subs, audio[i]);
      audio.splice(i, 1);
    }
  }
  if (multiAudio) addLanguage(audio, 'multi');
  /* "dublado" or a Brazilian flag says more than a plain "portuguese" */
  [audio, subs].forEach(function (list) {
    if (list.indexOf('pt-BR') >= 0 && list.indexOf('pt') >= 0) list.splice(list.indexOf('pt'), 1);
    if (list.indexOf('es-419') >= 0 && list.indexOf('es') >= 0) list.splice(list.indexOf('es'), 1);
  });
  return { audio: audio, subs: subs };
}
function streamLanguages(s) {
  return streamLanguageInfo(s).audio;
}
function langBase(code) {
  return String(code).split('-')[0];
}
/* the trackers an addon names go along with the address, for the engine to find peers */
function torrentTrackers(s) {
  var out = [];
  for (var i = 0; s.sources && i < s.sources.length && out.length < 12; i++) {
    var m = /^tracker:(.+)$/.exec(s.sources[i]);
    if (m) out.push('tr=' + encodeURIComponent(m[1]));
  }
  return out.length ? '?' + out.join('&') : '';
}
/* the addon's stream as the interface and the player use it; null when it cannot be played */
/* addonBase tells apart two installations of an addon with the same name */
/* A debrid service that already has the file, from how the addons name it: Torrentio's "[RD+]",
   Comet's "[TORBOX⚡]", "RD⚡" or "⚡ RD", MediaFusion's "⚡"; '' when it is not cached or not said.
   Such a source starts at once, without waiting for peers. */
var CACHED_SERVICES = [
  ['RD', /\b(rd|real[ -]?debrid)\b/i],
  ['AD', /\b(ad|all[ -]?debrid)\b/i],
  ['TB', /\b(tb|torbox)\b/i],
  ['PM', /\b(pm|premiumize)\b/i],
  ['DL', /\b(dl|debrid[ -]?link)\b/i],
  ['ED', /\b(ed|easy[ -]?debrid)\b/i],
  ['OC', /\b(oc|offcloud)\b/i],
  ['PK', /\b(pk|pikpak)\b/i]
];
function cachedService(s) {
  var name = String(s.name || ''),
    plus = name.match(/\[([A-Za-z]{2,10})\+\]/),
    bolt = /\u26A1/.test(name);
  if (!plus && !bolt) return '';
  var said = plus ? plus[1] : name;
  for (var i = 0; i < CACHED_SERVICES.length; i++)
    if (CACHED_SERVICES[i][1].test(said)) return CACHED_SERVICES[i][0];
  return 'debrid';
}
function sourceItem(s, addonName, addonBase) {
  var url = s.url,
    h = s.behaviorHints || {};
  if (!url && s.infoHash)
    url = 'http://127.0.0.1:11470/' + s.infoHash + '/' + (s.fileIdx || 0) + torrentTrackers(s);
  if (!url) return null;
  var item = {
    addon: addonName,
    addonBase: addonBase || '',
    name: s.name || '',
    title: s.title || s.description || '',
    url: url,
    quality: streamQuality(s),
    seeders: streamSeeders(s),
    filename: h.filename || '',
    bingeGroup: h.bingeGroup || '',
    notWebReady: !!h.notWebReady,
    headers: (h.proxyHeaders && h.proxyHeaders.request) || null
  };
  item.cached = cachedService(s);
  var languages = streamLanguageInfo(s);
  item.langs = languages.audio;
  item.subLangs = languages.subs;
  var compat = streamCompatibility(item);
  item.compatLabels = compat.labels;
  item.compatRank = compat.rank;
  return item;
}
/* what the local server keeps for a source it is about to play (server/stream-refs.js) */
function streamRefBody(s) {
  return {
    url: s.url,
    addon: s.addon || '',
    addonBase: s.addonBase || '',
    name: s.name || '',
    title: s.title || '',
    filename: s.filename || '',
    bingeGroup: s.bingeGroup || '',
    quality: s.quality || '',
    compat: (s.compatLabels || []).join(','),
    notWebReady: !!s.notWebReady,
    headers: s.headers || null,
    meta: s.meta || null
  };
}
function sourceTraits(value) {
  var t = String(value || '').toLowerCase(),
    out = [];
  var tests = [
    ['hevc', /\b(hevc|x265|h[ ._-]?265)\b/],
    ['h264', /\b(x264|h[ ._-]?264|avc)\b/],
    ['dv', /(dolby[ ._-]?vision|\bdovi\b|\bdv\b)/],
    ['hdr10p', /hdr10\+/],
    ['hdr', /\bhdr\b/],
    ['10bit', /\b(10[ ._-]?bit|main[ ._-]?10)\b/],
    ['eac3', /\b(eac3|e[ ._-]?ac[ ._-]?3|ddp|dd\+)\b/],
    ['ac3', /\b(ac3|dolby[ ._-]?digital)\b/],
    ['aac', /\baac\b/],
    ['dts', /\bdts\b/],
    ['atmos', /\batmos\b/],
    ['webdl', /web[ ._-]?dl/],
    ['bluray', /blu[ ._-]?ray|bdrip/]
  ];
  for (var i = 0; i < tests.length; i++) if (tests[i][1].test(t)) out.push(tests[i][0]);
  return out;
}
/* How well a source keeps the audio language being watched; -1000 rules it out. A release
   with a named language must not become another one, and an unnamed one may be the original
   audio, so changing a dub for it is left to the viewer. Older saved preferences have no
   language and are not judged. */
function nextLanguageFit(wanted, s) {
  if (!wanted) return 0;
  var have = s.langs || [],
    named = [],
    score = 0,
    i;
  for (i = 0; i < wanted.length; i++) if (wanted[i] !== 'multi') named.push(wanted[i]);
  if (!named.length) {
    if (wanted.length) return have.indexOf('multi') >= 0 ? 40 : 0;
    /* nothing named in the episode being watched: prefer sources that name nothing either */
    return have.length ? -15 : 0;
  }
  for (i = 0; i < named.length; i++) {
    if (have.indexOf(named[i]) >= 0) score += 40;
    else
      for (var h = 0; h < have.length; h++)
        if (langBase(have[h]) === langBase(named[i])) {
          score += 25;
          break;
        }
  }
  if (score) return score;
  return have.indexOf('multi') >= 0 ? 5 : -1000;
}
/* The source to carry on with: the addon's own marker for "same release" (bingeGroup, as the
   official apps use it) settles it; without one, the same addon and quality, then the closest
   release. Null when nothing fits, so the viewer chooses from the list. */
function matchingNextSource(items, pref) {
  if (!pref || !pref.addon) return null;
  var wanted = sourceTraits((pref.text || '') + ' ' + (pref.compat || '')),
    best = null,
    bestScore = -9999,
    i,
    s;
  if (pref.binge)
    for (i = 0; i < items.length; i++)
      if (!items[i].stored && items[i].addon === pref.addon && items[i].bingeGroup === pref.binge)
        return items[i];
  if (!pref.quality) return null;
  for (i = 0; i < items.length; i++) {
    s = items[i];
    /* an archive cannot play (streamCompatibility) */
    if (s.stored || s.addon !== pref.addon || s.quality !== pref.quality || s.compatRank >= 4) continue;
    var fit = nextLanguageFit(pref.langs, s);
    if (fit <= -1000) continue;
    var traits = sourceTraits(streamText(s) + ' ' + (s.compatLabels || []).join(' ')),
      score = fit;
    for (var w = 0; w < wanted.length; w++) if (traits.indexOf(wanted[w]) >= 0) score += 12;
    score -= (s.compatRank || 0) * 20;
    if (s.seeders > 0) score += Math.min(15, Math.floor(Math.log(s.seeders + 1) / Math.LN2));
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}
// How subtitles look, shared by the player and by the preview in Settings.
/* the size steps of Settings, which the player's Bigger and Smaller move along and keep */
var SIZEPCT = [72, 80, 100, 120, 140, 160, 180];
/* the usual size is Nuvio's TV app's: about 5.3% of the screen's height (57 px at 1080, 38 at 720) */
var SUB_SCREEN_RATIO = 0.053;
function subSizeOf(step) {
  return Math.round(((window.innerHeight || 1080) * SUB_SCREEN_RATIO * SIZEPCT[step]) / 100);
}
/* outline widths, as a share of the size */
var SUB_OUTLINES = { thin: 0.022, normal: 0.035, thick: 0.055 };
/* As Nuvio's TV app draws them by default: regular letters with a solid outline all around, no
   shadow and no box. A stroke needs paint-order, which old TV browsers lack, so the outline is the
   line drawn at sixteen points around itself. */
var OUTLINE_POINTS = 16;
function subOutlineShadow(color, width) {
  var r = Math.max(1, width),
    sh = [];
  for (var i = 0; i < OUTLINE_POINTS; i++) {
    var a = (i / OUTLINE_POINTS) * 2 * Math.PI;
    sh.push((Math.cos(a) * r).toFixed(2) + 'px ' + (Math.sin(a) * r).toFixed(2) + 'px 0 ' + color);
  }
  return sh.join(',');
}
/* look: size (px), color, opacity, outline (colour), outlineWidth (a name of SUB_OUTLINES), shadow
   and background (how solid, 0 for none) */
function subtitleCss(look) {
  return (
    'font-size:' +
    look.size +
    'px;color:' +
    look.color +
    ';opacity:' +
    look.opacity +
    ';text-shadow:' +
    subOutlineShadow(look.outline, look.size * SUB_OUTLINES[look.outlineWidth]) +
    /* a soft shadow under the outline, when asked for */
    (look.shadow ? ',0 3px 6px rgba(0,0,0,.75)' : '') +
    ';' +
    (look.background > 0
      ? 'background:rgba(0,0,0,' + look.background + ');padding:2px 16px;border-radius:8px;'
      : '')
  );
}
// The wheel of the Magic Remote (or of a mouse) moves through lists: a notch is a press of Up or Down.
var WHEEL_GAP_MS = 90,
  wheelLast = 0,
  /* where the pointer was at the last notch */
  wheelX = -1,
  wheelY = -1;
/* wanted(): whether the wheel does something now */
function wheelToKeys(wanted) {
  document.addEventListener(
    'wheel',
    function (e) {
      if (!wanted()) return;
      e.preventDefault();
      wheelX = e.clientX;
      wheelY = e.clientY;
      var now = Date.now();
      if (!e.deltaY || now - wheelLast < WHEEL_GAP_MS) return;
      wheelLast = now;
      var press = document.createEvent('Event');
      press.initEvent('keydown', true, true);
      press.keyCode = e.deltaY > 0 ? 40 : 38;
      document.dispatchEvent(press);
    },
    { passive: false }
  );
}
/* A list that moves under a pointer that stays still puts another item under it: that is not
   someone pointing at the item, and the focus stays where the wheel took it. */
function movedByWheel(e) {
  return e.clientX === wheelX && e.clientY === wheelY;
}
// Whether the app ended without being closed: a TV short of memory ends it at once, and it opens
// again by itself or by the viewer's hand. While a page shows it keeps a record of where it is,
// which leaving the page or the app takes away; one found at the next start tells what happened.
var RUN_KEY = 'runningAt',
  RUN_BEAT_MS = 15000,
  /* an older record says little: the TV may have been unplugged */
  RUN_RECENT_MS = 120000;
/* where() names the screen; ended(where) is told about the last run, when it ended by itself */
function keepRunRecord(where, ended) {
  function read() {
    try {
      return JSON.parse(localStorage.getItem(RUN_KEY) || 'null');
    } catch (e) {
      return null;
    }
  }
  function beat() {
    if (document.hidden || document.webkitHidden) return;
    try {
      localStorage.setItem(RUN_KEY, JSON.stringify({ at: Date.now(), where: where() }));
    } catch (e) {}
  }
  function leave() {
    try {
      localStorage.removeItem(RUN_KEY);
    } catch (e) {}
  }
  function shownOrHidden() {
    if (document.hidden || document.webkitHidden) leave();
    else beat();
  }
  var last = read(),
    age = last ? Date.now() - last.at : -1;
  if (age >= 0 && age < RUN_RECENT_MS) ended(last.where);
  beat();
  setInterval(beat, RUN_BEAT_MS);
  window.addEventListener('pagehide', leave, false);
  document.addEventListener('visibilitychange', shownOrHidden, false);
  document.addEventListener('webkitvisibilitychange', shownOrHidden, false);
}
// Applying the interface language to the static markup and switching it.
function applyTextSize() {
  if (lsRaw('uiTextSize', 'normal') === 'large') bodyAdd('bigtext');
  else bodyRemove('bigtext');
}
/* drawn before the icon set (artwork.js) is loaded */
var GLOBE_ICON =
  '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 100 20 10 10 0 000-20zm6.9 6h-2.9a15.7 15.7 0 00-1.4-3.6A8 8 0 0118.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8.2 8.2 0 010-4h3.4a16.5 16.5 0 000 4H4.3zm.8 2h2.9c.3 1.3.8 2.5 1.4 3.6A8 8 0 015.1 16zM8 8H5.1a8 8 0 014.3-3.6C8.8 5.5 8.4 6.7 8 8zm4 12c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a14.7 14.7 0 010-4h4.6a14.7 14.7 0 010 4zm.3 5.6c.6-1.1 1.1-2.3 1.4-3.6h2.9a8 8 0 01-4.3 3.6zm1.7-5.6a16.5 16.5 0 000-4h3.4a8.2 8.2 0 010 4h-3.4z"/></svg>';
function uiLanguageLabel(code) {
  return UI_LANGUAGES[code];
}
function applyStaticLanguage() {
  var navPairs = {
    chipSearch: 'navSearch',
    chipHome: 'navHome',
    chipDisc: 'navDiscover',
    chipLib: 'navLibrary',
    chipCal: 'navCalendar',
    chipTv: 'navChannels',
    chipAddons: 'navAddons',
    chipSet: 'navSettings',
    chipUpdate: 'updateNav',
    chipExit: 'exitLeave'
  };
  for (var nid in navPairs)
    if (Object.prototype.hasOwnProperty.call(navPairs, nid) && $(nid)) {
      var labels = $(nid).getElementsByClassName('navlabel');
      if (labels.length) labels[0].textContent = tx(navPairs[nid]);
    }
  var pairs = {
    sHint: 'searchHint',
    setHint: 'settingsHint',
    setTitle: 'navSettings',
    discTitle: 'discoverTitle',
    lgAccount: 'accountNote',
    lgNote: 'unofficialNote',
    lgSync: 'syncSiteNote',
    lgQrTitle: 'phoneSignIn',
    lgQrHelp: 'scanCode',
    lgEmailTitle: 'emailSignIn',
    lgBtn: 'signIn',
    streamsTitle: 'sources',
    aTitle: 'addonsGroup',
    aHelp: 'addonsHelp',
    aSync: 'syncShort'
  };
  for (var id in pairs)
    if (Object.prototype.hasOwnProperty.call(pairs, id) && $(id)) $(id).textContent = tx(pairs[id]);
  if ($('sBox')) $('sBox').setAttribute('placeholder', tx('searchPlaceholder'));
  if ($('lgEmail')) $('lgEmail').setAttribute('placeholder', tx('email'));
  if ($('lgPass')) $('lgPass').setAttribute('placeholder', tx('password'));
  if ($('lgLang')) $('lgLang').innerHTML = GLOBE_ICON + '<span>' + esc(uiLanguageLabel(UI_LANG)) + '</span>';
}
function setUILanguage(value) {
  var next = normalizeUILanguage(value);
  loadUILanguage(next);
  UI_LANG = next;
  lsRawSet(UI_LANG_KEY, next);
  applyStaticLanguage();
  try {
    invalidateBoards();
  } catch (e) {}
  return next;
}
window.__SC_UI_LANGUAGE__ = function () {
  return UI_LANG;
};
window.__SC_SET_UI_LANGUAGE__ = setUILanguage;
applyStaticLanguage();
if ($('lgStat')) $('lgStat').textContent = tx('generatingCode');
// HTML escaping, time formatting and the toast notification.
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
var toastT = null;
function toast(m, ms) {
  var t = $('toast');
  t.textContent = m;
  t.style.opacity = '1';
  if (toastT) clearTimeout(toastT);
  toastT = setTimeout(function () {
    t.style.opacity = '0';
  }, ms || 2800);
}
// Client diagnostics (/log) and recovery of the local Node service after Quick Start+.
function clientDiag(event, data) {
  try {
    var q = [
      'ev=' + encodeURIComponent(String(event || 'shell')),
      'screen=' + encodeURIComponent(String(SCR || ''))
    ];
    data = data || {};
    for (var k in data)
      if (Object.prototype.hasOwnProperty.call(data, k) && data[k] != null)
        q.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(data[k]).slice(0, 160)));
    var im = new Image();
    im.src = '/log?' + q.join('&') + '&_=' + Date.now();
  } catch (e) {}
}
var runtimeRecovering = false;
function runtimePing(cb) {
  var done = false;
  function finish(ok) {
    if (done) return;
    done = true;
    cb(ok);
  }
  try {
    var x = new XMLHttpRequest();
    x.open('GET', '/health?resume=' + Date.now(), true);
    x.onreadystatechange = function () {
      if (x.readyState === 4) finish(x.status >= 200 && x.status < 300);
    };
    x.timeout = 900;
    x.ontimeout = function () {
      finish(false);
    };
    x.onerror = function () {
      finish(false);
    };
    x.send();
    setTimeout(function () {
      finish(false);
    }, 1100);
  } catch (e) {
    finish(false);
  }
}
function runtimeStart(cb) {
  startService(TV_PROFILE.serviceId, cb);
}
function runtimeRecover() {
  if (runtimeRecovering) return;
  runtimeRecovering = true;
  runtimePing(function (up) {
    if (up) {
      runtimeRecovering = false;
      clientDiag('resume_ok', {});
      return;
    }
    toast(tx('runtimeRestoring'));
    clientDiag('resume_restart', {});
    runtimeStart(function () {
      var tries = 0;
      function check() {
        runtimePing(function (ok) {
          if (ok) {
            clientDiag('resume_recovered', { tries: tries });
            location.reload();
            return;
          }
          tries++;
          if (tries < 20) {
            setTimeout(check, 500);
            return;
          }
          runtimeRecovering = false;
          toast(tx('runtimeUnavailable'));
          clientDiag('resume_failed', { tries: tries });
        });
      }
      check();
    });
  });
}
window.__SC_RESUME_CHECK__ = runtimeRecover;
function reloadUi() {
  var url = appUrl('/beta?recover=' + Date.now());
  try {
    location.replace(url);
  } catch (e) {
    try {
      location.reload();
    } catch (ignore) {
      runtimeRecovering = false;
    }
  }
}
function clearTemporaryUiState() {
  var keys = storageKeys(),
    kill = [],
    i;
  stopIdleTrailer();
  try {
    if (disc && disc.request && disc.request.abort) disc.request.abort();
    if (disc) {
      disc.gen++;
      disc.request = null;
      disc.loading = false;
    }
  } catch (e) {}
  try {
    if (search && search.requests) {
      for (i = 0; i < search.requests.length; i++)
        if (search.requests[i] && search.requests[i].abort) search.requests[i].abort();
      search.requests = [];
      search.gen++;
    }
  } catch (e) {}
  metaMem = {};
  metaMemOrder = [];
  warmed = {};
  warmedN = 0;
  for (i = 0; i < keys.length; i++)
    if (
      keys[i].indexOf('beta_cat_') === 0 ||
      keys[i].indexOf('beta_meta_') === 0 ||
      keys[i].indexOf('beta_discover_v3_') === 0
    )
      kill.push(keys[i]);
  for (i = 0; i < kill.length; i++)
    try {
      localStorage.removeItem(kill[i]);
    } catch (ignore) {}
}
function manualRecover() {
  if (runtimeRecovering) return;
  runtimeRecovering = true;
  toast(tx('reloadingApp'));
  clientDiag('manual_reload', { reason: 'settings' });
  clearTemporaryUiState();
  runtimePing(function (up) {
    if (up) {
      setTimeout(reloadUi, 80);
      return;
    }
    clientDiag('manual_restart', {});
    runtimeStart(function () {
      var tries = 0;
      function check() {
        runtimePing(function (ok) {
          if (ok) {
            clientDiag('manual_recovered', { tries: tries });
            reloadUi();
            return;
          }
          tries++;
          if (tries < 20) {
            setTimeout(check, 500);
            return;
          }
          runtimeRecovering = false;
          toast(tx('runtimeUnavailable'));
          clientDiag('manual_failed', { tries: tries });
        });
      }
      check();
    });
  });
}
window.__SC_MANUAL_RECOVER__ = manualRecover;
// How fast the screen answers the remote, measured on the TV itself for Diagnostics: the time
// from a key to the frame that shows its result, and frames that came late while keys arrived.
var smooth = { waits: [], late: 0, frames: 0 };
function keyAnswered(started) {
  if (!window.requestAnimationFrame) return;
  /* the frame after the next one is the first that can show what the key changed */
  requestAnimationFrame(function () {
    requestAnimationFrame(function (now) {
      var wait = Math.round((now || Date.now()) - started);
      if (wait < 0 || wait > 5000) return;
      smooth.waits.push(wait);
      if (smooth.waits.length > 60) smooth.waits.shift();
    });
  });
}
/* frames are watched only for a moment after each key, so an idle TV does no work */
var frameWatchUntil = 0,
  frameWatching = false;
function watchFrames() {
  frameWatchUntil = Date.now() + 1500;
  if (frameWatching || !window.requestAnimationFrame) return;
  frameWatching = true;
  var last = 0;
  function tick(now) {
    now = now || Date.now();
    if (last) {
      smooth.frames++;
      if (now - last > 50) smooth.late += Math.min(10, Math.round((now - last) / 16.7) - 1);
    }
    last = now;
    if (Date.now() < frameWatchUntil) requestAnimationFrame(tick);
    else {
      frameWatching = false;
      checkCalm();
    }
  }
  requestAnimationFrame(tick);
}
/* Motion that fits the TV: where the standard look's transitions cannot keep up (a quarter of the
   frames late while keys arrive, over enough of them), it drops only its motion, as the light look
   does, and keeps its pictures and shadows. Kept for the next starts; choosing a look again measures
   anew (lookChosen). */
var CALM_MIN_FRAMES = 150,
  CALM_LATE_SHARE = 0.25;
function checkCalm() {
  if (uiLook() !== 'standard' || lsRaw('calmMotion', '') === '1') return;
  var seen = smooth.frames + smooth.late;
  if (seen < CALM_MIN_FRAMES || smooth.late / seen < CALM_LATE_SHARE) return;
  lsRawSet('calmMotion', '1');
  applyCalm();
}
function applyCalm() {
  if (uiLook() === 'standard' && lsRaw('calmMotion', '') === '1') bodyAdd('calm');
  else bodyRemove('calm');
}
function noteKey() {
  keyAnswered(window.performance && performance.now ? performance.now() : Date.now());
  watchFrames();
}
/* '42 ms typical · 180 ms slowest · 3 % of frames late', or '' before any key */
function smoothnessLine() {
  var w = smooth.waits.slice().sort(function (a, b) {
    return a - b;
  });
  if (!w.length) return '';
  var late = smooth.frames ? Math.round((smooth.late / (smooth.frames + smooth.late)) * 100) : 0;
  return tx('diagRemote', w[Math.floor(w.length / 2)], w[w.length - 1], late);
}
// Poster, backdrop and icon URLs, the look that decides their sizes, and the Simple mode.
/* the look this TV had before anyone chose: light on the TVs the profile already treats as small.
   The modern look of the 4.0 tests is gone: a TV that chose it has the standard one. */
var PROFILE_LOW_MEMORY = !!TV_PROFILE.lowMemory;
function uiLook() {
  return lsRaw('uiLook', '') === 'light' || (!lsRaw('uiLook', '') && PROFILE_LOW_MEMORY)
    ? 'light'
    : 'standard';
}
/* how many titles Discover keeps loading (Settings); small TVs start lower */
var DISCOVER_CACHED = 80;
function discoverMax() {
  var chosen = parseInt(lsRaw('discoverMax', ''), 10);
  if (chosen > 0) return chosen;
  return (TV_PROFILE.discoverCap || 80) < 80 ? 80 : 200;
}
/* Simple: fewer choices on screen (Settings) */
function simpleMode() {
  return lsRaw('uiMode', 'full') === 'simple';
}
function isImdb(id) {
  return String(id || '').indexOf('tt') === 0;
}
/* a title's logo: its own, or the one Stremio's picture service keeps for an IMDb title */
function logoOf(it) {
  if (it.logo) return it.logo;
  return isImdb(it.id) ? 'https://images.metahub.space/logo/medium/' + it.id + '/img' : '';
}
function posterOf(it) {
  if (it.poster) return it.poster;
  return isImdb(it.id) ? 'https://images.metahub.space/poster/small/' + it.id + '/img' : '';
}
/* RPDB posters print their ratings along the bottom edge, so a labelled card shows its title under
   the poster instead of over it; a grid's rows grow by that line (titleUnderExtra) */
function titleUnder(it) {
  return !!it && /ratingposterdb\.com/i.test(posterOf(it));
}
function titleUnderExtra(it) {
  return titleUnder(it) ? ((document.documentElement.clientHeight || 1080) <= 800 ? 26 : 36) : 0;
}
var ICON = {
  exit: '<svg viewBox="0 0 24 24"><path d="M10 17l1.4-1.4L8.8 13H20v-2H8.8l2.6-2.6L10 7l-5 5zM4 3h8v2H4v14h8v2H4a2 2 0 01-2-2V5a2 2 0 012-2z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  info: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 100 20 10 10 0 000-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>',
  similar: '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h16v2H4v-2z"/></svg>',
  trailer:
    '<svg viewBox="0 0 24 24"><path d="M17 10.5V7a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h12a1 1 0 001-1v-3.5l4 4v-11l-4 4z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><path d="M4 4h7v7H4V4zm9 0h7v7h-7V4zM4 13h7v7H4v-7zm9 0h7v7h-7v-7z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M9 16.17l-3.88-3.88L3.7 13.7 9 19 21 7l-1.41-1.42z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
  close:
    '<svg viewBox="0 0 24 24"><path d="M18.3 5.7L12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z"/></svg>'
};
function bgOf(it) {
  if (it.background) return it.background;
  if (isImdb(it.id)) return 'https://images.metahub.space/background/medium/' + it.id + '/img';
  return it.poster || '';
}
function bgSmall(it) {
  var u = String(bgOf(it) || '');
  return u.replace(/(images\.metahub\.space\/background\/)[a-z]+\//, '$1small/');
}
/* The width the local server reduces a background to: smaller in the light look, the
   package's own otherwise. */
function bgWidth() {
  return uiLook() === 'light' ? 640 : 0;
}
/* sharp: the featured titles' wider background, 1280 px, except on small TVs and in the light look */
function bgMid(it, sharp) {
  var u = String(bgOf(it) || '');
  if (!u) return u;
  /* reducing the image takes FFmpeg: without it, the smaller version from the artwork server */
  if (!HAS_MEDIA_TOOLS) return bgSmall(it);
  var width = sharp && !TV_PROFILE.lowMemory && uiLook() !== 'light' ? 1280 : bgWidth(),
    size = width >= 1280 ? 'large' : 'medium';
  return (
    '/artwork?u=' +
    encodeURIComponent(u.replace(/(images\.metahub\.space\/background\/)[a-z]+\//, '$1' + size + '/')) +
    (width ? '&w=' + width : '')
  );
}
// Stremio account session and library synchronization.
/* ================= account / library ================= */
function user() {
  return lsJson('user');
}
function authKey() {
  return lsJson('authKey');
}
/* signed in with a Nuvio account (experimental): the local server answers its calls */
function isNuvioAccount() {
  return /^nuvio:/.test(String(authKey() || ''));
}
/* Library / Continue Watching / watched all sync to the Stremio account, exactly like
   the official apps: items live under lib_<first4 of user._id>_<id> (shared with the
   classic shell on this origin), pulled on boot and pushed on every change. */
function libPrefix() {
  var u = user();
  if (u && u._id) return 'lib_' + u._id.slice(0, 4) + '_';
  var keys = storageKeys();
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (k.indexOf('lib_') === 0) {
      var j = k.indexOf('_', 4);
      if (j > 0) return k.slice(0, j + 1);
    }
  }
  return 'lib_local_';
}
var PRE = libPrefix();
window.__SC_PHASE__('M1');
function allLib() {
  var out = [],
    keys = storageKeys();
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (k.indexOf(PRE) !== 0) continue;
    var it = lsJson(k);
    if (it && it._id) out.push(it);
  }
  return out;
}
/* whole minutes left, or 0 when the numbers cannot be trusted */
function watchMinutesLeft(offsetMs, durationMs) {
  if (!(durationMs > 0) || !(offsetMs > 60000) || offsetMs >= durationMs) return 0;
  return Math.max(1, Math.round((durationMs - offsetMs) / 60000));
}
/* the episode the player recorded as next when this one finished */
function upNextOf(id, vid) {
  var next = lsRaw('tvnext_' + id + '_' + vid, '');
  return next && next !== vid ? next : '';
}
/* A series item whose position sits at the very start points at its next episode: the
   official apps move it there (position 1 ms) once an episode is finished. */
function upNextPointer(it) {
  var s = it.state || {};
  return it.type === 'series' && s.video_id && s.timeOffset > 0 && s.timeOffset < 60000 ? s.video_id : '';
}
/* Continue Watching card data: a finished episode becomes its next episode, and the
   minutes left are only shown when the saved numbers can be trusted. */
function cwCard(it) {
  var s = it.state || {},
    next = upNextPointer(it) || (watchFinished(s.timeOffset, s.duration) ? upNextOf(it._id, s.video_id) : '');
  return {
    id: it._id,
    type: it.type || 'movie',
    name: it.name,
    poster: it.poster,
    background: it.background,
    videoId: next || s.video_id || it._id,
    progress: next ? 0 : s.duration > 0 ? s.timeOffset / s.duration : 0,
    minutesLeft: next ? 0 : watchMinutesLeft(s.timeOffset, s.duration),
    upNext: !!next,
    cw: true
  };
}
window.__SC_CW_CARD__ = cwCard;
/* the day an episode airs, short: "Tue 24 Nov" */
function airDay(at) {
  try {
    return new Date(at).toLocaleDateString(UI_LANG, { weekday: 'short', day: 'numeric', month: 'short' });
  } catch (e) {
    return new Date(at).toISOString().slice(5, 10);
  }
}
/* "Up next · S2 E6", "S2 E5 · 12 min left" or "48 min left" under a Continue Watching title */
function cwSubtitle(it) {
  var ep = '',
    at = episodeOfId(it.videoId);
  if (at) {
    if (it.upNext) return tx('cwUpNext', at.season, at.episode);
    if (it.airsAt) return tx('upcomingTag', at.season, at.episode, airDay(it.airsAt));
    if (it.fresh) return tx('newEpisodeTag', at.season, at.episode);
    ep = tx('cwEpisode', at.season, at.episode);
  }
  var left = it.minutesLeft ? tx('cwLeft', it.minutesLeft) : '';
  return ep && left ? ep + '  ·  ' + left : ep || left;
}
/* As in Stremio, an item removed from the library stays only while it is temporary */
function cwItems(limit) {
  var out = [],
    lib = allLib();
  for (var i = 0; i < lib.length; i++) {
    var it = lib[i],
      s = it.state || {};
    if ((it.removed && !it.temp) || isLiveType(it.type)) continue;
    if (!upNextPointer(it)) {
      if (!s.timeOffset || s.timeOffset < 60000) continue;
      /* a finished episode stays only when its next episode is known (cwCard) */
      if (watchFinished(s.timeOffset, s.duration) && !(it.type === 'series' && upNextOf(it._id, s.video_id)))
        continue;
    }
    if (!it.name) continue;
    out.push(it);
  }
  out.sort(function (a, b) {
    return String(b._mtime || '').localeCompare(String(a._mtime || ''));
  });
  return out.slice(0, limit || 12);
}
window.__SC_CW_ITEMS__ = cwItems;
function libGridItems() {
  var out = [],
    lib = allLib();
  for (var i = 0; i < lib.length; i++) {
    var it = lib[i];
    if (it.removed || isLiveType(it.type)) continue;
    if (!it.name) continue;
    out.push(it);
  }
  out.sort(function (a, b) {
    return String(b._mtime || '').localeCompare(String(a._mtime || ''));
  });
  return out.slice(0, TV_PROFILE.libraryCap);
}
/* pull the account library on boot: newest-mtime-wins, then rebuild the boards */
/* a modification time as milliseconds, from a number or an ISO string */
function mtimeMs(v) {
  if (typeof v === 'number') return v;
  var t = Date.parse(v || '');
  return isNaN(t) ? 0 : t;
}
window.__SC_MTIME_MS__ = mtimeMs;
function pullLib(cb) {
  var ak = authKey();
  if (!ak) {
    if (cb) cb();
    return;
  }
  postJson(API + '/api/datastoreMeta', { authKey: ak, collection: 'libraryItem' }, function (r) {
    var rows = r && r.result;
    if (!rows || !rows.length) {
      if (cb) cb();
      return;
    }
    /* datastoreMeta returns modification times in milliseconds while items carry ISO
       strings, so both are compared as times (a text comparison never pulled anything
       that already existed here). Items newer here than on the account, or missing
       there, are pushed back: a push lost when the player closed is not lost for good. */
    var want = [],
      onServer = {},
      push = [];
    for (var i = 0; i < rows.length; i++) {
      var id = rows[i][0],
        mt = mtimeMs(rows[i][1]),
        loc = lsJson(PRE + id);
      onServer[id] = 1;
      if (!loc || mtimeMs(loc._mtime) < mt) {
        if (want.length < 150) want.push(id);
      } else if (mtimeMs(loc._mtime) > mt + 1000 && push.length < 50) push.push(loc);
    }
    var local = allLib();
    for (var l = 0; l < local.length && push.length < 50; l++) {
      var li = local[l],
        ls = li.state || {};
      if (li._id && !onServer[li._id] && (li.removed === false || ls.timeOffset > 0)) push.push(li);
    }
    pushLibItems(push);
    if (!want.length) {
      if (cb) cb();
      return;
    }
    postJson(
      API + '/api/datastoreGet',
      { authKey: ak, collection: 'libraryItem', ids: want, all: false },
      function (g) {
        var items = g && g.result;
        if (items && items.length)
          for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (it && it._id) lsSet(PRE + it._id, it);
          }
        if (cb) cb();
      }
    );
  });
}
/* What belongs to the profile in use, asked again for the next one: another Nuvio profile kept
   seeing the last one's new episodes, upcoming row and collections for up to a day. */
function forgetProfileData() {
  ['addons', 'newEpisodes', 'beta_calendar', 'nuvioCollections', 'nuvioHome'].forEach(function (k) {
    try {
      localStorage.removeItem(k);
    } catch (e) {}
  });
}
/* push one library item up to the account (datastorePut = how Stremio persists it) */
/* Signing out: the account is told, and what this TV kept of it is forgotten */
function signOut() {
  /* the account's own key: signing out the owner signs every profile out (stremioProfiles) */
  var ak = lsJson('stremioMasterKey') || authKey();
  postJson(API + '/api/logout', { authKey: ak }, function () {}, 4000);
  var kill = [];
  for (var i = 0; i < localStorage.length; i++) {
    var k = localStorage.key(i);
    if (
      k === 'authKey' ||
      k === 'user' ||
      k === 'profileFace' ||
      k === 'stremioMasterKey' ||
      k === 'newEpisodes' ||
      k === 'addons' ||
      k === 'addonsLastModified' ||
      k === 'blib_migrated' ||
      k.indexOf('lib_') === 0 ||
      k.indexOf('blib_') === 0 ||
      k.indexOf('subs_') === 0 ||
      k.indexOf('tvstream_') === 0 ||
      k.indexOf('beta_') === 0
    )
      kill.push(k);
  }
  for (var j = 0; j < kill.length; j++) {
    try {
      localStorage.removeItem(kill[j]);
    } catch (e) {}
  }
}
/* After a sign-in: the key, then the account's user and addons; done(true) for a Nuvio
   account, which asks whose profile it is first. Addons that take long are not waited for
   more than 4 s once the account answered. */
function completeSignIn(ak, user, done) {
  lsSet('authKey', ak);
  if (user) lsSet('user', user);
  if (isNuvioAccount()) return done(true);
  postJson(API + '/api/getUser', { authKey: ak }, function (j) {
    if (j && j.result) lsSet('user', j.result);
    var called = false;
    function once() {
      if (called) return;
      called = true;
      done(false);
    }
    syncAddons(once);
    setTimeout(once, 4000);
  });
}
function pushLib(item) {
  if (item && item._id) pushLibItems([item]);
}
function pushLibItems(items) {
  var ak = authKey();
  if (!ak || !items || !items.length) return;
  postJson(
    API + '/api/datastorePut',
    { authKey: ak, collection: 'libraryItem', changes: items },
    function () {},
    9000
  );
}
// Account addon collection.
/* addons: silent pull from the account at every boot (no buttons needed) */
/* The list holds every addon's whole manifest (often hundreds of KB): it is read once and kept while
   the stored text is the same, instead of parsed again for each folder and row of Home, which on a
   weak TV kept the native app's server busy for minutes. Callers only read it. */
var addonsRead = { raw: undefined, list: [] };
function addons() {
  var raw = null;
  try {
    raw = localStorage.getItem('addons');
  } catch (e) {}
  if (raw !== addonsRead.raw) {
    addonsRead.raw = raw;
    try {
      addonsRead.list = JSON.parse(raw || 'null') || [];
    } catch (e) {
      addonsRead.list = [];
    }
  }
  return addonsRead.list;
}
/* The addons asked for catalogs, metadata and sources: all but Local files, which the
   streaming server serves for a computer's own video folders. The TV has none, so asking
   it only costs requests and "did not answer" entries in Diagnostics. */
function remoteAddons() {
  var all = addons(),
    out = [];
  for (var i = 0; i < all.length; i++)
    if (
      !/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\//i.test(String((all[i] && all[i].transportUrl) || ''))
    )
      out.push(all[i]);
  return out;
}
/* Nuvio Collections of the profile (folders of catalogs), kept for the Home rows */
function nuvioCollections() {
  return isNuvioAccount() ? lsJson('nuvioCollections') || [] : [];
}
function syncCollections(cb) {
  var ak = authKey();
  if (!ak || !isNuvioAccount()) {
    if (cb) cb(false);
    return;
  }
  postJson(API + '/api/collectionsGet', { authKey: ak }, function (r) {
    var got = r && r.result;
    if (!got || typeof got.length !== 'number') {
      if (cb) cb(false);
      return;
    }
    /* the Home order kept by Nuvio: catalogs and collections mixed, each one on or off */
    lsSet('nuvioHome', { items: r.home || [], showType: r.showType !== false });
    var cur = '';
    try {
      cur = localStorage.getItem('nuvioCollections') || '';
    } catch (e) {}
    var next = JSON.stringify(got);
    if (next !== cur) {
      lsRawSet('nuvioCollections', next);
      if (cb) cb(true);
    } else if (cb) cb(false);
  });
}
function syncAddons(cb) {
  var ak = authKey();
  if (!ak) {
    if (cb) cb(false);
    return;
  }
  postJson(API + '/api/addonCollectionGet', { authKey: ak, update: true }, function (r) {
    var got = r && r.result && r.result.addons;
    if (!got || !got.length) {
      if (cb) cb(false);
      return;
    }
    var cur = '';
    try {
      cur = localStorage.getItem('addons') || '';
    } catch (e) {}
    var next = JSON.stringify(got);
    if (next !== cur) {
      lsRawSet('addons', next);
      lsRawSet('addonsLastModified', String(Date.now()));
      if (cb) cb(true);
    } else if (cb) cb(false);
  });
}
// Catalog discovery from installed addons (Home rows, Discover filters).
/* ================= addon-driven catalogs ================= */
/* the query string of the installed addon whose base is `base` ('' for Cinemeta or none) */
function addonQueryFor(list, base) {
  for (var i = 0; i < (list || []).length; i++)
    if (list[i] && addonBase(list[i]) === base) return addonQuery(list[i]);
  return '';
}
function typeLabel(t) {
  var value = String(t || '');
  if (value === 'movie') return tx('movies');
  if (value === 'series') return tx('series');
  if (value === 'anime') return tx('anime');
  value = value.replace(/[_-]+/g, ' ');
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : tx('other');
}
/* Genres and catalog names as Cinemeta and TMDB's addons give them, in English, shown in the
   interface's language; the addons are still asked with their own words. Others stay as given. */
var GENRE_KEYS = {
  action: 'genreAction',
  adventure: 'genreAdventure',
  animation: 'genreAnimation',
  biography: 'genreBiography',
  comedy: 'genreComedy',
  crime: 'genreCrime',
  documentary: 'genreDocumentary',
  drama: 'genreDrama',
  family: 'genreFamily',
  fantasy: 'genreFantasy',
  history: 'genreHistory',
  horror: 'genreHorror',
  mystery: 'genreMystery',
  romance: 'genreRomance',
  scifi: 'genreSciFi',
  sciencefiction: 'genreSciFi',
  sport: 'genreSport',
  thriller: 'genreThriller',
  war: 'genreWar',
  western: 'genreWestern',
  realitytv: 'genreRealityTv',
  reality: 'genreRealityTv',
  talkshow: 'genreTalkShow',
  talk: 'genreTalkShow',
  gameshow: 'genreGameShow',
  music: 'genreMusic',
  news: 'genreNews',
  kids: 'genreKids',
  soap: 'genreSoap',
  tvmovie: 'genreTvMovie',
  actionadventure: 'genreActionAdventure',
  scififantasy: 'genreSciFiFantasy',
  warpolitics: 'genreWarPolitics'
};
var CATALOG_KEYS = { popular: 'catPopular', new: 'catNew', featured: 'catFeatured' };
function wordKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}
function genreName(genre) {
  var key = GENRE_KEYS[wordKey(genre)];
  return key ? tx(key) : String(genre || '');
}
function genreNames(genres) {
  var out = [];
  for (var i = 0; genres && i < genres.length; i++) out.push(genreName(genres[i]));
  return out;
}
function catalogName(name) {
  var key = CATALOG_KEYS[wordKey(name)];
  return key ? tx(key) : String(name || '');
}
function discoverCatalogInfo(cat) {
  var ex = (cat && cat.extra) || [],
    blocked = false,
    genreOptions = [],
    genreRequired = false;
  for (var e = 0; e < ex.length; e++) {
    var x = ex[e] || {},
      name = String(x.name || '');
    if (x.isRequired && name !== 'genre') blocked = true;
    if (name === 'genre') {
      genreRequired = !!x.isRequired;
      if (x.options && x.options.length) genreOptions = x.options.slice(0);
    }
  }
  if (!genreOptions.length && cat && cat.genres) genreOptions = cat.genres.slice(0);
  if (cat && cat.extraRequired && cat.extraRequired.length)
    for (var er = 0; er < cat.extraRequired.length; er++)
      if (cat.extraRequired[er] !== 'genre') blocked = true;
  return { blocked: blocked, genreOptions: genreOptions, genreRequired: genreRequired };
}
function discoverTypes() {
  var values = ['movie', 'series'],
    seen = { movie: true, series: true },
    a = remoteAddons();
  for (var i = 0; i < a.length; i++) {
    var man = a[i] && a[i].manifest;
    if (!man || !man.catalogs) continue;
    for (var c = 0; c < man.catalogs.length; c++) {
      var cat = man.catalogs[c],
        type = String((cat && cat.type) || '');
      if (!type || cat.id == null || seen[type] || discoverCatalogInfo(cat).blocked) continue;
      seen[type] = true;
      values.push(type);
    }
  }
  var out = [];
  for (var n = 0; n < values.length; n++) out.push({ value: values[n], label: typeLabel(values[n]) });
  return out;
}
window.__SC_DISCOVER_TYPES__ = discoverTypes;
function stableHash(value) {
  var s = String(value || ''),
    h = 2166136261;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
  }
  return (h >>> 0).toString(36);
}
function catalogCacheKey(addon, cat) {
  var m = (addon && addon.manifest) || {};
  return (
    'v2_' +
    stableHash([m.id || '', addonBase(addon || {}), (cat && cat.type) || '', (cat && cat.id) || ''].join('|'))
  );
}
var CATALOG_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
/* Nuvio Collections of the profile, pinned ones first, in the order Nuvio keeps them */
function orderedCollections() {
  var cols = nuvioCollections(),
    out = [],
    i;
  for (i = 0; i < cols.length; i++) if (cols[i] && cols[i].pinToTop) out.push(cols[i]);
  for (i = 0; i < cols.length; i++) if (cols[i] && !cols[i].pinToTop) out.push(cols[i]);
  return out;
}
/* The sources of a Collections folder: one per source that points at an installed addon catalog,
   with what a page of it needs ({ base, type, id, query, genre }); TMDB and Trakt sources need
   Nuvio's own feeds, so they come marked unavailable. */
function folderSources(folder) {
  var a = remoteAddons(),
    byId = {},
    out = [],
    showType = (lsJson('nuvioHome') || {}).showType;
  for (var i = 0; i < a.length; i++) {
    var man = a[i] && a[i].manifest;
    if (man && man.id && !byId[man.id]) byId[man.id] = a[i];
  }
  var sources = folder.sources && folder.sources.length ? folder.sources : folder.catalogSources || [];
  for (var s = 0; s < sources.length && out.length < (TV_PROFILE.catalogRowsCap || 16); s++) {
    var src = sources[s] || {};
    if (src.provider && src.provider !== 'addon') {
      out.push({ title: src.title || src.provider, unavailable: true });
      continue;
    }
    var addon = byId[src.addonId],
      cats = (addon && addon.manifest.catalogs) || [],
      cat = null,
      byIdOnly = null;
    for (var k = 0; k < cats.length; k++) {
      if (!cats[k] || String(cats[k].id) !== String(src.catalogId)) continue;
      if (cats[k].type === src.type) cat = cats[k];
      else if (!byIdOnly) byIdOnly = cats[k];
    }
    /* the same catalog under another type (anime kept as series, say) still counts */
    cat = cat || byIdOnly;
    /* an addon or catalog not here keeps its place, marked, so the folder never disappears */
    if (!cat) {
      out.push({
        title: (addon && addon.manifest.name) || src.addonId || '?',
        unavailable: true,
        missing: true
      });
      continue;
    }
    /* Nuvio stores "no genre" as the text None (or null) */
    var genre = src.genre ? String(src.genre).trim() : '';
    if (/^(none|null|undefined)$/i.test(genre)) genre = '';
    out.push({
      title:
        (catalogName(cat.name) || folder.title || '') +
        (genre ? ' · ' + genreName(genre) : '') +
        (showType ? ' · ' + typeLabel(cat.type) : ''),
      base: addonBase(addon),
      type: cat.type,
      id: String(cat.id),
      query: addonQuery(addon),
      genre: genre,
      key: catalogCacheKey(addon, cat) + (genre ? '_' + stableHash(genre) : '')
    });
  }
  return out;
}
/* a folder as a Home of rows (viewMode ROWS): one row per available source */
function folderRowDefs(folder) {
  var out = [],
    sources = folderSources(folder);
  for (var i = 0; i < sources.length; i++) {
    var s = sources[i];
    if (s.unavailable) continue;
    out.push({ title: s.title, type: s.type, url: discoverPageUrl(s, s.genre, 0), key: s.key });
  }
  return out;
}
/* how a folder page shows: tabs over a grid (Nuvio's default) or rows; "All" first when there is
   more than one source and the folder asks for it */
function folderView(folder) {
  var sources = folderSources(folder),
    usable = sources.filter(function (s) {
      return !s.unavailable;
    });
  return {
    title: folder.title || '',
    cover: folder.coverImageUrl || '',
    rows: folder.viewMode === 'ROWS',
    all: folder.showAllTab !== false && usable.length > 1,
    sources: sources
  };
}
/* Home rows for the Collections: one row of folder tiles per collection (no requests until a
   folder is opened), only folders that have something to show. A tile is drawn as Nuvio asks:
   poster, square or wide, its cover, else its emoji, else the first letters of its name. */
function collectionTileDefs() {
  var cols = orderedCollections(),
    out = [];
  for (var c = 0; c < cols.length; c++) {
    var tiles = [],
      folders = cols[c].folders || [];
    for (var f = 0; f < folders.length; f++) {
      var folder = folders[f];
      if (!folder || !folderSources(folder).length) continue;
      /* Nuvio's own default shape is square */
      var shape = String(folder.tileShape || 'square').toLowerCase();
      tiles.push({
        folder: folder,
        id: 'folder:' + (folder.id || cols[c].title + '/' + folder.title),
        type: 'folder',
        name: folder.hideTitle ? '' : folder.title || '',
        poster: folder.coverImageUrl || '',
        shape: shape === 'landscape' || shape === 'wide' ? 'wide' : shape === 'square' ? 'square' : 'poster',
        glyph:
          folder.coverEmoji ||
          String(folder.title || '?')
            .slice(0, 2)
            .toUpperCase()
      });
    }
    if (tiles.length)
      out.push({
        title: cols[c].title || '',
        tiles: tiles,
        key: 'collection_' + cols[c].id,
        pinned: !!cols[c].pinToTop
      });
  }
  return out;
}
/* Collections and catalog rows in the order Nuvio keeps (each one on or off, with its own title);
   pinned collections first, and what Nuvio does not name after the rest */
function nuvioHomeOrder(cols, cats) {
  var items = (lsJson('nuvioHome') || {}).items || [],
    rank = {},
    all = cols.concat(cats),
    out = [];
  for (var i = 0; i < items.length; i++) rank[items[i].key] = items[i];
  for (var a = 0; a < all.length; a++) {
    var row = all[a],
      said = rank[row.nkey || row.key];
    if (said && !said.enabled) continue;
    if (said && said.title) row.title = said.title;
    out.push({ row: row, at: row.pinned ? -1 : said ? said.order : 100000 + a });
  }
  out.sort(function (x, y) {
    return x.at - y.at;
  });
  return out.map(function (x) {
    return x.row;
  });
}
/* every addon catalog that can be a Home row, in the addons' order */
function boardCatalogs() {
  var out = [],
    a = remoteAddons();
  for (var i = 0; i < a.length; i++) {
    var man = a[i] && a[i].manifest;
    if (!man || !man.catalogs) continue;
    var base = addonBase(a[i]);
    for (var c = 0; c < man.catalogs.length; c++) {
      var cat = man.catalogs[c];
      if (!cat || !cat.type || cat.id == null) continue;
      var req = false,
        ex = cat.extra || [];
      for (var e = 0; e < ex.length; e++) if (ex[e] && ex[e].isRequired) req = true;
      if (cat.extraRequired && cat.extraRequired.length) req = true;
      if (req) continue; /* search/genre-required catalogs are not board rows (og rule) */
      out.push({
        title: (cat.name ? catalogName(cat.name) + ' · ' : '') + typeLabel(cat.type),
        type: cat.type,
        url: base + '/catalog/' + cat.type + '/' + encodeURIComponent(cat.id) + '.json' + addonQuery(a[i]),
        key: catalogCacheKey(a[i], cat),
        /* the name Nuvio's Home order uses for it */
        nkey: man.id + ':' + cat.type + ':' + cat.id
      });
    }
  }
  return out;
}
/* ---------- the Home rows as the viewer arranged them (Settings > Organize catalogs) ---------- */
/* { order: [row keys], hidden: [row keys] }; rows not named keep their place after the others */
function homeLayout() {
  var l = lsJson('homeLayout') || {};
  return { order: l.order || [], hidden: l.hidden || [] };
}
function arrangeRows(rows, keepHidden) {
  var l = homeLayout(),
    placed = [];
  for (var i = 0; i < rows.length; i++) {
    var at = l.order.indexOf(rows[i].key);
    placed.push({ row: rows[i], rank: at < 0 ? l.order.length + i : at });
  }
  placed.sort(function (a, b) {
    return a.rank - b.rank;
  });
  var out = [];
  for (var p = 0; p < placed.length; p++)
    if (keepHidden || l.hidden.indexOf(placed[p].row.key) < 0) out.push(placed[p].row);
  return out;
}
/* every row Home can show, in the viewer's order, with the hidden ones marked */
function homeRowChoices() {
  var hidden = homeLayout().hidden,
    rows = arrangeRows(boardCatalogs(), true),
    out = [];
  for (var r = 0; r < rows.length; r++)
    out.push({ key: rows[r].key, title: rows[r].title, hidden: hidden.indexOf(rows[r].key) >= 0 });
  return out;
}
/* rows: [{ key, hidden }] in the order wanted */
function saveHomeLayout(rows) {
  var order = [],
    hidden = [];
  for (var i = 0; i < rows.length; i++) {
    order.push(String(rows[i].key));
    if (rows[i].hidden) hidden.push(String(rows[i].key));
  }
  lsSet('homeLayout', { order: order, hidden: hidden });
}
/* HOME rows = YOUR addon catalogs (in order); Cinemeta defaults if none configured */
function homeDefs() {
  var cols = collectionTileDefs(),
    available = boardCatalogs(),
    cats = arrangeRows(available),
    limit = TV_PROFILE.catalogRowsCap || 16;
  if (!cats.length && (!cols.length || !available.length))
    cats = [
      {
        title: tx('popularMovies'),
        type: 'movie',
        url: CIN + '/catalog/movie/top.json',
        key: 'cin_m_top',
        ranked: true
      },
      { title: tx('popularSeries'), type: 'series', url: CIN + '/catalog/series/top.json', key: 'cin_s_top' },
      { title: tx('topMovies'), type: 'movie', url: CIN + '/catalog/movie/imdbRating.json', key: 'cin_m_ir' },
      {
        title: tx('topSeries'),
        type: 'series',
        url: CIN + '/catalog/series/imdbRating.json',
        key: 'cin_s_ir'
      }
    ];
  if (cols.length) {
    /* Apply Nuvio's order and exclusions before counting catalogs. Collections have their own rows. */
    var count = 0;
    return nuvioHomeOrder(cols, cats).filter(function (row) {
      return row.tiles || count++ < limit;
    });
  }
  cats = cats.slice(0, limit);
  /* an addon's own "popular" catalog ranks its first ten too */
  for (var i = 0; i < cats.length; i++)
    if (/\/catalog\/[^\/]+\/top\.json$/.test(cats[i].url || '')) {
      cats[i].ranked = true;
      break;
    }
  return cats;
}
/* The rows Home starts with, from this TV's library: Continue Watching, then the new episodes
   of followed series and the titles added to the library, which otherwise only appear in the
   Library section. wide rows show landscape cards. */
/* What the screensaver shows: the backdrops of what the viewer is watching, waits for and keeps */
var SAVER_MAX = 30;
function screensaverItems() {
  var out = [],
    seen = {};
  function add(it) {
    var id = it && (it.id || it._id),
      background = id && bgOf(it);
    if (!background || seen[id] || out.length >= SAVER_MAX) return;
    seen[id] = 1;
    out.push({ id: id, name: it.name || '', background: background });
  }
  cwItems().forEach(add);
  newEpisodeItems().forEach(add);
  upcomingItems().forEach(add);
  libGridItems().forEach(add);
  return out;
}
/* Settings > Screensaver: minutes without a key before it shows, 0 never */
function screensaverMinutes() {
  return parseInt(lsRaw('screensaver', '5'), 10) || 0;
}
function homeLibraryRows() {
  var rows = [],
    cw = cwItems(),
    cwMapped = [];
  for (var c = 0; c < cw.length; c++) cwMapped.push(cwCard(cw[c]));
  if (cwMapped.length) rows.push({ title: tx('continueWatching'), items: cwMapped, wide: true });
  var episodes = newEpisodeItems(),
    seen = Object.create(null);
  episodes.forEach(function (item) {
    seen[item.id] = true;
  });
  upcomingItems().forEach(function (item) {
    if (!seen[item.id]) episodes.push(item);
  });
  if (episodes.length) rows.push({ title: tx('episodeUpdates'), items: episodes, wide: true });
  var mine = libGridItems().slice(0, 20),
    mineMapped = [];
  for (var mi = 0; mi < mine.length; mi++)
    mineMapped.push({
      id: mine[mi]._id,
      type: mine[mi].type,
      name: mine[mi].name,
      poster: mine[mi].poster,
      background: mine[mi].background
    });
  if (mineMapped.length) rows.push({ title: tx('myList'), items: mineMapped, wide: false });
  return rows;
}
function discoverCatalogs(type) {
  var out = [],
    seen = {},
    a = remoteAddons();
  for (var i = 0; i < a.length; i++) {
    var man = a[i] && a[i].manifest;
    if (!man || !man.catalogs) continue;
    var base = addonBase(a[i]);
    for (var c = 0; c < man.catalogs.length; c++) {
      var cat = man.catalogs[c];
      if (!cat || cat.type !== type || cat.id == null) continue;
      var info = discoverCatalogInfo(cat);
      if (info.blocked) continue;
      var key = [base, type, cat.id].join('|');
      if (seen[key]) continue;
      seen[key] = true;
      out.push({
        label: catalogName(cat.name) || man.name || String(cat.id),
        addon: man.name || '',
        type: type,
        id: String(cat.id),
        base: base,
        query: addonQuery(a[i]),
        key: catalogCacheKey(a[i], cat),
        genres: info.genreOptions,
        genreRequired: info.genreRequired
      });
    }
  }
  /* catalogs of the same name (Popular, Trending) say whose they are */
  var names = {};
  out.forEach(function (c) {
    names[c.label] = (names[c.label] || 0) + 1;
  });
  out.forEach(function (c) {
    if (names[c.label] > 1 && c.addon && c.addon !== c.label) c.label += '  ·  ' + c.addon;
  });
  if (!out.length && (type === 'movie' || type === 'series')) {
    out.push({
      label: tx('popular'),
      type: type,
      id: 'top',
      base: CIN,
      key: 'fallback_top',
      genres: [],
      genreRequired: false
    });
    out.push({
      label: tx('topRated'),
      type: type,
      id: 'imdbRating',
      base: CIN,
      key: 'fallback_rating',
      genres: [],
      genreRequired: false
    });
  }
  return out;
}
/* DISCOVER rows = trending + top + a spread of genres */
var DGEN = [
  ['Action', 'genreAction'],
  ['Comedy', 'genreComedy'],
  ['Sci-Fi', 'genreSciFi'],
  ['Drama', 'genreDrama'],
  ['Horror', 'genreHorror']
];
function discoverGenres(cat) {
  var out = [],
    values = cat && cat.genres && cat.genres.length ? cat.genres : null;
  if (!cat || !cat.genreRequired) out.push({ value: '', label: tx('allGenres') });
  if (values) {
    for (var i = 0; i < values.length; i++)
      out.push({ value: String(values[i]), label: genreName(values[i]) });
  } else if (cat && (cat.genreRequired || cat.base === CIN))
    for (var n = 0; n < DGEN.length; n++) out.push({ value: DGEN[n][0], label: tx(DGEN[n][1]) });
  return out;
}
/* a page of a Discover catalog, in a genre ('' for all), from the title number offset */
function discoverPageUrl(cat, genre, offset) {
  var extra = [];
  if (!cat) return '';
  if (genre) extra.push('genre=' + encodeURIComponent(genre));
  if (offset > 0) extra.push('skip=' + offset);
  return (
    cat.base +
    '/catalog/' +
    cat.type +
    '/' +
    encodeURIComponent(cat.id) +
    (extra.length ? '/' + extra.join('&') : '') +
    '.json' +
    (cat.query || '')
  );
}
/* what is kept of a title of a catalog: enough for its card, and for its page while (or when no)
   addon describes it */
function catalogItem(m, type) {
  return {
    id: m.id,
    type: m.type || type,
    name: m.name,
    poster: m.poster,
    background: m.background,
    imdb_id: m.imdb_id
  };
}
var CATALOG_FAILED_MS = 3 * 60 * 1000,
  catalogFailedAt = {};
function getCatalogUrl(url, key, type, cb) {
  var ck = 'beta_cat_' + key,
    cached = lsJson(ck);
  if (
    cached &&
    cached.v === 2 &&
    cached.t &&
    Date.now() - cached.t < CATALOG_CACHE_TTL &&
    cached.items &&
    cached.items.length
  )
    cb(cached.items, true);
  else cached = null;
  /* Catalogs take the second lane (net.js), away from the pictures, and a failed one is asked once
     more: a row that came back empty on a timeout stayed hidden for the whole session. One that failed
     twice is not asked again for a few minutes, so a dead addon does not hold every Home for its
     timeouts. */
  var tries = 0;
  if (Date.now() - (catalogFailedAt[url] || 0) < CATALOG_FAILED_MS) {
    if (!cached) cb([], false);
    return;
  }
  function ask() {
    tries++;
    xhrJson(url, answered, 20000, true);
  }
  function answered(j, failure) {
    if (failure && tries < 2) return ask();
    if (failure) catalogFailedAt[url] = Date.now();
    else delete catalogFailedAt[url];
    var metas = (j && j.metas) || [];
    if (!metas.length) {
      if (!cached) cb([], false);
      return;
    }
    var slim = [];
    for (var i = 0; i < Math.min(metas.length, TV_PROFILE.catalogCap); i++) {
      var m = metas[i];
      slim.push(catalogItem(m, type));
    }
    var same = cached && cached.items && JSON.stringify(cached.items) === JSON.stringify(slim);
    lsSet(ck, { v: 2, t: Date.now(), items: slim });
    if (!same) cb(slim, false); /* identical to cache -> skip the double row rebuild at boot */
  }
  ask();
}
// The calendar, for both interfaces (the server lays it out: app-api.js calendar).
/* The calendar (as Nuvio's): episodes of the followed series from a week ago to two months ahead,
   by air date. done(items) with each item's series, episode and when it airs. */
var CALENDAR_SERIES = 30,
  CALENDAR_BEFORE = 7 * 86400000,
  CALENDAR_AFTER = 60 * 86400000,
  CALENDAR_AT_ONCE = 4,
  CALENDAR_KEEP_MS = 6 * 3600 * 1000,
  CALENDAR_KEY = 'beta_calendar',
  /* kept in storage too, so a restart of the interface (a new language) keeps the Upcoming row */
  calendarKept = lsJson(CALENDAR_KEY);
/* the series are asked four at a time, and the answer kept six hours */
/* The next episode still to air of each followed series, soonest first, from the calendar kept
   (Home's Upcoming row; calendarEpisodes fills it at start) */
var UPCOMING_MAX = 20;
function upcomingItems() {
  var now = Date.now(),
    hidden = hiddenNewEpisodes(),
    seen = {},
    out = [];
  var items = (calendarKept && calendarKept.items) || [];
  for (var i = 0; i < items.length && out.length < UPCOMING_MAX; i++) {
    var it = items[i];
    /* a series taken out of the episodes row stays out, aired or not */
    if (it.released <= now || seen[it.id] || hidden.indexOf(it.id) >= 0) continue;
    seen[it.id] = 1;
    out.push({
      id: it.id,
      type: 'series',
      name: it.name,
      poster: it.poster,
      background: it.background,
      videoId: it.videoId,
      airsAt: it.released
    });
  }
  return out;
}
function calendarEpisodes(done) {
  if (calendarKept && Date.now() - calendarKept.at < CALENDAR_KEEP_MS) return done(calendarKept.items);
  var series = followedSeries().slice(0, CALENDAR_SERIES),
    now = Date.now(),
    out = [],
    next = 0,
    left = series.length;
  if (!left) return done(out);
  function ask() {
    if (next >= series.length) return;
    var it = series[next++];
    getMeta('series', it._id, function (m) {
      var videos = (m && m.videos) || [];
      for (var i = 0; i < videos.length; i++) {
        var v = videos[i],
          at = releasedTime(v);
        if (!at || at < now - CALENDAR_BEFORE || at > now + CALENDAR_AFTER) continue;
        out.push({
          id: it._id,
          type: 'series',
          name: (m && m.name) || it.name || '',
          poster: it.poster || (m && m.poster) || '',
          background: it.background || (m && m.background) || '',
          videoId: v.id,
          season: v.season,
          episode: v.episode,
          title: v.name || v.title || '',
          released: at
        });
      }
      ask();
      if (--left) return;
      out.sort(function (a, b) {
        return a.released - b.released;
      });
      calendarKept = { at: Date.now(), items: out };
      lsSet(CALENDAR_KEY, calendarKept);
      done(out);
    });
  }
  for (var n = 0; n < CALENDAR_AT_ONCE; n++) ask();
}
// Source discovery, quality/seeder/codec classification and per-profile source budget.
/* ================= streams (generic: any addon that declares them) ================= */
function qualityLabel(value) {
  return value === 'All'
    ? tx('all')
    : value === 'Other'
      ? tx('other')
      : value === 'Recent'
        ? tx('recent')
        : value;
}
window.__SC_STREAM_COMPAT__ = streamCompatibility;
/* Short tags for the source list, read from the same advisory text: quality, language, what
   stands out in picture and sound (Dolby Vision, HDR, Atmos, DTS:X, IMAX, Remux, 5.1/7.1), size
   and seeders. Other codecs only show when they are a compatibility warning. */
/* langKey: the language filter on, whose language the language badges show first */
function sourceTags(s, langKey) {
  var t = streamText(s),
    low = t.toLowerCase(),
    out = [],
    m;
  if (s.cached) out.push({ t: s.cached === 'debrid' ? tx('cachedTag') : s.cached, c: 'cached' });
  if (s.quality && s.quality !== 'Other' && s.quality !== 'Recent') out.push({ t: s.quality, c: 'q' });
  /* where the release comes from; a camera copy is a warning */
  var origin = /\b(hd)?cam(rip)?\b|\b(hd)?ts\b|\btelesync\b/.test(low)
    ? 'CAM'
    : /\bremux\b/.test(low)
      ? ''
      : /\b(blu[ ._-]?ray|bdrip|brrip)\b/.test(low)
        ? 'BluRay'
        : /\bweb[ ._-]?dl\b/.test(low)
          ? 'WEB-DL'
          : /\bweb[ ._-]?rip\b/.test(low)
            ? 'WEBRip'
            : /\bhdtv\b/.test(low)
              ? 'HDTV'
              : '';
  if (origin) out.push({ t: origin, c: origin === 'CAM' ? 'warn' : 'src' });
  /* what makes a release stand out, as badges of their own */
  if (/(dolby[ ._-]?vision|\bdovi\b|\bdv\b)/.test(low)) out.push({ t: 'DOLBY VISION', c: 'fx' });
  if (/hdr10\+/.test(low)) out.push({ t: 'HDR10+', c: 'fx' });
  else if (/\bhdr(10)?\b/.test(low)) out.push({ t: 'HDR', c: 'fx' });
  if (/\batmos\b/.test(low)) out.push({ t: 'ATMOS', c: 'fx' });
  if (/\bdts[ ._-]?x\b/.test(low)) out.push({ t: 'DTS:X', c: 'fx' });
  if (/\bimax\b/.test(low)) out.push({ t: 'IMAX', c: 'fx' });
  if (/\bremux\b/.test(low)) out.push({ t: 'REMUX', c: 'fx' });
  m = low.match(/(?:^|[^0-9])([57])[ ._]1(?![0-9])/);
  if (m) out.push({ t: m[1] + '.1' });
  m = t.match(/(\d+(?:[.,]\d+)?)\s*(gb|gib|mb|mib)\b/i);
  if (m) out.push({ t: m[1].replace(',', '.') + ' ' + m[2].charAt(0).toUpperCase() + 'B', c: 'size' });
  if (s.seeders >= 0) out.push({ t: tx('seedsTag', s.seeders), c: 'seed' });
  /* the audio and subtitle languages go right after the quality */
  var langTags = [];
  var first = langKey && langKey !== 'All' ? langKey.slice(2) : langBase(UI_LANG);
  if (s.langs && s.langs.length) langTags.push({ t: langTagText(s.langs, first), c: 'lang' });
  if (s.subLangs && s.subLangs.length) langTags.push(subTag(s.subLangs, first));
  var at = 0;
  while (at < out.length && (out[at].c === 'cached' || out[at].c === 'q')) at++;
  Array.prototype.splice.apply(out, [at, 0].concat(langTags));
  return out;
}
window.__SC_SOURCE_TAGS__ = sourceTags;
window.__SC_SOURCE_ITEM__ = sourceItem;
window.__SC_SOURCE_TEXT__ = sourceText;
window.__SC_STREAM_LANGUAGES__ = streamLanguages;
window.__SC_LANGUAGE_INFO__ = streamLanguageInfo;
/* 'PT-BR', 'ES-LA · EN', 'MULTI', or the first two and '+2' when there are more */
function langTagText(langs, first) {
  /* past two there is only a count, so the language looked for goes in front */
  function isFirst(code) {
    return langBase(code) === first;
  }
  var names = langs
    .filter(isFirst)
    .concat(
      langs.filter(function (code) {
        return !isFirst(code);
      })
    )
    .map(function (code) {
      return code === 'es-419' ? 'ES-LA' : code.toUpperCase();
    });
  return names.length > 2 ? names.slice(0, 2).join(' · ') + ' +' + (names.length - 2) : names.join(' · ');
}
/* 'LEG EN · PT +4' (subtitles), without the multi marker the words already imply */
function subTag(langs, first) {
  var named = [];
  for (var i = 0; i < langs.length; i++) if (langs[i] !== 'multi') named.push(langs[i]);
  return { t: tx('subsTag') + ' ' + (named.length ? langTagText(named, first) : 'MULTI'), c: 'sublang' };
}
/* filter groups of a source: language bases, 'multi', or 'none' when nothing was detected */
function langGroups(s) {
  var langs = s.langs || [],
    out = [];
  for (var i = 0; i < langs.length; i++) {
    var g = langBase(langs[i]);
    if (out.indexOf(g) < 0) out.push(g);
  }
  if (!out.length) out.push('none');
  return out;
}
/* whether a source passes the language filter of the source list (views/streams.js) */
function inLangFilter(s, key) {
  if (key === 'All') return true;
  var lang = key.slice(2);
  if (key.charAt(0) === 's') return subtitleGroups(s).indexOf(lang) >= 0;
  return langGroups(s).indexOf(lang) >= 0;
}
/* the language groups of a source's subtitles */
function subtitleGroups(s) {
  var out = [],
    subs = s.subLangs || [];
  for (var i = 0; i < subs.length; i++) {
    var g = langBase(subs[i]);
    if (g !== 'multi' && out.indexOf(g) < 0) out.push(g);
  }
  return out;
}
/* every key of the language filter a source answers to */
function languageKeys(s) {
  return langGroups(s)
    .map(function (code) {
      return 'a:' + code;
    })
    .concat(
      subtitleGroups(s).map(function (code) {
        return 's:' + code;
      })
    );
}
/* a language group by its own name, as in the lists of languages */
function sourceLanguageLabel(code) {
  if (code === 'none') return tx('langOther');
  if (code === 'multi') return 'Multi';
  for (var i = 0; i < SOURCE_LANGUAGES.length; i++)
    if (SOURCE_LANGUAGES[i][0] === code) return SOURCE_LANGUAGES[i][1];
  return OTHER_LANGUAGES[code] || code.toUpperCase();
}
window.__SC_IN_LANG_FILTER__ = inLangFilter;
/* the languages only the filter offers, by their own names */
var OTHER_LANGUAGES = {
  zh: '中文',
  ru: 'Русский',
  hi: 'हिन्दी',
  pl: 'Polski',
  uk: 'Українська',
  tr: 'Türkçe',
  nl: 'Nederlands',
  cs: 'Čeština',
  sk: 'Slovenčina',
  hu: 'Magyar',
  ro: 'Română',
  bg: 'Български',
  el: 'Ελληνικά',
  sv: 'Svenska',
  no: 'Norsk',
  da: 'Dansk',
  fi: 'Suomi',
  hr: 'Hrvatski',
  sr: 'Srpski',
  sl: 'Slovenščina',
  lt: 'Lietuvių',
  lv: 'Latviešu',
  et: 'Eesti',
  ar: 'العربية',
  he: 'עברית',
  fa: 'فارسی',
  th: 'ไทย',
  vi: 'Tiếng Việt',
  id: 'Bahasa Indonesia',
  ms: 'Bahasa Melayu'
};
/* the languages a source can be chosen in, by their own names (Settings, Best source) */
var SOURCE_LANGUAGES = [
  ['pt', 'Português'],
  ['es', 'Español'],
  ['en', 'English'],
  ['fr', 'Français'],
  ['it', 'Italiano'],
  ['de', 'Deutsch'],
  ['ko', '한국어'],
  ['ja', '日本語']
];
function sourceLanguageName(code) {
  for (var i = 0; i < SOURCE_LANGUAGES.length; i++)
    if (SOURCE_LANGUAGES[i][0] === code) return SOURCE_LANGUAGES[i][1];
  return tx('anyLanguage');
}
/* the language the source list is ordered by: only one fixed in Settings, so the one chosen in
   Best source does not reorder the whole list */
function fixedSourceLanguage() {
  var set = lsRaw('preferredSourceLanguage', 'Ask');
  return set === 'Ask' ? 'Auto' : set;
}
/* the language Best source looks for: the one in Settings, or with Ask the last one chosen */
function preferredSourceLanguage() {
  var set = lsRaw('preferredSourceLanguage', 'Ask');
  return set === 'Ask' ? lsRaw('bestLanguage', 'Auto') : set;
}
/* 0 when the source has the preferred audio language, 1 for multi audio, 2 otherwise. A torrent
   with almost no seeders counts as otherwise: the language does not put one that would hardly
   load above the rest. */
var LANGUAGE_MIN_SEEDERS = 5;
function langRank(s, pref) {
  if (!pref || pref === 'Auto') return 0;
  if (s.seeders != null && s.seeders < LANGUAGE_MIN_SEEDERS) return 2;
  var g = langGroups(s);
  return g.indexOf(pref) >= 0 ? 0 : g.indexOf('multi') >= 0 ? 1 : 2;
}
/* What to play without choosing from the list, whose order already puts compatibility and seeders
   first: in the language asked for when there is one, the first without a warning in the quality
   asked for, or else in any known quality, and a low or unknown quality only when nothing better
   has none. A format this TV already failed to play is never picked. */
function bestSource(items, quality, language) {
  var playable = items.filter(function (s) {
    return !s.stored && !(s.compatRank > 0) && !(s.compatLabels || []).length;
  });
  /* A camera copy names no codec, so it has no warning and used to win. It is left for when there is
     nothing else: a release that will start well is better even with something to check (E-AC-3). */
  var clean = playable.filter(notCamCopy);
  if (!playable.length || clean.length < playable.length) {
    var toCheck = items.filter(function (s) {
        return !s.stored && s.compatRank < 4 && !(s.unsupported || []).length;
      }),
      released = toCheck.filter(notCamCopy);
    if (clean.some(startsWell)) playable = clean;
    else if (released.length) playable = released;
    else if (!playable.length) playable = toCheck;
  }
  /* the language asked for first, then multi-audio, keeping the list's order within each */
  if (language && language !== 'Auto')
    playable = playable
      .map(function (s, i) {
        return { s: s, i: i, r: langRank(s, language) };
      })
      .sort(function (a, b) {
        return a.r - b.r || a.i - b.i;
      })
      .map(function (x) {
        return x.s;
      });
  var asked = playable.filter(function (s) {
    return s.quality === quality;
  });
  var known = playable.filter(function (s) {
    return s.quality !== 'Other' && s.quality !== 'SD';
  });
  return asked[0] || healthyBest(playable, language) || known[0] || playable[0] || null;
}
/* With no quality asked for: among the sources that will start well (cached, a direct link, or a
   torrent with enough seeders) in the best language there is, 1080p first (it plays on every TV
   and phone), then 4K, then 720p, each in the list's order. The most seeded 720p used to win over
   a healthy 1080p. */
var HEALTHY_SEEDERS = 10,
  BEST_QUALITIES = ['1080p', '4K', '720p'];
/* a torrent (a seeder count, or the engine's address) starts well with enough seeders; one whose
   addon gave no count is not known to */
function startsWell(s) {
  var counted = s.seeders != null && s.seeders >= 0,
    torrent = counted || /:11470\/[0-9a-f]{32,64}\//i.test(s.url || '');
  return !!s.cached || !torrent || (counted && s.seeders >= HEALTHY_SEEDERS);
}
function healthyBest(playable, language) {
  var healthy = playable.filter(startsWell);
  if (!healthy.length) return null;
  var rank = function (s) {
    return language && language !== 'Auto' ? langRank(s, language) : 0;
  };
  var best = Math.min.apply(
    null,
    healthy.map(function (s) {
      return rank(s);
    })
  );
  healthy = healthy.filter(function (s) {
    return rank(s) === best;
  });
  for (var q = 0; q < BEST_QUALITIES.length; q++)
    for (var i = 0; i < healthy.length; i++) if (healthy[i].quality === BEST_QUALITIES[q]) return healthy[i];
  return null;
}
window.__SC_BEST_SOURCE__ = bestSource;
/* Best from the title page plays once every addon answered, or this long after the search began
   when a source is already there, so one slow addon does not hold it up */
var BEST_WAIT_MS = 10000;

/* ---- the formats this TV failed to play ----
   The native player says when the TV could not decode a source's audio; the audio formats that
   source named (DTS, TrueHD, E-AC-3) are kept (learnUnsupported), and sources with them go down
   the list with a warning and are never picked by Best. */
function unsupportedFormats() {
  return lsJson('unsupportedFormats') || [];
}
function markUnsupported(item, known) {
  item.unsupported = (item.compatLabels || []).filter(function (l) {
    return known.indexOf(l) >= 0;
  });
  if (item.unsupported.length) item.compatRank = Math.max(item.compatRank || 0, 3);
}
/* the warning line of a source: what this TV failed to play, or what may not play */
function compatText(s) {
  if (s.unsupported && s.unsupported.length) return tx('notOnThisTv', s.unsupported.join(' · '));
  return s.compatLabels && s.compatLabels.length ? tx('compatibilityCheck', s.compatLabels.join(' · ')) : '';
}
/* The addon tabs over the list: All, then each addon with how many sources it has in the quality and
   language chosen, in name order so they do not move as answers arrive; offered when more than one
   addon has sources. */
function addonChoices(pool, quality, langKey) {
  var counts = {},
    names = [];
  for (var n = 0; n < pool.length; n++) {
    if (pool[n].stored) continue;
    var k = pool[n].addon || '';
    if (counts[k] === undefined) {
      names.push(k);
      counts[k] = 0;
    }
    if (inQualityFilter(pool[n], quality || 'All') && inLangFilter(pool[n], langKey || 'All')) counts[k]++;
  }
  if (names.length < 2) return [];
  names.sort(function (a, b) {
    return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  });
  return [{ key: 'All', label: tx('all') }].concat(
    names.map(function (k) {
      return { key: k, label: (k || 'Addon') + ' ' + counts[k] };
    })
  );
}
function streamSourceKey(s) {
  if (s.stored) return 'stored';
  var u = String(s.url || '').replace(/#.*$/, '');
  var m = u.match(/127\.0\.0\.1:11470\/([0-9a-f]{32,64})\/(\d+)/i);
  return m
    ? 'torrent:' + m[1].toLowerCase() + ':' + m[2]
    : 'url:' + u + '|' + JSON.stringify(s.headers || {}) + '|' + (s.notWebReady ? '1' : '0');
}
function sourceOrder(a, b) {
  if (a.stored && !b.stored) return -1;
  if (b.stored && !a.stored) return 1;
  var ar = a.compatRank || 0,
    br = b.compatRank || 0;
  if (ar !== br) return ar - br;
  if (!a.cached !== !b.cached) return a.cached ? -1 : 1;
  var as = a.seeders == null ? -1 : a.seeders,
    bs = b.seeders == null ? -1 : b.seeders;
  if (as !== bs) return bs - as;
  return (a._seq || 0) - (b._seq || 0);
}
function compactSourcePool(input, cap) {
  var best = {},
    unique = [],
    i,
    s,
    k,
    old,
    buckets = {},
    order = ['Recent', '4K', '1440p', '1080p', '720p', 'SD', 'Other'],
    selected = [],
    kept = {},
    trimmed = {},
    rest = [];
  cap = Math.max(1, cap || 60);
  for (i = 0; i < input.length; i++) {
    s = input[i];
    k = streamSourceKey(s);
    old = best[k];
    if (!old) {
      best[k] = s;
      unique.push(s);
      continue;
    }
    /* the same file from two addons: what either knows of its languages is kept */
    if (!(s.langs || []).length) s.langs = old.langs;
    else if (!(old.langs || []).length) old.langs = s.langs;
    if (!(s.subLangs || []).length) s.subLangs = old.subLangs;
    else if (!(old.subLangs || []).length) old.subLangs = s.subLangs;
    if (sourceOrder(s, old) < 0) {
      for (var u = 0; u < unique.length; u++)
        if (unique[u] === old) {
          unique[u] = s;
          break;
        }
      best[k] = s;
    }
  }
  for (i = 0; i < unique.length; i++) {
    s = unique[i];
    k = s.quality || 'Other';
    if (!buckets[k]) {
      buckets[k] = [];
      if (order.indexOf(k) < 0) order.push(k);
    }
    buckets[k].push(s);
  }
  for (i = 0; i < order.length; i++) {
    k = order[i];
    if (buckets[k]) buckets[k].sort(sourceOrder);
  }
  /* Keep one representative of every available quality, then fill the remaining
     global budget by compatibility and reliable seeder metadata. */
  for (i = 0; i < order.length && selected.length < cap; i++) {
    k = order[i];
    if (buckets[k] && buckets[k].length) {
      selected.push(buckets[k][0]);
      kept[k] = 1;
    }
  }
  for (i = 0; i < order.length; i++) {
    k = order[i];
    if (!buckets[k]) continue;
    for (var r = kept[k] || 0; r < buckets[k].length; r++) rest.push(buckets[k][r]);
  }
  rest.sort(sourceOrder);
  /* One torrent addon with hundreds of results (Torrentio) filled the whole list by seeders, and
     every other addon vanished from it. Each addon keeps a share (half of the list, split evenly
     among all addons) of its best sources; the rest of the list is filled by rank as before. */
  var share = {},
    addons = 0,
    left = [];
  for (i = 0; i < unique.length; i++) {
    k = unique[i].addon || '';
    if (share[k] === undefined) {
      share[k] = 0;
      addons++;
    }
  }
  for (i = 0; i < selected.length; i++)
    share[selected[i].addon || ''] = (share[selected[i].addon || ''] || 0) + 1;
  var floor = Math.floor(cap / (2 * Math.max(1, addons)));
  for (i = 0; i < rest.length; i++) {
    s = rest[i];
    k = s.addon || '';
    if (selected.length < cap && share[k] < floor) {
      share[k]++;
      selected.push(s);
      kept[s.quality || 'Other'] = (kept[s.quality || 'Other'] || 0) + 1;
    } else left.push(s);
  }
  rest = left;
  /* A dub usually has few seeders, so the cut took it away before the language filter could find it:
     a quarter of the list goes to the best sources in the language of the interface, and another to
     those of the other languages still with few. */
  function keepLanguages(each, wanted) {
    var room = Math.min(cap, selected.length + Math.floor(cap / 4)),
      have = {},
      skipped = [];
    function isFew(source) {
      return (
        languageKeys(source).filter(function (key) {
          if (key === 'a:none' || key === 'a:multi' || (wanted && key.slice(2) !== wanted)) return false;
          have[key] = (have[key] || 0) + 1;
          return have[key] <= each;
        }).length > 0
      );
    }
    selected.forEach(isFew);
    rest.forEach(function (source) {
      if (selected.length >= room || !isFew(source)) return skipped.push(source);
      selected.push(source);
      kept[source.quality || 'Other'] = (kept[source.quality || 'Other'] || 0) + 1;
    });
    rest = skipped;
  }
  keepLanguages(Math.ceil(cap / 8), langBase(UI_LANG));
  keepLanguages(Math.ceil(cap / 25));
  for (i = 0; i < rest.length && selected.length < cap; i++) {
    s = rest[i];
    selected.push(s);
    k = s.quality || 'Other';
    kept[k] = (kept[k] || 0) + 1;
  }
  for (k in buckets)
    if (Object.prototype.hasOwnProperty.call(buckets, k) && buckets[k].length > (kept[k] || 0))
      trimmed[k] = true;
  return { items: selected, trimmed: trimmed };
}
window.__SC_COMPACT_SOURCES__ = compactSourcePool;
/* onDone(total, failed): failed lists the addons that did not answer, so the picker can
   tell "nothing found" apart from "the addon is down". */
/* the quality chips over the list: All, then each quality with how many sources it has (a +
   when the list was cut) */
/* Quick filters after the quality chips, offered when a source has what they look for: cached
   by a debrid service, HDR or Dolby Vision, Atmos, Remux, and Hide CAM when camera copies came.
   Their keys start with 'f:' and take the quality chip's place in orderedSources. */
var QUICK_FILTERS = [
  [
    'cached',
    'filterCached',
    function (s) {
      return !!s.cached;
    }
  ],
  [
    'hdr',
    'filterHdr',
    function (s) {
      return /(dolby[ ._-]?vision|\bdovi\b|\bdv\b|\bhdr)/i.test(streamText(s));
    }
  ],
  [
    'atmos',
    'filterAtmos',
    function (s) {
      return /\batmos\b/i.test(streamText(s));
    }
  ],
  [
    'remux',
    'filterRemux',
    function (s) {
      return /\bremux\b/i.test(streamText(s));
    }
  ],
  ['nocam', 'filterNoCam', notCamCopy]
];
function isCamCopy(s) {
  return /\b(hd)?cam(rip)?\b|\b(hd)?ts\b|\btelesync\b/i.test(streamText(s));
}
function notCamCopy(s) {
  return !isCamCopy(s);
}
function quickFilterTest(key) {
  for (var i = 0; i < QUICK_FILTERS.length; i++)
    if ('f:' + QUICK_FILTERS[i][0] === key) return QUICK_FILTERS[i][2];
  return null;
}
/* a quality chip or a quick filter ('f:...'), and an addon's tab ('All' or none: every one) */
function inQualityFilter(s, key) {
  var quick = quickFilterTest(key);
  return quick ? quick(s) : key === 'All' || s.quality === key;
}
function inAddonFilter(s, addon) {
  return !addon || addon === 'All' || s.addon === addon;
}
/* the counts are of the sources the language and addon filters keep (langKey, addon: 'All' or none
   for every one) */
function qualityChips(pool, trimmed, langKey, addon) {
  var counts = {},
    out = [],
    order = ['All', '4K', '1440p', '1080p', '720p', 'SD', 'Other'];
  pool = pool.filter(function (s) {
    return s.stored || (inLangFilter(s, langKey || 'All') && inAddonFilter(s, addon));
  });
  for (var n = 0; n < pool.length; n++) {
    var q = pool[n].quality || 'Other';
    counts[q] = (counts[q] || 0) + 1;
  }
  for (var i = 0; i < order.length; i++) {
    var key = order[i];
    if (key !== 'All' && !counts[key]) continue;
    out.push({
      key: key,
      label:
        qualityLabel(key) +
        (key === 'All' ? '' : ' \u00b7 ' + counts[key] + ((trimmed || {})[key] ? '+' : ''))
    });
  }
  var playable = pool.filter(function (s) {
    return !s.stored;
  });
  for (var f = 0; f < QUICK_FILTERS.length; f++) {
    var test = QUICK_FILTERS[f][2],
      n = playable.filter(test).length;
    /* Hide CAM only when there is a camera copy to hide */
    var offered = QUICK_FILTERS[f][0] === 'nocam' ? n < playable.length && n > 0 : n > 0;
    if (offered)
      out.push({ key: 'f:' + QUICK_FILTERS[f][0], label: tx(QUICK_FILTERS[f][1]) + ' \u00b7 ' + n });
  }
  return out;
}
/* The language filter: 'a:pt' for sources with Portuguese audio, 's:pt' for sources with Portuguese
   subtitles, whatever their audio. Every language of the list is offered when there is a choice,
   with how many sources it has in the quality and addon chosen. Audio first, then subtitles; within
   each English, Portuguese, Spanish, the other languages, multi audio, then sources that do not say
   their language. */
var LANGUAGE_ORDER = ['en', 'pt', 'es', 'fr', 'it', 'de', 'ja', 'ko'];
function languageChoices(pool, quality, addon) {
  var counts = {},
    order = [],
    after = LANGUAGE_ORDER.concat(Object.keys(OTHER_LANGUAGES), ['multi', 'none']);
  for (var n = 0; n < pool.length; n++) {
    if (pool[n].stored) continue;
    var keys = languageKeys(pool[n]),
      shown = inQualityFilter(pool[n], quality || 'All') && inAddonFilter(pool[n], addon);
    for (var k = 0; k < keys.length; k++) {
      if (counts[keys[k]] === undefined) {
        order.push(keys[k]);
        counts[keys[k]] = 0;
      }
      if (shown) counts[keys[k]]++;
    }
  }
  function place(key) {
    return (key.charAt(0) === 's' ? 100 : 0) + after.indexOf(key.slice(2));
  }
  order.sort(function (x, y) {
    return place(x) - place(y);
  });
  return { keys: order.length > 1 ? ['All'].concat(order) : [], counts: counts };
}
/* 'Audio: Português', 'Subtitles: English', or 'Language: all' */
function langFilterName(key) {
  if (key === 'All') return tx('langChipAll');
  return tx(key.charAt(0) === 's' ? 'subsFilter' : 'langFilter', sourceLanguageLabel(key.slice(2)));
}
/* The list as it is shown: the chosen quality and language, the last source first, then the
   preferred language, then the preferred quality; and the one likely the best choice, named
   only when there is a choice (the same source the Best source button starts), else -1. addon
   keeps one addon's sources ('All' or none: every addon's). */
function orderedSources(pool, quality, langKey, addon) {
  var pref = lsRaw('preferredSourceQuality', 'Auto'),
    langPref = fixedSourceLanguage();
  var flat = pool.filter(function (s) {
    /* the last source does not say its language, so a language filter leaves it out */
    if (s.stored) return langKey === 'All' && (quality === 'All' || !!quickFilterTest(quality));
    return inQualityFilter(s, quality) && inLangFilter(s, langKey) && inAddonFilter(s, addon);
  });
  flat.sort(function (a, b) {
    if (!a.stored !== !b.stored) return a.stored ? -1 : 1;
    var al = langRank(a, langPref),
      bl = langRank(b, langPref);
    if (al !== bl) return al - bl;
    if (pref !== 'Auto') {
      var ap = a.quality === pref ? 0 : 1,
        bp = b.quality === pref ? 0 : 1;
      if (ap !== bp) return ap - bp;
    }
    return sourceOrder(a, b);
  });
  var choices = flat.filter(function (s) {
    return !s.stored;
  }).length;
  /* the source the Best button would start, in the language it looks for */
  return {
    items: flat,
    recommended: choices < 2 ? -1 : flat.indexOf(bestSource(flat, pref, preferredSourceLanguage()))
  };
}
window.__SC_LANGUAGE_CHOICES__ = languageChoices;
window.__SC_ORDERED_SOURCES__ = orderedSources;
/* a source's heading and its text, as the list shows them */
function sourceHeading(s) {
  return s.stored ? tx('continuePlayback') : s.addon || 'Addon';
}
/* The release name, as the list shows it: without what the badges already say (Torrentio's
   "👤 120 💾 1.4 GB ⚙️ ThePirateBay" and the lines of flags), so the name is what remains. */
function sourceText(s) {
  var raw = String(s.title || s.name || ''),
    lines = raw.split('\n').map(function (line) {
      return line
        .replace(/(\uD83D\uDC64|\uD83D\uDC65)\s*\d+/g, '')
        .replace(/\uD83D\uDCBE\s*[\d.,]+\s*[KMGT]i?B/gi, '')
        .replace(/\u2699\uFE0F?\s*\S+/g, '')
        .replace(/(\uD83C[\uDDE6-\uDDFF]){2}/g, '')
        .replace(/^[\s|/·-]+|[\s|/·-]+$/g, '');
    });
  var text = lines
    .filter(function (line) {
      return line.length > 0;
    })
    .join('  ');
  return text || raw.replace(/\n/g, '  ');
}
/* onLeft(names), when given, hears which addons are still to answer each time one does */
function fetchStreams(type, vid, onPart, onDone, onLeft) {
  var list = addonsForVideo(remoteAddons(), 'stream', type, vid, knownTwin(vid));
  var pending = list.length;
  var total = 0;
  var failed = [];
  var known = unsupportedFormats();
  var waiting = list.map(function (ad) {
    return ad.name;
  });
  if (!pending) {
    onDone(0, failed);
    return;
  }
  if (onLeft) onLeft(waiting.slice());
  for (var i = 0; i < list.length; i++)
    (function (ad, idx) {
      /* an addon that fails at once (a server error from a busy host, or no answer) is asked once
         more; not one that has no such title, nor one that timed out, which would double the wait */
      function ask(again) {
        xhrJson(
          streamUrl(ad, ad.type, ad.vid),
          function (j, failure, status) {
            if ((failure === 'offline' || status >= 500) && !again)
              return setTimeout(function () {
                ask(true);
              }, 1200);
            if (failure) failed.push(ad.name);
            var st = (j && j.streams) || [];
            var out = [];
            for (var k = 0; k < st.length; k++) {
              var item = sourceItem(st[k], ad.name, ad.base);
              if (!item) continue;
              markUnsupported(item, known);
              out.push(item);
            }
            total += out.length;
            waiting.splice(waiting.indexOf(ad.name), 1);
            if (onLeft) onLeft(waiting.slice());
            if (out.length) onPart(out, idx, ad.name);
            pending--;
            if (pending <= 0) onDone(total, failed);
          },
          45000,
          true
        ); /* slow debrid addons can take 20-30s; phone/PC wait too — 15s was dropping them */
      }
      ask(false);
    })(list[i], i);
}
// Opening the player and remembering source preferences for the next episode.
/* ================= playback ================= */
function playUrl(source, type, id, vid, backHash) {
  var s = typeof source === 'string' ? { url: source } : source;
  if (!s || !s.url) return;
  clientDiag('source_selected', {
    quality: s.quality || '',
    compat: (s.compatLabels || []).join(','),
    seeders: s.seeders == null ? '' : s.seeders
  });
  var tail =
    '&type=' +
    encodeURIComponent(type) +
    '&id=' +
    encodeURIComponent(id) +
    '&vid=' +
    encodeURIComponent(vid) +
    '&back=' +
    encodeURIComponent(backHash) +
    (isLiveType(type) ? '&live=1' : '');
  /* Keep signed cookies/authorization out of browser history and localStorage. The
     Node service stores a small, sanitized stream reference and returns only its id. */
  var body = streamRefBody(s);
  body.meta = s.meta || knownArtwork(type, id);
  function prepare(attempt) {
    postJson(
      '/streamref',
      body,
      function (j) {
        if (j && j.ref) {
          openPlayerPage(
            appUrl('/play?ref=' + encodeURIComponent(j.ref) + tail),
            body.meta && body.meta.background
          );
          return;
        }
        if (attempt < 2) {
          setTimeout(function () {
            prepare(attempt + 1);
          }, 180);
          return;
        }
        clientDiag('streamref_failed', { quality: s.quality || '' });
        toast(tx('sourcePrepareFailed'));
      },
      attempt === 1 ? 2500 : 4500
    );
  }
  /* a torrent needs the engine on this TV, or a streaming server on another computer */
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\//i.test(s.url))
    xhrJson(
      '/streamfile',
      function (j) {
        if (j && j.state === 'needs-server') toast(tx('torrentsNeedServer'), 6000);
        else if (j && j.state === 'failed') toast(tx('torrentsUnavailable'));
        else if (j && j.state === 'no-room') toast(tx('torrentsNoRoom'), 6000);
        if (!HAS_MEDIA_TOOLS && !(j && j.state === 'needs-server')) prepare(1);
      },
      2000
    );
  if (HAS_MEDIA_TOOLS || !/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\//i.test(s.url)) prepare(1);
}
function resumeSearch(id, vid) {
  var q = null;
  try {
    q = localStorage.getItem('tvstream_' + id + '_' + vid);
  } catch (e) {}
  return q;
}
/* ---------- live channels: watched, never kept (no library, no Continue Watching) ---------- */
function isLiveType(type) {
  return type === 'tv' || type === 'channel';
}
/* the server made the channel a stream reference (app-channels.js play); the page plays it live */
function playLive(ref, backHash) {
  openPlayerPage(
    appUrl('/play?ref=' + encodeURIComponent(ref) + '&live=1&back=' + encodeURIComponent(backHash))
  );
}
/* any channel: an M3U one plays at once; an addon's opens its sources, the only one at once */
function playChannel(ch, backHash) {
  xhrJson(
    '/app/channels/play?key=' +
      encodeURIComponent(ch.key || 'a|' + ch.type + '|' + ch.id) +
      '&name=' +
      encodeURIComponent(ch.name || '') +
      '&logo=' +
      encodeURIComponent(ch.logo || ch.poster || ''),
    function (j) {
      if (j && j.ref) return playLive(j.ref, backHash);
      if (j && j.id) return streamsUI.show(j.type, j.id, j.id, j.name || ch.name, '', '', backHash);
      toast(tx('sourceFailed'));
    },
    20000
  );
}
/* whether the server still has the source of a remembered playback (it keeps them twelve hours
   after their last use, also when it starts again: stream-refs.js) */
var STORED_CHECK_MS = 4000;
function storedAlive(q, cb) {
  var ref = /[?&]ref=([^&]+)/.exec(q || '');
  if (!ref) return cb(false);
  xhrJson(
    '/streamref-alive?ref=' + ref[1],
    function (j) {
      cb(!!(j && j.alive));
    },
    STORED_CHECK_MS
  );
}
/* the remembered source again, or gone() when the server no longer has it: the player would only
   show its loading screen and go back */
function playStored(q, backHash, gone) {
  storedAlive(q, function (alive) {
    if (!alive) return gone();
    openPlayerPage(appUrl('/play' + q.replace(/&back=[^&]*/, '') + '&back=' + encodeURIComponent(backHash)));
  });
}
/* Left by the player when a source would not play (player controls.js): the title page
   reopens the sources and plays the next one, skipping the failed source. */
function retryKey(id, vid) {
  return 'tvretry_' + id + '_' + vid;
}
function hasRetryRequest(id, vid) {
  return !!lsRaw(retryKey(id, vid), '');
}
function takeRetryRequest(id, vid) {
  var pref = lsJson(retryKey(id, vid));
  try {
    localStorage.removeItem(retryKey(id, vid));
  } catch (e) {}
  if (!pref || !pref.at || Date.now() - pref.at >= 10 * 60 * 1000) return null;
  /* the player also keeps every source that failed in these minutes (src/player/controls.js) */
  var kept = lsJson('tvfailed_' + id + '_' + vid);
  pref.failed = kept && kept.sources && Date.now() - kept.at < 10 * 60 * 1000 ? kept.sources : [];
  return pref;
}
/* the first source in list order that is not one that failed */
function nextSourceAfterFailure(items, pref) {
  var failed = (pref.failed || []).concat([pref]);
  for (var i = 0; i < items.length; i++) {
    var s = items[i];
    if (s.stored) continue;
    /* the player knows this text after the server took its line breaks out */
    var text = String((s.name || '') + ' ' + (s.title || s.description || ''))
      .replace(/[\r\n\0]/g, ' ')
      .slice(0, 400);
    var tried = failed.some(function (f) {
      return s.addon === f.addon && text === f.text;
    });
    if (!tried) return s;
  }
  return null;
}
window.__SC_NEXT_AFTER_FAILURE__ = nextSourceAfterFailure;
function hasNextSourcePreference(id, vid) {
  try {
    return !!localStorage.getItem('tvnextpref_' + id + '_' + vid);
  } catch (e) {
    return false;
  }
}
function takeNextSourcePreference(id, vid) {
  var key = 'tvnextpref_' + id + '_' + vid,
    raw = null,
    pref = null;
  try {
    raw = localStorage.getItem(key);
    localStorage.removeItem(key);
  } catch (e) {}
  if (!raw) return null;
  try {
    pref = JSON.parse(raw);
  } catch (e2) {
    return null;
  }
  if (!pref || !pref.at || Date.now() - pref.at > 10 * 60 * 1000) return null;
  return pref;
}
window.__SC_MATCH_NEXT_SOURCE__ = matchingNextSource;
// Remote focus class helpers and key-repeat acceleration.
/* ================= focus/visual helpers ================= */
function setF(list, idx) {
  for (var i = 0; i < list.length; i++)
    list[i].className = list[i].className.replace(/(^| )f(?= |$)/, '') + (i === idx ? ' f' : '');
}
function setFRow(row, idx) {
  /* O(1): touch only the card losing focus + the one gaining it */
  if (row._f != null && row.cardEls[row._f])
    row.cardEls[row._f].className = row.cardEls[row._f].className.replace(/(^| )f(?= |$)/, '');
  if (idx >= 0 && row.cardEls[idx])
    row.cardEls[idx].className = row.cardEls[idx].className.replace(/(^| )f(?= |$)/, '') + ' f';
  row._f = idx >= 0 ? idx : null;
}
function setF1(list, oldIdx, newIdx) {
  /* O(1) repaint for held scrolling */
  if (list[oldIdx]) list[oldIdx].className = list[oldIdx].className.replace(/(^| )f(?= |$)/, '');
  if (list[newIdx]) list[newIdx].className = list[newIdx].className.replace(/(^| )f(?= |$)/, '') + ' f';
}
var accel = { dir: 0, cnt: 0, last: 0, snapT: null };
function hstep(dir, cardsEl) {
  var n = Date.now();
  if (dir === accel.dir && n - accel.last < 300) accel.cnt++;
  else accel.cnt = 1;
  accel.dir = dir;
  accel.last = n;
  if (cardsEl) {
    /* holding: snap steps (no transition) so animation can't lag behind key-repeat */
    if (accel.cnt >= 3) cardsEl.className = cardsEl.className.replace(/ ?\bsnap\b/, '') + ' snap';
    if (accel.snapT) clearTimeout(accel.snapT);
    accel.snapT = setTimeout(function () {
      cardsEl.className = cardsEl.className.replace(/ ?\bsnap\b/, '');
    }, 240);
  }
  return accel.cnt >= 6 ? 2 : 1;
}
// Hero backdrop: one decoded texture, debounced while the remote is scrolling.
var bgCur = '',
  bgT = null,
  bgDipT = null,
  BG_DIP_MS = 200;
/* A new title fades through the dark background instead of popping in: the old image goes
   out first, so only one image is on screen and no second layer has to be blended. */
function showBg(u) {
  var bg = $('bg');
  function swap() {
    bgDipT = null;
    if (bgCur !== u) return;
    bg.style.backgroundImage = 'url("' + u + '")';
    bg.className = 'on';
    $('bg2').className = '';
    $('bg2').style.backgroundImage = 'none';
  }
  if (bgDipT) clearTimeout(bgDipT);
  if (bg.className === 'on') {
    bg.className = '';
    bgDipT = setTimeout(swap, BG_DIP_MS);
  } else swap();
}
/* The local server answers "busy" while it reduces another image, and the title gets the
   480 px version meanwhile. Ask again, so it does not stay on the blurry one. */
function retryBgz(u, raw, left) {
  setTimeout(function () {
    if (bgCur !== raw) return;
    var im = new Image();
    im.onload = function () {
      if (bgCur !== raw || !im.naturalWidth) return;
      bgCur = u;
      $('bg').style.backgroundImage = 'url("' + u + '")';
    };
    im.onerror = function () {
      if (left > 1) retryBgz(u, raw, left - 1);
    };
    im.src = u;
  }, 1500);
}
/* This TV has ~38MB free RAM + a weak GPU, so large backdrop textures are the
   scroll-jank/"black blockiness" culprit. Keep one cropped texture, swap only after the
   replacement decodes, and debounce hard so rapid scrolling never thrashes the decoder. */
function setBg(u) {
  if (u === bgCur) return;
  bgCur = u;
  if (bgT) clearTimeout(bgT);
  bgT = setTimeout(function bgGo() {
    if (Date.now() - accel.last < 300) {
      bgT = setTimeout(bgGo, 220);
      return;
    } /* still scrolling: wait */
    if (!u) {
      $('bg').className = '';
      $('bg2').className = '';
      setTimeout(function () {
        if (!bgCur) {
          $('bg').style.backgroundImage = 'none';
          $('bg2').style.backgroundImage = 'none';
        }
      }, 560);
      return;
    }
    var img = new Image();
    img.onload = function () {
      if (bgCur !== u || !img.naturalWidth) return;
      showBg(u);
    };
    img.onerror = function () {
      if (bgCur !== u) return;
      var m = u.match(/^\/artwork\?u=([^&]*)/);
      if (m) {
        var raw = decodeURIComponent(m[1]).replace(
          /(images\.metahub\.space\/background\/)[a-z]+\//,
          '$1small/'
        );
        bgCur = raw;
        var im2 = new Image();
        im2.onload = function () {
          if (bgCur !== raw) return;
          showBg(raw);
          retryBgz(u, raw, 3);
        };
        im2.src = raw;
      }
    };
    img.src = u;
  }, 280);
}
// The cover over the interface: the icon while the app opens, and the title's picture on the way to
// the player and back. Interface and player are two pages; with the same picture at the end of one
// and at the start of the other (the inline script of index.html, player.css #load), the change
// between them does not show.
var COVER_FADE_MS = 260,
  /* a player page that never came: the interface is given back */
  COVER_LIMIT_MS = 12000,
  coverT = null;
/* the light look and the TVs with little memory change at once */
function stillMotion() {
  return uiLook() === 'light' || TV_PROFILE.lowMemory;
}
function coverGone() {
  var b = $('boot');
  b.style.display = 'none';
  b.className = '';
  b.style.backgroundImage = '';
}
function hideCover() {
  if (coverT) clearTimeout(coverT);
  coverT = null;
  if (stillMotion()) return coverGone();
  $('boot').className += ' out';
  coverT = setTimeout(coverGone, COVER_FADE_MS);
}
/* `art`: the picture the player opens with; the one behind the title now stands in until it loads */
function openPlayerPage(url, art) {
  var b = $('boot'),
    now = $('bg').className === 'on' ? $('bg').style.backgroundImage : '',
    layers = art ? ['url("' + art + '")'] : [];
  if (now && now !== 'none') layers.push(now);
  if (coverT) clearTimeout(coverT);
  b.className = 'back out';
  b.style.backgroundImage = layers.join(',');
  b.style.display = '';
  void b.offsetHeight;
  b.className = 'back';
  coverT = setTimeout(hideCover, COVER_LIMIT_MS);
  location.assign(url);
}
/* a page the browser kept whole and shows again still has the cover it left with */
on(window, 'pageshow', function (e) {
  if (e && e.persisted) hideCover();
});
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
// Screen switching and the Back stack.
/* ================= screen manager ================= */
var SCR = 'home';
/* Each Back entry keeps the screen, the parameters it was opened with and where the
   focus was, so Back returns to the same title and the same card. */
var backStack = [];
var BACK_LIMIT = 20;
var scrParams = null;
var BOARD_SCR = { home: 1, lib: 1, fold: 1, cal: 1 };
function showScr(name) {
  var el = BOARD_SCR[name]
    ? 'scrBoard'
    : {
        detail: 'scrDetail',
        disc: 'scrDisc',
        search: 'scrSearch',
        addons: 'scrAddons',
        tv: 'scrTv',
        folder: 'scrFolder',
        set: 'scrSet',
        login: 'scrLogin',
        sim: 'scrSim'
      }[name];
  var all = [
    'scrBoard',
    'scrDetail',
    'scrDisc',
    'scrSearch',
    'scrAddons',
    'scrTv',
    'scrFolder',
    'scrSet',
    'scrLogin',
    'scrSim'
  ];
  for (var i = 0; i < all.length; i++) $(all[i]).className = 'scr' + (all[i] === el ? ' on' : '');
  SCR = name;
  /* the side menu follows the section on screen, also when Back returns to it */
  var section = chipTarget.indexOf(name);
  if (section >= 0) topNav.idx = section;
  if (name !== 'home') {
    bodyRemove('featured');
    bodyRemove('heroload');
  }
  if (name === 'cal') {
    bodyAdd('plainboard');
    $('boardTitle').textContent = tx('navCalendar');
  } else bodyRemove('plainboard');
  if (name === 'cal' || name === 'tv') setBg('');
  if (name === 'login') bodyAdd('login');
  else bodyRemove('login');
  paintChips();
  updateLogoBg();
  if (name === 'detail') bodyAdd('detail');
  else {
    bodyRemove('detail');
    bodyRemove('series-episode');
  }
}
function animIn(el) {
  if (!el) return;
  el.className = el.className.replace(/ ?\banim-in\b/, '');
  void el.offsetHeight;
  el.className = (el.className + ' anim-in').replace(/^ /, '');
}
/* faded Stremio logo where cover art would be: Settings, and Search until you browse results */
function updateLogoBg() {
  var show = SCR === 'set' || (SCR === 'search' && search.zone !== 'rows');
  $('logobg').className = show ? 'on' : '';
  if (show || SCR === 'login') setBg('');
}
function screenFocus() {
  if (SCR === 'search') return { zone: search.zone, rowIdx: search.rowIdx };
  if (SCR === 'sim') return { idx: similar.idx };
  if (SCR === 'disc') return { zone: disc.zone, idx: disc.idx, filterIdx: disc.filterIdx };
  if (SCR === 'detail' && detail.type === 'series') {
    var ep = detail.currentEpisode();
    return ep ? { vid: ep.id } : null;
  }
  return null;
}
function backParams(entry) {
  var p = {},
    k;
  for (k in entry.params) if (Object.prototype.hasOwnProperty.call(entry.params, k)) p[k] = entry.params[k];
  for (k in entry.focus) if (Object.prototype.hasOwnProperty.call(entry.focus, k)) p[k] = entry.focus[k];
  p.restored = true;
  return p;
}
function goScr(name, params, noStack) {
  try {
    idleTouch();
  } catch (e) {}
  if (!noStack && SCR !== name) {
    backStack.push({ name: SCR, params: scrParams, focus: screenFocus() });
    if (backStack.length > BACK_LIMIT) backStack.shift();
  }
  scrParams = params || null;
  topNav.active = false;
  if (name === 'home') {
    showScr('home');
    home.enter();
  } else if (name === 'detail') {
    showScr('detail');
    detail.enter(params);
  } else if (name === 'disc') {
    showScr('disc');
    disc.enter(params);
  } else if (name === 'search') {
    showScr('search');
    search.enter(params);
  } else if (name === 'lib') {
    showScr('lib');
    lib.enter();
  } else if (name === 'cal') {
    showScr(name);
    cal.enter();
  } else if (name === 'tv') {
    showScr(name);
    channelsView.enter();
  } else if (name === 'folder') {
    showScr(name);
    folderPage.enter(params.folder);
  } else if (name === 'fold') {
    showScr('fold');
    fold.built = false;
    fold.enter();
  } else if (name === 'addons') {
    showScr('addons');
    addonPanel.enter();
  } else if (name === 'set') {
    showScr('set');
    settings.enter();
  } else if (name === 'sim') {
    showScr('sim');
    similar.enter(params);
  }
}
function goBackScr() {
  if (cwMenu.open) {
    cwMenu.back();
    return;
  }
  if (SCR === 'login') {
    cwMenu.confirmExit();
    return;
  }
  if (streamsUI.open) {
    streamsUI.close();
    return;
  }
  if (SCR === 'set' && settings.closeDiag()) return;
  if (SCR === 'set' && settings.editing) {
    settings.cancelEdit();
    return;
  }
  if (SCR === 'detail' && detail.zone === 'eps') {
    detail.zone = 'seasons';
    detail.paint();
    return;
  }
  if (topNav.active) {
    if (SCR !== 'home') {
      topNav.idx = chipTarget.indexOf('home');
      search.reset();
      goScr('home', null, true);
      topNav.active = false;
    } else cwMenu.confirmExit();
    return;
  }
  var prev = backStack.pop();
  if (prev) {
    goScr(prev.name, backParams(prev), true);
    return;
  }
  if (SCR === 'home') {
    topNav.idx = chipTarget.indexOf('home');
    topNav.focus();
    return;
  }
  if (SCR !== 'home') {
    topNav.idx = chipTarget.indexOf('home');
    goScr('home', null, true);
    return;
  }
  cwMenu.confirmExit();
}

var chips = [
  $('chipProfile'),
  $('chipSearch'),
  $('chipHome'),
  $('chipDisc'),
  $('chipLib'),
  $('chipCal'),
  $('chipTv'),
  $('chipAddons'),
  $('chipSet'),
  $('chipUpdate'),
  $('chipExit')
];
var chipTarget = ['profile', 'search', 'home', 'disc', 'lib', 'cal', 'tv', 'addons', 'set', 'update', 'exit'];
window.__SC_PHASE__('M2');
/* the calendar follows the series of a Stremio library; a Nuvio account does not show it */
function calendarShown() {
  return !isNuvioAccount();
}
function paintChips() {
  $('chipCal').style.display = calendarShown() ? '' : 'none';
  if (topNav.active) bodyAdd('navopen');
  else bodyRemove('navopen');
  for (var i = 0; i < chips.length; i++) {
    var t = chipTarget[i];
    var cur = t === SCR || (t === 'home' && (SCR === 'detail' || SCR === 'sim' || SCR === 'folder'));
    var f = topNav.active && i === topNav.idx;
    chips[i].className = 'chip' + (cur ? ' cur' : '') + (f ? ' f' : '');
  }
}
// Sidebar navigation.
/* ================= side menu: Up/Down move its focus, OK opens what has it ================= */
function curBoard() {
  return { home: home, lib: lib, fold: fold, cal: cal }[SCR] || null;
}
function resetBoardPosition(board) {
  board.rowIdx = 0;
  board.top = true;
  for (var i = 0; i < board.rows.length; i++) board.rows[i].col = 0;
  board._act = null;
}
/* side menu items that open something with OK instead of being a section */
function menuItemOnly(item) {
  return item === 'profile' || item === 'update' || item === 'exit';
}
/* the section on screen: a title page or a folder belongs to Home, as the menu marks it */
function shownSection() {
  return chipTarget.indexOf(SCR === 'detail' || SCR === 'sim' || SCR === 'folder' ? 'home' : SCR);
}
var topNav = {
  /* the item with the focus; the section on screen is shownSection() */
  idx: 2,
  active: false,
  paint: function () {
    paintChips();
  },
  /* entering the menu, its focus starts on the section on screen */
  focus: function () {
    if (!this.active && shownSection() >= 0) this.idx = shownSection();
    this.active = true;
    var b = curBoard();
    if (b) b.paint();
    if (SCR === 'disc') disc.paint();
    else if (SCR === 'addons') addonPanel.paint();
    else if (SCR === 'tv') {
      channelsView.paintCats();
      channelsView.paintList();
    } else if (SCR === 'folder') folderPage.paint();
    else if (SCR === 'set') settings.paint();
    else if (SCR === 'detail') {
      setF(detail.btnEls, -1);
      setF(detail.seasonEls, -1);
      setF(detail.epEls, -1);
    }
    this.paint();
  },
  switchTo: function (i) {
    i = Math.max(0, Math.min(chips.length - 1, i));
    /* the profile, update and leave items only take the focus: OK opens them */
    if (menuItemOnly(chipTarget[i])) {
      this.idx = i;
      this.active = true;
      this.paint();
      return;
    }
    if (
      i === shownSection() &&
      (BOARD_SCR[SCR] || SCR === 'disc' || SCR === 'search' || SCR === 'addons' || SCR === 'set')
    )
      return;
    this.idx = i;
    var t = chipTarget[i];
    if (BOARD_SCR[t] && t !== 'fold') resetBoardPosition({ home: home, lib: lib, cal: cal }[t]);
    backStack = [];
    scrParams = null;
    if (t !== 'search') search.reset();
    this.active = true;
    if (t === 'home') {
      showScr('home');
      home.enter();
    } else if (t === 'disc') {
      showScr('disc');
      disc.enter();
    } else if (t === 'lib' || t === 'cal') {
      showScr(t);
      curBoard().enter();
    } else if (t === 'tv') {
      showScr('tv');
      channelsView.enter();
    } else if (t === 'search') {
      showScr('search');
      search.enterNav();
    } else if (t === 'addons') {
      showScr('addons');
      addonPanel.enter();
    } else if (t === 'set') {
      showScr('set');
      settings.enter();
    }
    this.active = true;
    this.paint();
  },
  enterContent: function () {
    this.active = false;
    var t = chipTarget[this.idx];
    if (t === 'search') {
      search.enterInput();
    } else if (t === 'disc') {
      disc.focusTop();
    } else if (t === 'addons') {
      addonPanel.focusTop();
    } else if (t === 'tv') {
      channelsView.focusTop();
    } else if (t === 'set') {
      settings.focusTop();
    } else {
      var b = curBoard();
      if (b) {
        b.paint();
        b.hero();
      }
    }
    this.paint();
  },
  /* Choosing the section already on screen (OK or a click) goes back to its start; Right
     from the sidebar returns to the row and card that had the focus. */
  chooseSection: function (i) {
    if (chipTarget[i] === 'profile') return openProfile();
    if (chipTarget[i] === 'update') return offerUpdate();
    if (chipTarget[i] === 'exit') return cwMenu.confirmExit();
    if (i === shownSection() && curBoard()) {
      resetBoardPosition(curBoard());
      this.enterContent();
    } else if (i === shownSection() && SCR !== 'detail' && SCR !== 'sim') {
      this.idx = i;
      this.enterContent();
    } else this.switchTo(i);
  },
  /* Up and Down only move the focus, as the Magic Remote's pointer does: going past a section no
     longer opens it (each one built its page on the way). OK opens the item with the focus; OK on
     a section while a title page is open goes to that section, e.g. Home from a series opened on
     Home. Right goes back to what is on screen. */
  key: function (k) {
    if (k === 38 || k === 40) {
      var step = k === 38 ? -1 : 1,
        to = this.idx + step;
      /* Update is there only when a newer version is; the Calendar only for Stremio accounts */
      if (chipTarget[to] === 'update' && !pendingUpdate) to += step;
      if (chipTarget[to] === 'cal' && !calendarShown()) to += step;
      if (to >= 0 && to < chips.length) {
        this.idx = to;
        this.paint();
      }
    } else if (k === 13 && (SCR === 'detail' || SCR === 'sim') && !menuItemOnly(chipTarget[this.idx]))
      this.switchTo(this.idx);
    else if (k === 13) this.chooseSection(this.idx);
    else if (k === 39) {
      this.idx = Math.max(0, shownSection());
      this.enterContent();
    }
    return true;
  }
};
/* Text longer than its box (a title's synopsis, an episode's, the Home hero's), shown a page of whole
   lines at a time: each page stays as long as it takes to read it, then the next one slides in, and
   after the last one the text goes back to its start and is read again. The rolling it replaces looped for ever, cut lines in half, jumped back to the
   top and started over on every key, which made long synopses impossible to read. */
var PAGE_WORDS_PER_SECOND = 3.5,
  PAGE_MIN_MS = 4000;
function pageMs(words) {
  return Math.max(PAGE_MIN_MS, (words / PAGE_WORDS_PER_SECOND) * 1000);
}
function TextPages(id) {
  this.id = id;
  this.text = null;
  this.t = null;
}
/* back to the plain, clamped text */
TextPages.prototype.stop = function () {
  if (this.t) clearTimeout(this.t);
  this.t = null;
  var el = $(this.id);
  if (el && / paging/.test(el.className)) {
    el.className = el.className.replace(/ paging/g, '');
    el.style.height = '';
    el.textContent = this.text || '';
  }
};
/* The text to show; the same text again keeps its page (a key press no longer starts it over).
   pages: false keeps it clamped, without paging. */
TextPages.prototype.show = function (text, pages) {
  text = text || '';
  if (text === this.text) return;
  this.stop();
  this.text = text;
  var el = $(this.id),
    self = this;
  el.textContent = text;
  if (!text || pages === false || el.scrollHeight <= el.clientHeight + 2) return;
  /* the first page is read before the second one comes */
  var shown = el.clientHeight / el.scrollHeight;
  this.t = setTimeout(
    function () {
      self.turn();
    },
    pageMs(text.split(/\s+/).length * shown)
  );
};
TextPages.prototype.turn = function () {
  var el = $(this.id),
    self = this;
  this.t = null;
  /* a screen left or hidden: nothing keeps running */
  if (!el || !el.offsetHeight) return;
  var line = parseFloat(window.getComputedStyle(el).lineHeight) || 30,
    lines = Math.max(1, Math.round(el.clientHeight / line)),
    page = lines * line;
  el.style.height = page + 'px';
  el.className += ' paging';
  el.innerHTML = '<span class="tpg">' + esc(this.text) + '</span>';
  var span = el.firstChild,
    total = Math.round(span.offsetHeight / line),
    last = Math.max(0, total - lines) * line,
    perLine = this.text.split(/\s+/).length / Math.max(1, total),
    at = 0;
  if (!last) return this.stop();
  /* the last page stays as long as the others, then the first one comes back */
  function next() {
    at = at < last ? Math.min(at + page, last) : 0;
    span.style.webkitTransform = span.style.transform = 'translateY(-' + at + 'px)';
    self.t = setTimeout(next, pageMs(lines * perLine));
  }
  next();
};
// Board engine shared by Home and Library: hero plus horizontally scrolling rows.
/* titles too long for two lines at the hero size use a smaller one (board.css) */
function heroTitleClass(name) {
  return String(name || '').length > 32 ? 'long' : '';
}
/* the hero's info line: 109 min   2026   7.8 [IMDb] */
/* the hero's synopsis, a page of whole lines at a time (text-pages.js); the featured titles pass by
   themselves, so theirs stays at two lines */
var heroPages = new TextPages('heroDesc');
function setHeroDesc(text) {
  heroPages.show(text, !bodyHas('featured'));
}
function heroMetaHtml(m) {
  var html = '';
  function add(text) {
    if (text) html += '<span>' + esc(text) + '</span>';
  }
  add(m.runtime);
  add(m.releaseInfo || m.year);
  if (m.imdbRating) html += '<span>' + esc(m.imdbRating) + '<b class="imdb">IMDb</b></span>';
  return html;
}
window.__SC_HERO_META__ = heroMetaHtml;
/* Action • Crime • Drama, shown with the featured titles */
function heroGenres(genres) {
  return genreNames((genres || []).slice(0, 3)).join('  •  ');
}
/* a title in progress starts with where the viewer stopped */
function heroMetaOf(it) {
  var where = it.cw ? cwSubtitle(it) : '';
  return (where ? '<span class="where">' + esc(where) + '</span>' : '') + (it.metaHtml || '');
}
/* ================= board engine (Home / Discover / Library share one hero+rows) ================= */
function makeBoard(loader) {
  return {
    rows: [],
    rowIdx: 0,
    /* Home's focus on the featured titles above the rows (spotlight.js) */
    top: true,
    built: false,
    heroT: null,
    loader: loader,
    enter: function () {
      var fresh = !this.built;
      if (fresh) {
        this.built = true;
        this.loader(this, false);
      }
      this.mount();
      if (home !== this) unloadBoard(home);
      if (disc !== this) unloadBoard(disc);
      if (lib !== this) unloadBoard(lib);
      if (fold !== this) unloadBoard(fold);
      if (cal !== this) unloadBoard(cal);
      this._act = null;
      if (!fresh) this.reveal();
      this.paint(true);
      this.hero();
    },
    rebuild: function () {
      this.built = true;
      this.loader(this, true);
      this.mount();
      this._act = null;
      if (curBoard() === this) {
        this.paint(true);
        this.hero();
      }
    },
    mount: function () {
      var host = $('rows');
      host.innerHTML = '';
      for (var i = 0; i < this.rows.length; i++) host.appendChild(this.rows[i].el);
      paintBoardMessage(this);
    },
    /* replay the staggered entrance every time the board is (re)shown, not just first build */
    reveal: function () {
      var rows = this.rows,
        i;
      for (i = 0; i < rows.length; i++) {
        if (rows[i].el.style.display !== 'none') rows[i].el.className = 'row';
      }
      void $('rows').offsetHeight;
      var d = 0;
      for (i = 0; i < rows.length; i++) {
        if (rows[i].el.style.display === 'none') continue;
        (function (el, delay) {
          setTimeout(function () {
            el.className = 'row in';
          }, delay);
        })(rows[i].el, d);
        d += 70;
      }
    },
    paintRow: function (r, active) {
      var row = this.rows[r];
      if (!row || !row.cardEls) return;
      setFRow(row, active ? row.col : -1);
      this.slideRow(row);
    },
    rowReady: function (row) {
      return !!(row && row.items && row.items.length && row.el.style.display !== 'none');
    },
    findRow: function (from, dir) {
      for (var i = from; i >= 0 && i < this.rows.length; i += dir) if (this.rowReady(this.rows[i])) return i;
      return -1;
    },
    settleRow: function () {
      if (this.rowReady(this.rows[this.rowIdx])) return this.rowIdx;
      var next = this.findRow(this.rowIdx, 1);
      if (next < 0) next = this.findRow(this.rowIdx - 1, -1);
      if (next >= 0) this.rowIdx = next;
      return next;
    },
    paint: function (all) {
      /* O(2 rows) per move — full repaint only when asked */
      if (this.rowIdx >= this.rows.length) this.rowIdx = Math.max(0, this.rows.length - 1);
      var atFeatured = this === home && (featuredShown() || homeWaiting());
      paintFeatured();
      var focusOn = curBoard() === this && !topNav.active && !atFeatured;
      var settled = this.settleRow();
      var act = focusOn && settled >= 0 ? this.rowIdx : -1;
      if (all || this._act == null) {
        for (var r = 0; r < this.rows.length; r++) this.paintRow(r, r === act);
      } else if (this._act !== act) {
        this.paintRow(this._act, false);
        if (act >= 0) this.paintRow(act, true);
      } else if (act >= 0) this.slideRow(this.rows[act]);
      this._act = act;
      /* rows are the only children of #rows and hidden rows take no space, so the
         focused row's offsetTop equals the height of the rows above it */
      var cur = this.rows[this.rowIdx];
      /* the sidebar taking the focus keeps the rows where they are */
      var t = curBoard() === this && cur && !atFeatured ? cur.el.offsetTop : 0;
      $('rows').style.transform = 'translateY(-' + t + 'px)';
      $('rows').style.webkitTransform = 'translateY(-' + t + 'px)';
      virtualizeBoard(this, this.rowIdx, true);
      var self = this;
      if (this._vt) clearTimeout(this._vt);
      this._vt = setTimeout(function () {
        virtualizeBoard(self, self.rowIdx, false);
      }, 260);
    },
    slideRow: function (row) {
      /* the card step is fixed per row: measure it once instead of on every key press */
      var w = row._step || (row.wide ? 454 : 288);
      if (!row._step && row.cardEls && row.cardEls.length > 1) {
        var measured = row.cardEls[1].offsetLeft - row.cardEls[0].offsetLeft;
        if (measured > 0) w = row._step = measured;
      }
      var vis = Math.max(2, Math.floor(contentWidth() / w));
      var off = Math.max(0, row.col - (vis - 2)) * w;
      if (row.col <= 0) off = 0;
      row.cardsEl.style.transform = 'translateX(-' + off + 'px)';
      row.cardsEl.style.webkitTransform = 'translateX(-' + off + 'px)';
    },
    moveH: function (dir) {
      var row = this.rows[this.rowIdx];
      if (!row) return;
      var st = hstep(dir, row.cardsEl);
      var old = row.col;
      row.col = dir > 0 ? Math.min(row.items.length - 1, row.col + st) : Math.max(0, row.col - st);
      if (row.col === old) return;
      setFRow(row, row.col);
      this.slideRow(row);
      /* the pictures follow the focus along the row */
      if (row.cardEls && row.cardEls.length > 24) setRowLoaded(row, true);
      this.hero();
    },
    hero: function () {
      var self = this;
      if (this.heroT) clearTimeout(this.heroT);
      this.heroT = setTimeout(function () {
        if (self === home && homeWaiting()) return;
        if (self === home && featuredShown()) showFeatured();
        else self.heroApply();
      }, 260);
      prewarmNeighbors(this.rows[this.rowIdx]);
    },
    /* the title under the focus, or another one given (spotlight.js) */
    heroApply: function (item) {
      if (curBoard() !== this) return; /* a debounced hero must not paint after we left this board */
      if (this === cal) return; /* a section without a hero */
      var it = item || this.focusedItem();
      if (!it) {
        return;
      }
      this.heroItem = it;
      bodyRemove('heroload');
      if (it.folder) return this.heroFolder(it);
      var lg = $('heroLogo'),
        tt = $('heroTitle');
      var self = this;
      /* NEVER flash plain text: keep the previous title until the new item's logo either loads
       (show logo) or fails (only then show text). Logos are prewarmed so this is instant. */
      if (isImdb(it.id)) {
        var lu = 'https://images.metahub.space/logo/medium/' + it.id + '/img';
        var im = new Image();
        im.onload = function () {
          /* not over the logo in the viewer's language (heroLocal) */
          if (self.heroItem === it && !(it.localText && it.localText.logo)) {
            lg.src = lu;
            lg.style.display = 'block';
            tt.style.display = 'none';
          }
        };
        im.onerror = function () {
          if (self.heroItem === it && !(it.localText && it.localText.logo)) {
            tt.textContent = it.name || '';
            tt.className = heroTitleClass(it.name);
            tt.style.display = '';
            lg.style.display = 'none';
          }
        };
        im.src = lu;
      } else {
        tt.textContent = it.name || '';
        tt.className = heroTitleClass(it.name);
        tt.style.display = '';
        lg.style.display = 'none';
      }
      $('heroMeta').innerHTML = heroMetaOf(it);
      $('heroGenres').textContent = heroGenres(it.genres);
      setHeroDesc(it.description);
      $('heroCast').textContent = it.cast || '';
      setBg(bgMid(it, this === home && featuredShown()));
      if ((!it.description || it.cast === undefined) && it.id) {
        getMeta(it.type, it.id, function (m) {
          if (!m) return;
          it.description = m.description || '';
          it.metaHtml = heroMetaHtml(m);
          it.cast = (m.cast || []).slice(0, 3).join(', ');
          if (m.genres && m.genres.length) it.genres = m.genres;
          if (self.heroItem === it) {
            setHeroDesc(it.description);
            $('heroMeta').innerHTML = heroMetaOf(it);
            $('heroGenres').textContent = heroGenres(it.genres);
            $('heroCast').textContent = it.cast;
          }
        });
      }
      this.heroLocal(it);
    },
    /* The title under the focus in the viewer's language: catalogs give Cinemeta's English name,
       synopsis and logo, so TMDB's are asked through the local server, once per title (kept on
       the item; the server keeps them too). A logo in that language takes the English one's place. */
    heroLocal: function (it) {
      var self = this;
      function paint() {
        var t = it.localText;
        if (!t || self.heroItem !== it) return;
        if (t.description) setHeroDesc((it.description = t.description));
        if (t.name) it.name = t.name;
        var lg = $('heroLogo'),
          tt = $('heroTitle');
        if (t.logo) {
          lg.src = t.logo;
          lg.style.display = 'block';
          tt.style.display = 'none';
        } else if (tt.style.display !== 'none') {
          tt.textContent = it.name || '';
          tt.className = heroTitleClass(it.name);
        }
      }
      if (it.localText) return paint();
      if (!isImdb(it.id) || /^en/i.test(UI_LANG) || it.localAsked) return;
      it.localAsked = true;
      xhrJson(tmdbTextUrl(it.type, it.id, true) + '&logo=1', function (j) {
        it.localText = (j && j.meta) || null;
        paint();
      });
    },
    /* a Collections folder: its own backdrop and title logo when the collection has them (Nuvio's
       order: hero backdrop, then cover, then backdrop), how many lists it holds, OK to explore */
    heroFolder: function (it) {
      var f = it.folder,
        lg = $('heroLogo'),
        tt = $('heroTitle'),
        self = this;
      function viaServer(u, w) {
        return u ? '/app/img?w=' + w + '&u=' + encodeURIComponent(u) : '';
      }
      tt.textContent = f.title || '';
      tt.className = heroTitleClass(f.title);
      tt.style.display = '';
      lg.style.display = 'none';
      if (f.titleLogoUrl) {
        var logo = viaServer(f.titleLogoUrl, 800),
          im = new Image();
        im.onload = function () {
          if (self.heroItem !== it) return;
          lg.src = logo;
          lg.style.display = 'block';
          tt.style.display = 'none';
        };
        im.src = logo;
      }
      var n = folderSources(f).length;
      $('heroMeta').innerHTML = '';
      $('heroGenres').textContent = '';
      setHeroDesc(tx('folderLists', n) + ' · ' + tx('folderExplore'));
      $('heroCast').textContent = '';
      setBg(viaServer(f.heroBackdropUrl || f.coverImageUrl || f.backdropImageUrl, 1280));
    },
    focusedItem: function () {
      if (this === home && featuredShown()) return featuredItem();
      if (this.settleRow() < 0) return null;
      var row = this.rows[this.rowIdx];
      return row.items[row.col] || null;
    },
    key: function (k) {
      if (this === home && featuredShown()) return featuredKey(k);
      if (this === home && homeWaiting()) {
        if (k === 37) return topNav.focus(), true;
        this.top = false;
        this.paint(true);
        this.hero();
        return true;
      }
      this.top = false;
      if (this.settleRow() < 0) {
        if (k === 37) topNav.focus();
        else if (k === 13 && this.empty) refreshCurBoard();
        return true;
      }
      var row = this.rows[this.rowIdx];
      if (k === 39) this.moveH(1);
      else if (k === 37) {
        if (row.col === 0) topNav.focus();
        else this.moveH(-1);
      } else if (k === 40) {
        var next = this.findRow(this.rowIdx + 1, 1);
        if (next >= 0) {
          this.rowIdx = next;
          this.paint();
          this.hero();
        }
      } else if (k === 38) {
        var prev = this.findRow(this.rowIdx - 1, -1);
        /* Up from the first row goes back to the featured titles */
        if (prev >= 0) this.rowIdx = prev;
        else this.top = this === home;
        if (prev >= 0 || featuredShown()) {
          this.paint();
          this.hero();
        }
      } else if (k === 13) {
        var it = this.focusedItem();
        if (it) openItem(it);
      }
      return true;
    }
  };
}
// Home, Discover and Library screens.
var home = makeBoard(function (b, keep) {
  var defs = homeDefs(),
    because = becauseYouWatchedDef();
  /* a Home made of Nuvio Collections stays only those, as in Nuvio's apps */
  if (because && !(defs[0] && defs[0].tiles)) defs.splice(Math.min(1, defs.length), 0, because);
  loadCatalogRows(b, defs, true, keep);
});
/* Discover intentionally differs from Home: three compact filters feed one virtualized
   poster grid. This keeps the DOM small while making the section useful on a TV remote. */
var disc = {
  rows: [],
  items: [],
  els: [],
  filterEls: [],
  optionEls: [],
  types: [],
  catalogs: [],
  genres: [],
  menuEl: null,
  typeIdx: 0,
  catalogIdx: 0,
  genreIdx: 0,
  filterIdx: 0,
  optionIdx: 0,
  filterOpen: false,
  idx: 0,
  cols: 6,
  zone: 'filters',
  built: false,
  /* the last choice was read, or one was made */
  chosen: false,
  gen: 0,
  loading: false,
  ended: false,
  /* the addon did not answer: OK (or going down again) asks it once more */
  failed: false,
  skip: 0,
  request: null,
  cacheKey: '',
  /* back from a title: the focus where it was, on the grid as it was left (the filters at the top
     with the grid scrolled to the focus showed grey cards until a key went down) */
  enter: function (p) {
    unloadBoard(home);
    unloadBoard(lib);
    var back = !!(p && p.restored && this.built);
    this.zone = back && p.zone === 'grid' && this.items.length ? 'grid' : 'filters';
    this.filterIdx = back ? p.filterIdx || 0 : 0;
    if (back && typeof p.idx === 'number') this.idx = Math.min(p.idx, Math.max(0, this.items.length - 1));
    this.filterOpen = false;
    if (!this.chosen) this.restoreChoice();
    this.refreshChoices();
    this.renderFilters();
    if (!this.built) {
      this.built = true;
      this.load();
    } else this.paint();
    animIn($('discWrap'));
  },
  /* from a Home row's See all card: the same catalog, all genres */
  openCatalog: function (def) {
    var m = String((def && def.url) || '').match(/^(.*)\/catalog\/([^\/]+)\/([^\/]+)\.json$/);
    this.types = discoverTypes();
    for (var t = 0; t < this.types.length; t++) if (this.types[t].value === def.type) this.typeIdx = t;
    this.catalogs = discoverCatalogs(def.type);
    this.catalogIdx = 0;
    if (m)
      for (var c = 0; c < this.catalogs.length; c++)
        if (
          this.catalogs[c].id === decodeURIComponent(m[3]) &&
          (this.catalogs[c].base === m[1] || this.catalogs[c].base === CIN)
        )
          this.catalogIdx = c;
    this.genreIdx = 0;
    this.idx = 0;
    this.chosen = true;
    this.built = false;
    topNav.idx = chipTarget.indexOf('disc');
    goScr('disc');
  },
  /* the app opens Discover on the type, catalog and genre chosen last; one no longer there leaves
     the first of its list */
  restoreChoice: function () {
    var last = lsJson('discoverLast') || {};
    function at(list, name, value) {
      for (var i = 0; i < list.length; i++) if (list[i][name] === value) return i;
      return 0;
    }
    this.chosen = true;
    this.typeIdx = at(discoverTypes(), 'value', last.type);
    this.refreshChoices();
    this.catalogIdx = at(this.catalogs, 'key', last.catalog);
    this.refreshChoices();
    this.genreIdx = at(this.genres, 'value', last.genre);
  },
  focusTop: function () {
    this.zone = 'filters';
    this.filterIdx = 0;
    this.filterOpen = false;
    this.renderFilters();
    this.paint();
  },
  refreshChoices: function () {
    this.types = discoverTypes();
    if (this.typeIdx >= this.types.length) this.typeIdx = 0;
    var type = this.selectedType();
    this.catalogs = discoverCatalogs(type);
    if (this.catalogIdx >= this.catalogs.length) this.catalogIdx = 0;
    this.genres = discoverGenres(this.catalogs[this.catalogIdx]);
    if (this.genreIdx >= this.genres.length) this.genreIdx = 0;
  },
  selectedType: function () {
    return this.types[this.typeIdx] ? this.types[this.typeIdx].value : 'movie';
  },
  currentCatalog: function () {
    return this.catalogs[this.catalogIdx] || null;
  },
  currentGenre: function () {
    return this.genres[this.genreIdx] || { value: '', label: tx('allGenres') };
  },
  filterOptions: function (i) {
    var out = [],
      n;
    if (i === 0) {
      for (n = 0; n < this.types.length; n++) out.push(this.types[n].label);
      return out;
    }
    if (i === 1) {
      for (n = 0; n < this.catalogs.length; n++) out.push(this.catalogs[n].label);
      return out;
    }
    for (n = 0; n < this.genres.length; n++) out.push(this.genres[n].label);
    return out;
  },
  filterValue: function (i) {
    return i === 0 ? this.typeIdx : i === 1 ? this.catalogIdx : this.genreIdx;
  },
  renderFilters: function () {
    this.refreshChoices();
    var cat = this.currentCatalog(),
      genre = this.currentGenre();
    var hosts = [$('discType'), $('discCatalog'), $('discGenre')],
      labels = [
        this.types[this.typeIdx] ? this.types[this.typeIdx].label : tx('movies'),
        cat ? cat.label : tx('popular'),
        genre.label
      ];
    this.filterEls = [];
    this.optionEls = [];
    this.menuEl = null;
    for (var i = 0; i < hosts.length; i++) {
      hosts[i].innerHTML = '';
      var chip = document.createElement('div');
      chip.className = 'fchip' + (this.filterOpen && i === this.filterIdx ? ' open' : '');
      chip.textContent = labels[i];
      hosts[i].appendChild(chip);
      this.filterEls.push(chip);
      if (this.filterOpen && i === this.filterIdx) {
        var menu = document.createElement('div');
        menu.className = 'fmenu';
        this.menuEl = menu;
        var opts = this.filterOptions(i),
          cur = this.filterValue(i);
        for (var n = 0; n < opts.length; n++) {
          var op = document.createElement('div');
          op.className = 'fopt' + (n === cur ? ' cur' : '');
          op.textContent = opts[n];
          menu.appendChild(op);
          this.optionEls.push(op);
        }
        hosts[i].appendChild(menu);
      }
    }
  },
  openFilter: function () {
    this.filterOpen = true;
    this.optionIdx = this.filterValue(this.filterIdx);
    this.renderFilters();
    this.paint();
  },
  closeFilter: function () {
    if (!this.filterOpen) return false;
    this.filterOpen = false;
    this.renderFilters();
    this.paint();
    return true;
  },
  selectFilter: function () {
    if (this.filterIdx === 0) {
      this.typeIdx = this.optionIdx;
      this.catalogIdx = 0;
      this.genreIdx = 0;
    } else if (this.filterIdx === 1) {
      this.catalogIdx = this.optionIdx;
      this.genreIdx = 0;
    } else this.genreIdx = this.optionIdx;
    this.filterOpen = false;
    this.refreshChoices();
    lsSet('discoverLast', {
      type: this.selectedType(),
      catalog: (this.currentCatalog() || {}).key,
      genre: this.currentGenre().value
    });
    this.renderFilters();
    this.idx = 0;
    this.load();
  },
  pageUrl: function (offset) {
    return discoverPageUrl(this.currentCatalog(), this.currentGenre().value, offset);
  },
  load: function () {
    var cat = this.currentCatalog(),
      genre = this.currentGenre(),
      gen = ++this.gen;
    if (this.request && this.request.abort)
      try {
        this.request.abort();
      } catch (e) {}
    this.request = null;
    this.loading = false;
    this.ended = false;
    this.failed = false;
    this.skip = 0;
    this.items = [];
    this.cacheKey =
      'beta_discover_v3_' + stableHash([(cat && cat.key) || '', genre.value || 'all'].join('|'));
    var cached = lsJson(this.cacheKey);
    if (cached && cached.v === 3 && cached.items && cached.items.length) {
      this.items = cached.items.slice(0, discoverMax());
      this.skip = cached.skip || this.items.length;
      this.ended = !!cached.ended;
      this.renderGrid();
    } else showSkeleton($('discGrid'), skeletonGrid());
    this.requestPage(0, true, gen);
  },
  requestPage: function (offset, refresh, expectedGen) {
    if (this.loading || (this.ended && !refresh)) return;
    var self = this,
      gen = expectedGen == null ? this.gen : expectedGen,
      url = this.pageUrl(offset),
      cap = discoverMax();
    if (!url) return;
    this.loading = true;
    this.request = xhrJson(
      url,
      function (j, failure) {
        if (self.gen !== gen) return;
        self.loading = false;
        self.request = null;
        /* what is already there stays, and the list is not taken for finished */
        self.failed = !!failure;
        if (failure) {
          if (self.items.length) return;
          if (!self.filterOpen) self.zone = 'grid';
          return self.renderGrid();
        }
        var metas = (j && j.metas) || [],
          incoming = [],
          seen = {},
          i;
        if (refresh) self.ended = false;
        for (i = 0; i < self.items.length; i++) seen[self.items[i].type + ':' + self.items[i].id] = true;
        for (i = 0; i < metas.length; i++) {
          var m = metas[i],
            type = m.type || self.selectedType(),
            id = type + ':' + m.id;
          if (!m.id || seen[id]) continue;
          seen[id] = true;
          incoming.push({
            id: m.id,
            type: type,
            name: m.name,
            poster: m.poster,
            background: m.background,
            imdb_id: m.imdb_id,
            logo: m.logo,
            description: m.description,
            releaseInfo: m.releaseInfo,
            year: m.year,
            runtime: m.runtime,
            imdbRating: m.imdbRating
          });
        }
        if (refresh && offset === 0 && self.items.length) {
          var first = incoming,
            merged = [],
            all = first.concat(self.items),
            dedupe = {};
          for (i = 0; i < all.length && merged.length < cap; i++) {
            var dk = all[i].type + ':' + all[i].id;
            if (!dedupe[dk]) {
              dedupe[dk] = true;
              merged.push(all[i]);
            }
          }
          self.items = merged;
        } else for (i = 0; i < incoming.length && self.items.length < cap; i++) self.items.push(incoming[i]);
        self.skip = Math.max(self.skip, offset + metas.length);
        if (!metas.length || (!incoming.length && offset > 0) || self.items.length >= cap) self.ended = true;
        /* only the first pages are kept for the next visit: the rest comes again from the addon */
        lsSet(self.cacheKey, {
          v: 3,
          t: Date.now(),
          items: self.items.slice(0, DISCOVER_CACHED),
          skip: Math.min(self.skip, DISCOVER_CACHED),
          ended: self.ended && self.items.length <= DISCOVER_CACHED
        });
        self.renderGrid();
      },
      20000
    );
  },
  maybeLoadMore: function () {
    if (this.zone === 'grid' && !this.loading && !this.ended && this.items.length - this.idx <= this.cols * 2)
      this.requestPage(this.skip, false, this.gen);
  },
  /* Only the rows around the focus exist on screen (a spacer stands for the ones above), so the
     list can grow far without the TV holding hundreds of cards; moving near an edge of that window
     builds it again around the focus. */
  gridCols: function () {
    var step = (document.documentElement.clientHeight || 1080) <= 800 ? 192 : 288,
      gridWidth = $('discGridClip').clientWidth || contentWidth();
    return Math.max(3, Math.floor((gridWidth - 14) / step));
  },
  gridRowH: function () {
    return (
      ((document.documentElement.clientHeight || 1080) <= 800 ? 288 : 420) + titleUnderExtra(this.items[0])
    );
  },
  renderGrid: function () {
    var host = $('discGrid'),
      cols = (this.cols = this.gridCols()),
      row = Math.floor(this.idx / cols);
    host.innerHTML = '';
    this.els = [];
    this.base = Math.max(0, row - 2) * cols;
    this.winEnd = Math.min(this.items.length, (row + 5) * cols);
    if (this.base) {
      var spacer = document.createElement('div');
      spacer.style.height = (this.base / cols) * this.gridRowH() + 'px';
      host.appendChild(spacer);
    }
    for (var i = this.base; i < this.winEnd; i++) {
      var c = makeCard(this.items[i], false, true, false);
      host.appendChild(c);
      this.els.push(c);
    }
    if (!this.items.length && !this.loading)
      host.innerHTML = this.failed
        ? emptyState(tx('addonsNoAnswer', this.currentCatalog().label), tx('pressOkRetry'))
        : emptyState(tx('nothingFound'), tx('nothingFoundHint'));
    this.idx = Math.min(this.idx, Math.max(0, this.items.length - 1));
    this.paint();
  },
  focusedItem: function () {
    return this.items[this.idx] || null;
  },
  paint: function () {
    setF(this.filterEls, !topNav.active && this.zone === 'filters' ? this.filterIdx : -1);
    var cols = (this.cols = this.gridCols());
    /* the focus near an edge of the window on screen: build it again around the focus */
    if (
      this.els.length &&
      ((this.base && this.idx < this.base + cols) ||
        (this.winEnd < this.items.length && this.idx >= this.winEnd - cols))
    )
      return this.renderGrid();
    setF(this.els, !topNav.active && this.zone === 'grid' ? this.idx - (this.base || 0) : -1);
    setF(this.optionEls, !topNav.active && this.zone === 'filters' && this.filterOpen ? this.optionIdx : -1);
    if (this.menuEl && this.optionEls[this.optionIdx]) {
      var option = this.optionEls[this.optionIdx],
        top = option.offsetTop,
        bottom = top + option.offsetHeight;
      if (top < this.menuEl.scrollTop) this.menuEl.scrollTop = top;
      else if (bottom > this.menuEl.scrollTop + this.menuEl.clientHeight)
        this.menuEl.scrollTop = bottom - this.menuEl.clientHeight;
    }
    var row = Math.floor(this.idx / cols),
      rowH = this.gridRowH();
    for (var i = 0; i < this.els.length; i++) {
      var imgs = this.els[i].getElementsByTagName('img'),
        near = Math.abs(Math.floor((this.base + i) / cols) - row) <= 1;
      for (var z = 0; z < imgs.length; z++) setImgNear(imgs[z], near);
    }
    var y = this.zone === 'grid' ? Math.max(0, row - 1) * rowH : 0;
    $('discGrid').style.transform = 'translateY(-' + y + 'px)';
    $('discGrid').style.webkitTransform = 'translateY(-' + y + 'px)';
    /* no backdrop here: the grid would cover nearly all of it, for the cost of one image */
    setBg('');
    this.maybeLoadMore();
  },
  key: function (k) {
    if (this.zone === 'filters') {
      if (this.filterOpen) {
        var last = this.filterOptions(this.filterIdx).length - 1;
        if (k === 38) this.optionIdx = Math.max(0, this.optionIdx - 1);
        else if (k === 40) this.optionIdx = Math.min(last, this.optionIdx + 1);
        else if (k === 13) this.selectFilter();
        else if (k === 37 || k === 39) {
          this.filterOpen = false;
          this.filterIdx = Math.max(0, Math.min(2, this.filterIdx + (k === 37 ? -1 : 1)));
          this.renderFilters();
        }
        this.paint();
        return true;
      }
      if (k === 37) {
        if (this.filterIdx === 0) {
          topNav.focus();
          return true;
        }
        this.filterIdx--;
      } else if (k === 39) this.filterIdx = Math.min(2, this.filterIdx + 1);
      else if (k === 40) {
        if (this.items.length || this.failed) this.zone = 'grid';
      } else if (k === 13) {
        this.openFilter();
        return true;
      }
      this.paint();
      return true;
    }
    if (!this.items.length) {
      if (k === 38) this.zone = 'filters';
      else if (k === 37) {
        topNav.focus();
        return true;
      } else if (k === 13 && this.failed) {
        this.zone = 'filters';
        this.load();
      }
      this.paint();
      return true;
    }
    var col = this.idx % this.cols;
    if (k === 39) this.idx = Math.min(this.items.length - 1, this.idx + 1);
    else if (k === 37) {
      if (col === 0) {
        topNav.focus();
        return true;
      }
      this.idx--;
    } else if (k === 40) this.idx = Math.min(this.items.length - 1, this.idx + this.cols);
    else if (k === 38) {
      if (this.idx - this.cols >= 0) this.idx -= this.cols;
      else this.zone = 'filters';
    } else if (k === 13) {
      var it = this.focusedItem();
      if (it) openItem(it);
      return true;
    }
    this.paint();
    return true;
  }
};
var lib = makeBoard(function (b, keep) {
  loadLibraryRows(b);
});
/* The calendar: the followed series' next episodes by day, as the server lays them out for both
   interfaces (app-api.js) */
var cal = makeBoard(function (b) {
  loadServerRows(b, '/app/calendar', 'days');
});

/* A Nuvio Collections folder opened from Home: one row per catalog it holds */
var fold = makeBoard(function (b, keep) {
  var folder = (scrParams && scrParams.folder) || {};
  loadCatalogRows(b, folderRowDefs(folder), false, keep);
});
// Card and row construction, with texture virtualization for low-memory TVs.
/* ---- image virtualization: this TV has ~38MB free RAM; keeping EVERY row's decoded
   posters pinned (Discover = 200+) is what caused blockiness then OOM crashes. Only rows
   near the cursor keep real textures; far rows hold a 1px placeholder and reload from the
   HTTP cache when you scroll back. ---- */
var BLANK_IMG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
/* Pictures the local server makes (/app/img) take their turn, a few at a time: each one holds one of
   the six connections the TV's browser opens to the server while FFmpeg makes it, and Home's
   catalogs waited behind a row of collection covers until they timed out and their rows went. */
var imgBusy = 0,
  imgWaiting = [];
function imgNext() {
  var lanes = TV_PROFILE.lowMemory ? 2 : 3;
  while (imgBusy < lanes && imgWaiting.length) {
    var im = imgWaiting.shift(),
      url = im._queued;
    if (!url) continue;
    im._queued = null;
    startImg(im, url);
  }
}
/* a picture of its own fetches it (into the HTTP cache), and the card shows it once it came: events
   of the card's own picture can belong to the blank it had before */
function startImg(im, url) {
  var loader = new Image(),
    finished = false;
  function free() {
    if (finished) return;
    finished = true;
    loader.onload = loader.onerror = null;
    imgBusy--;
    if (im._loading === url) {
      im._loading = null;
      im.src = url;
    }
    imgNext();
  }
  imgBusy++;
  im._loading = url;
  loader.onload = loader.onerror = free;
  setTimeout(free, 20000);
  loader.src = url;
}
function showImg(im, url) {
  if (url.indexOf('/app/img?') < 0) {
    im._queued = im._loading = null;
    im.src = url;
    return;
  }
  if (im._loading === url) return;
  if (!im._queued) imgWaiting.push(im);
  im._queued = url;
  imgNext();
}
/* a picture near the focus is shown; one far from it gives its memory back and keeps where it was */
function setImgNear(im, near) {
  if (near) {
    if (!im._full) return;
    var url = im._full;
    im._full = null;
    showImg(im, url);
  } else if (im._queued || im._loading) {
    im._full = im._queued || im._loading;
    im._queued = im._loading = null;
  } else if (im.src && im.src !== BLANK_IMG) {
    im._full = im.src;
    im.src = BLANK_IMG;
  }
}
function setRowLoaded(row, on) {
  if (!row || !row.cardsEl) return;
  if (row._loaded === on && on !== true) return;
  row._loaded = on;
  /* within a row only the cards near its focus keep their pictures, so a row of hundreds of titles
     (a big Library) costs no more than a short one */
  var cards = row.cardEls && row.cardEls.length ? row.cardEls : [row.cardsEl],
    col = row.col || 0;
  for (var c = 0; c < cards.length; c++) {
    var near = on && (cards === row.cardEls ? c >= col - 8 && c <= col + 16 : true),
      imgs = cards[c].getElementsByTagName('img');
    for (var i = imgs.length - 1; i >= 0; i--) setImgNear(imgs[i], near);
  }
}
function virtualizeBoard(b, center, fast) {
  for (var r = 0; r < b.rows.length; r++) {
    var d = Math.abs(r - center);
    var radius = TV_PROFILE.lowMemory ? (fast ? 0 : 1) : fast ? 1 : 2;
    if (d <= radius) setRowLoaded(b.rows[r], true);
    else if (d > radius) setRowLoaded(b.rows[r], false);
  }
}
function unloadBoard(b) {
  if (!b) return;
  for (var r = 0; r < b.rows.length; r++) setRowLoaded(b.rows[r], false);
}
/* a Collections folder tile: its cover, else its emoji or first letters, and its name under it */
/* A folder's cover as the local server shrinks it to the tile's width (a pack's covers are often
   large and decoding them whole is what made the tiles slow and blurry); a PNG keeps its alpha. */
function folderArtUrl(it) {
  var w = it.shape === 'wide' ? 420 : 240; /* the 1080p tiles are 412 and 232 wide */
  return /^https?:\/\//i.test(it.poster)
    ? '/app/img?w=' + w + '&u=' + encodeURIComponent(it.poster)
    : it.poster;
}
function makeFolderCard(it, eager) {
  var d = document.createElement('div'),
    art = document.createElement('div');
  d.className = 'card folder f-' + (it.shape || 'poster');
  art.className = 'fart';
  if (it.poster) {
    var img = new Image();
    img.onerror = function () {
      art.innerHTML = '<div class="fglyph">' + esc(it.glyph || '') + '</div>';
    };
    if (eager) showImg(img, folderArtUrl(it));
    else {
      img._full = folderArtUrl(it);
      img.src = BLANK_IMG;
    }
    art.appendChild(img);
  } else art.innerHTML = '<div class="fglyph">' + esc(it.glyph || '') + '</div>';
  d.appendChild(art);
  if (it.name) {
    var label = document.createElement('div');
    label.className = 'flabel';
    label.textContent = it.name;
    d.appendChild(label);
  }
  return d;
}
function makeCard(it, wide, label, eager) {
  if (it.folder) return makeFolderCard(it, eager);
  var d = document.createElement('div');
  d.className =
    'card' + (wide ? ' wide' : '') + (label && !wide ? ' labeled' + (titleUnder(it) ? ' tunder' : '') : '');
  /* no artwork: drop the broken image and show the title on a gradient instead */
  function noArt(img) {
    if (img && img.parentNode) img.parentNode.removeChild(img);
    if (d.className.indexOf('noart') < 0) d.className += ' noart';
    nm.style.display = 'block';
  }
  /* dark placeholder only — the title text is HIDDEN until/unless the art fails to load,
     so scrolling never flashes text before the poster paints (that was the glitch) */
  var nm = document.createElement('div');
  nm.className = 'nm';
  nm.textContent = it.name || it.id;
  nm.style.display = 'none';
  d.appendChild(nm);
  var src = wide ? bgSmall(it) : posterOf(it);
  if (src) {
    var img = new Image();
    img.onload = function () {
      d.insertBefore(img, d.firstChild);
      img.onload = null;
    };
    img.onerror = function () {
      if (img.src !== BLANK_IMG) noArt(img);
    };
    /* LAZY by default: rows away from the cursor never even START their downloads/decodes
       (the boot flood of ~100 posters was part of the slow/unstable startup) */
    if (eager) showImg(img, src);
    else {
      img._full = src;
      img.src = BLANK_IMG;
      d.insertBefore(img, d.firstChild);
      img.onload = null;
    }
  } else noArt(null);
  if (label && !wide) {
    var tl = document.createElement('div');
    tl.className = 'titlelabel';
    tl.textContent = it.name || '';
    d.appendChild(tl);
  }
  if (!wide && itemWatched(it)) {
    var wb = document.createElement('div');
    wb.className = 'wbadge';
    wb.innerHTML = ICON.check;
    d.appendChild(wb);
  }
  if (wide) {
    var lb = document.createElement('div');
    lb.className = 'cwlabel';
    lb.textContent = it.name || '';
    var sub = cwSubtitle(it);
    if (sub) {
      var sl = document.createElement('div');
      sl.className = 'sub' + (it.upNext || it.fresh || it.airsAt ? ' next' : '');
      sl.textContent = sub;
      lb.appendChild(sl);
    }
    d.appendChild(lb);
    if (it.progress > 0) {
      var pb = document.createElement('div');
      pb.className = 'pbar';
      var fill = document.createElement('div');
      fill.style.width = Math.min(100, Math.round(it.progress * 100)) + '%';
      pb.appendChild(fill);
      d.appendChild(pb);
    }
  }
  return d;
}

/* An empty screen says what happened and what to do next. */
function emptyState(title, hint) {
  return (
    '<div class="empty"><div class="emptyic">' +
    ICON.info +
    '</div><div class="emptyt">' +
    esc(title) +
    '</div><div class="emptyh">' +
    esc(hint) +
    '</div></div>'
  );
}
/* grey cards the size of real ones while a catalog loads (skeleton.js); clearPlaceholders when it came */
function placeholderCards(row) {
  /* enough to reach the edge of the screen at either size */
  for (var i = 0; i < 9; i++) {
    var c = document.createElement('div');
    c.className = 'card ph' + (row.wide ? ' wide' : '');
    row.cardsEl.appendChild(c);
  }
  row.cardsEl.className = 'cards skel';
  row.el.className = 'row in';
}
function clearPlaceholders(row) {
  row.cardsEl.innerHTML = '';
  row.cardsEl.className = 'cards';
}
function buildRow(title, items, wide, label, eager) {
  var row = { title: title, items: items, col: 0, wide: !!wide };
  var el = document.createElement('div');
  el.className = 'row';
  var tt = document.createElement('div');
  tt.className = 'rowtitle';
  tt.textContent = title;
  el.appendChild(tt);
  var cards = document.createElement('div');
  cards.className = 'cards';
  el.appendChild(cards);
  row.el = el;
  row.cardsEl = cards;
  row.cardEls = [];
  for (var i = 0; i < items.length; i++) {
    var c = makeCard(items[i], wide, label, eager);
    cards.appendChild(c);
    row.cardEls.push(c);
  }
  return row;
}
// Grey shapes in the place of what is still loading, so a screen opens with its layout and nothing
// moves when the answer comes. They appear after a moment (misc.css .skel), so a quick answer never
// flashes them, and one slow pulse of the whole group says the app is working: a single layer for
// the TV, where a shine crossing each card would be drawn again on every frame.
function skBar(width, height) {
  return '<div class="sk" style="width:' + width + ';height:' + height + 'em"></div>';
}
function skRepeat(n, html) {
  return new Array(n + 1).join(html);
}
function skGroup(html) {
  return '<div class="skel">' + html + '</div>';
}
/* put in a list that may have been left scrolled */
function showSkeleton(host, html) {
  host.innerHTML = html;
  host.style.transform = host.style.webkitTransform = '';
}
/* a grid of posters: Discover, folders, similar titles */
function skeletonGrid() {
  return skGroup(skRepeat(18, '<div class="card ph"></div>'));
}
/* rows of posters under their titles: the search results */
function skeletonRows() {
  return skGroup(
    skRepeat(
      2,
      '<div class="row in"><div class="rowtitle">' +
        skBar('7em', 1) +
        '</div><div class="cards">' +
        skRepeat(7, '<div class="card ph"></div>') +
        '</div></div>'
    )
  );
}
function skeletonSources() {
  return skGroup(
    skRepeat(
      5,
      '<div class="st"><div class="a">' +
        skBar('36%', 0.9) +
        skBar('62%', 0.8) +
        skBar('88%', 0.8) +
        '</div></div>'
    )
  );
}
function skeletonStore() {
  return skGroup(
    skRepeat(
      6,
      '<div class="scard ph"><div class="simg"></div><div class="sbody"><div class="sname">' +
        skBar('55%', 0.9) +
        skBar('80%', 0.7) +
        '</div></div></div>'
    )
  );
}
/* each line is a group of its own: the list measures its first child (channels.js rowsIn) */
function skeletonChannels() {
  return skRepeat(
    7,
    '<div class="tvch skel"><div class="tvlogo"></div><div class="tvtext"><div class="tvname">' +
      skBar('38%', 0.9) +
      skBar('60%', 0.6) +
      '</div></div></div>'
  );
}
/* the title page: what its card did not know yet */
function skeletonTitle(series, known) {
  if (!known.name) $('dTitle').innerHTML = skGroup(skBar('38%', 1.2));
  if (!known.description)
    $('dDesc').innerHTML = skGroup(skBar('96%', 0.8) + skBar('90%', 0.8) + skBar('58%', 0.8));
  $('dInfo').innerHTML = skGroup(skBar('44%', 0.8) + skBar('32%', 0.8));
  $('dBtns').innerHTML = skGroup(
    '<div class="btn sk main"></div>' + skRepeat(4, '<div class="btn sk ico"></div>')
  );
  $('dSeasons').style.display = $('dEps').style.display = series ? 'block' : 'none';
  if (!series) return;
  $('dSeasons').innerHTML = skGroup(
    '<span class="schip arrow">&nbsp;</span><span class="schip selector">&nbsp;</span>'
  );
  showSkeleton($('dEpsInner'), skGroup(skRepeat(4, '<div class="ep"><div class="th ph"></div></div>')));
}
/* A picture that arrives comes in over its grey card, once; the TVs with little memory show it at
   once. Images do not bubble their load, so it is heard on the way down. */
document.addEventListener(
  'load',
  function (e) {
    var im = e.target;
    if (!im || im.tagName !== 'IMG' || im._arrived || TV_PROFILE.lowMemory || im.src === BLANK_IMG) return;
    if (!/\b(card|fart|th)\b/.test((im.parentNode && im.parentNode.className) || '')) return;
    im._arrived = true;
    im.className += ' arrived';
  },
  true
);
// Row loaders for Home, Discover and Library, and opening a focused item.
/* When every catalog answered and none has titles, Home says so instead of staying blank,
   and says the TV has no connection when Stremio itself cannot be reached. */
function paintBoardMessage(board) {
  var msg = $('boardMsg');
  if (curBoard() !== board) return;
  var text = board.netCode ? tx('noConnection', board.netCode) : tx('catalogsFailed');
  msg.innerHTML = board.empty ? esc(text) + '<br>' + tx('pressOkRetry') : '';
  msg.style.display = board.empty ? 'block' : 'none';
}
function settleBoardMessage(board) {
  var any = false;
  for (var i = 0; i < board.rows.length; i++) if (board.rows[i].items.length) any = true;
  board.empty = !any;
  board.netCode = '';
  paintBoardMessage(board);
  if (any) return;
  checkConnection(function (code) {
    if (!board.empty || !code) return;
    board.netCode = code;
    paintBoardMessage(board);
  });
}
/* Whether Home has its first rows. Until then the featured titles keep their place in grey
   (spotlight.js homeWaiting), for HOME_FILL_MS at most: a slow first addon does not hold the others. */
var HOME_FILL_MS = 4000,
  homeFilled = false,
  homeFillT = null,
  onHomeFilled = null;
function markHomeFilled() {
  if (homeFilled) return;
  homeFilled = true;
  if (homeFillT) clearTimeout(homeFillT);
  if (onHomeFilled) onHomeFilled();
}
function limitHomeFill() {
  if (homeFilled || homeFillT) return;
  homeFillT = setTimeout(function () {
    markHomeFilled();
    if (curBoard() !== home) return;
    home.paint(true);
    home.hero();
  }, HOME_FILL_MS);
}
/* what tells a row from the others when a board is built again */
function rowKey(row) {
  return ((row.catalog && row.catalog.key) || '') + '|' + row.title;
}
/* The focus stays on the row and card it was on: Continue Watching, coming in above, moves the
   others down. */
function restoreRowFocus(board, before, index) {
  var key = before[index] && rowKey(before[index]),
    cols = {};
  board.rowIdx = Math.min(index, board.rows.length - 1);
  before.forEach(function (row) {
    cols[rowKey(row)] = row.col;
  });
  board.rows.forEach(function (row, i) {
    if (rowKey(row) === key) board.rowIdx = i;
    row.col = Math.min(cols[rowKey(row)] || 0, Math.max(0, row.items.length - 1));
  });
}
/* generic catalog-backed board loader (rows fill in asynchronously, cache-first) */
function loadCatalogRows(board, defs, includeCW, keepFocus) {
  var oldRow = board.rowIdx,
    before = board.rows || [],
    loadGen = (board._loadGen || 0) + 1;
  board._loadGen = loadGen;
  board.empty = false;
  var waiting = defs.length,
    firstRows = Math.min(3, defs.length),
    started = Date.now();
  if (board === home) {
    if (!firstRows) markHomeFilled();
    limitHomeFill();
  }
  board.rows = [];
  function reveal(row, delay) {
    if (keepFocus) {
      row.el.className = 'row in';
      return;
    }
    setTimeout(function () {
      row.el.className = 'row in';
    }, delay);
  }
  if (includeCW) {
    var local = homeLibraryRows();
    for (var lr = 0; lr < local.length; lr++) {
      var libRow = buildRow(local[lr].title, local[lr].items, local[lr].wide);
      board.rows.push(libRow);
      reveal(libRow, 70 + lr * 20);
    }
  }
  for (var d = 0; d < defs.length; d++)
    (function (def, di) {
      /* a Collections row: folder tiles, already known, nothing to fetch */
      if (def.tiles) {
        /* Board virtualization starts cover downloads after the catalog requests are queued. */
        var tileRow = buildRow(def.title, def.tiles, false, false);
        board.rows.push(tileRow);
        reveal(tileRow, 120 + di * 80);
        waiting--;
        if (di < 3) firstRows--;
        if (board === home && (!firstRows || !waiting)) markHomeFilled();
        return;
      }
      var row = buildRow(def.title, [], false);
      row.catalog = def;
      board.rows.push(row);
      /* only the rows that start on screen get placeholders; a rebuild keeps its rows */
      if ((!keepFocus || !homeFilled) && di < 3) placeholderCards(row);
      else row.el.style.display = 'none';
      getCatalogUrl(def.url, def.key, def.type, function (items, cached) {
        if (board._loadGen !== loadGen) return; /* ignore callbacks from a superseded rebuild */
        /* A row already shown from the cache keeps it: the fresher list is saved for the next start
           instead of redrawing the row under the viewer. */
        if (!cached && row.fromCache && row.items.length) return;
        row.fromCache = !!cached;
        if (!row.answered) {
          row.answered = true;
          waiting--;
          if (di < 3) firstRows--;
          if (board === home && (!firstRows || !waiting)) markHomeFilled();
          /* shown by Settings > Diagnostics */
          if (!waiting && board === home) window.__SC_HOME_LOAD_MS__ = Date.now() - started;
        }
        if (def.skip)
          items = items.filter(function (x) {
            return x.id !== def.skip;
          });
        row.items = items.slice(0);
        clearPlaceholders(row);
        row.cardEls = [];
        for (var i = 0; i < items.length; i++) {
          var cd = makeCard(items[i], false, false, false);
          /* the most popular catalog shows its first ten as a ranking */
          if (def.ranked && i < 10) {
            var rank = document.createElement('div');
            rank.className = 'rank';
            rank.textContent = String(i + 1);
            cd.appendChild(rank);
          }
          row.cardsEl.appendChild(cd);
          row.cardEls.push(cd);
        }
        if (items.length >= 6) addSeeAll(row, def);
        row.el.style.display = items.length ? '' : 'none';
        if (items.length) reveal(row, 180 + di * 120);
        if (row.col >= items.length) row.col = 0;
        if (curBoard() === board) {
          board.paint(true);
          board.hero();
        }
        if (!waiting || items.length) settleBoardMessage(board);
      });
    })(defs[d], d);
  if (!waiting) settleBoardMessage(board);
  if (keepFocus) restoreRowFocus(board, before, oldRow);
  else board.rowIdx = 0;
}
/* the last card of a catalog row opens the whole catalog in Discover */
function addSeeAll(row, def) {
  var it = { more: true, catalog: def, type: def.type, name: def.title, description: tx('seeAllHint') };
  var cd = document.createElement('div');
  cd.className = 'card more';
  var lb = document.createElement('div');
  lb.className = 'morelbl';
  lb.textContent = tx('seeAll');
  cd.appendChild(lb);
  row.items.push(it);
  row.cardsEl.appendChild(cd);
  row.cardEls.push(cd);
}
/* "Because you watched X": the popular titles of the genre of what was watched last, from
   Cinemeta. Only when that title's details are already on the TV, so Home never waits for it. */
function becauseYouWatchedDef() {
  var last = cwItems(1)[0];
  if (!last || !last.id) return null;
  var kept = lsJson('beta_meta_' + last.type + '_' + last.id),
    meta = kept && kept.meta,
    genre = meta && meta.genres && meta.genres[0];
  if (!genre) return null;
  return {
    title: tx('becauseYouWatched', meta.name || last.name || ''),
    type: last.type,
    url: CIN + '/catalog/' + last.type + '/top/genre=' + encodeURIComponent(genre) + '.json',
    key: 'byw_' + last.type + '_' + genre,
    skip: last.id
  };
}
/* LIBRARY rows = Continue Watching + your added Movies + Series (all local) */
/* Continue Watching lives on Home only, as in the Stremio apps */
function loadLibraryRows(board) {
  board.rows = [];
  var all = libGridItems(),
    mv = [],
    sr = [];
  for (var i = 0; i < all.length; i++) {
    var l = all[i];
    var o = { id: l._id, type: l.type, name: l.name, poster: l.poster, background: l.background };
    if (l.type === 'series') sr.push(o);
    else mv.push(o);
  }
  if (mv.length) {
    var rm = buildRow(tx('movies'), mv, false, true);
    rm.el.className = 'row in';
    board.rows.push(rm);
  }
  if (sr.length) {
    var rs = buildRow(tx('series'), sr, false, true);
    rs.el.className = 'row in';
    board.rows.push(rs);
  }
  if (!board.rows.length) {
    var e = document.createElement('div');
    e.className = 'row in';
    e.innerHTML = emptyState(tx('emptyLibraryTitle'), tx('emptyLibraryHint'));
    board.rows.push({ el: e, items: [], cardEls: [], cardsEl: document.createElement('div'), col: 0 });
  }
  board.rowIdx = 0;
}
/* rows the server lays out ({ title, items }) */
function loadServerRows(board, path, key) {
  board.rows = [buildRow('\u00a0', [], false), buildRow('\u00a0', [], false)];
  board.rows.forEach(placeholderCards);
  xhrJson(
    path,
    function (j) {
      var groups = (j && j[key]) || [];
      board.rows = [];
      for (var g = 0; g < groups.length; g++) {
        var items = [];
        for (var i = 0; i < groups[g].items.length; i++) {
          var it = groups[g].items[i];
          items.push({
            id: it.id || it.url,
            type: it.type || 'tv',
            name: it.name,
            poster: it.art || it.poster || it.logo,
            background: it.backdrop || it.background || ''
          });
        }
        var row = buildRow(groups[g].title, items, false, true);
        row.el.className = 'row in';
        board.rows.push(row);
      }
      if (!board.rows.length) {
        var e = document.createElement('div');
        e.className = 'row in';
        e.innerHTML = emptyState((j && j.empty) || '', '');
        board.rows.push({ el: e, items: [], cardEls: [], cardsEl: document.createElement('div'), col: 0 });
      }
      board.rowIdx = 0;
      if (curBoard() === board) {
        board.mount();
        board.paint(true);
      }
    },
    60000
  );
}
/* rebuild boards that surface library/CW state after a change */
function invalidateBoards() {
  home.built = false;
  disc.built = false;
  lib.built = false;
}
function refreshCurBoard() {
  var b = curBoard();
  if (b) {
    b.built = false;
    b.enter();
  }
}
/* back-compat shim (addon sync + boot) */
function buildHomeRows(keep) {
  home.built = false;
  if (SCR === 'home') home.enter();
}

function openItem(it) {
  /* a channel of an addon's row plays live (its sources), with no title page */
  if (isLiveType(it.type)) return playChannel(it, 'beta#home');
  /* a folder opens as Nuvio's apps open it: tabs over a grid, or rows when it asks for them */
  if (it.folder) return goScr(folderView(it.folder).rows ? 'fold' : 'folder', { folder: it.folder });
  if (it.more) {
    disc.openCatalog(it.catalog);
    return;
  }
  if (it.cw) {
    var q = resumeSearch(it.id, it.videoId);
    var backHash =
      'beta#detail/' + it.type + '/' + it.id + (it.videoId && it.videoId !== it.id ? '/' + it.videoId : '');
    if (q) {
      /* a source the server no longer has: that episode's sources */
      playStored(q, backHash, function () {
        streamsUI.show(it.type, it.id, it.videoId || it.id, it.name || '', '', '', backHash);
      });
      return;
    }
  }
  goScr('detail', { type: it.type, id: it.id, vid: it.videoId || null, preview: it });
}
// Trailer resolution (via /yt) and the trailer player.
/* ================= trailers (server /yt resolves a direct mp4) ================= */
function ytPlay(t, backHash) {
  toast(tx('loadingTrailer'));
  xhrJson(
    '/yt?v=' + encodeURIComponent(t),
    function (j) {
      if (j && j.url) playUrl(j.url, 'other', '', '', backHash);
      else toast(tx(openYoutubeApp(t) ? 'trailerInYoutube' : 'trailerUnavailable'));
    },
    14000
  );
}
function trailerIdOf(m) {
  var t = null;
  if (m) {
    if (m.trailers && m.trailers.length) t = m.trailers[0].source;
    if (!t && m.trailerStreams && m.trailerStreams.length) t = m.trailerStreams[0].ytId;
  }
  return t;
}
function trailerFor(type, id, backHash) {
  getMeta(type, id, function (m) {
    var t = trailerIdOf(m);
    if (!t) {
      toast(tx('noTrailer'));
      return;
    }
    ytPlay(t, backHash || 'beta');
  });
}
// Library add/remove and watched state.
/* ================= library helpers (explicit add only — watching never adds) ================= */
function libHas(id) {
  var it = lsJson(PRE + id);
  return !!(it && it.removed === false);
}
/* A film counts as watched when Stremio says so (times watched or the watched flag, also
   set by other devices, which reset the position to 0 once a film ends), when it is in the
   local watched list, or when it stopped in the credits (past 90 %). */
function itemWatched(it) {
  if (!it || !it.id) return false;
  if (it.type === 'series') return seriesHasWatched(it);
  var lib = lsJson(PRE + it.id);
  if (!lib || !lib.state) return false;
  var s = lib.state;
  var vid = it.videoId || it.id;
  if (s.timesWatched > 0 || s.flaggedWatched > 0) return true;
  if (s.watchedEpisodes)
    for (var i = 0; i < s.watchedEpisodes.length; i++) if (s.watchedEpisodes[i] === vid) return true;
  return watchFinished(s.timeOffset, s.duration);
}
/* A series counts as watched (for "Mark series unwatched") once anything of it is: an episode's bit
   in state.watched, one in the local list, or one played to its end. Its flaggedWatched only speaks
   of the episode in state.video_id, so it cannot say this. */
function seriesHasWatched(it) {
  var lib = lsJson(PRE + it.id),
    s = lib && lib.state;
  return !!(s && (s.watched || (s.watchedEpisodes && s.watchedEpisodes.length) || s.timesWatched > 0));
}
/* A library entry as Stremio stores one, for a title the library has not seen yet */
function newLibItem(item, now) {
  return {
    state: {
      lastWatched: now,
      timeOffset: 0,
      timeWatched: 0,
      overallTimeWatched: 0,
      timesWatched: 0,
      flaggedWatched: 0,
      duration: 0,
      video_id: item.id,
      watched: '',
      noNotif: false,
      season: 0,
      episode: 0,
      watchedEpisodes: []
    },
    _id: item.id,
    _ctime: now
  };
}
/* Channels that 4.3.0 and earlier kept after playing them live: out of the library and Continue
   Watching, on this TV and on the account, once */
function dropLiveFromLibrary() {
  if (lsRaw('liveDropped', '')) return;
  lsRawSet('liveDropped', '1');
  var gone = [],
    now = new Date().toISOString(),
    lib = allLib();
  for (var i = 0; i < lib.length; i++) {
    var it = lib[i];
    if (!isLiveType(it.type) || (it.removed && !it.temp)) continue;
    it.removed = true;
    it.temp = false;
    it._mtime = now;
    lsSet(PRE + it._id, it);
    gone.push(it);
  }
  if (gone.length) pushLibItems(gone);
}
function libToggle(item) {
  var now = new Date().toISOString();
  var it = lsJson(PRE + item.id);
  if (it && it.removed === false) {
    it.removed = true;
    it._mtime = now;
    lsSet(PRE + item.id, it);
    toast(tx('removedLibrary'));
  } else {
    if (!it) it = newLibItem(item, now);
    it.removed = false;
    it.temp = false;
    it._mtime = now;
    it.name = item.name || it.name || '';
    it.type = item.type;
    it.poster = item.poster || it.poster || '';
    it.posterShape = 'poster';
    it.background = item.background || it.background || '';
    lsSet(PRE + item.id, it);
    toast(tx('addedLibrary'));
  }
  pushLib(lsJson(PRE + item.id));
  invalidateBoards();
}
/* Leaves Continue Watching without marking anything watched, as Stremio dismisses an
   item: the saved position returns to the start. Synced like any library change. */
function dismissCw(id) {
  var lib = lsJson(PRE + id);
  if (!lib || !lib.state) return null;
  lib.state.timeOffset = 0;
  lib._mtime = new Date().toISOString();
  lsSet(PRE + id, lib);
  return lib;
}
function removeFromCw(it) {
  var lib = dismissCw(it.id);
  if (lib) pushLib(lib);
  invalidateBoards();
}
function clearContinueWatching() {
  var items = cwItems(1000),
    changed = [];
  for (var i = 0; i < items.length; i++) {
    var lib = dismissCw(items[i]._id);
    if (lib) changed.push(lib);
  }
  pushLibItems(changed);
  invalidateBoards();
  return changed.length;
}
/* The searches Search offers again: typing with the remote is slow, so the last ones stay
   one key away (views/search.js). */
var RECENT_SEARCH_KEY = 'recentSearches',
  RECENT_SEARCH_MAX = 8;
function recentSearches() {
  var list = lsJson(RECENT_SEARCH_KEY);
  return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
}
function rememberSearch(q) {
  q = String(q || '').replace(/^\s+|\s+$/g, '');
  if (!q || lsRaw('noHistory', 'false') === 'true') return;
  var list = recentSearches(),
    out = [q];
  for (var i = 0; i < list.length && out.length < RECENT_SEARCH_MAX; i++)
    if (typeof list[i] === 'string' && list[i].toLowerCase() !== q.toLowerCase()) out.push(list[i]);
  lsSet(RECENT_SEARCH_KEY, out);
}
function clearRecentSearches() {
  lsSet(RECENT_SEARCH_KEY, []);
  search.recentSig = null;
}
/* Marked watched as the official apps do: the watched flag, one more time watched and,
   for an episode, its bit in state.watched (written by the local server, which has the
   episode list), so other devices show it too. */
function markCwWatched(it) {
  var lib2 = lsJson(PRE + it.id);
  if (!lib2) return;
  var s2 = lib2.state || {};
  var vid = s2.video_id || it.videoId || it.id;
  if (!s2.watchedEpisodes) s2.watchedEpisodes = [];
  if (s2.watchedEpisodes.indexOf(vid) < 0) s2.watchedEpisodes.push(vid);
  if (!s2.flaggedWatched) s2.timesWatched = (s2.timesWatched || 0) + 1;
  s2.flaggedWatched = 1;
  s2.timeOffset = 0;
  lib2.state = s2;
  lib2._mtime = new Date().toISOString();
  lsSet(PRE + it.id, lib2);
  pushLib(lib2);
  invalidateBoards();
  if (lib2.type !== 'series' || vid === it.id) return;
  pushEpisodeField(it.id, vid, true, s2.watched);
}
/* Episodes' bits in state.watched, written by the local server (it has the episode list), so other
   devices show the change too: EPISODE_FIELD_BATCH episodes a request, each on the field the one
   before left, and the account told once at the end; cb runs once it is saved. */
var EPISODE_FIELD_BATCH = 80;
function pushEpisodeField(id, vids, watched, field, cb) {
  var left = [].concat(vids),
    changed = false;
  (function next(f) {
    var part = left.splice(0, EPISODE_FIELD_BATCH);
    if (!part.length) {
      var cur = lsJson(PRE + id);
      if (changed && cur && cur.state) {
        cur.state.watched = f;
        cur._mtime = new Date().toISOString();
        lsSet(PRE + id, cur);
        pushLib(cur);
      }
      if (cb) cb();
      return;
    }
    var q =
      '/watchedset?id=' +
      encodeURIComponent(id) +
      '&w=' +
      (watched ? '1' : '0') +
      '&f=' +
      encodeURIComponent(f || '');
    for (var i = 0; i < part.length; i++) q += '&vid=' + encodeURIComponent(part[i]);
    xhrJson(q, function (j) {
      if (j && j.watched) {
        changed = true;
        f = j.watched;
      }
      next(f);
    });
  })(field);
}
/* Mark as watched / unwatched from the title menu: a film (it.videoId empty or its own id)
   or one episode of a series (it.videoId). A title not in the library gets an entry that
   stays out of it (removed), as Stremio keeps watched state for titles never added. */
function watchedEntry(it, now) {
  var lib = lsJson(PRE + it.id);
  if (!lib) {
    lib = newLibItem(it, now);
    lib.removed = true;
    lib.temp = true;
    lib.name = it.name || '';
    lib.type = it.type;
    lib.poster = it.poster || '';
    lib.posterShape = 'poster';
    lib.background = it.background || '';
  }
  if (!lib.state) lib.state = {};
  if (!lib.state.watchedEpisodes) lib.state.watchedEpisodes = [];
  return lib;
}
function setItemWatched(it, watched, cb) {
  var now = new Date().toISOString(),
    lib = watchedEntry(it, now);
  var s = lib.state,
    vid = it.videoId || it.id,
    episode = it.type === 'series' && vid !== it.id;
  var at = s.watchedEpisodes.indexOf(vid);
  if (watched && at < 0) s.watchedEpisodes.push(vid);
  if (!watched && at >= 0) s.watchedEpisodes.splice(at, 1);
  if (!episode) {
    if (watched && !s.flaggedWatched) s.timesWatched = (s.timesWatched || 0) + 1;
    s.flaggedWatched = watched ? 1 : 0;
    if (!watched) s.timesWatched = 0;
  }
  if (s.video_id === vid) s.timeOffset = 0;
  lib._mtime = now;
  lsSet(PRE + it.id, lib);
  pushLib(lib);
  invalidateBoards();
  if (episode) pushEpisodeField(it.id, vid, watched, s.watched, cb);
  else if (cb) cb();
}
/* The regular episodes of a series in order up to vid, vid included (marking one watched marks the
   ones before it too, as the official apps' "watched up to here"); all of them when vid is empty.
   Episodes not out yet are left out: they would never show as new. A special (season 0) is only
   itself. */
function episodesUpTo(meta, vid) {
  var seasons = buildEpisodeModel((meta && meta.videos) || []).seasons,
    now = Date.now(),
    out = [];
  for (var s = 0; s < seasons.length; s++) {
    if (!(seasons[s].n > 0)) continue;
    for (var e = 0; e < seasons[s].eps.length; e++) {
      var ep = seasons[s].eps[e];
      if (episodeReleased(ep, now)) out.push(ep.id);
      if (vid && ep.id === vid) return out;
    }
  }
  return vid ? [vid] : out;
}
/* Several episodes at once (a season, a series, the ones before an episode): one change of the
   library entry and a few requests for their bits, instead of three requests an episode. */
function setEpisodesWatched(it, vids, watched, cb) {
  if (!vids.length) {
    if (cb) cb();
    return;
  }
  var now = new Date().toISOString(),
    lib = watchedEntry(
      { type: 'series', id: it.id, name: it.name, poster: it.poster, background: it.background },
      now
    ),
    s = lib.state;
  for (var i = 0; i < vids.length; i++) {
    var at = s.watchedEpisodes.indexOf(vids[i]);
    if (watched && at < 0) s.watchedEpisodes.push(vids[i]);
    if (!watched && at >= 0) s.watchedEpisodes.splice(at, 1);
    if (s.video_id === vids[i]) s.timeOffset = 0;
  }
  lib._mtime = now;
  lsSet(PRE + it.id, lib);
  pushLib(lib);
  invalidateBoards();
  pushEpisodeField(it.id, vids, watched, s.watched, cb);
}
/* A whole series, from the hold menu of the web interface and of Native (app-api.js): every episode
   out (every one at all when unmarking), then the series' own state */
function setSeriesWatched(it, watched, cb) {
  var started = false;
  /* getMeta answers twice when it has a copy and then a fresher one: the first answer does it */
  getMeta('series', it.id, function (m) {
    if (started) return;
    started = true;
    var all = watched
      ? episodesUpTo(m, '')
      : ((m && m.videos) || []).map(function (v) {
          return v.id;
        });
    setEpisodesWatched(it, all, watched, function () {
      setItemWatched(
        { id: it.id, type: 'series', name: it.name, poster: it.poster, background: it.background },
        watched,
        cb
      );
    });
  });
}
// What the title screen says, apart from how it is drawn: the facts line, the first action and
// the episode to land on, and each episode's line and badge. Shared with the native interface.
/* The title's details on one line: who directed it (when the line above names the cast), the
   country and the release date, as Cinemeta gives them. */
function titleFacts(m, castShown) {
  var parts = [];
  if (castShown && m.director && m.director.length)
    parts.push(tx('directedBy', m.director.slice(0, 2).join(', ')));
  if (m.country) parts.push(String(m.country).split(',')[0]);
  var released = m.released ? new Date(m.released) : null;
  if (released && !isNaN(released.getTime()))
    try {
      parts.push(released.toLocaleDateString(UI_LANG, { day: 'numeric', month: 'short', year: 'numeric' }));
    } catch (e) {
      parts.push(String(released.getFullYear()));
    }
  return parts.join('  ·  ');
}
/* saved progress worth offering, in the Continue Watching card shape (account.js) */
function resumeInfoFor(id) {
  var lib = lsJson(PRE + id),
    s = lib && lib.state;
  if (!s) return null;
  var c = cwCard(lib);
  if (c.upNext) return c;
  if (!(s.timeOffset > 60000) || watchFinished(s.timeOffset, s.duration)) return null;
  return c;
}
function resumeLabel(c) {
  var ep = episodeOfId(c.videoId);
  if (c.upNext) return ep ? tx('playEpisode', ep.season, ep.episode) : tx('watch');
  var left = c.minutesLeft ? '  ·  ' + tx('cwLeft', c.minutesLeft) : '';
  return (ep ? tx('continueEpisode', ep.season, ep.episode) : tx('continueLabel')) + left;
}
/* the first released episode not watched yet; once everything released was watched,
   the latest released one (not S1E1, and never an episode that has not aired) */
function firstUnwatched(seasons, watchedMap) {
  var now = Date.now(),
    latest = null;
  for (var s = 0; s < seasons.length; s++) {
    if (seasons[s].n === 0) continue;
    var eps = seasons[s].eps;
    for (var e = 0; e < eps.length; e++) {
      if (!episodeReleased(eps[e], now)) continue;
      if (!watchedMap[eps[e].id]) return eps[e].id;
      latest = eps[e].id;
    }
  }
  if (latest) return latest;
  return seasons[0] && seasons[0].eps[0] ? seasons[0].eps[0].id : null;
}
/* Settings > Spoilers: what of an episode not watched yet stays hidden: nothing ('off'), its
   picture ('pictures'), or its picture and synopsis ('all') */
function spoilerMode() {
  return lsRaw('spoilers', 'off');
}
/* an air date in the viewer's language, "10 Mar 2008" */
function episodeDay(at) {
  try {
    return new Date(at).toLocaleDateString(UI_LANG, { day: 'numeric', month: 'short', year: 'numeric' });
  } catch (e) {
    return new Date(at).toISOString().slice(0, 10);
  }
}
/* the focused episode: numbering, air date, length and whether it has aired yet */
function episodeMetaLine(cv) {
  var bits = [
      cv._stremAbsolute
        ? tx('seasonAbsoluteEpisode', cv._stremSeason, cv._stremSeasonEpisode, cv._stremAbsolute)
        : tx('seasonEpisode', cv._stremSeason, cv._stremSeasonEpisode)
    ],
    at = releasedTime(cv);
  if (at) bits.push(episodeDay(at));
  if (cv.runtime) bits.push(cv.runtime);
  if (at > Date.now()) bits.push(tx('badgeSoon'));
  return bits.join('  ·  ');
}
/* Coming soon before release, New during the first week */
function episodeBadge(v, now) {
  var at = releasedTime(v);
  if (!at) return '';
  if (at > now) return tx('badgeSoon');
  return now - at < 7 * 86400000 ? tx('badgeNew') : '';
}
// What Settings offers, in groups, and how a value is read and kept; shared by the web
// Settings screen and the native interface.
function mediaLanguageOptions() {
  return [
    ['', tx('disabled')],
    ['por', tx('portugueseBrazil')],
    ['eng', tx('english')],
    ['spa', tx('spanish')],
    ['fre', tx('french')],
    ['ita', tx('italian')],
    ['ger', tx('german')],
    ['ara', tx('arabic')],
    ['rus', tx('russian')],
    ['tur', tx('turkish')],
    ['pol', tx('polish')],
    ['dut', tx('dutch')],
    ['swe', tx('swedish')],
    ['gre', tx('greek')],
    ['rum', tx('romanian')],
    ['cze', tx('czech')],
    ['dan', tx('danish')],
    ['fin', tx('finnish')],
    ['nor', tx('norwegian')],
    ['hun', tx('hungarian')],
    ['bul', tx('bulgarian')],
    ['ukr', tx('ukrainian')],
    ['srp', tx('serbian')],
    ['hrv', tx('croatian')],
    ['slo', tx('slovak')],
    ['slv', tx('slovenian')],
    ['heb', tx('hebrew')],
    ['hin', tx('hindi')],
    ['jpn', tx('japanese')],
    ['kor', tx('korean')],
    ['chi', tx('chinese')]
  ];
}
/* an option that is only on or off is drawn as a switch, and OK flips it */
function isSwitch(def) {
  return (
    !!def.opts &&
    def.opts.length === 2 &&
    /^(true|false)$/.test(def.opts[0][0]) &&
    /^(true|false)$/.test(def.opts[1][0])
  );
}
/* one recorded problem as '14:32 · Source would not play (Torrentio 1080p)' */
function diagEventLine(e) {
  var d = new Date(e.at),
    hh = (d.getHours() < 10 ? '0' : '') + d.getHours(),
    mm = (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(),
    key = {
      media_error: 'evMediaError',
      media_start_retry: 'evSlowStart',
      streamref_failed: 'evPrepareFailed',
      play_rejected: 'evPlayRejected',
      addon_unavailable: 'evAddonDown',
      network_unreachable: 'evNoNetwork',
      app_ended: 'evAppEnded'
    }[e.kind];
  return hh + ':' + mm + '  ·  ' + tx(key || e.kind) + (e.detail ? ' (' + e.detail + ')' : '');
}
/* running or stopped; the engine itself only runs while a torrent plays */
function diagStreamingState(j) {
  var f = j.torrentEngine || {};
  if (j.serverAddress)
    return j.serverAddress + '  ·  ' + tx(j.streamingServer ? 'diagRunning' : 'diagStopped');
  if (f.state === 'failed') return tx('diagStreamFailed', 'sc-engine');
  if (f.state === 'no-room') return tx('torrentsNoRoom');
  var where = f.usb ? '  ·  ' + tx('diagOnUsb') : '',
    cache = f.cacheMb != null && f.cacheCapMb ? '  ·  ' + tx('diagCache', f.cacheMb, f.cacheCapMb) : '';
  return tx(f.running ? 'diagRunning' : 'diagEngineReady') + where + cache;
}
/* the groups of Settings, each with its options: what this TV and this account can use */
function settingsCategories() {
  var defs,
    langOpts = mediaLanguageOptions(),
    audioOpts = langOpts.slice(1),
    backupOpts = [['', tx('none')]].concat(audioOpts);
  defs = [
    { head: tx('playbackGroup'), id: 'playback' },
    {
      k: 'preferredSourceQuality',
      lb: tx('preferredQuality'),
      opts: [
        ['Ask', tx('qualityAsk')],
        ['Auto', tx('automatic')],
        ['4K', '4K'],
        ['1080p', '1080p'],
        ['720p', '720p'],
        ['SD', 'SD']
      ],
      d: 'Ask'
    },
    {
      k: 'preferredSourceLanguage',
      lb: tx('preferredLanguage'),
      opts: [
        ['Ask', tx('qualityAsk')],
        ['Auto', tx('anyLanguage')]
      ].concat(SOURCE_LANGUAGES),
      d: 'Ask'
    },
    {
      k: 'bingeWatch',
      lb: tx('nextEpisode'),
      opts: [
        ['true', tx('enabled')],
        ['false', tx('disabled')]
      ],
      d: 'true'
    },
    {
      k: 'seekStep',
      lb: tx('seekInterval'),
      opts: [
        ['5', '5s'],
        ['10', '10s'],
        ['15', '15s'],
        ['20', '20s'],
        ['30', '30s']
      ],
      d: '10'
    },
    {
      k: 'skipIntro',
      lb: tx('skipIntroSetting'),
      opts: [
        ['button', tx('skipOnOk')],
        ['auto', tx('skipByItself')],
        ['off', tx('disabled')]
      ],
      d: 'button'
    },
    {
      k: 'scrubPreview',
      lb: tx('scrubPreview'),
      opts: [
        ['true', tx('enabled')],
        ['false', tx('disabled')]
      ],
      d: 'false'
    },
    { head: tx('subtitlesGroup'), id: 'subtitles' },
    { k: 'subsLang', lb: tx('defaultLanguage'), opts: langOpts, d: defaultMediaLanguage() },
    { k: 'subsLang2', lb: tx('backupLanguage'), opts: backupOpts, d: '' },
    {
      k: 'forcedSubs',
      lb: tx('forcedSubsSetting'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'false'
    },
    {
      k: 'subsNoSdh',
      lb: tx('subtitleNoSdh'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'false'
    },
    {
      k: 'embSubsMode',
      lb: tx('embeddedSubtitles'),
      opts: [
        ['server', tx('extractRecommended')],
        ['native', tx('tvNative')]
      ],
      d: 'server'
    },
    { head: tx('subtitleLookGroup'), id: 'subtitleLook' },
    {
      k: 'subtitleSize',
      lb: tx('subtitleSize'),
      opts: [
        ['0', '72%'],
        ['1', '80%'],
        ['2', '100%'],
        ['3', '120%'],
        ['4', '140%'],
        ['5', '160%'],
        ['6', '180%']
      ],
      d: '2'
    },
    {
      k: 'subsColor',
      lb: tx('subtitleColor'),
      opts: [
        ['#ffffff', tx('white')],
        ['#ffe600', tx('yellow')],
        ['#00e5ff', tx('cyan')],
        ['#7cf29c', tx('green')],
        ['#d9d9d9', tx('lightGray')]
      ],
      d: '#ffffff'
    },
    {
      k: 'subsOutlineColor',
      lb: tx('subtitleOutline'),
      opts: [
        ['#000000', tx('black')],
        ['#ffffff', tx('white')]
      ],
      d: '#000000'
    },
    {
      k: 'subsOutlineWidth',
      lb: tx('subtitleOutlineWidth'),
      opts: [
        ['thin', tx('thin')],
        ['normal', tx('normal')],
        ['thick', tx('thick')]
      ],
      d: 'normal'
    },
    {
      k: 'subsShadow',
      lb: tx('subtitleShadow'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'false'
    },
    {
      k: 'subsBgStyle',
      lb: tx('subtitleBackground'),
      opts: [
        ['0', tx('none')],
        ['.3', tx('light')],
        ['.6', tx('transparent')],
        ['1', tx('solid')]
      ],
      d: '0'
    },
    {
      k: 'subsBottom',
      lb: tx('subtitlePosition'),
      opts: [
        ['4', tx('low')],
        ['8', tx('normal')],
        ['16', tx('middle')],
        ['24', tx('high')]
      ],
      d: '8'
    },
    {
      k: 'subsOpacity',
      lb: tx('subtitleOpacity'),
      opts: [
        ['1', '100%'],
        ['0.8', '80%'],
        ['0.6', '60%']
      ],
      d: '1'
    },
    {
      k: 'assStyle',
      lb: tx('assStyle'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'true'
    },
    { head: tx('audioGroup'), id: 'audio' },
    {
      k: 'enableDefaultAudioTrack',
      lb: tx('autoAudio'),
      opts: [
        ['true', tx('enabled')],
        ['false', tx('disabled')]
      ],
      d: 'false'
    },
    { k: 'defaultAudioTrack', lb: tx('defaultAudio'), opts: audioOpts, d: defaultMediaLanguage() },
    { k: 'defaultAudioTrack2', lb: tx('backupLanguage'), opts: backupOpts, d: '' },
    { head: tx('interfaceGroup'), id: 'interface' },
    {
      k: UI_LANG_KEY,
      lb: tx('interfaceLanguage'),
      opts: Object.keys(UI_LANGUAGES).map(function (code) {
        return [code, UI_LANGUAGES[code]];
      }),
      d: UI_LANG
    },
    {
      k: 'uiMode',
      lb: tx('uiModeLabel'),
      opts: [
        ['full', tx('optionsAll')],
        ['simple', tx('optionsEssential')]
      ],
      d: 'full'
    },
    {
      k: 'uiLook',
      lb: tx('uiLookLabel'),
      opts: [
        ['standard', tx('lookStandard')],
        ['light', tx('lookLight')]
      ],
      d: uiLook()
    },
    {
      k: 'uiTextSize',
      lb: tx('interfaceTextSize'),
      opts: [
        ['normal', tx('textNormal')],
        ['large', tx('textLarge')]
      ],
      d: 'normal'
    },
    {
      k: 'screensaver',
      lb: tx('screensaverSetting'),
      opts: [
        ['0', tx('disabled')],
        ['5', tx('minutesN', 5)],
        ['10', tx('minutesN', 10)],
        ['20', tx('minutesN', 20)]
      ],
      d: '5'
    },
    {
      k: 'spoilers',
      lb: tx('spoilersSetting'),
      opts: [
        ['off', tx('spoilersShow')],
        ['pictures', tx('spoilersPictures')],
        ['all', tx('spoilersAll')]
      ],
      d: 'off'
    },
    {
      k: 'episodeDates',
      lb: tx('episodeAirDates'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'true'
    },
    {
      k: 'bgTrailer',
      lb: tx('backgroundTrailers'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'false'
    },
    {
      k: 'discoverMax',
      lb: tx('discoverMaxLabel'),
      opts: [
        ['80', tx('discoverMax80')],
        ['200', tx('discoverMax200')],
        ['500', tx('discoverMax500')]
      ],
      d: String(discoverMax())
    },
    {
      k: 'pointer',
      lb: tx('pointerLabel'),
      opts: [
        ['on', tx('enabled')],
        ['off', tx('disabled')]
      ],
      d: 'on'
    },
    { k: '__rows', lb: tx('organizeCatalogs'), action: true },
    { head: tx('navChannels'), id: 'channels' },
    { k: '__m3u', lb: tx('m3uAdd'), action: true },
    { k: '__m3uLists', lb: tx('m3uManage'), action: true },
    { head: tx('accountGroup'), id: 'account' },
    { k: '__profile', lb: tx('nuvioProfile'), action: true },
    { k: '__sync', lb: tx('syncAddons'), action: true },
    { head: tx('historyGroup'), id: 'history' },
    {
      k: 'noHistory',
      lb: tx('noHistory'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'false'
    },
    { k: '__clearSearches', lb: tx('clearSearches'), action: true },
    { k: '__clearCw', lb: tx('clearCw'), action: true },
    { k: '__showNew', lb: tx('showHiddenNewEpisodes'), action: true },
    { head: tx('torrentsGroup'), id: 'torrents' },
    {
      k: 'torrentsOnUsb',
      lb: tx('torrentsOnUsb'),
      opts: [
        ['false', tx('disabled')],
        ['true', tx('enabled')]
      ],
      d: 'false'
    },
    { k: '__clearCache', lb: tx('clearTorrentCache'), action: true },
    { head: tx('maintenanceGroup'), id: 'maintenance' },
    { k: '__server', lb: tx('serverAddress'), action: true, info: true },
    { k: '__diag', lb: tx('diagnostics'), action: true },
    { k: '__speed', lb: tx('testConnection'), action: true },
    { k: '__reload', lb: tx('reloadApp'), action: true },
    { head: tx('supportGroup'), id: 'support' },
    { k: '__support', lb: tx('supportCoffee'), action: true },
    /* titles' and episodes' texts in the interface's language come from TMDB (server/tmdb.js) */
    { k: '__tmdb', lb: tx('tmdbNotice'), action: true, info: true },
    { head: tx('signOut'), id: 'logout' },
    { k: '__logout', lb: tx('signOut'), action: true }
  ];
  /* profiles exist only on Nuvio accounts */
  if (!isNuvioAccount())
    defs = defs.filter(function (d) {
      return d.k !== '__profile';
    });
  /* the languages are for the automatic choice only */
  if (lsRaw('enableDefaultAudioTrack', 'false') !== 'true')
    defs = defs.filter(function (d) {
      return !/^defaultAudioTrack2?$/.test(d.k || '');
    });
  if (!TV_DRAWS_SUBTITLES)
    defs = defs.filter(function (d) {
      return d.k !== 'embSubsMode';
    });
  /* Simple keeps what most people change: languages, subtitle size, the look and the account */
  if (simpleMode()) {
    var essential =
      /^(subsLang|subsLang2|subtitleSize|enableDefaultAudioTrack|defaultAudioTrack|bingeWatch|preferredSourceQuality|uiLanguage|uiMode|uiLook|uiTextSize|__profile|__logout|__diag|__reload|__support)$/;
    defs = defs.filter(function (d) {
      return d.head || essential.test(d.k || '');
    });
    /* a heading with nothing under it goes too */
    defs = defs.filter(function (d, i, all) {
      return !d.head || (all[i + 1] && !all[i + 1].head);
    });
  }
  /* these depend on FFmpeg or on memory only the LG packages can spare */
  if (!HAS_MEDIA_TOOLS)
    for (var nf = defs.length - 1; nf >= 0; nf--)
      if (/^(scrubPreview|bgTrailer|torrentsOnUsb|__clearCache)$/.test(defs[nf].k || '')) defs.splice(nf, 1);
  var cats = [];
  for (var i = 0; i < defs.length; i++) {
    var def = defs[i];
    if (def.head) cats.push({ name: def.head, id: def.id || '', items: [] });
    else if (cats.length) cats[cats.length - 1].items.push(def);
  }
  cats = cats.filter(function (c) {
    return c.items.length;
  });
  return cats;
}
/* the name of the value in use */
function settingValueLabel(def) {
  var cur = lsRaw(def.k, def.d);
  for (var i = 0; i < def.opts.length; i++) if (def.opts[i][0] === cur) return def.opts[i][1];
  return def.opts[0][1];
}
/* keeps a value; Next episode also sets what the player reads for it */
function storeSetting(def, value) {
  lsRawSet(def.k, value);
  if (def.k === 'bingeWatch') lsRawSet('enableNextVideo', value);
}
// Long-press OK side menu available on every card.
/* ================= unified long-press side menu (any card) ================= */
var cwMenu = {
  open: false,
  idx: 0,
  els: [],
  acts: [],
  it: null,
  /* the panel with a title, a subtitle and no entries yet (show, confirmExit) */
  begin: function (title, sub) {
    this.open = true;
    this.idx = 0;
    this.onBack = null;
    $('cwmItems').innerHTML = '';
    $('cwmItems').style.maxHeight = '';
    this.els = [];
    this.acts = [];
    $('cwmTitle').textContent = title || '';
    $('cwmSub').textContent = sub;
  },
  add: function (ic, lb, fn) {
    var d = document.createElement('div');
    d.className = 'cwmi';
    d.innerHTML = ic + '<span>' + esc(lb) + '</span>';
    $('cwmItems').appendChild(d);
    this.els.push(d);
    this.acts.push(fn);
  },
  /* Back on the last screen asks before leaving the app, so a few presses too many
     do not close Stremio by accident */
  confirmExit: function () {
    var self = this;
    this.it = null;
    this.begin(tx('exitTitle'), tx('exitSub'));
    this.add(ICON.check, tx('exitStay'), function () {
      self.close();
    });
    this.add(ICON.exit, tx('exitLeave'), function () {
      self.close();
      exitApp();
    });
    $('cwm').style.display = 'block';
    this.paint();
  },
  /* Left or Back: a list opened from another one goes back to it, anything else closes */
  back: function () {
    if (this.onBack) this.onBack();
    else this.close();
  },
  /* Best source asks the quality and the audio language, unless Settings names them. The first
     row, "Audio: Português ›", opens the list of languages (the choice is kept for the next
     time); the other rows start the film. then(quality, language) */
  withBestChoice: function (then) {
    var quality = lsRaw('preferredSourceQuality', 'Ask'),
      askLanguage = lsRaw('preferredSourceLanguage', 'Ask') === 'Ask',
      language = preferredSourceLanguage(),
      self = this;
    if (quality !== 'Ask' && !askLanguage) return then(quality, language);
    function languageName(code) {
      return code === 'Auto' ? tx('anyAudioLanguage') : sourceLanguageName(code);
    }
    function qualities() {
      self.begin(
        tx(quality === 'Ask' ? 'whichQuality' : 'playBest'),
        language === 'Auto' ? tx('bestAudioAny') : tx('bestAudioHint', sourceLanguageName(language))
      );
      if (askLanguage)
        self.add(GLOBE_ICON, tx('sourceLanguageRow', languageName(language)) + '  \u203a', languages);
      var options =
        quality === 'Ask'
          ? [
              ['1080p', '1080p'],
              ['720p', '720p'],
              ['4K', '4K'],
              ['Auto', tx('automatic')]
            ]
          : [[quality, tx('playBest')]];
      options.forEach(function (option) {
        self.add(ICON.bolt, option[1], function () {
          self.close();
          then(option[0], language);
        });
      });
      /* the focus starts on the first quality, the language row stays one step up */
      self.idx = askLanguage ? 1 : 0;
      self.paint();
    }
    function languages() {
      self.begin(tx('audioLanguageTitle'), tx('audioLanguageSub'));
      self.onBack = qualities;
      ['Auto']
        .concat(
          SOURCE_LANGUAGES.map(function (l) {
            return l[0];
          })
        )
        .forEach(function (code, i) {
          if (code === language) self.idx = i;
          self.add(
            code === language ? ICON.check : '<svg viewBox="0 0 24 24"></svg>',
            languageName(code),
            function () {
              language = code;
              lsRawSet('bestLanguage', code);
              qualities();
            }
          );
        });
      self.paint();
    }
    this.it = null;
    $('cwm').style.display = 'block';
    qualities();
  },
  show: function (it) {
    this.it = it;
    var self = this;
    var sub = it.type === 'series' ? tx('seriesOne') : tx('movie');
    var at = it.cw || it.episode ? episodeOfId(it.videoId) : null;
    if (at) sub = tx('seasonEpisode', at.season, at.episode);
    this.begin(it.name, sub);
    function add(ic, lb, fn) {
      self.add(ic, lb, fn);
    }
    /* a season of a series page: all its episodes at once */
    if (it.season) {
      var seDone = !!it.watched;
      this.begin(it.name, tx('season', it.seasonN));
      add(
        seDone ? ICON.close : ICON.check,
        tx(seDone ? 'markSeasonUnwatched' : 'markSeasonWatched'),
        function () {
          self.close();
          for (var vi = 0; vi < it.vids.length; vi++) detail.watchedMap[it.vids[vi]] = seDone ? 0 : 1;
          detail.markWatched();
          setEpisodesWatched(it, it.vids, !seDone);
          toast(tx(seDone ? 'markedUnwatched' : 'markedWatched'));
        }
      );
      $('cwm').style.display = 'block';
      this.paint();
      return;
    }
    /* one episode of a series page: only its watched state; watched takes the earlier ones along */
    if (it.episode) {
      var epDone = !!it.watched;
      add(epDone ? ICON.close : ICON.check, tx(epDone ? 'markUnwatched' : 'markWatched'), function () {
        self.close();
        var vids = epDone ? [it.videoId] : episodesUpTo(detail.meta, it.videoId);
        for (var vi = 0; vi < vids.length; vi++) detail.watchedMap[vids[vi]] = epDone ? 0 : 1;
        detail.markWatched();
        if (epDone) setItemWatched(it, false);
        else setEpisodesWatched(it, vids, true);
        toast(tx(epDone ? 'markedUnwatched' : 'markedWatched'));
      });
      $('cwm').style.display = 'block';
      this.paint();
      return;
    }
    /* Play and the library first, what dismisses last */
    add(ICON.play, it.cw ? tx('continueLabel') : tx('watch'), function () {
      self.close();
      openItem(it);
    });
    add(
      libHas(it.id) ? ICON.check : ICON.plus,
      libHas(it.id) ? tx('removeLibrary') : tx('addLibrary'),
      function () {
        libToggle(it);
        self.close();
        refreshCurBoard();
      }
    );
    add(ICON.info, tx('details'), function () {
      self.close();
      goScr('detail', { type: it.type, id: it.id, vid: it.videoId || null, preview: it });
    });
    if (it.cw)
      add(ICON.check, tx('markWatched'), function () {
        markCwWatched(it);
        self.close();
        refreshCurBoard();
        toast(tx('markedWatched'));
      });
    /* a film anywhere else: watched or not, either way */
    if (!it.cw && it.type !== 'series') {
      var done = itemWatched(it);
      add(done ? ICON.close : ICON.check, tx(done ? 'markUnwatched' : 'markWatched'), function () {
        setItemWatched(it, !done);
        self.close();
        refreshCurBoard();
        toast(tx(done ? 'markedUnwatched' : 'markedWatched'));
      });
    }
    /* a whole series at once */
    if (it.type === 'series') {
      var showDone = itemWatched(it);
      add(
        showDone ? ICON.close : ICON.check,
        tx(showDone ? 'markSeriesUnwatched' : 'markSeriesWatched'),
        function () {
          self.close();
          setSeriesWatched(it, !showDone, function () {
            refreshCurBoard();
            toast(tx(showDone ? 'markedUnwatched' : 'markedWatched'));
          });
        }
      );
    }
    add(ICON.similar, tx('similarTitles'), function () {
      self.close();
      goScr('sim', { type: it.type, id: it.id, name: it.name });
    });
    add(ICON.trailer, tx('trailer'), function () {
      self.close();
      trailerFor(it.type, it.id, 'beta');
    });
    if (it.cw)
      add(ICON.close, tx('removeFromCw'), function () {
        removeFromCw(it);
        self.close();
        refreshCurBoard();
        toast(tx('removedFromCw'));
      });
    if (it.fresh || it.airsAt)
      add(ICON.close, tx('hideNewEpisodes'), function () {
        hideNewEpisodes(it.id);
        self.close();
        buildHomeRows(true);
        toast(tx('newEpisodesHidden'));
      });
    $('cwm').style.display = 'block';
    this.paint();
  },
  /* a list longer than the panel (the languages of the sources) scrolls to the focused entry */
  paint: function () {
    setF(this.els, this.idx);
    var host = $('cwmItems'),
      el = this.els[this.idx];
    if (!el) return;
    host.style.maxHeight = $('cwm').clientHeight - host.offsetTop - $('cwmTitle').offsetTop + 'px';
    if (el.offsetTop < host.scrollTop) host.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > host.scrollTop + host.clientHeight)
      host.scrollTop = el.offsetTop + el.offsetHeight - host.clientHeight;
  },
  close: function () {
    this.open = false;
    $('cwm').style.display = 'none';
  },
  key: function (k) {
    if (k === 40) this.idx = Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 38) this.idx = Math.max(0, this.idx - 1);
    else if (k === 13) {
      var a = this.acts[this.idx];
      if (a) a();
      return true;
    } else if (k === 37) {
      this.back();
      return true;
    }
    this.paint();
    return true;
  }
};
/* ---- a newer version, from the side menu's Update item ----
   On LG the Homebrew Channel installs it from here; elsewhere, or when the TV refuses, the
   Homebrew Channel opens (or the viewer is told where to update). */
var pendingUpdate = null;
function offerUpdate() {
  var info = pendingUpdate;
  if (!info) return;
  cwMenu.it = null;
  cwMenu.begin(tx('updateTitle', info.version), tx('updateSub'));
  cwMenu.add(ICON.check, tx('updateNow'), function () {
    cwMenu.close();
    toast(tx('updateStarting'), 60000);
    installUpdate(
      info,
      function (text, percent) {
        toast(percent != null ? tx('updateProgress', percent) : tx('updateInstalling'), 60000);
      },
      function (ok) {
        if (ok) return toast(tx('updateInstalling'), 60000);
        toast(tx('updateElsewhere'), 9000);
        openUpdater();
      }
    );
  });
  cwMenu.add(ICON.close, tx('updateLater'), function () {
    cwMenu.close();
  });
  $('cwm').style.display = 'block';
  cwMenu.paint();
}
// Grid of similar titles.
/* ================= SIMILAR (grid of same-genre titles) ================= */
var similar = {
  items: [],
  els: [],
  idx: 0,
  cols: 6,
  gen: 0,
  enter: function (p) {
    p = p || { type: detail.type, id: detail.id };
    var self = this,
      gen = ++this.gen;
    this.items = [];
    this.els = [];
    this.idx = 0;
    $('simTitle').textContent = tx('similar');
    var host = $('simGrid');
    showSkeleton(host, skeletonGrid());
    getMeta(p.type, p.id, function (m) {
      if (SCR !== 'sim' || self.gen !== gen) return;
      var nm = (m && m.name) || p.name || '';
      if (nm) $('simTitle').textContent = tx('similarTo', nm);
      var g = m && m.genres && m.genres.length ? m.genres[0] : '';
      var u = CIN + '/catalog/' + p.type + '/top' + (g ? '/genre=' + encodeURIComponent(g) : '') + '.json';
      xhrJson(u, function (j) {
        if (SCR !== 'sim' || self.gen !== gen) return;
        var metas = (j && j.metas) || [];
        host.innerHTML = '';
        for (var i = 0; i < metas.length && self.items.length < 30; i++) {
          var mm = metas[i];
          if (mm.id === p.id) continue;
          var it = {
            id: mm.id,
            type: mm.type || p.type,
            name: mm.name,
            poster: mm.poster,
            background: mm.background
          };
          self.items.push(it);
          var cd = makeCard(it, false, true, false);
          host.appendChild(cd);
          self.els.push(cd);
        }
        if (!self.items.length) host.innerHTML = emptyState(tx('nothingFound'), tx('similarEmptyHint'));
        self.idx = Math.max(0, Math.min(p.idx || 0, self.items.length - 1));
        self.paint();
      });
    });
  },
  paint: function () {
    setF(this.els, topNav.active ? -1 : this.idx);
    var rowH = this.els[0] ? this.els[0].offsetHeight + 26 + titleUnderExtra(this.items[0]) : 470;
    var row = Math.floor(this.idx / this.cols);
    for (var i = 0; i < this.els.length; i++) {
      var imgs = this.els[i].getElementsByTagName('img'),
        near = Math.abs(Math.floor(i / this.cols) - row) <= 1;
      for (var z = 0; z < imgs.length; z++) {
        var im = imgs[z];
        if (near && im._full) {
          im.src = im._full;
          im._full = null;
        } else if (!near && im.src && im.src !== BLANK_IMG) {
          im._full = im.src;
          im.src = BLANK_IMG;
        }
      }
    }
    var y = Math.max(0, row - 1) * rowH;
    if (row <= 0) y = 0;
    $('simGrid').style.transform = 'translateY(-' + y + 'px)';
    $('simGrid').style.webkitTransform = 'translateY(-' + y + 'px)';
  },
  key: function (k) {
    if (!this.els.length) return true;
    if (k === 39) this.idx = Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 37) {
      if (this.idx > 0) this.idx--;
    } else if (k === 40) this.idx = Math.min(this.els.length - 1, this.idx + this.cols);
    else if (k === 38) {
      if (this.idx - this.cols >= 0) this.idx -= this.cols;
    } else if (k === 13) {
      var it = this.items[this.idx];
      if (it) goScr('detail', { type: it.type, id: it.id, vid: null, preview: it });
      return true;
    }
    this.paint();
    return true;
  }
};
// Series episode model: season order, continuous numbering and metadata enrichment.
function episodeNumber(v, fallback) {
  var n = parseInt(v && (v.episode != null ? v.episode : v.number), 10);
  return n > 0 ? n : fallback;
}
function explicitAbsoluteEpisode(v) {
  var keys = ['absoluteEpisode', 'absolute_episode', 'absoluteNumber', 'absolute_number', 'episodeAbsolute'];
  for (var i = 0; i < keys.length; i++) {
    var n = parseInt(v && v[keys[i]], 10);
    if (n > 0) return n;
  }
  return 0;
}
function releasedTime(v) {
  var t = Date.parse((v && (v.released || v.firstAired)) || '');
  return isNaN(t) ? 0 : t;
}
/* the episode's rating as the metadata addon gives it (Cinemeta: IMDb's), "" without one */
function episodeRating(v) {
  var r = parseFloat(v && v.rating);
  return r > 0 && r <= 10 ? r.toFixed(1) : '';
}
/* an episode without a date counts as released: addons often omit it */
function episodeReleased(v, now) {
  var t = releasedTime(v);
  return !t || t <= (now || Date.now());
}
/* Episodes sort by number. Chromium 38/53 sort is not stable beyond 10 items, so ties
   (missing or repeated numbers) fall back to the release date and then to the order
   the addon sent, which keeps the list and the overall numbering identical on every
   opening. Unnumbered episodes go after the numbered ones of their season. */
function episodeOrder(a, b) {
  var na = episodeNumber(a, 0),
    nb = episodeNumber(b, 0);
  if (na && nb && na !== nb) return na - nb;
  if (!na !== !nb) return na ? -1 : 1;
  var ra = releasedTime(a),
    rb = releasedTime(b);
  if (ra && rb && ra !== rb) return ra - rb;
  return a._stremOrder - b._stremOrder;
}
function buildEpisodeModel(videos) {
  var bySeason = {},
    order = [],
    seen = {},
    hasSeasons = false,
    i,
    s,
    v,
    eps,
    o,
    sn,
    last,
    cursor = 0,
    seasons = [],
    linear = [];
  videos = videos || [];
  for (i = 0; i < videos.length; i++) if (videos[i] && videos[i].season != null) hasSeasons = true;
  for (i = 0; i < videos.length; i++) {
    v = videos[i];
    if (!v || (v.id && seen[v.id])) continue; /* an addon listing the same video twice */
    if (v.id) seen[v.id] = 1;
    v._stremOrder = i;
    /* without any season field (channel-like series) the videos are one regular
       season, not specials, so they still get an overall numbering */
    s = v.season != null ? parseInt(v.season, 10) : hasSeasons ? 0 : 1;
    if (isNaN(s)) s = 0;
    if (!bySeason[s]) {
      bySeason[s] = [];
      order.push(s);
    }
    bySeason[s].push(v);
  }
  order.sort(function (a, b) {
    if (a === 0) return 1;
    if (b === 0) return -1;
    return a - b;
  });
  for (o = 0; o < order.length; o++) {
    sn = order[o];
    eps = bySeason[sn];
    eps.sort(episodeOrder);
    last = 0;
    for (i = 0; i < eps.length; i++) {
      v = eps[i];
      v._stremSeason = sn;
      /* an unnumbered episode continues after the highest number seen, never reusing one */
      v._stremSeasonEpisode = episodeNumber(v, last + 1);
      last = Math.max(last, v._stremSeasonEpisode);
      if (sn === 0) v._stremAbsolute = 0;
      else {
        var ex = explicitAbsoluteEpisode(v);
        cursor = ex > 0 ? Math.max(cursor + 1, ex) : cursor + 1;
        v._stremAbsolute = cursor;
        linear.push(v);
      }
    }
    seasons.push({ n: sn, eps: eps });
  }
  return { seasons: seasons, linear: linear };
}
/* A season longer than this is walked in parts of PART_EPISODES: Kitsu gives the 1,421 episodes of
   One Piece as one season, and drawing them all at once stopped the TV. */
var LONG_SEASON = 75,
  PART_EPISODES = 50;
/* the seasons as the title page walks them: { n, eps }, with from and to (episode numbers) when it
   is a part of one */
function seasonParts(seasons) {
  var out = [];
  seasons.forEach(function (se) {
    if (se.eps.length <= LONG_SEASON) return out.push(se);
    for (var i = 0; i < se.eps.length; i += PART_EPISODES) {
      var eps = se.eps.slice(i, i + PART_EPISODES);
      out.push({
        n: se.n,
        eps: eps,
        from: eps[0]._stremSeasonEpisode,
        to: eps[eps.length - 1]._stremSeasonEpisode
      });
    }
  });
  return out;
}
/* Episodes watched on any Stremio app, from the library item's `watched` field decoded by
   the local server (/watchedbits). Same rule as stremio-watched-bitfield: video ids ordered
   by season then episode (season 0 first, ties keep the addon order), and the stored bits
   shifted so that the anchor video keeps its position. An unknown anchor means none. */
function watchedFromBits(res, videos) {
  var list = [],
    out = {},
    i;
  for (i = 0; i < (videos || []).length; i++)
    if (videos[i] && videos[i].id) list.push({ v: videos[i], i: i });
  function num(x) {
    var n = parseInt(x, 10);
    return isNaN(n) ? -Infinity : n;
  }
  list.sort(function (a, b) {
    var sa = num(a.v.season),
      sb = num(b.v.season),
      ea = num(a.v.episode != null ? a.v.episode : a.v.number),
      eb = num(b.v.episode != null ? b.v.episode : b.v.number);
    if (sa !== sb) return sa < sb ? -1 : 1;
    if (ea !== eb) return ea < eb ? -1 : 1;
    return a.i - b.i;
  });
  var at = -1;
  for (i = 0; i < list.length; i++) if (list[i].v.id === res.anchor) at = i;
  if (at < 0 || !res.bits) return out;
  var offset = (parseInt(res.alen, 10) || 0) - at - 1;
  for (i = 0; i < list.length; i++) {
    var j = i + offset;
    if (j >= 0 && j < res.bits.length && res.bits[j]) out[list[i].v.id] = 1;
  }
  return out;
}
window.__SC_WATCHED_FROM_BITS__ = watchedFromBits;
function episodeImage(v, meta) {
  var u = (v && (v.thumbnail || v.still || v.stillPath || v.still_path)) || '';
  if (u && String(u).charAt(0) === '/') u = 'https://image.tmdb.org/t/p/w500' + u;
  return u;
}
function episodeIndexByNumber(items, n) {
  for (var i = 0; i < (items || []).length; i++) if (items[i]._stremAbsolute === n) return i;
  return -1;
}
window.__SC_EPISODE_INDEX__ = episodeIndexByNumber;
function episodeFallback(meta, small) {
  if (!meta) return '';
  return small ? bgSmall(meta) || posterOf(meta) : meta.background || bgOf(meta) || meta.poster || '';
}
function mergeEpisodeDetails(base, extra) {
  if (!base || !extra || !base.videos || !extra.videos) return false;
  var byId = {},
    byNum = {},
    i,
    v,
    x,
    k,
    changed = false,
    fields = [
      'thumbnail',
      'still',
      'stillPath',
      'still_path',
      'overview',
      'description',
      'name',
      'title',
      'absoluteEpisode',
      'absolute_episode',
      'absoluteNumber',
      'absolute_number',
      'rating'
    ];
  for (i = 0; i < extra.videos.length; i++) {
    x = extra.videos[i];
    if (x.id) byId[x.id] = x;
    k = String(x.season == null ? 0 : x.season) + ':' + String(episodeNumber(x, i + 1));
    byNum[k] = x;
  }
  for (i = 0; i < base.videos.length; i++) {
    v = base.videos[i];
    x =
      (v.id && byId[v.id]) ||
      byNum[String(v.season == null ? 0 : v.season) + ':' + String(episodeNumber(v, i + 1))];
    if (!x) continue;
    for (var f = 0; f < fields.length; f++) {
      k = fields[f];
      if (!v[k] && x[k]) {
        v[k] = x[k];
        changed = true;
      }
    }
  }
  return changed;
}
function enrichEpisodeMetadata(type, id, meta, cb) {
  if (type !== 'series' || !meta || !meta.videos || !meta.videos.length) {
    cb(false);
    return;
  }
  var bases = metaAddonsFor(type, id),
    seen = {},
    queue = [];
  /* Episodes from another metadata addon (TMDB, AIOMetadata) come without ratings: Cinemeta has
     IMDb's for every episode of an IMDb title, so it is asked for those. */
  var rated = meta.videos.some(function (v) {
    return !!episodeRating(v);
  });
  if (!rated && isImdb(id)) {
    seen[CIN] = 1;
    queue.push(CIN);
  }
  for (var i = 0; i < bases.length; i++) {
    var b = bases[i];
    /* the one the episodes came from has nothing to add */
    if (b && b !== CIN && b !== meta.from && !seen[b]) {
      seen[b] = 1;
      queue.push(b);
    }
  }
  var at = 0,
    changed = false;
  function next() {
    if (at >= queue.length) {
      cb(changed);
      return;
    }
    var b = queue[at++];
    xhrJson(
      b + '/meta/' + type + '/' + encodeURIComponent(id) + '.json' + addonQueryFor(addons(), b),
      function (j) {
        if (j && j.meta) changed = mergeEpisodeDetails(meta, j.meta) || changed;
        next();
      },
      4500
    );
  }
  next();
}
window.__SC_EPISODE_MODEL__ = buildEpisodeModel;
window.__SC_MERGE_EPISODES__ = mergeEpisodeDetails;
// Series that gained episodes since they were last watched, for the Home row.
/* Checked at most once a day, for the few series watched most recently, one metadata
   request at a time in the background after Home is up. The result is stored and shown
   the next time Home is built, so a row never appears under the viewer's focus. */
var NEW_EPISODES_KEY = 'newEpisodes',
  NEW_EPISODES_HIDDEN = 'newEpisodesHidden',
  NEW_EPISODES_EVERY = 24 * 60 * 60 * 1000;
/* the series the viewer took out of the row (card menu) */
function hiddenNewEpisodes() {
  return lsJson(NEW_EPISODES_HIDDEN) || [];
}
/* Settings: the new episodes dismissed from Home come back */
function showHiddenNewEpisodes() {
  lsSet(NEW_EPISODES_HIDDEN, []);
}
/* the row is worked out once a day: an episode watched since then leaves it at once */
function newEpisodeItems() {
  var c = lsJson(NEW_EPISODES_KEY),
    hidden = hiddenNewEpisodes();
  return ((c && c.items) || []).filter(function (it) {
    var lib = lsJson(PRE + it.id),
      watched = (lib && lib.state && lib.state.watchedEpisodes) || [];
    return hidden.indexOf(it.id) < 0 && watched.indexOf(it.videoId) < 0;
  });
}
function hideNewEpisodes(id) {
  var hidden = hiddenNewEpisodes();
  if (hidden.indexOf(id) < 0) hidden.push(id);
  lsSet(NEW_EPISODES_HIDDEN, hidden);
}
/* the first aired, unwatched regular episode released after the series was last watched */
function firstNewEpisode(meta, state) {
  var since = Date.parse(state.lastWatched || '') || 0,
    now = Date.now(),
    seen = {},
    best = null,
    bestAt = 0,
    count = 0,
    we = state.watchedEpisodes || [];
  for (var w = 0; w < we.length; w++) seen[we[w]] = 1;
  var videos = (meta && meta.videos) || [];
  for (var i = 0; i < videos.length; i++) {
    var v = videos[i],
      at = releasedTime(v);
    if (!v || !v.id || !(parseInt(v.season, 10) > 0) || seen[v.id]) continue;
    if (!at || at <= since || at > now) continue;
    count++;
    if (!best || at < bestAt) {
      best = v;
      bestAt = at;
    }
  }
  return best ? { id: best.id, count: count } : null;
}
window.__SC_FIRST_NEW_EPISODE__ = firstNewEpisode;
/* the series this TV follows: in the library, or watched even after leaving it */
function followedSeries() {
  var lib = allLib(),
    out = [];
  for (var i = 0; i < lib.length; i++) {
    var it = lib[i],
      s = it.state || {};
    if (it.type !== 'series' || !it._id) continue;
    if (it.removed && !(s.timeOffset > 0) && !(s.watchedEpisodes && s.watchedEpisodes.length)) continue;
    out.push(it);
  }
  return out.sort(function (a, b) {
    return String(b._mtime || '').localeCompare(String(a._mtime || ''));
  });
}
function checkNewEpisodes(done) {
  var cached = lsJson(NEW_EPISODES_KEY);
  if (cached && cached.at && Date.now() - cached.at < NEW_EPISODES_EVERY) {
    done(false);
    return;
  }
  var series = followedSeries()
    .filter(function (it) {
      return hiddenNewEpisodes().indexOf(it._id) < 0;
    })
    .slice(0, TV_PROFILE.lowMemory ? 3 : 6);
  var found = [],
    at = 0;
  function next() {
    if (at >= series.length) {
      var before = JSON.stringify(newEpisodeItems());
      lsSet(NEW_EPISODES_KEY, { at: Date.now(), items: found });
      done(JSON.stringify(found) !== before);
      return;
    }
    var it = series[at++];
    getMeta('series', it._id, function (m) {
      var ep = m && firstNewEpisode(m, it.state || {});
      if (ep)
        found.push({
          id: it._id,
          type: 'series',
          name: (m && m.name) || it.name || '',
          poster: it.poster || (m && m.poster) || '',
          background: it.background || (m && m.background) || '',
          videoId: ep.id,
          fresh: true
        });
      next();
    });
  }
  next();
}
/* the synopsis of the title or of the focused episode, a page of whole lines at a time (text-pages.js) */
var descPages = new TextPages('dDesc');
// Title detail screen: actions, seasons, episode ranges and episode list.
var detail = {
  meta: null,
  head: null,
  type: '',
  id: '',
  vid: null,
  /* it has episodes to choose from; a title without them plays `film` */
  series: false,
  film: '',
  /* no addon described it: what the card knew stands in for the details */
  failed: false,
  zone: 'btns',
  btnIdx: 0,
  btnEls: [],
  btnActs: [],
  baseMeta: '',
  baseDesc: '',
  baseInfo: '',
  seasons: [],
  linearEps: [],
  seasonIdx: 0,
  rangeIdx: 0,
  episodeMode: 'season',
  eps: [],
  epIdx: 0,
  epEls: [],
  seasonEls: [],
  seasonActs: [],
  seasonControlIdx: 0,
  watchedMap: {},
  enter: function (p) {
    p = p || { type: this.type, id: this.id };
    this.type = p.type;
    this.id = p.id;
    this.vid = p.vid || null;
    /* reached with Back: the viewer already saw (or dismissed) the sources */
    this.restored = !!p.restored;
    this.zone = 'btns';
    this.btnIdx = 0;
    this.meta = null;
    this.series = false;
    this.failed = false;
    this.film = p.id || this.id;
    this.btnEls = [];
    this.btnActs = [];
    this.watchedMap = {};
    this.episodeMode = 'season';
    this.seasonIdx = 0;
    this.rangeIdx = 0;
    this.epIdx = 0;
    this.seasonControlIdx = 0;
    $('dTitle').textContent = '';
    descPages.show('');
    $('dMeta').textContent = '';
    $('dInfo').innerHTML = '';
    /* Reused image nodes must be cleared before the next metadata request. Otherwise
     paint() can reveal the previous title while the replacement is still loading. */
    $('dLogo').style.display = 'none';
    $('dLogo').src = BLANK_IMG;
    bodyRemove('series-episode');
    $('dBtns').style.display = $('dInfo').style.display = 'block';
    /* What the card knew is drawn at once, as Stremio and Nuvio open a title, instead of an empty
       page until the addon answers; the rest fills in when it does. */
    var known = p.preview || lsJson(PRE + this.id);
    if (known) this.paintHead(known);
    skeletonTitle(this.type === 'series', known || {});
    var self = this;
    getMeta(this.type, this.id, function (m) {
      if (SCR !== 'detail' || detail.id !== p.id) return;
      if (!m) return self.notDescribed(p, known || {});
      self.meta = m;
      self.type = titleType(self.type, m);
      self.render();
      self.loadWatched();
      var keepId = self.currentEpisode() && self.currentEpisode().id;
      enrichEpisodeMetadata(self.type, self.id, m, function (changed) {
        if (!changed || SCR !== 'detail' || detail.id !== p.id) return;
        self.buildSeasons();
        if (keepId) self.selectEpisode(keepId, true);
        self.paint();
      });
    });
  },
  /* No addon answered for this title: by its IMDb id when the catalog gave one, else the page of
     what is known, with a way to ask again (it was left empty, with nothing to press) */
  notDescribed: function (p, known) {
    if (!isImdb(this.id) && isImdb(known.imdb_id))
      return this.enter({ type: this.type, id: known.imdb_id, preview: known, restored: p.restored });
    this.failed = true;
    this.meta = {
      name: known.name,
      poster: known.poster,
      background: known.background,
      logo: known.logo,
      imdb_id: known.imdb_id,
      releaseInfo: known.releaseInfo,
      description: known.description || tx('couldNotLoad')
    };
    this.render();
  },
  /* the name or logo, the line of facts, the synopsis and the picture behind */
  paintHead: function (m) {
    /* what is drawn now: the card's preview, then the full metadata */
    this.head = m;
    $('dTitle').textContent = m.name || '';
    var lg = $('dLogo');
    var mediaId = this.id;
    if (m.logo) {
      /* the logo box is reserved at once (fixed size in detail.css), so the meta, buttons
         and episodes do not move when the logo arrives; the text title is the fallback */
      lg.style.display = 'block';
      $('dTitle').style.display = 'none';
      var im = new Image();
      im.onload = function () {
        if (detail.head === m && detail.id === mediaId) lg.src = m.logo;
      };
      im.onerror = function () {
        if (detail.head === m && detail.id === mediaId) {
          lg.style.display = 'none';
          $('dTitle').style.display = 'block';
        }
      };
      im.src = m.logo;
    } else {
      lg.style.display = 'none';
      $('dTitle').style.display = 'block';
    }
    /* the same info line as the Home hero, followed by the genres */
    $('dMeta').innerHTML =
      heroMetaHtml(m) +
      (m.genres && m.genres.length
        ? '<span>' + esc(genreNames(m.genres.slice(0, 3)).join(' · ')) + '</span>'
        : '');
    descPages.show(m.description || '');
    setBg(m.background || bgOf({ id: this.id, poster: m.poster }));
  },
  render: function () {
    var m = this.meta;
    /* the grey lines of a synopsis go also when there is none */
    if (!descPages.text) $('dDesc').innerHTML = '';
    this.paintHead(m);
    var people = m.cast && m.cast.length ? m.cast : m.director || [];
    var info = people.length ? '<div>' + esc(people.slice(0, 4).join(', ')) + '</div>' : '';
    var facts = titleFacts(m, people === m.cast);
    if (facts) info += '<div class="facts">' + esc(facts) + '</div>';
    if (m.awards) info += '<div class="awards">' + esc(m.awards) + '</div>';
    $('dInfo').innerHTML = info;
    this.baseMeta = $('dMeta').innerHTML;
    this.baseInfo = info;
    this.baseDesc = m.description || '';
    var bt = $('dBtns');
    bt.innerHTML = '';
    this.btnEls = [];
    this.btnActs = [];
    var self = this;
    this.loadWatched();
    this.series = this.type === 'series' && !!(m.videos && m.videos.length);
    this.film = filmVideo(this.id, m);
    if (this.series) this.buildSeasons();
    /* Series: the episode to land on is the deep-linked one, then the one in progress,
       then the first released one not watched. */
    var av = null;
    if (this.series) {
      var lib = lsJson(PRE + this.id);
      av =
        this.vid ||
        (lib && lib.state && (upNextPointer(lib) || (lib.state.timeOffset > 60000 && lib.state.video_id))) ||
        firstUnwatched(this.seasons, this.watchedMap);
      this.vid = null;
    }
    /* The first button continues or starts what the viewer most likely wants, in one press:
       "Continue S2 E5 · 12 min left", "Play S1 E9" or, for a film, "Continue · 48 min left". */
    var resume = resumeInfoFor(this.id),
      primary = resume && (!this.series || !av || resume.videoId === av) ? resume : null;
    if (this.failed)
      this.addBtn(tx('retry'), function () {
        self.enter({ type: self.type, id: self.id, vid: self.vid, preview: m.name ? m : null });
      });
    if (primary)
      this.addBtn(resumeLabel(primary), function () {
        self.playFrom(primary);
      });
    else if (this.series && av) {
      var first = { videoId: av, upNext: true };
      this.addBtn(resumeLabel(first), function () {
        self.openStreams(av);
      });
    }
    var bestFirst = simpleMode() && !primary && !this.series;
    if (bestFirst) this.addBestBtn(this.film, m.name);
    /* the whole source list; in Simple it is the one way to it */
    if (!this.series)
      this.addBtn(
        tx(simpleMode() ? 'sourcesButton' : 'watch'),
        function () {
          self.openSourceList(self.film);
        },
        primary || simpleMode() ? ICON.similar : ''
      );
    /* straight to the best source, without the list */
    var bestVid = this.series ? av : this.film;
    if (bestVid && !bestFirst) this.addBestBtn(bestVid, m.name);
    var hasTr = (m.trailers && m.trailers.length) || (m.trailerStreams && m.trailerStreams.length);
    if (hasTr)
      this.addBtn(
        tx('trailer'),
        function () {
          self.playTrailer();
        },
        ICON.trailer
      );
    if (!this.failed)
      this.addBtn(
        tx('similar'),
        function () {
          goScr('sim', { type: self.type, id: self.id, name: m.name });
        },
        ICON.grid
      );
    this.libBtn = this.addBtn(
      this.inLib() ? tx('inLibrary') : tx('libraryButton'),
      function () {
        self.toggleLib();
      },
      this.inLib() ? ICON.check : ICON.plus
    );
    this.paint();
    if (this.series) {
      if (av) {
        /* the list scrolls to that episode while the focus stays on the first button */
        this.selectEpisode(av, true);
        this.zone = 'btns';
        this.btnIdx = 0;
        this.paint();
        if (hasNextSourcePreference(this.id, av)) {
          var nextSelf = this;
          setTimeout(function () {
            if (SCR === 'detail' && !streamsUI.open) nextSelf.openStreams(av);
          }, 250);
        }
      }
    }
    /* the player asked for another source after this one failed */
    var retryVid = this.series ? av : this.film;
    if (retryVid && hasRetryRequest(this.id, retryVid))
      setTimeout(function () {
        if (SCR === 'detail' && !streamsUI.open) self.openStreams(retryVid);
      }, 250);
    else if (this.type !== 'series' && !this.failed && !this.restored && !primary) {
      /* a new film opens its sources; one in progress, or one the viewer just came back
         from, waits on its Continue / Watch buttons instead */
      setTimeout(function () {
        if (SCR === 'detail' && detail.meta === m && !streamsUI.open) self.openStreams(self.film);
      }, 250);
    }
  },
  /* the same source when it was remembered, otherwise the source list for that video */
  playFrom: function (c) {
    var q = resumeSearch(this.id, c.videoId),
      self = this;
    if (q && !c.upNext)
      playStored(
        q,
        'beta#detail/' + this.type + '/' + this.id + (c.videoId !== this.id ? '/' + c.videoId : ''),
        function () {
          self.openStreams(c.videoId);
        }
      );
    else this.openStreams(c.videoId);
  },
  /* With an icon it is a round button that shows its label while it has the focus; without
     one it is the main action, which always shows its label. */
  /* straight to the best source of `vid`, without the list */
  addBestBtn: function (vid, name) {
    var self = this;
    this.addBtn(
      tx('playBest'),
      function () {
        cwMenu.withBestChoice(function (quality, language) {
          streamsUI.show(self.type, self.id, vid, name, quality, language);
        });
      },
      ICON.bolt
    );
  },
  addBtn: function (label, act, icon) {
    var b = document.createElement('div');
    b.className = icon ? 'btn ico' : 'btn main';
    b.innerHTML = (icon || ICON.play) + '<span class="bl">' + esc(label) + '</span>';
    $('dBtns').appendChild(b);
    this.btnEls.push(b);
    this.btnActs.push(act);
    return b;
  },
  inLib: function () {
    var it = lsJson(PRE + this.id);
    return !!(it && it.removed === false);
  },
  toggleLib: function () {
    var m = this.meta || {};
    var now = new Date().toISOString();
    var it = lsJson(PRE + this.id);
    if (it && it.removed === false) {
      it.removed = true;
      it._mtime = now;
      lsSet(PRE + this.id, it);
      toast(tx('removedLibrary'));
    } else {
      if (!it)
        it = {
          state: {
            lastWatched: now,
            timeOffset: 0,
            timeWatched: 0,
            overallTimeWatched: 0,
            timesWatched: 0,
            flaggedWatched: 0,
            duration: 0,
            video_id: this.id,
            watched: '',
            noNotif: false,
            season: 0,
            episode: 0,
            watchedEpisodes: []
          },
          _id: this.id,
          _ctime: now
        };
      it.removed = false;
      it.temp = false;
      it._mtime = now;
      it.name = m.name || it.name || '';
      it.type = this.type;
      it.poster = m.poster || it.poster || '';
      it.posterShape = 'poster';
      it.background = m.background || it.background || '';
      it.logo = m.logo || it.logo || '';
      it.year = m.year || it.year || '';
      lsSet(PRE + this.id, it);
      toast(tx('addedLibrary'));
    }
    pushLib(lsJson(PRE + this.id));
    invalidateBoards();
    var inLib = this.inLib();
    this.libBtn.innerHTML =
      (inLib ? ICON.check : ICON.plus) +
      '<span class="bl">' +
      esc(inLib ? tx('inLibrary') : tx('libraryButton')) +
      '</span>';
  },
  playTrailer: function () {
    var t = trailerIdOf(this.meta);
    if (!t) {
      toast(tx('noTrailer'));
      return;
    }
    ytPlay(t, 'beta#detail/' + this.type + '/' + this.id);
  },
  paint: function () {
    /* still loading: the grey shapes stay */
    if (!this.meta) return;
    setF(this.btnEls, this.zone === 'btns' ? this.btnIdx : -1);
    $('dSeasons').style.display = this.series ? 'block' : 'none';
    $('dEps').style.display = this.series ? 'block' : 'none';
    for (var i = 0; i < this.seasonEls.length; i++) {
      var base = this.seasonEls[i].className.replace(/ ?\bcur\b/g, '').replace(/ ?\bf\b/g, '');
      this.seasonEls[i].className =
        base + (i === 2 ? ' cur' : '') + (this.zone === 'seasons' && i === this.seasonControlIdx ? ' f' : '');
    }
    setF(this.epEls, this.zone === 'eps' ? this.epIdx : -1);
    for (var ii = 0; ii < this.epEls.length; ii++) {
      var ims = this.epEls[ii].getElementsByTagName('img'),
        /* one more ahead: the next card is already partly on screen */
        near = ii - this.epIdx >= -2 && ii - this.epIdx <= 3;
      for (var iz = 0; iz < ims.length; iz++) setImgNear(ims[iz], near);
    }
    var step = this.epEls.length > 1 ? this.epEls[1].offsetLeft - this.epEls[0].offsetLeft : 454;
    if (step <= 0) step = (document.documentElement.clientHeight || 1080) <= 800 ? 303 : 454;
    var vis = Math.max(2, Math.floor(contentWidth() / step)),
      x = Math.max(0, this.epIdx - (vis - 2)) * step;
    $('dEpsInner').style.transform = 'translateX(-' + x + 'px)';
    $('dEpsInner').style.webkitTransform = 'translateX(-' + x + 'px)';
    var episodeMode = this.zone === 'eps',
      cv = episodeMode ? this.eps[this.epIdx] : null;
    if (episodeMode) {
      bodyAdd('series-episode');
      $('dInfo').style.display = 'none';
      $('dBtns').style.display = 'none';
      $('dDesc').style.display = '';
      /* the episode's line, then its own rating with the mark the title's rating has */
      var rating = cv ? episodeRating(cv) : '';
      $('dMeta').innerHTML =
        (cv ? esc(episodeMetaLine(cv)) : '') +
        (rating ? '<span>  ·  ' + rating + '<b class="imdb">IMDb</b></span>' : '');
      var hidden = cv && !this.watchedMap[cv.id] && spoilerMode() !== 'off';
      descPages.show(
        hidden && spoilerMode() === 'all'
          ? tx('spoilerHidden')
          : (cv && (cv.overview || cv.description)) || ''
      );
      if (cv && !hidden) setBg(episodeImage(cv, this.meta) || episodeFallback(this.meta, false));
      else if (cv) setBg(episodeFallback(this.meta, false));
      else if (this.meta) setBg(this.meta.background || '');
    } else {
      bodyRemove('series-episode');
      $('dBtns').style.display = 'block';
      $('dDesc').style.display = '';
      $('dInfo').style.display = 'block';
      $('dMeta').innerHTML = this.baseMeta;
      $('dInfo').innerHTML = this.baseInfo;
      descPages.show(this.baseDesc);
      if (this.meta) setBg(this.meta.background || bgOf({ id: this.id, poster: this.meta.poster }));
    }
  },
  /* Simple (Settings) goes straight to the best source; the list stays one button away */
  openStreams: function (vid) {
    if (!simpleMode()) return this.openSourceList(vid);
    var self = this;
    cwMenu.withBestChoice(function (quality, language) {
      streamsUI.show(self.type, self.id, vid, self.meta && self.meta.name, quality, language);
    });
  },
  openSourceList: function (vid) {
    streamsUI.show(this.type, this.id, vid, this.meta && this.meta.name);
  },
  key: function (k) {
    if (this.zone === 'btns') {
      if (k === 39) this.btnIdx = Math.min(this.btnEls.length - 1, this.btnIdx + 1);
      else if (k === 37) {
        if (this.btnIdx === 0) {
          topNav.focus();
          return true;
        }
        this.btnIdx--;
      } else if (k === 13) {
        var a = this.btnActs[this.btnIdx];
        if (a) a();
      } else if (k === 40) {
        if (this.series) this.zone = 'seasons';
        else if (this.meta && !this.failed) this.openStreams(this.film);
      } /* movie: Down re-opens the streams panel */
      this.paint();
      return true;
    }
    if (this.zone === 'seasons') {
      if (k === 39) this.seasonControlIdx = Math.min(this.seasonEls.length - 1, this.seasonControlIdx + 1);
      else if (k === 37) {
        if (this.seasonControlIdx > 0) this.seasonControlIdx--;
        else {
          topNav.focus();
          return true;
        }
      } else if (k === 38) {
        this.zone = 'btns';
      } else if (k === 40) {
        if (this.eps.length) this.zone = 'eps';
      } else if (k === 13) {
        var act = this.seasonActs[this.seasonControlIdx];
        if (act) act();
      }
      this.paint();
      return true;
    }
    if (this.zone === 'eps') {
      if (k === 39) this.epIdx = Math.min(this.epEls.length - 1, this.epIdx + 1);
      else if (k === 37) {
        if (this.epIdx > 0) this.epIdx--;
        else {
          topNav.focus();
          return true;
        }
      } else if (k === 38) this.zone = 'seasons';
      else if (k === 13) {
        var v = this.eps[this.epIdx];
        if (v) this.openStreams(v.id);
      }
      this.paint();
      return true;
    }
    return true;
  }
};
// Title detail screen: seasons, overall episode ranges, the episode list and watched marks.
detail.currentEpisode = function () {
  return (this.eps && this.eps[this.epIdx]) || null;
};
detail.loadWatched = function () {
  /* episodes watched here (state.watchedEpisodes) and, decoded from state.watched, on
     any other Stremio app */
  this.watchedMap = {};
  if (this.type !== 'series') return;
  var lib = lsJson(PRE + this.id),
    s = (lib && lib.state) || {};
  var we = s.watchedEpisodes || [];
  for (var i = 0; i < we.length; i++) this.watchedMap[we[i]] = 1;
  this.loadWatchedBits(s.watched);
};
var watchedBitsCache = {};
detail.loadWatchedBits = function (field) {
  if (!field || !this.meta || !this.meta.videos) return;
  var self = this,
    id = this.id,
    videos = this.meta.videos;
  function apply(res) {
    if (self.id !== id || !res || !res.bits) return;
    var w = watchedFromBits(res, videos);
    for (var k in w) if (Object.prototype.hasOwnProperty.call(w, k)) self.watchedMap[k] = 1;
    if (self.epEls && self.epEls.length) self.markWatched();
  }
  if (watchedBitsCache[field]) {
    apply(watchedBitsCache[field]);
    return;
  }
  xhrJson('/watchedbits?f=' + encodeURIComponent(field), function (j) {
    if (!j || !j.bits) return;
    if (Object.keys(watchedBitsCache).length > 20) watchedBitsCache = {};
    watchedBitsCache[field] = j;
    apply(j);
  });
};
detail.markWatched = function () {
  for (var i = 0; i < this.eps.length; i++) {
    var v = this.eps[i],
      el = this.epEls[i];
    if (!el) continue;
    var on = !!this.watchedMap[v.id];
    el.className = el.className.replace(/ ?\bw\b/, '') + (on ? ' w' : '');
    var th = el.getElementsByClassName('th')[0];
    if (th) {
      /* an episode not watched yet keeps its picture blurred (Settings > Spoilers) */
      th.className =
        th.className.replace(/ ?\bspoil\b/, '') + (!on && spoilerMode() !== 'off' ? ' spoil' : '');
      var ex = th.getElementsByClassName('wbadge')[0];
      if (on && !ex) {
        var wb = document.createElement('div');
        wb.className = 'wbadge';
        wb.innerHTML = ICON.check;
        th.appendChild(wb);
      } else if (!on && ex) th.removeChild(ex);
    }
  }
};
detail.buildSeasons = function () {
  var model = buildEpisodeModel((this.meta && this.meta.videos) || []);
  this.seasons = seasonParts(model.seasons);
  this.linearEps = model.linear;
  if (this.seasonIdx >= this.seasons.length) this.seasonIdx = Math.max(0, this.seasons.length - 1);
  if (this.rangeIdx * 50 >= this.linearEps.length)
    this.rangeIdx = Math.max(0, Math.ceil(this.linearEps.length / 50) - 1);
  this.epIdx = 0;
  this.buildEps();
};
/* The episode each season (or range) was left on, kept while the app is open, so going back
   to a season returns there instead of to its first episode. */
var episodeSpots = {};
function episodeSpotKey(d) {
  return d.id + ':' + (d.episodeMode === 'season' ? 's' + d.seasonIdx : 'r' + d.rangeIdx);
}
/* moves to another season or range with `change`, keeping the spot of the one left */
detail.switchEpisodeList = function (change) {
  episodeSpots[episodeSpotKey(this)] = this.epIdx;
  change();
  this.buildEps();
  var spot = episodeSpots[episodeSpotKey(this)] || 0;
  this.epIdx = Math.min(spot, Math.max(0, (this.eps || []).length - 1));
};
detail.addSeasonControl = function (label, act, kind) {
  var host = $('dSeasons'),
    ch = document.createElement('div');
  ch.className = 'schip ' + (kind || '');
  ch.textContent = label;
  host.appendChild(ch);
  this.seasonEls.push(ch);
  this.seasonActs.push(act);
};
detail.buildSeasonControls = function () {
  var self = this,
    host = $('dSeasons');
  host.innerHTML = '';
  this.seasonEls = [];
  this.seasonActs = [];
  this.addSeasonControl(
    this.episodeMode === 'season' ? tx('seasonOrder') : tx('continuousOrder'),
    function () {
      var keep = self.currentEpisode();
      self.episodeMode = self.episodeMode === 'season' ? 'continuous' : 'season';
      self.epIdx = 0;
      self.buildEps();
      if (keep) self.selectEpisode(keep.id, true);
    },
    'mode'
  );
  this.addSeasonControl(
    '‹',
    function () {
      self.switchEpisodeList(function () {
        if (self.episodeMode === 'season') {
          if (self.seasonIdx > 0) self.seasonIdx--;
        } else if (self.rangeIdx > 0) self.rangeIdx--;
      });
    },
    'arrow'
  );
  var label;
  if (this.episodeMode === 'season') {
    var se = this.seasons[this.seasonIdx];
    label = se ? (se.n === 0 ? tx('specials') : tx('season', se.n)) : tx('season', 1);
    if (se && se.from) label += '  ·  ' + se.from + '–' + se.to;
  } else {
    /* label the range with the overall numbers its cards show: provider absolute
       numbers can skip, so positions and numbers are not always the same */
    var slice = this.linearEps.slice(this.rangeIdx * 50, this.rangeIdx * 50 + 50);
    label = slice.length
      ? tx('episodeRange', slice[0]._stremAbsolute, slice[slice.length - 1]._stremAbsolute)
      : tx('episodeRange', 0, 0);
  }
  this.addSeasonControl(label, function () {}, 'selector');
  this.addSeasonControl(
    '›',
    function () {
      self.switchEpisodeList(function () {
        if (self.episodeMode === 'season') {
          if (self.seasonIdx < self.seasons.length - 1) self.seasonIdx++;
        } else if ((self.rangeIdx + 1) * 50 < self.linearEps.length) self.rangeIdx++;
      });
    },
    'arrow'
  );
  this.addSeasonControl(
    tx('goToEpisode'),
    function () {
      self.jumpEpisode();
    },
    'jump'
  );
  if (this.seasonControlIdx >= this.seasonEls.length) this.seasonControlIdx = 0;
};
detail.buildEps = function () {
  var se = this.seasons[this.seasonIdx],
    start = this.rangeIdx * 50;
  var host = $('dEpsInner');
  host.innerHTML = '';
  this.epEls = [];
  this.eps = this.episodeMode === 'continuous' ? this.linearEps.slice(start, start + 50) : se ? se.eps : [];
  this.buildSeasonControls();
  /* progress of the episode being watched, and release badges */
  var lib = lsJson(PRE + this.id),
    st = (lib && lib.state) || {},
    now = Date.now(),
    showDates = lsRaw('episodeDates', 'true') !== 'false'; /* Settings > Air dates on episodes */
  for (var i = 0; i < this.eps.length; i++) {
    var v = this.eps[i];
    var d = document.createElement('div');
    d.className = 'ep';
    var th = document.createElement('div');
    th.className = 'th';
    var actualThumb = episodeImage(v, this.meta),
      thumb = actualThumb || episodeFallback(this.meta, true);
    if (thumb) {
      var im = new Image();
      im._full = thumb;
      im._fallback = episodeFallback(this.meta, true);
      im.onerror = function () {
        if (this._fallback && this.src !== this._fallback) {
          this._full = null;
          this.src = this._fallback;
        }
        this.onerror = null;
      };
      im.src = BLANK_IMG;
      th.appendChild(im);
      if (!actualThumb) th.className += ' fallback';
    }
    var badge = episodeBadge(v, now);
    if (badge) {
      var bg = document.createElement('div');
      bg.className = 'epbadge';
      bg.textContent = badge;
      th.appendChild(bg);
    }
    if (
      v.id === st.video_id &&
      st.duration > 0 &&
      st.timeOffset > 60000 &&
      !watchFinished(st.timeOffset, st.duration)
    ) {
      var pb = document.createElement('div');
      pb.className = 'pbar';
      var pf = document.createElement('div');
      pf.style.width = Math.min(100, Math.round((st.timeOffset / st.duration) * 100)) + '%';
      pb.appendChild(pf);
      th.appendChild(pb);
    }
    /* every episode shows when it aired, at the bottom left of its picture, clear of the
       watched mark (already in the episode list, no extra request) */
    var aired = showDates ? releasedTime(v) : 0;
    if (aired) {
      var ad = document.createElement('div');
      ad.className = 'epdate';
      ad.textContent = episodeDay(aired);
      th.appendChild(ad);
    }
    /* its rating at the bottom right, as the title's own: the number, then IMDb's mark */
    var rating = episodeRating(v);
    if (rating) {
      var rt = document.createElement('div');
      rt.className = 'eprating';
      rt.innerHTML = rating + '<b>IMDb</b>';
      th.appendChild(rt);
    }
    d.appendChild(th);
    var bd = document.createElement('div');
    bd.className = 'bd';
    var t = document.createElement('div');
    t.className = 't';
    var epBase =
        this.episodeMode === 'continuous'
          ? tx('absoluteEpisode', v._stremAbsolute || start + i + 1)
          : tx('episode', v._stremSeasonEpisode || i + 1),
      epName = v.name || v.title || '';
    t.textContent =
      !epName || epName.toLowerCase() === epBase.toLowerCase() ? epBase : epBase + '  ·  ' + epName;
    bd.appendChild(t);
    d.appendChild(bd);
    host.appendChild(d);
    this.epEls.push(d);
  }
  this.epIdx = 0;
  this.markWatched();
};
detail.jumpEpisode = function () {
  episodeJump.show((this.currentEpisode() && this.currentEpisode()._stremAbsolute) || 1);
};
detail.goToEpisodeNumber = function (n) {
  var at = episodeIndexByNumber(this.linearEps, n);
  if (at < 0) {
    toast(tx('episodeNotFound'));
    return false;
  }
  this.episodeMode = 'continuous';
  this.rangeIdx = Math.floor(at / 50);
  this.epIdx = at % 50;
  this.buildEps();
  this.epIdx = at % 50;
  this.zone = 'eps';
  this.paint();
  return true;
};
detail.selectEpisode = function (vid, noOpen) {
  if (this.episodeMode === 'continuous') {
    for (var a = 0; a < this.linearEps.length; a++)
      if (this.linearEps[a].id === vid) {
        this.rangeIdx = Math.floor(a / 50);
        this.buildEps();
        this.epIdx = a % 50;
        this.zone = 'eps';
        this.paint();
        if (!noOpen) this.openStreams(vid);
        return;
      }
  }
  for (var s = 0; s < this.seasons.length; s++) {
    var eps = this.seasons[s].eps;
    for (var e = 0; e < eps.length; e++) {
      if (eps[e].id === vid) {
        this.seasonIdx = s;
        this.buildEps();
        this.epIdx = e;
        this.zone = 'eps';
        this.paint();
        if (!noOpen) this.openStreams(vid);
        return;
      }
    }
  }
};
// In-app numeric keypad for jumping to an episode.
/* Chromium 38/53 can silently ignore the native browser prompt inside packaged TV apps.
   Keep episode entry inside the application so arrows, OK, number keys and the
   Magic Remote all use the same predictable path. */
var episodeJump = {
  open: false,
  value: '',
  idx: 0,
  replaceOnDigit: true,
  els: [],
  keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'delete', '0', 'go'],
  show: function (initial) {
    this.open = true;
    this.value = String(Math.max(1, parseInt(initial, 10) || 1));
    this.replaceOnDigit = true;
    this.idx = 0;
    this.build();
    $('episodeJump').style.display = 'block';
    this.paint();
  },
  build: function () {
    var host = $('ejKeys');
    host.innerHTML = '';
    this.els = [];
    $('ejTitle').textContent = tx('episodeNumberPrompt');
    $('ejHint').textContent = tx('jumpHint');
    for (var i = 0; i < this.keys.length; i++) {
      var b = document.createElement('div');
      b.className = 'ejkey';
      b.textContent =
        this.keys[i] === 'delete' ? tx('jumpDelete') : this.keys[i] === 'go' ? tx('jumpGo') : this.keys[i];
      host.appendChild(b);
      this.els.push(b);
    }
  },
  paint: function () {
    $('ejValue').textContent = this.value || '0';
    setF(this.els, this.idx);
  },
  close: function () {
    this.open = false;
    $('episodeJump').style.display = 'none';
  },
  press: function (i) {
    var k = this.keys[i];
    if (k === 'delete') {
      this.replaceOnDigit = false;
      this.value = this.value.slice(0, -1);
    } else if (k === 'go') {
      var n = parseInt(this.value, 10);
      if (n > 0 && detail.goToEpisodeNumber(n)) this.close();
      else if (!(n > 0)) toast(tx('episodeNotFound'));
    } else if (this.value.length < 5 || this.replaceOnDigit) {
      this.value = this.replaceOnDigit ? k : (this.value === '0' ? '' : this.value) + k;
      this.replaceOnDigit = false;
    }
    this.paint();
  },
  key: function (k) {
    var row = Math.floor(this.idx / 3),
      col = this.idx % 3;
    if (k >= 48 && k <= 57) {
      this.press(k === 48 ? 10 : k - 49);
      return;
    }
    if (k >= 96 && k <= 105) {
      this.press(k === 96 ? 10 : k - 97);
      return;
    }
    if (k === 37) col = Math.max(0, col - 1);
    else if (k === 39) col = Math.min(2, col + 1);
    else if (k === 38) row = Math.max(0, row - 1);
    else if (k === 40) row = Math.min(3, row + 1);
    else if (k === 13) {
      this.press(this.idx);
      return;
    }
    this.idx = row * 3 + col;
    this.paint();
  }
};
window.__SC_EPISODE_JUMP__ = episodeJump;
// The first start of 4.0: how the app is used (simple or complete) and how it looks (standard or
// light). Both stay in Settings; skipping keeps everything as it was.
/* Light: no animations or effects, smaller backgrounds and the small-TV caches. */
function applyLook() {
  var light = uiLook() === 'light';
  TV_PROFILE.lowMemory = light || PROFILE_LOW_MEMORY;
  if (light) bodyAdd('lowmem');
  else if (!PROFILE_LOW_MEMORY) bodyRemove('lowmem');
  if (light) bodyAdd('lite');
  else bodyRemove('lite');
  applyCalm();
}
/* a look chosen in Settings or the first questions: its motion is measured anew (smoothness.js) */
function lookChosen() {
  lsRawSet('calmMotion', '');
  applyLook();
}
/* Draws the panel shared by the first-start questions and the interface languages: a title, rows of { name, help, cls } and a hint. Returns the rows' elements. */
function drawChoices(title, rows, hint) {
  var host = $('suOptions'),
    els = [];
  $('setupPanel').style.display = 'block';
  $('suTitle').textContent = title;
  $('suHint').textContent = hint || '';
  host.innerHTML = '';
  for (var i = 0; i < rows.length; i++) {
    var b = document.createElement('div'),
      name = document.createElement('div');
    b.className = 'suopt' + (rows[i].cls ? ' ' + rows[i].cls : '');
    name.className = 'suname';
    name.textContent = rows[i].name;
    b.appendChild(name);
    if (rows[i].help) {
      var help = document.createElement('div');
      help.className = 'suhelp';
      help.textContent = rows[i].help;
      b.appendChild(help);
    }
    host.appendChild(b);
    els.push(b);
  }
  return els;
}
var languagePanel = {
  open: false,
  idx: 0,
  els: [],
  codes: [],
  done: null,
  show: function (done) {
    var rows = [];
    this.codes = Object.keys(UI_LANGUAGES);
    this.done = done;
    this.idx = Math.max(0, this.codes.indexOf(UI_LANG));
    for (var i = 0; i < this.codes.length; i++) rows.push({ name: UI_LANGUAGES[this.codes[i]] });
    this.els = drawChoices(tx('interfaceLanguage'), rows);
    this.open = true;
    setF(this.els, this.idx);
  },
  choose: function (i) {
    setUILanguage(this.codes[i]);
    this.close();
    if (this.done) this.done();
  },
  close: function () {
    this.open = false;
    $('setupPanel').style.display = 'none';
  },
  key: function (k) {
    if (k === 38) this.idx = Math.max(0, this.idx - 1);
    else if (k === 40) this.idx = Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 13) return this.choose(this.idx);
    setF(this.els, this.idx);
  }
};
/* Settings > Organize catalogs: the Home rows in a list; OK picks one up to move it with up and
   down, right shows or hides it. Each change is kept at once; Home is built again on leaving. */
var rowsPanel = {
  open: false,
  idx: 0,
  els: [],
  rows: [],
  moving: false,
  show: function () {
    this.rows = homeRowChoices();
    if (!this.rows.length) return toast(tx('noRows'));
    this.idx = 0;
    this.moving = false;
    this.open = true;
    this.draw();
  },
  draw: function () {
    var shown = [];
    for (var i = 0; i < this.rows.length; i++)
      shown.push({
        name: this.rows[i].title,
        help: tx(this.rows[i].hidden ? 'rowHidden' : 'rowShown'),
        cls: (this.rows[i].hidden ? 'rowoff' : '') + (this.moving && i === this.idx ? ' moving' : '')
      });
    this.els = drawChoices(tx('organizeCatalogs'), shown, tx('rowsHint'));
    this.paint();
  },
  paint: function () {
    setF(this.els, this.idx);
    /* the focused row stays in view */
    var host = $('suOptions'),
      el = this.els[this.idx];
    if (el && el.offsetTop + el.offsetHeight > host.scrollTop + host.clientHeight)
      host.scrollTop = el.offsetTop + el.offsetHeight - host.clientHeight;
    else if (el && el.offsetTop < host.scrollTop) host.scrollTop = el.offsetTop;
  },
  key: function (k) {
    var next = this.idx + (k === 40 ? 1 : k === 38 ? -1 : 0);
    if (next !== this.idx && next >= 0 && next < this.rows.length) {
      if (this.moving) {
        var row = this.rows[this.idx];
        this.rows[this.idx] = this.rows[next];
        this.rows[next] = row;
        saveHomeLayout(this.rows);
      }
      this.idx = next;
    } else if (k === 39 || k === 37) {
      this.rows[this.idx].hidden = !this.rows[this.idx].hidden;
      saveHomeLayout(this.rows);
    } else if (k === 13) this.moving = !this.moving;
    else return;
    this.draw();
  },
  close: function () {
    this.open = false;
    $('setupPanel').style.display = 'none';
    invalidateBoards();
  }
};
/* Settings > Channels > Manage lists: each M3U list with its channels and when it was read; OK
   twice removes one, the last row reads them all again */
var listsPanel = {
  open: false,
  idx: 0,
  els: [],
  lists: [],
  armed: -1,
  show: function () {
    var self = this;
    xhrJson(
      '/app/channels',
      function (j) {
        self.lists = (j && j.lists) || [];
        if (!self.lists.length) return toast(tx('noLists'));
        self.open = true;
        self.idx = 0;
        self.armed = -1;
        self.draw();
      },
      30000
    );
  },
  draw: function () {
    var rows = [];
    for (var i = 0; i < this.lists.length; i++) {
      var l = this.lists[i],
        day = l.updated ? new Date(l.updated) : null;
      rows.push({
        name: l.name,
        help: tx('m3uListInfo', l.count, day ? day.getDate() + '/' + (day.getMonth() + 1) : '-'),
        cls: i === this.armed ? 'moving' : ''
      });
    }
    rows.push({ name: tx('m3uRefreshAll'), cls: 'suskip' });
    this.els = drawChoices(tx('m3uManage'), rows, tx('removeListConfirm'));
    setF(this.els, this.idx);
  },
  choose: function () {
    var self = this;
    if (this.idx === this.lists.length) {
      toast(tx('syncing'));
      for (var i = 0; i < this.lists.length; i++)
        postJson('/app/channels/lists', { refresh: this.lists[i].url }, function () {}, 90000);
      return this.close();
    }
    if (this.armed !== this.idx) {
      this.armed = this.idx;
      toast(tx('removeListConfirm'));
      return this.draw();
    }
    postJson(
      '/app/channels/lists',
      { remove: this.lists[this.idx].url },
      function (j) {
        toast((j && j.message) || tx('m3uRemovedOne'));
        self.lists.splice(self.idx, 1);
        self.armed = -1;
        if (!self.lists.length) return self.close();
        self.idx = Math.min(self.idx, self.lists.length - 1);
        self.draw();
      },
      20000
    );
  },
  close: function () {
    this.open = false;
    $('setupPanel').style.display = 'none';
  },
  key: function (k) {
    if (k === 38) this.idx = Math.max(0, this.idx - 1);
    else if (k === 40) this.idx = Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 13) return this.choose();
    if (this.armed !== this.idx) this.armed = -1;
    this.draw();
  }
};
var setupPanel = {
  open: false,
  step: 0,
  idx: 0,
  els: [],
  /* once, after the first start of this version with an account; Back or Skip keep the defaults */
  maybeShow: function () {
    if (lsRaw('setupDone', '') || !user() || profilePanel.open) return;
    this.open = true;
    this.step = 0;
    this.build();
  },
  questions: function () {
    return [
      {
        key: 'uiMode',
        title: tx('setupUseQuestion'),
        options: [
          ['simple', tx('modeSimple'), tx('modeSimpleHint')],
          ['full', tx('modeFull'), tx('modeFullHint')]
        ],
        current: simpleMode() ? 'simple' : 'full'
      },
      {
        key: 'uiLook',
        title: tx('setupLookQuestion'),
        options: [
          ['standard', tx('lookStandard'), tx('lookStandardHint')],
          ['light', tx('lookLight'), tx('lookLightHint')]
        ],
        current: uiLook()
      }
    ];
  },
  build: function () {
    var q = this.questions()[this.step],
      rows = [];
    this.idx = 0;
    for (var i = 0; i < q.options.length; i++) {
      rows.push({ name: q.options[i][1], help: q.options[i][2] });
      if (q.options[i][0] === q.current) this.idx = i;
    }
    rows.push({ name: tx('setupSkip'), cls: 'suskip' });
    this.els = drawChoices(q.title, rows, tx('setupHint'));
    setF(this.els, this.idx);
  },
  /* an option of this question, or Skip, which closes with what is set now */
  choose: function (i) {
    var q = this.questions()[this.step];
    if (i >= q.options.length) return this.close();
    lsRawSet(q.key, q.options[i][0]);
    if (q.key === 'uiLook') lookChosen();
    this.step++;
    if (this.step >= this.questions().length) return this.close();
    this.build();
  },
  close: function () {
    this.open = false;
    lsRawSet('setupDone', '1');
    $('setupPanel').style.display = 'none';
  },
  key: function (k) {
    if (k === 38) this.idx = Math.max(0, this.idx - 1);
    else if (k === 40) this.idx = Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 13) return this.choose(this.idx);
    setF(this.els, this.idx);
  }
};
// "Who is watching?": the profiles of a Nuvio account, or of a Stremio account that has some, on a
// screen of their own, at every start (the profile chosen last has the focus), after signing in and
// from the profile at the top of the side menu. A Nuvio profile can be added there, and its name,
// colour and avatar changed; Stremio's are managed on the phone or the web, as in Stremio's TV app.

/* A round face: the avatar when it loads, until then (or without one) the initial on the
   profile's colour. Nuvio gives both; a Stremio account has its email's initial. */
function drawFace(el, face) {
  el.innerHTML = '';
  el.style.backgroundColor = face.color || '#0F766E';
  el.textContent = (face.name || '?').charAt(0).toUpperCase();
  if (!face.avatar) return;
  var img = new Image();
  img.onload = function () {
    el.textContent = '';
    el.appendChild(img);
  };
  img.src = face.avatar;
}
/* the profile in use: as chosen (kept by profilePanel.use), or the Stremio account */
function currentFace() {
  var u = user() || {};
  if (isNuvioAccount()) return lsJson('profileFace') || { name: u.email || '', color: '#1E88E5', avatar: '' };
  return (
    (hasStremioProfiles() && lsJson('profileFace')) || {
      name: u.email || tx('connectedAccount'),
      color: '#0F766E',
      avatar: ''
    }
  );
}
/* ---------- Stremio's profiles ----------
   As stremio-core does them (models/ctx/update_profile.rs, models/profiles_manager.rs): the owner's
   account lists them in getUser, premiumPrefs.userProfiles, a map of profile id to { name, hasPin,
   avatar (0 to 11), gravatar }; the owner is the account with no parent_id. A profile, the owner's
   too, is opened with premiumPrefs/authenticateProfile { authKey: the owner's, profileId, pin: '' when
   it has none }, which answers with that profile's key and user: the library, Continue Watching and
   addons follow that key as they follow any account. The owner's key is kept to list and switch
   again. Anything unexpected leaves the account as it was. */
var STREMIO_AVATARS = 'https://www.stremio.com/images/avatars/avatar-',
  GRAVATAR = /^https:\/\/([a-z0-9-]+\.)?gravatar\.com\/avatar\/[0-9a-f]{64}/i;
function isMap(v) {
  return !!v && Object.prototype.toString.call(v) === '[object Object]';
}
function stremioProfileMap(u) {
  var map = u && u.premiumPrefs && u.premiumPrefs.userProfiles;
  return isMap(map) ? map : null;
}
function hasStremioProfiles() {
  if (isNuvioAccount()) return false;
  var map = stremioProfileMap(user());
  return !!lsJson('stremioMasterKey') || (!!map && Object.keys(map).length > 1);
}
function stremioAvatar(d) {
  if (GRAVATAR.test(d.gravatar || '')) return d.gravatar;
  return typeof d.avatar === 'number' && d.avatar >= 0 && d.avatar <= 11
    ? STREMIO_AVATARS + d.avatar + '.png'
    : '';
}
/* whether the profile in use may change the addons: the owner can take it away from a profile
   (canManageAddons, as stremio-core's can_manage_addons reads it) */
function stremioAddonsAllowed() {
  if (isNuvioAccount()) return true;
  var u = user() || {},
    map = stremioProfileMap(u),
    d = map && map[u._id];
  return !(d && d.canManageAddons === false);
}
var stremioProfiles = {
  masterKey: function () {
    return lsJson('stremioMasterKey') || authKey();
  },
  /* cb(list) as the panel shows Nuvio's: { index, name, color, avatar, locked (asks the PIN),
     current, master }, the owner first as Stremio lays them out */
  list: function (cb) {
    postJson(API + '/api/getUser', { authKey: this.masterKey() }, function (u) {
      var owner = u && u.result,
        map = stremioProfileMap(owner),
        inUse = (user() || {})._id;
      if (!map || !owner._id) return cb([]);
      var masterId = owner.parent_id || owner._id,
        ids = Object.keys(map).sort(function (a, b) {
          if (a === masterId) return -1;
          if (b === masterId) return 1;
          return a < b ? -1 : 1;
        }),
        list = [];
      for (var i = 0; i < ids.length; i++) {
        var d = isMap(map[ids[i]]) ? map[ids[i]] : {};
        list.push({
          index: ids[i],
          name: d.name || tx('profileNumber', i + 1),
          color: PROFILE_COLORS[i % PROFILE_COLORS.length],
          avatar: stremioAvatar(d),
          locked: d.hasPin === true,
          master: ids[i] === masterId,
          current: ids[i] === inUse
        });
      }
      cb(list);
    });
  },
  /* done(ok, wrongPin): the profile's key and user in place of the ones in use */
  use: function (p, pin, done) {
    var master = this.masterKey();
    postJson(
      API + '/api/premiumPrefs/authenticateProfile',
      { authKey: master, profileId: p.index, pin: pin || '' },
      function (r) {
        var res = r && r.result;
        if (!res || !res.authKey || !res.user) return done(false, !!(p.locked && r && r.error));
        /* back on the owner, nothing is kept for switching: it is the account itself */
        if (p.master) localStorage.removeItem('stremioMasterKey');
        else lsSet('stremioMasterKey', master);
        lsSet('authKey', res.authKey);
        lsSet('user', res.user);
        forgetProfileData();
        done(true, false);
      }
    );
  }
};
function paintProfileChip() {
  var face = currentFace();
  drawFace($('navFace'), face);
  $('navName').textContent = face.name;
}
/* The profile is asked once each time the app is opened. The interface page also loads again
   when the player hands back to it, or after choosing another profile; sessionStorage lasts
   while the app stays open, so those loads do not ask again. */
function rememberProfileAsked() {
  try {
    sessionStorage.setItem('profileAsked', '1');
  } catch (e) {}
}
function profileAsked() {
  try {
    return sessionStorage.getItem('profileAsked') === '1';
  } catch (e) {
    return false;
  }
}
/* after choosing, the app starts again with that profile; the screen stays up until then */
function reloadWithProfile() {
  rememberProfileAsked();
  try {
    sessionStorage.setItem('coverArt', '');
  } catch (e) {}
  location.reload();
}
/* When the app is opened a Nuvio account asks who is watching, with the last profile chosen in
   focus, before Home is built; one profile alone is used without asking. then() builds Home. */
function startProfiles(then) {
  paintProfileChip();
  if (profileAsked()) return then();
  profilePanel.show(authKey(), function (changed) {
    if (changed) return reloadWithProfile();
    rememberProfileAsked();
    /* the opening screen comes back while Home is built, as on any start */
    $('boot').style.display = '';
    profilePanel.close();
    paintProfileChip();
    then();
  });
}
/* OK on the profile item: Nuvio switches profiles; a Stremio account has one, so it opens its
   Account settings */
function openProfile() {
  if (!isNuvioAccount() && !hasStremioProfiles()) {
    topNav.switchTo(chipTarget.indexOf('set'));
    return settings.openCategory('account');
  }
  profilePanel.show(
    authKey(),
    function (changed) {
      if (changed) return reloadWithProfile();
      profilePanel.close();
      topNav.focus();
    },
    function () {
      topNav.focus();
    }
  );
}
/* the colours offered for a profile, Nuvio's blue first */
var PROFILE_COLORS = ['#1E88E5', '#E53935', '#43A047', '#FB8C00', '#8E24AA', '#00ACC1', '#F4511E', '#6D4C41'];
var MAX_PROFILES = 6;

var PIN_EMPTY = 9,
  PIN_ZERO = 10,
  PIN_DELETE = 11;
var profilePanel = {
  open: false,
  mode: 'pick',
  zone: 'row',
  idx: 0,
  els: [],
  list: [],
  account: '',
  done: null,
  cancel: null,
  /* the profile being changed or made: { index, name, color, avatar } */
  draft: null,
  avatars: [],
  colorIdx: 0,
  avatarIdx: 0,
  btnIdx: 0,
  /* done(changed) runs once a profile is in use, changed when it is another one than before; the
     screen stays up for it to close or start the app again. cancel(), when given, lets Back close
     without choosing */
  show: function (key, done, cancel) {
    var self = this;
    this.account = key;
    this.done = done;
    this.cancel = cancel || null;
    /* a Stremio account with a single profile (or one Stremio's answer does not fit) goes on as it is */
    if (!isNuvioAccount())
      return stremioProfiles.list(function (list) {
        if (list.length < 2) return done(false);
        self.list = list;
        self.buildPick();
      });
    xhrJson(
      '/nuvioprofiles?key=' + encodeURIComponent(key),
      function (j) {
        var list = (j && j.profiles) || [];
        if (!list.length) {
          toast(tx('profilesUnavailable'));
          if (!cancel) done(false);
          return;
        }
        if (list.length === 1 && !list[0].locked && !cancel) return self.use(list[0]);
        self.list = list;
        self.buildPick();
      },
      20000
    );
  },
  /* ---------- choosing ---------- */
  buildPick: function () {
    var row = $('pfRow');
    row.innerHTML = '';
    this.mode = 'pick';
    this.zone = 'row';
    this.els = [];
    this.idx = 0;
    $('pfScreen').style.display = 'block';
    $('boot').style.display = 'none';
    /* the start is over once a screen waits for the viewer: lingering here (or picking a profile,
       which reloads the page) is not a start that stopped */
    window.__SC_BOOT_DONE__ = true;
    window.__SC_PHASE__('READY');
    $('pfPick').style.display = '';
    $('pfEditor').style.display = 'none';
    $('pfTitle').textContent = tx('whoIsWatching');
    $('pfEditBtn').textContent = tx('editProfile');
    $('pfHint').textContent = tx(isNuvioAccount() ? 'profilesHint' : 'profilesHintStremio');
    for (var i = 0; i < this.list.length; i++) {
      var p = this.list[i];
      this.addCard(p.name || tx('profileNumber', p.index), p, p.locked ? tx('profileLocked') : '');
      if (p.current) this.idx = i;
    }
    if (isNuvioAccount() && this.list.length < MAX_PROFILES) this.addCard(tx('addProfile'), null, '');
    this.open = true;
    this.paint();
  },
  /* one card: the face and the name; null for "Add profile" */
  addCard: function (label, p, note) {
    var card = document.createElement('div'),
      face = document.createElement('div'),
      name = document.createElement('div');
    card.className = 'pf' + (p && p.locked ? ' locked' : '') + (p ? '' : ' add');
    face.className = 'pfav';
    if (p) drawFace(face, p);
    else face.textContent = '+';
    name.className = 'pfname';
    name.textContent = label;
    card.appendChild(face);
    card.appendChild(name);
    if (note) {
      var lock = document.createElement('div');
      lock.className = 'pflock';
      lock.textContent = note;
      card.appendChild(lock);
    }
    $('pfRow').appendChild(card);
    this.els.push(card);
  },
  choose: function (i) {
    var p = this.list[i];
    if (!p) return this.edit(null);
    var self = this;
    /* a protected profile asks its PIN every time the app opens, the one in use included */
    if (p.locked)
      return this.askPin(tx('pinEnter', p.name || tx('profileNumber', p.index)), p, function (pin) {
        self.use(p, pin);
      });
    this.use(p);
  },
  /* the server switches the session to it; the account's user id names the profile's library.
     A protected profile comes with its PIN; a wrong one asks again. */
  use: function (p, pin) {
    var self = this;
    this.open = false;
    if (p.current && !p.locked) {
      lsSet('profileFace', { name: p.name, color: p.color, avatar: p.avatar });
      return this.done(false);
    }
    if (!isNuvioAccount())
      return stremioProfiles.use(p, pin, function (ok, wrongPin) {
        if (!ok) {
          self.open = true;
          toast(wrongPin ? tx('pinWrong') : tx('profilesUnavailable'));
          return wrongPin ? self.choose(self.idx) : null;
        }
        lsSet('profileFace', { name: p.name, color: p.color, avatar: p.avatar });
        self.done(!p.current);
      });
    xhrJson(
      '/nuvioprofile?key=' +
        encodeURIComponent(this.account) +
        '&index=' +
        p.index +
        '&pin=' +
        encodeURIComponent(pin || ''),
      function (j) {
        if (!j || !j.ok) {
          self.open = true;
          if (j && j.reason === 'wrong') {
            toast(j.retryAfter ? tx('pinWait', j.retryAfter) : tx('pinWrong'));
            return self.choose(self.idx);
          }
          return toast(tx('profilesUnavailable'));
        }
        lsSet('profileFace', { name: p.name, color: p.color, avatar: p.avatar });
        /* the profile in use, only asked for its PIN: what this TV keeps of it stays (it was
           emptied on every start, and Home came up without its addons, then rebuilt itself) */
        if (p.current) return self.done(false);
        postJson(API + '/api/getUser', { authKey: self.account }, function (u) {
          if (u && u.result) lsSet('user', u.result);
          forgetProfileData();
          self.done(true);
        });
      },
      20000
    );
  },
  /* ---------- a PIN: four digits, with the remote's numbers or the keys on screen ---------- */
  askPin: function (title, face, then) {
    this.pinFrom = this.mode;
    this.mode = 'pin';
    this.pin = '';
    this.pinKey = 0;
    this.pinThen = then;
    $('pfPick').style.display = 'none';
    $('pfEditor').style.display = 'none';
    $('pfPin').style.display = 'block';
    $('pfTitle').textContent = title;
    $('pfHint').textContent = '';
    drawFace($('pfPinFace'), face);
    /* the pad as a phone's: 1 to 9 in rows, then 0 in the middle and Delete at the right (cell 9,
       bottom left, is empty) */
    var keys = $('pfPinKeys');
    keys.innerHTML = '';
    this.pinEls = [];
    for (var i = 0; i < 12; i++) {
      var k = document.createElement('span');
      if (i === PIN_DELETE) k.innerHTML = ICON.close;
      else if (i !== PIN_EMPTY) k.textContent = i === PIN_ZERO ? '0' : String(i + 1);
      keys.appendChild(k);
      this.pinEls.push(k);
    }
    this.paint();
  },
  pinPress: function (cell) {
    if (cell === PIN_DELETE) this.pinType(null);
    else if (cell === PIN_ZERO) this.pinType('0');
    else if (cell < PIN_EMPTY) this.pinType(String(cell + 1));
  },
  pinType: function (digit) {
    if (digit === null) this.pin = this.pin.slice(0, -1);
    else if (this.pin.length < 4) this.pin += digit;
    this.paint();
    if (this.pin.length === 4) {
      var pin = this.pin;
      this.leavePin();
      this.pinThen(pin);
    }
  },
  leavePin: function () {
    $('pfPin').style.display = 'none';
    if (this.pinFrom === 'edit') {
      this.mode = 'edit';
      $('pfEditor').style.display = '';
      $('pfTitle').textContent = tx('editProfile');
      $('pfHint').textContent = tx('profileEditHint');
      this.paint();
    } else this.buildPick();
  },
  keyPin: function (k) {
    if (k >= 48 && k <= 57) return this.pinType(String(k - 48));
    if (k >= 96 && k <= 105) return this.pinType(String(k - 96));
    if (k === 8) return this.pinType(null);
    if (k === 13) return this.pinPress(this.pinKey);
    var row = Math.floor(this.pinKey / 3),
      col = this.pinKey % 3;
    if (k === 37 && col > 0) col--;
    else if (k === 39 && col < 2) col++;
    else if (k === 38 && row > 0) row--;
    else if (k === 40 && row < 3) row++;
    var next = row * 3 + col;
    /* the empty cell is stepped over: towards 0 from above, back where it was from the left */
    this.pinKey = next === PIN_EMPTY ? (k === 37 ? this.pinKey : PIN_ZERO) : next;
    this.paint();
  },
  /* the editor's PIN button: sets one, or takes it away after the current one */
  changePin: function () {
    var self = this,
      d = this.draft;
    function send(query, done) {
      xhrJson(
        '/nuvioprofilepin?key=' + encodeURIComponent(self.account) + '&index=' + d.index + query,
        function (j) {
          toast(j && j.ok ? tx(done) : tx('pinNotSaved'));
          if (j && j.ok) self.show(self.account, self.done, self.cancel);
        },
        20000
      );
    }
    if (d.locked)
      return this.askPin(tx('pinCurrent'), d, function (pin) {
        send('&current=' + encodeURIComponent(pin), 'pinRemoved');
      });
    this.askPin(tx('pinNew'), d, function (pin) {
      send('&pin=' + encodeURIComponent(pin), 'pinSaved');
    });
  },
  /* ---------- adding or changing a profile ---------- */
  edit: function (p) {
    var self = this;
    this.mode = 'edit';
    this.zone = 'name';
    this.btnIdx = 0;
    this.draft = p
      ? { index: p.index, name: p.name, color: p.color, avatar: p.avatar || '', locked: p.locked }
      : { index: 0, name: '', color: PROFILE_COLORS[this.list.length % PROFILE_COLORS.length], avatar: '' };
    $('pfPick').style.display = 'none';
    $('pfEditor').style.display = '';
    /* a new profile gets its PIN once it exists */
    $('pfEdPin').style.display = p ? '' : 'none';
    $('pfPinBtn').textContent = tx(p && p.locked ? 'pinRemove' : 'pinSet');
    $('pfTitle').textContent = tx(p ? 'editProfile' : 'addProfile');
    $('pfHint').textContent = tx('profileEditHint');
    $('pfEdName').value = this.draft.name;
    $('pfEdName').placeholder = tx('profileName');
    $('pfSave').textContent = tx('save');
    $('pfCancel').textContent = tx('cancel');
    var colors = $('pfEdColors');
    colors.innerHTML = '';
    this.colorEls = [];
    this.colorIdx = Math.max(0, PROFILE_COLORS.indexOf(String(this.draft.color).toUpperCase()));
    for (var c = 0; c < PROFILE_COLORS.length; c++) {
      var dot = document.createElement('div');
      dot.className = 'pfcolor';
      dot.style.backgroundColor = PROFILE_COLORS[c];
      colors.appendChild(dot);
      this.colorEls.push(dot);
    }
    this.drawAvatars([]);
    xhrJson(
      '/nuvioavatars?key=' + encodeURIComponent(this.account),
      function (j) {
        if (self.mode === 'edit') self.drawAvatars((j && j.avatars) || []);
      },
      20000
    );
    this.paint();
  },
  /* the avatars to pick from, the initial alone first */
  drawAvatars: function (list) {
    var host = $('pfEdAvatars');
    host.innerHTML = '';
    this.avatars = [{ id: '', url: '' }].concat(list);
    this.avatarEls = [];
    this.avatarIdx = 0;
    for (var i = 0; i < this.avatars.length; i++) {
      var a = document.createElement('div');
      a.className = 'pfpick';
      if (this.avatars[i].url) {
        var img = new Image();
        img.src = this.avatars[i].url;
        a.appendChild(img);
      } else a.textContent = (this.draft.name || '?').charAt(0).toUpperCase();
      host.appendChild(a);
      this.avatarEls.push(a);
      if (this.avatars[i].url && this.avatars[i].url === this.draft.avatar) this.avatarIdx = i;
    }
    this.paint();
  },
  save: function () {
    var self = this,
      d = this.draft,
      name = String($('pfEdName').value || '').trim(),
      avatar = this.avatars[this.avatarIdx] || { id: '' };
    if (!name) {
      this.zone = 'name';
      this.paint();
      return toast(tx('profileNameNeeded'));
    }
    toast(tx('saving'));
    xhrJson(
      '/nuvioprofilesave?key=' +
        encodeURIComponent(this.account) +
        '&index=' +
        (d.index || '') +
        '&name=' +
        encodeURIComponent(name) +
        '&color=' +
        encodeURIComponent(PROFILE_COLORS[this.colorIdx]) +
        '&avatar=' +
        encodeURIComponent(avatar.id),
      function (j) {
        if (!j || !j.ok) return toast(tx('profileNotSaved'));
        /* the profile in use keeps its face in the side menu up to date */
        for (var i = 0; i < self.list.length; i++)
          if (self.list[i].current && self.list[i].index === j.index)
            lsSet('profileFace', { name: name, color: PROFILE_COLORS[self.colorIdx], avatar: avatar.url });
        self.show(self.account, self.done, self.cancel);
      },
      20000
    );
  },
  /* the face of the draft follows the name, colour and avatar chosen */
  paintDraft: function () {
    var avatar = this.avatars[this.avatarIdx] || {};
    drawFace($('pfEdFace'), {
      name: $('pfEdName').value || '?',
      color: PROFILE_COLORS[this.colorIdx],
      avatar: avatar.url || ''
    });
  },
  /* ---------- drawing the focus ---------- */
  paint: function () {
    if (this.mode === 'pin') {
      var dots = '';
      for (var i = 0; i < 4; i++) dots += '<span' + (i < this.pin.length ? ' class="on"' : '') + '></span>';
      $('pfPinDots').innerHTML = dots;
      for (var e = 0; e < this.pinEls.length; e++)
        this.pinEls[e].className = (e === PIN_EMPTY ? 'gap' : '') + (e === this.pinKey ? ' f' : '');
      return;
    }
    if (this.mode === 'pick') {
      setF(this.els, this.zone === 'row' ? this.idx : -1);
      /* Stremio's profiles are edited on the phone or the web */
      var canEdit = isNuvioAccount() && !!this.list[this.idx];
      $('pfEditBtn').style.visibility = canEdit ? '' : 'hidden';
      $('pfEditBtn').className = this.zone === 'edit' ? 'f' : '';
      return;
    }
    $('pfEdName').className = this.zone === 'name' ? 'f' : '';
    for (var c = 0; c < this.colorEls.length; c++)
      this.colorEls[c].className =
        'pfcolor' +
        (c === this.colorIdx ? ' on' : '') +
        (this.zone === 'colors' && c === this.colorIdx ? ' f' : '');
    for (var a = 0; a < this.avatarEls.length; a++)
      this.avatarEls[a].className =
        'pfpick' +
        (a === this.avatarIdx ? ' on' : '') +
        (this.zone === 'avatars' && a === this.avatarIdx ? ' f' : '');
    /* the avatar strip slides so the chosen one stays in view */
    var step = this.avatarEls[1] ? this.avatarEls[1].offsetLeft - this.avatarEls[0].offsetLeft : 0,
      off = Math.max(0, this.avatarIdx - 4) * step;
    $('pfEdAvatars').style.webkitTransform = 'translateX(-' + off + 'px)';
    $('pfEdAvatars').style.transform = 'translateX(-' + off + 'px)';
    $('pfPinBtn').className = this.zone === 'pin' ? 'f' : '';
    setF([$('pfSave'), $('pfCancel')], this.zone === 'btns' ? this.btnIdx : -1);
    this.paintDraft();
  },
  close: function () {
    this.open = false;
    $('pfEdName').blur();
    $('pfScreen').style.display = 'none';
  },
  back: function () {
    if (this.mode === 'pin') return this.leavePin();
    if (this.mode === 'edit') return this.buildPick();
    if (!this.cancel) return;
    this.close();
    this.cancel();
  },
  /* the name box is typed in with the TV's keyboard; OK or Back leaves it */
  typing: function () {
    return document.activeElement === $('pfEdName');
  },
  key: function (k) {
    if (this.mode === 'pick') return this.keyPick(k);
    if (this.mode === 'pin') return this.keyPin(k);
    var zones = this.draft.index
        ? ['name', 'colors', 'avatars', 'pin', 'btns']
        : ['name', 'colors', 'avatars', 'btns'],
      z = zones.indexOf(this.zone);
    if (k === 40 && z < zones.length - 1) this.zone = zones[z + 1];
    else if (k === 38 && z > 0) this.zone = zones[z - 1];
    else if (k === 37 || k === 39) {
      var d = k === 39 ? 1 : -1;
      if (this.zone === 'colors')
        this.colorIdx = Math.max(0, Math.min(this.colorEls.length - 1, this.colorIdx + d));
      else if (this.zone === 'avatars')
        this.avatarIdx = Math.max(0, Math.min(this.avatarEls.length - 1, this.avatarIdx + d));
      else if (this.zone === 'btns') this.btnIdx = d > 0 ? 1 : 0;
    } else if (k === 13) {
      if (this.zone === 'name') return $('pfEdName').focus();
      if (this.zone === 'btns') return this.btnIdx ? this.buildPick() : this.save();
      if (this.zone === 'pin') return this.changePin();
      this.zone = zones[z + 1];
    }
    this.paint();
  },
  keyPick: function (k) {
    if (this.zone === 'row') {
      if (k === 37) this.idx = Math.max(0, this.idx - 1);
      else if (k === 39) this.idx = Math.min(this.els.length - 1, this.idx + 1);
      else if (k === 40 && isNuvioAccount() && this.list[this.idx]) this.zone = 'edit';
      else if (k === 13) return this.choose(this.idx);
    } else if (k === 38) this.zone = 'row';
    else if (k === 13) return this.edit(this.list[this.idx]);
    this.paint();
  }
};
on($('pfEdName'), 'keydown', function (e) {
  if (e.keyCode !== 13 && !isRemoteBack(e.keyCode)) return;
  e.preventDefault();
  e.stopPropagation();
  $('pfEdName').blur();
  profilePanel.zone = 'colors';
  profilePanel.paint();
});
on($('pfEdName'), 'input', function () {
  profilePanel.paintDraft();
});
// Source picker overlay.
/* ================= STREAMS OVERLAY ================= */
/* the source list draws this many rows at a time, and more when the focus is this close to the last */
var SOURCE_ROWS = 30,
  SOURCE_ROWS_AHEAD = 5;
var streamsUI = {
  open: false,
  items: [],
  idx: 0,
  els: [],
  groups: [],
  pool: [],
  trimmed: {},
  type: '',
  id: '',
  vid: '',
  seq: 0,
  requestSeq: 0,
  autoPref: null,
  zone: 'list',
  filter: 'All',
  langFilter: 'All',
  langs: [],
  chipIdx: 0,
  chips: [],
  chipEls: [],
  /* the addon tabs: their keys (the addon names, 'All' first) and elements */
  addonFilter: 'All',
  addons: [],
  addonIdx: 0,
  addonEls: [],
  failed: [],
  left: [],
  title: '',
  flushT: null,
  bestT: null,
  /* back: where the player returns to, when it is not the title page (a live channel) */
  show: function (type, id, vid, title, bestQuality, bestLanguage, back) {
    var request = ++this.requestSeq;
    this.back = back || '';
    this.open = true;
    this.failed = [];
    this.left = [];
    this.title = title || '';
    this.cancelFlush();
    this.cancelBest();
    this.items = [];
    this.idx = 0;
    this.moved = false;
    this.els = [];
    this.groups = [];
    this.pool = [];
    this.trimmed = {};
    this.type = type;
    this.id = id;
    this.vid = vid;
    this.seq = 0;
    this.autoPref = takeNextSourcePreference(id, vid);
    this.retryPref = takeRetryRequest(id, vid);
    this.zone = 'list';
    this.filter = 'All';
    this.langFilter = 'All';
    this.langs = [];
    this.chipIdx = 0;
    this.chips = [];
    this.chipEls = [];
    this.addonFilter = 'All';
    this.addons = [];
    this.addonIdx = 0;
    this.addonEls = [];
    /* Best source from the title page goes straight to the film, without waiting more than
       BEST_WAIT_MS for the slowest addons; the list only appears if nothing can be chosen */
    this.searching = !!bestQuality;
    if (bestQuality) toast(tx('findingSources'));
    else this.reveal();
    var self = this;
    if (bestQuality)
      this.bestT = setTimeout(function () {
        self.bestT = null;
        /* played: the search's later answers are no longer this screen's */
        if (self.requestSeq === request && self.searching && self.startBest(bestQuality, bestLanguage))
          self.requestSeq++;
      }, BEST_WAIT_MS);
    $('stChips').innerHTML = '';
    $('stAddons').innerHTML = '';
    $('stAddons').style.display = 'none';
    $('stLang').style.display = 'none';
    $('stBest').style.display = 'none';
    $('stBest').innerHTML = ICON.bolt + esc(tx('playBest'));
    var at = episodeOfId(vid);
    $('stSub').textContent = (title || '') + (at ? '  ·  ' + tx('cwEpisode', at.season, at.episode) : '');
    showSkeleton($('stInner'), '<div class="stmsg">' + tx('findingSources') + '</div>' + skeletonSources());
    /* the source played last, while the server still has it */
    var q = resumeSearch(id, vid);
    if (q)
      storedAlive(q, function (alive) {
        if (!alive || !self.open || self.requestSeq !== request) return;
        self.push(
          [
            {
              addon: tx('lastSource'),
              name: tx('continuePlayback'),
              title: tx('sameSource'),
              stored: q,
              quality: 'Recent',
              seeders: 999999,
              compatLabels: [],
              compatRank: 0
            }
          ],
          0,
          tx('lastSource')
        );
      });
    fetchStreams(
      type,
      vid,
      function (part, gi, gn) {
        if (self.open && self.requestSeq === request) self.push(part, gi + 1, gn);
      },
      function (total, failed) {
        if (!self.open || self.requestSeq !== request) return;
        self.cancelBest();
        self.failed = failed || [];
        if (!self.pool.length) {
          self.reveal();
          $('stInner').innerHTML =
            '<div class="stmsg">' +
            (self.failed.length
              ? esc(tx('addonsNoAnswer', self.failed.join(', '))) + '<br>' + tx('pressOkRetry')
              : tx('noSources')) +
            '</div>';
          return;
        }
        self.flush();
        /* a channel with one source plays it at once */
        if (self.back && self.items.length === 1)
          return playUrl(self.items[0], self.type, self.id, self.vid, self.back);
        if (bestQuality) {
          if (!self.startBest(bestQuality, bestLanguage)) self.reveal();
          return;
        }
        if (self.retryPref) {
          var retry = nextSourceAfterFailure(self.items, self.retryPref);
          self.retryPref = null;
          if (retry) {
            toast(tx('tryingNextSource'));
            playUrl(retry, self.type, self.id, self.vid, self.backHash());
          } else toast(tx('noOtherSource'));
          return;
        }
        var matched = matchingNextSource(self.all(), self.autoPref);
        self.autoPref = null;
        if (matched) {
          var backHash = 'beta#detail/' + self.type + '/' + self.id + '/' + self.vid;
          playUrl(matched, self.type, self.id, self.vid, backHash);
        }
      },
      function (left) {
        if (!self.open || self.requestSeq !== request) return;
        self.left = left;
        if (self.items.length) self.flushSoon();
      }
    );
  },
  reveal: function () {
    this.searching = false;
    $('streams').style.display = 'block';
    bodyAdd('streamsopen');
  },
  backHash: function () {
    if (this.back) return this.back;
    return 'beta#detail/' + this.type + '/' + this.id + (this.vid !== this.id ? '/' + this.vid : '');
  },
  chooseBest: function () {
    var self = this;
    cwMenu.withBestChoice(function (quality, language) {
      self.startBest(quality, language);
    });
  },
  /* the source list stays open underneath when nothing can be picked */
  startBest: function (quality, language) {
    var best = bestSource(this.items, quality, language);
    if (!best) return false;
    toast(tx('playingBest', best.quality || best.addon || ''));
    playUrl(best, this.type, this.id, this.vid, this.backHash());
    return true;
  },
  push: function (arr, gIdx, gName) {
    if (!this.open) return;
    for (var i = 0; i < arr.length; i++) {
      arr[i]._seq = this.seq++;
      this.pool.push(arr[i]);
    }
    this.compact();
    /* Every answering addon used to rebuild the whole list while the viewer was moving
       through it. The first answer is drawn at once; later ones are drawn together. */
    if (!this.items.length) this.flush();
    else this.flushSoon();
  },
  flushSoon: function () {
    var self = this;
    if (!this.flushT)
      this.flushT = setTimeout(function () {
        self.flushT = null;
        if (self.open) self.flush();
      }, 300);
  },
  cancelFlush: function () {
    if (this.flushT) clearTimeout(this.flushT);
    this.flushT = null;
  },
  cancelBest: function () {
    if (this.bestT) clearTimeout(this.bestT);
    this.bestT = null;
  },
  flush: function () {
    this.cancelFlush();
    this.renderChips();
    this.rebuild();
  },
  sourceKey: function (s) {
    return streamSourceKey(s);
  },
  compact: function () {
    var cap = TV_PROFILE.sourceCap || 400;
    var result = compactSourcePool(this.pool, cap);
    this.pool = result.items;
    this.trimmed = result.trimmed;
  },
  all: function () {
    return this.pool.slice(0);
  },
  renderChips: function () {
    var host = $('stChips'),
      allItems = this.all(),
      chips = qualityChips(allItems, this.trimmed, this.langFilter, this.addonFilter);
    host.innerHTML = '';
    this.chips = [];
    this.chipEls = [];
    for (var i = 0; i < chips.length; i++) {
      var c = document.createElement('div');
      c.className = 'stchip';
      c.textContent = chips[i].label;
      host.appendChild(c);
      this.chips.push(chips[i].key);
      this.chipEls.push(c);
    }
    var k = this.chips.indexOf(this.filter);
    if (k < 0) {
      this.filter = 'All';
      k = 0;
    }
    this.chipIdx = k;
    $('stBest').style.display = 'inline-block';
    this.renderAddons(allItems);
    this.renderLangs(allItems);
    this.paintChips();
  },
  /* one tab per addon under the quality chips, when more than one addon has sources */
  renderAddons: function (allItems) {
    var host = $('stAddons'),
      tabs = addonChoices(allItems, this.filter, this.langFilter);
    host.innerHTML = '';
    this.addons = [];
    this.addonEls = [];
    for (var i = 0; i < tabs.length; i++) {
      var t = document.createElement('div');
      t.className = 'sttab';
      t.textContent = tabs[i].label;
      host.appendChild(t);
      this.addons.push(tabs[i].key);
      this.addonEls.push(t);
    }
    if (this.addons.indexOf(this.addonFilter) < 0) this.addonFilter = 'All';
    this.addonIdx = Math.max(0, this.addons.indexOf(this.addonFilter));
    if (!this.addons.length && this.zone === 'addons') this.zone = 'chips';
    host.style.display = this.addons.length ? 'block' : 'none';
  },
  /* The language filter stays small in the corner, shown when there is a choice (languageChoices). */
  renderLangs: function (allItems) {
    var choice = languageChoices(allItems, this.filter, this.addonFilter);
    this.langCounts = choice.counts;
    this.langs = choice.keys;
    if (this.langs.indexOf(this.langFilter) < 0) this.langFilter = 'All';
    if (!this.langs.length && this.zone === 'lang') this.zone = 'chips';
    $('stLang').style.display = this.langs.length ? 'block' : 'none';
  },
  /* The filter in two steps: by audio or by embedded subtitles, then the languages of that kind
     with how many sources each; Back goes from the languages to the first step. */
  chooseLang: function () {
    var self = this,
      kinds = { a: false, s: false };
    this.langs.forEach(function (key) {
      if (key !== 'All') kinds[key.charAt(0)] = true;
    });
    cwMenu.it = null;
    cwMenu.begin(tx('langFilterTitle'), tx('langFilterSub'));
    function row(selected, label, act) {
      cwMenu.add(selected ? ICON.check : '<svg viewBox="0 0 24 24"></svg>', label, act);
    }
    if (kinds.a)
      row(this.langFilter.charAt(0) === 'a', tx('filterByAudio') + '  \u203a', function () {
        self.chooseLangOf('a');
      });
    if (kinds.s)
      row(this.langFilter.charAt(0) === 's', tx('filterBySubs') + '  \u203a', function () {
        self.chooseLangOf('s');
      });
    /* with a filter on, the way back to every source */
    if (this.langFilter !== 'All')
      cwMenu.add(ICON.close, tx('clearLangFilter'), function () {
        self.setLangFilter('All');
      });
    $('cwm').style.display = 'block';
    cwMenu.paint();
  },
  chooseLangOf: function (kind) {
    var self = this;
    cwMenu.begin(tx(kind === 's' ? 'filterBySubs' : 'filterByAudio'), tx('langFilterSub'));
    cwMenu.onBack = function () {
      self.chooseLang();
    };
    this.langs.forEach(function (key) {
      if (key.charAt(0) !== kind) return;
      var on = key === self.langFilter;
      if (on) cwMenu.idx = cwMenu.els.length;
      cwMenu.add(
        on ? ICON.check : '<svg viewBox="0 0 24 24"></svg>',
        sourceLanguageLabel(key.slice(2)) + (self.langCounts[key] ? '  \u00b7  ' + self.langCounts[key] : ''),
        function () {
          self.setLangFilter(key);
        }
      );
    });
    cwMenu.paint();
  },
  setLangFilter: function (key) {
    cwMenu.close();
    this.langFilter = key;
    /* a language with nothing in the quality and addon chosen shows what there is elsewhere */
    if (key !== 'All' && !this.langCounts[key]) {
      this.filter = 'All';
      this.addonFilter = 'All';
    }
    this.refilter();
  },
  refilter: function () {
    this.idx = 0;
    this.moved = false;
    this.renderChips();
    this.rebuild();
  },
  paintChips: function () {
    for (var i = 0; i < this.chipEls.length; i++) {
      var cur = this.chips[i] === this.filter;
      this.chipEls[i].className =
        'stchip' + (cur ? ' cur' : '') + (this.zone === 'chips' && i === this.chipIdx ? ' f' : '');
    }
    for (var a = 0; a < this.addonEls.length; a++)
      this.addonEls[a].className =
        'sttab' +
        (this.addons[a] === this.addonFilter ? ' cur' : '') +
        (this.zone === 'addons' && a === this.addonIdx ? ' f' : '');
    this.revealChip(
      $('stChips'),
      this.chipEls,
      this.zone === 'chips' ? this.chipIdx : this.chips.indexOf(this.filter)
    );
    this.revealChip($('stAddons'), this.addonEls, this.addonIdx);
    $('stBest').className = this.zone === 'best' ? 'f' : '';
    var lang = $('stLang');
    lang.textContent = langFilterName(this.langFilter) + '  \u203a';
    lang.className = (this.langFilter !== 'All' ? 'cur' : '') + (this.zone === 'lang' ? ' f' : '');
  },
  /* When the chips do not fit (All, 4K, 1080p, 720p, SD, Other), the row scrolls so the
     focused one, or the active filter, is fully visible; the first chip keeps the row at
     the start. */
  revealChip: function (host, els, i) {
    var el = els[i];
    if (!el) return;
    var left = el.offsetLeft,
      right = left + el.offsetWidth,
      pad = 24;
    if (i === 0) host.scrollLeft = 0;
    else if (right + pad > host.scrollLeft + host.clientWidth)
      host.scrollLeft = right + pad - host.clientWidth;
    else if (left - pad < host.scrollLeft) host.scrollLeft = Math.max(0, left - pad);
  },
  rebuild: function () {
    var sel = this.moved ? this.items[this.idx] : null,
      list = orderedSources(this.all(), this.filter, this.langFilter, this.addonFilter);
    var host = $('stInner');
    host.innerHTML = '';
    this.items = list.items;
    this.rec = list.recommended;
    this.els = [];
    this.notesEl = null;
    if (!this.items.length) host.innerHTML = '<div class="stmsg">' + tx('noSourcesFilter') + '</div>';
    var notes = [];
    if (this.left.length) notes.push(tx('addonsLeft', this.left.join(', ')));
    if (this.failed.length) notes.push(tx('addonsNoAnswer', this.failed.join(', ')));
    for (var n = 0; n < notes.length; n++) {
      var note = document.createElement('div');
      note.className = 'stmsg';
      note.textContent = notes[n];
      host.appendChild(note);
      if (!n) this.notesEl = note;
    }
    /* addons answer at different times: the focus stays on top until the viewer moves it, and
       only then follows the source it is on, so OK never starts another one */
    var at = sel ? this.items.indexOf(sel) : -1;
    this.idx = at >= 0 ? at : Math.min(this.idx, Math.max(0, this.items.length - 1));
    this.paint();
  },
  /* Every source is kept, but its row is drawn only when the focus comes near it: SOURCE_ROWS at a
     time, so a long list costs a weak TV no more than its first rows until someone goes down it. */
  drawRows: function (upTo) {
    var host = $('stInner');
    upTo = Math.min(this.items.length, upTo);
    for (var i = this.els.length; i < upTo; i++) {
      var d = this.sourceRow(this.items[i], i === this.rec);
      host.insertBefore(d, this.notesEl);
      this.els.push(d);
    }
  },
  sourceRow: function (s, recommended) {
    var d = document.createElement('div');
    d.className = 'st';
    if (recommended) {
      var tag = document.createElement('div');
      tag.className = 'rec';
      tag.textContent = tx('recommendedSource');
      d.appendChild(tag);
    }
    var a = document.createElement('div');
    a.className = 'a';
    a.textContent = sourceHeading(s);
    d.appendChild(a);
    var tags = s.stored ? [] : sourceTags(s, this.langFilter);
    if (tags.length) {
      var tg = document.createElement('div');
      tg.className = 'tags';
      for (var ti = 0; ti < tags.length; ti++) {
        var tgi = document.createElement('span');
        tgi.className = 'tg' + (tags[ti].c ? ' ' + tags[ti].c : '');
        tgi.textContent = tags[ti].t;
        tg.appendChild(tgi);
      }
      d.appendChild(tg);
    }
    var warning = compatText(s);
    if (warning) {
      var c = document.createElement('div');
      c.className = 'compat';
      c.textContent = warning;
      d.appendChild(c);
    }
    var b = document.createElement('div');
    b.className = 'b';
    b.textContent = sourceText(s);
    d.appendChild(b);
    return d;
  },
  paint: function () {
    if (this.idx > this.els.length - SOURCE_ROWS_AHEAD) this.drawRows(this.idx + SOURCE_ROWS);
    setF(this.els, this.zone === 'list' ? this.idx : -1);
    this.paintChips();
    var y = 0,
      el = this.els[this.idx];
    if (el && el.offsetTop > 260) y = el.offsetTop - 260;
    $('stInner').style.transform = 'translateY(-' + y + 'px)';
    $('stInner').style.webkitTransform = 'translateY(-' + y + 'px)';
  },
  close: function () {
    this.open = false;
    this.cancelFlush();
    this.cancelBest();
    this.requestSeq++;
    $('streams').style.display = 'none';
    bodyRemove('streamsopen');
  },
  choose: function () {
    var s = this.items[this.idx];
    if (!s) {
      if (this.failed.length) this.show(this.type, this.id, this.vid, this.title);
      return true;
    }
    if (s.stored)
      playStored(s.stored, this.backHash(), function () {
        toast(tx('sourcePrepareFailed'));
      });
    else playUrl(s, this.type, this.id, this.vid, this.backHash());
    return true;
  },
  key: function (k) {
    if (this.searching) return true;
    if (this.zone === 'best') {
      if (k === 13) this.chooseBest();
      else if (k === 39 && this.langs.length) {
        this.zone = 'lang';
        this.paint();
      } else if (k === 40) {
        this.zone = 'chips';
        this.paint();
      }
      return true;
    }
    if (this.zone === 'lang') {
      if (k === 13) this.chooseLang();
      else if (k === 37) {
        this.zone = 'best';
        this.paint();
      } else if (k === 40) {
        this.zone = 'chips';
        this.paint();
      }
      return true;
    }
    if (this.zone === 'chips') {
      if (k === 38) {
        this.zone = 'best';
        this.paint();
        return true;
      }
      if (k === 39) this.chipIdx = Math.min(this.chipEls.length - 1, this.chipIdx + 1);
      else if (k === 37) this.chipIdx = Math.max(0, this.chipIdx - 1);
      else if (k === 40 || k === 13) {
        if (this.addons.length || this.items.length) {
          this.zone = this.addons.length ? 'addons' : 'list';
          this.paint();
        }
        return true;
      } else return true;
      this.filter = this.chips[this.chipIdx];
      this.refilter();
      return true;
    }
    if (this.zone === 'addons') {
      if (k === 38) this.zone = 'chips';
      else if ((k === 40 || k === 13) && this.items.length) this.zone = 'list';
      else if (k === 39 || k === 37) {
        this.addonIdx = Math.max(0, Math.min(this.addonEls.length - 1, this.addonIdx + (k === 39 ? 1 : -1)));
        this.addonFilter = this.addons[this.addonIdx];
        this.refilter();
        return true;
      }
      this.paint();
      return true;
    }
    if (k === 40) {
      if (!this.items.length) return true;
      this.idx = Math.min(this.items.length - 1, this.idx + 1);
      this.moved = true;
      this.paint();
    } else if (k === 38) {
      if (this.idx > 0) {
        this.idx--;
        this.moved = true;
        this.paint();
      } else {
        this.zone = this.addons.length ? 'addons' : 'chips';
        this.paint();
      }
    } else if (k === 13) {
      return this.choose();
    } else if (k === 37) this.close();
    return true;
  }
};
window.__SC_SOURCES_UI__ = streamsUI;
// Search screen: on-screen keyboard, live results and recent searches.
window.__SC_REMEMBER_SEARCH__ = rememberSearch;
/* The on-screen keyboard replaces the system one (slow, covers the screen and closed
   after every key on some webOS builds): 6 x 6 letters and digits, then space, delete
   and clear across two columns each. The system keyboard stays one key up, on the box. */
var SEARCH_KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('').concat(['space', 'del', 'clear']);
function searchKeyPos(i) {
  return i < 36 ? { r: Math.floor(i / 6), c: i % 6 } : { r: 6, c: (i - 36) * 2 };
}
function searchKeyAt(r, c) {
  return r < 6 ? r * 6 + c : 36 + Math.min(2, Math.floor(c / 2));
}
/* ================= SEARCH ================= */
var search = {
  zone: 'keys',
  rows: [],
  rowIdx: 0,
  keyIdx: 0,
  keyEls: [],
  text: '',
  liveT: null,
  recent: [],
  recentEls: [],
  recentIdx: 0,
  recentSig: null,
  q: '',
  gen: 0,
  previewId: '',
  previewT: null,
  requests: [],
  wire: function () {
    var self = this;
    var box = $('sBox');
    if (!box) return;
    if (!box._wired) {
      box._wired = true;
      on(
        box,
        'keydown',
        function (e) {
          if (e.keyCode === 13 || e.keyCode === 65376) {
            e.preventDefault();
            e.stopPropagation();
            $('sBox').blur();
            self.text = $('sBox').value;
            self.run(self.text);
          } else if (e.keyCode === 40) {
            e.preventDefault();
            e.stopPropagation();
            $('sBox').blur();
            self.text = $('sBox').value;
            self.zone = 'keys';
            self.paint();
          } else if (isRemoteBack(e.keyCode) || e.keyCode === 65385) {
            e.preventDefault();
            e.stopPropagation();
            $('sBox').blur();
            self.paint();
          }
        },
        true
      );
    }
    if (!this.keyEls.length) {
      var host = $('sKeys');
      for (var i = 0; i < SEARCH_KEYS.length; i++) {
        var el = document.createElement('div');
        el.className = 'skey' + (i >= 36 ? ' wide' : '');
        host.appendChild(el);
        this.keyEls.push(el);
      }
    }
    this.labelKeys();
  },
  labelKeys: function () {
    for (var i = 0; i < this.keyEls.length; i++) {
      var k = SEARCH_KEYS[i];
      this.keyEls[i].textContent =
        k === 'space' ? tx('keySpace') : k === 'del' ? tx('keyDelete') : k === 'clear' ? tx('keyClear') : k;
    }
  },
  /* Type on the phone: the TV's page for a line of text, asked every two seconds while Search is
     open; what comes searches as if typed and submitted */
  startPhone: function () {
    var self = this,
      gen = ++this.phoneGen;
    $('sPhone').className = '';
    postJson(
      '/app/phone/start',
      { kind: 'text' },
      function (j) {
        if (gen !== self.phoneGen || !j || !j.ok) return;
        $('sPhoneQr').innerHTML = j.svg;
        $('sPhoneText').textContent = tx('phoneSearchHint');
        $('sPhone').className = 'on';
        self.pollPhone(gen);
      },
      8000
    );
  },
  pollPhone: function (gen) {
    var self = this;
    setTimeout(function () {
      if (gen !== self.phoneGen || SCR !== 'search') return;
      xhrJson(
        '/app/phone/poll',
        function (j) {
          if (gen !== self.phoneGen) return;
          if (j && j.value) {
            self.text = j.value;
            $('sBox').value = j.value;
            self.run(j.value, false);
            return self.startPhone();
          }
          if (j && j.waiting) self.pollPhone(gen);
        },
        5000
      );
    }, 2000);
  },
  phoneGen: 0,
  enter: function (p) {
    this.wire();
    this.startPhone();
    this.zone = 'keys';
    /* Back from a result returns to that result, not to the keyboard */
    if (p && p.zone === 'rows' && this.rows.length) {
      this.zone = 'rows';
      this.rowIdx = Math.max(0, Math.min(p.rowIdx || 0, this.rows.length - 1));
    }
    this.paint();
    animIn($('sWrap'));
  },
  enterNav: function () {
    this.wire();
    this.paint();
    animIn($('sWrap'));
  } /* shown but top nav keeps focus */,
  enterInput: function () {
    this.zone = 'keys';
    this.paint();
  } /* nav handed focus down to the keyboard */,
  /* Leaving Search for another section releases its results and decoded posters; the
     recent searches bring a query back with one key. */
  reset: function () {
    this.phoneGen++;
    $('sPhone').className = '';
    postJson('/app/phone/stop', {}, function () {}, 4000);
    if (this.liveT) clearTimeout(this.liveT);
    this.liveT = null;
    this.clearResults();
    this.text = '';
    $('sBox').value = '';
    this.zone = 'keys';
    this.keyIdx = 0;
    this.recentSig = null;
    $('sHint').textContent = tx('searchHint');
    this.preview(null);
  },
  clearResults: function () {
    this.abort();
    ++this.gen;
    unloadBoard(this);
    $('sRows').innerHTML = '';
    this.rows = [];
    this.rowIdx = 0;
    this.q = '';
  },
  abort: function () {
    for (var rq = 0; rq < this.requests.length; rq++)
      if (this.requests[rq] && this.requests[rq].abort)
        try {
          this.requests[rq].abort();
        } catch (e) {}
    this.requests = [];
  },
  press: function (k) {
    if (k === 'space') {
      if (this.text && this.text.charAt(this.text.length - 1) !== ' ') this.text += ' ';
    } else if (k === 'del') this.text = this.text.slice(0, -1);
    else if (k === 'clear') this.text = '';
    else if (this.text.length < 60) this.text += k;
    $('sBox').value = this.text;
    this.scheduleLive();
  },
  /* results follow the typing after a short pause; one letter or none shows recents again */
  scheduleLive: function () {
    var self = this;
    if (this.liveT) clearTimeout(this.liveT);
    this.liveT = null;
    var q = this.text.replace(/^\s+|\s+$/g, '');
    if (q.length < 2) {
      if (this.rows.length || this.q) this.clearResults();
      $('sHint').textContent = tx('searchHint');
      this.paint();
      return;
    }
    this.liveT = setTimeout(function () {
      self.liveT = null;
      if (SCR === 'search') self.run(q, true);
    }, 650);
  },
  /* live: typed on the on-screen keyboard, remembered only once a result is opened */
  run: function (q, live) {
    q = String(q || '').replace(/^\s+|\s+$/g, '');
    if (!q || q === this.q) return;
    this.clearResults();
    this.q = q;
    if (!live) rememberSearch(q);
    var gen = this.gen,
      host = $('sRows'),
      self = this,
      got = 0;
    $('sHint').textContent = tx('searching');
    showSkeleton(host, skeletonRows());
    this.paint();
    function add(title, items) {
      got++;
      if (self.gen !== gen || self.q !== q) return;
      if (items && items.length) {
        var slim = [];
        for (var i = 0; i < Math.min(items.length, 20); i++) {
          var m = items[i];
          slim.push({
            id: m.id,
            type: m.type,
            name: m.name,
            poster: m.poster,
            background: m.background,
            logo: m.logo,
            description: m.description,
            releaseInfo: m.releaseInfo,
            year: m.year,
            runtime: m.runtime,
            imdbRating: m.imdbRating
          });
        }
        var row = buildRow(title, slim, false, true, false);
        row.el.className = 'row in';
        if (!self.rows.length) host.innerHTML = '';
        self.rows.push(row);
        host.appendChild(row.el);
      }
      if (got >= 2) {
        $('sHint').textContent = '';
        if (!self.rows.length) host.innerHTML = emptyState(tx('noResults', q), tx('noResultsHint'));
        /* a submitted query moves to the results; live typing keeps the keyboard */
        if (self.rows.length && self.zone === 'input') self.zone = 'rows';
        self.paint();
      }
    }
    this.requests.push(
      xhrJson(CIN + '/catalog/movie/top/search=' + encodeURIComponent(q) + '.json', function (j) {
        add(tx('movies'), (j && j.metas) || []);
      })
    );
    this.requests.push(
      xhrJson(CIN + '/catalog/series/top/search=' + encodeURIComponent(q) + '.json', function (j) {
        add(tx('series'), (j && j.metas) || []);
      })
    );
  },
  preview: function (it) {
    var box = $('sPreview');
    if (!box) return;
    if (this.previewT) {
      clearTimeout(this.previewT);
      this.previewT = null;
    }
    if (!it || this.zone !== 'rows') {
      box.style.display = 'none';
      this.previewId = '';
      return;
    }
    box.style.display = 'block';
    var key = it.type + ':' + it.id;
    this.previewId = key;
    $('spTitle').textContent = it.name || '';
    $('spMeta').textContent = [
      it.releaseInfo || it.year,
      it.runtime,
      it.imdbRating ? 'IMDb ' + it.imdbRating : ''
    ]
      .join('   ')
      .replace(/\s+/g, ' ');
    $('spDesc').textContent = it.description || '';
    if (!it.description || !it.runtime) {
      var self = this;
      this.previewT = setTimeout(function () {
        self.previewT = null;
        if (self.previewId !== key) return;
        getMeta(it.type, it.id, function (m) {
          if (!m || self.previewId !== key) return;
          it.description = m.description || it.description || '';
          it.runtime = m.runtime || it.runtime || '';
          it.releaseInfo = m.releaseInfo || it.releaseInfo || '';
          it.year = m.year || it.year || '';
          it.imdbRating = m.imdbRating || it.imdbRating || '';
          $('spTitle').textContent = m.name || it.name || '';
          $('spMeta').textContent = [
            it.releaseInfo || it.year,
            it.runtime,
            it.imdbRating ? 'IMDb ' + it.imdbRating : ''
          ]
            .join('   ')
            .replace(/\s+/g, ' ');
          $('spDesc').textContent = it.description;
        });
      }, 220);
    }
  },
  /* recent searches are offered while there are no results; the last chip clears them */
  renderRecent: function () {
    var list = this.rows.length || this.q ? [] : recentSearches(),
      sig = UI_LANG + '\n' + list.join('\n');
    if (sig === this.recentSig) return;
    this.recentSig = sig;
    var host = $('sRecent');
    host.innerHTML = '';
    this.recent = list;
    this.recentEls = [];
    if (!this.recent.length) return;
    var lbl = document.createElement('div');
    lbl.className = 'sreclbl';
    lbl.textContent = tx('recentSearches');
    host.appendChild(lbl);
    for (var i = 0; i <= this.recent.length; i++) {
      var c = document.createElement('div');
      c.className = 'schip' + (i === this.recent.length ? ' clear' : '');
      c.textContent = i === this.recent.length ? tx('clearHistory') : this.recent[i];
      host.appendChild(c);
      this.recentEls.push(c);
    }
    this.recentIdx = Math.min(this.recentIdx, this.recentEls.length - 1);
  },
  runRecent: function (i) {
    if (i === this.recent.length) {
      clearRecentSearches();
      this.zone = 'keys';
      this.paint();
      toast(tx('searchesCleared'));
      return;
    }
    var q = this.recent[i];
    if (!q) return;
    this.text = q;
    $('sBox').value = q;
    this.recentIdx = 0;
    this.zone = 'keys';
    this.run(q);
  },
  /* the right-hand column: results if any, otherwise the recent searches */
  toSide: function () {
    if (this.rows.length) this.zone = 'rows';
    else if (this.recentEls.length) this.zone = 'recent';
    else return false;
    this.paint();
    return true;
  },
  paint: function () {
    virtualizeBoard(this, this.rowIdx, false);
    $('sBox').className = this.zone === 'input' ? 'f' : '';
    this.renderRecent();
    if (this.zone === 'recent' && !this.recentEls.length) this.zone = 'keys';
    setF(this.recentEls, this.zone === 'recent' ? this.recentIdx : -1);
    setF(this.keyEls, this.zone === 'keys' && !topNav.active ? this.keyIdx : -1);
    var clipW = $('sRowsClip').clientWidth || contentWidth();
    for (var r = 0; r < this.rows.length; r++) {
      var row = this.rows[r];
      var active = this.zone === 'rows' && r === this.rowIdx;
      setF(row.cardEls, active ? row.col : -1);
      row.cardsEl.className = row.cardsEl.className.replace(/ ?\bact\b/, '') + (active ? ' act' : '');
      var w = 288,
        vis = Math.max(2, Math.floor(clipW / w));
      var off = Math.max(0, row.col - (vis - 2)) * w;
      row.cardsEl.style.transform = 'translateX(-' + off + 'px)';
      row.cardsEl.style.webkitTransform = 'translateX(-' + off + 'px)';
    }
    var y = this.rows[this.rowIdx] ? this.rows[this.rowIdx].el.offsetTop - this.rows[0].el.offsetTop : 0;
    $('sRows').style.transform = 'translateY(-' + y + 'px)';
    $('sRows').style.webkitTransform = 'translateY(-' + y + 'px)';
    /* browsing results -> backdrop follows the focused cover; typing -> faded logo */
    if (this.zone === 'rows') {
      var frow = this.rows[this.rowIdx];
      var fit = frow && frow.items[frow.col];
      $('logobg').className = '';
      if (fit) setBg(bgMid(fit));
      this.preview(fit);
    } else {
      this.preview(null);
      updateLogoBg();
    }
  },
  keysKey: function (k) {
    var p = searchKeyPos(this.keyIdx);
    if (k >= 65 && k <= 90) this.press(String.fromCharCode(k + 32));
    else if (k >= 48 && k <= 57) this.press(String(k - 48));
    else if (k === 8) this.press('del');
    else if (k === 13) this.press(SEARCH_KEYS[this.keyIdx]);
    else if (k === 37) {
      if (p.c === 0) {
        topNav.focus();
        return true;
      }
      this.keyIdx--;
    } else if (k === 39) {
      if (p.r < 6 ? p.c === 5 : this.keyIdx === SEARCH_KEYS.length - 1) return this.toSide() || true;
      this.keyIdx++;
    } else if (k === 38) {
      if (p.r === 0) this.zone = 'input';
      else this.keyIdx = searchKeyAt(p.r - 1, p.c);
    } else if (k === 40 && p.r < 6) this.keyIdx = searchKeyAt(p.r + 1, p.c);
    this.paint();
    return true;
  },
  key: function (k) {
    if (this.zone === 'keys') return this.keysKey(k);
    if (this.zone === 'input') {
      if (k === 13) {
        $('sBox').focus();
        return true;
      }
      if (k === 40) {
        this.zone = 'keys';
        this.paint();
        return true;
      }
      if (k === 37) {
        topNav.focus();
        return true;
      }
      return true;
    }
    if (this.zone === 'recent') {
      if (k === 39) this.recentIdx = Math.min(this.recentEls.length - 1, this.recentIdx + 1);
      else if (k === 37) {
        if (this.recentIdx === 0) this.zone = 'keys';
        else this.recentIdx--;
      } else if (k === 13) {
        this.runRecent(this.recentIdx);
        return true;
      }
      this.paint();
      return true;
    }
    var row = this.rows[this.rowIdx];
    if (!row) {
      this.zone = 'keys';
      this.paint();
      return true;
    }
    if (k === 39) {
      var st = hstep(1, row.cardsEl);
      var o = row.col;
      row.col = Math.min(row.items.length - 1, row.col + st);
      if (row.col !== o) {
        setF1(row.cardEls, o, row.col);
        this.paint();
      }
    } else if (k === 37) {
      if (row.col === 0) {
        this.zone = 'keys';
        this.paint();
        return true;
      }
      var st2 = hstep(-1, row.cardsEl);
      var o2 = row.col;
      row.col = Math.max(0, row.col - st2);
      if (row.col !== o2) {
        setF1(row.cardEls, o2, row.col);
        this.paint();
      }
    } else if (k === 40) {
      if (this.rowIdx < this.rows.length - 1) {
        this.rowIdx++;
        this.paint();
      }
    } else if (k === 38) {
      if (this.rowIdx > 0) {
        this.rowIdx--;
        this.paint();
      } else {
        this.zone = 'keys';
        this.paint();
      }
    } else if (k === 13) {
      var it = row.items[row.col];
      if (it) {
        /* a live query becomes a recent search once one of its results is opened */
        rememberSearch(this.q);
        openItem(it);
      }
    }
    return true;
  }
};
// A text typed in the middle of the screen: an M3U list's address, an addon's address, or a channel
// to search. Three ways side by side: the app's own keyboard (with keys for addresses), the TV's
// system keyboard on the field itself, and, for addresses, a QR code that opens a page served by
// the TV where the address is pasted from the phone (server/phone-link.js). An M3U panel also
// offers suggested lists of free channels, added with one OK.
var TEXT_KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
var URL_KEYS = ['https://', '.com', '.m3u', '/', ':', '.', '-', '_', '?', '=', '&'];
var textPanel = {
  open: false,
  zone: 'keys',
  keyIdx: 0,
  sugIdx: 0,
  keys: [],
  keyEls: [],
  sugEls: [],
  suggestions: [],
  pollT: null,
  done: null,
  /* opt: { title, hint, url (keys for addresses and the phone QR), suggest (an M3U list),
     done(value) } */
  show: function (opt) {
    var self = this;
    this.opt = opt;
    this.done = opt.done;
    this.open = true;
    this.zone = 'keys';
    this.keyIdx = 0;
    this.sugIdx = 0;
    this.suggestions = [];
    this.keys = (opt.url ? URL_KEYS : []).concat(TEXT_KEYS, ['space', 'del', 'clear', 'ok']);
    $('txTitle').textContent = opt.title;
    $('txHint').textContent = opt.hint || '';
    $('txBox').value = '';
    $('txBox').placeholder = opt.url ? 'https://' : '';
    var host = $('txKeys');
    host.innerHTML = '';
    this.keyEls = [];
    for (var i = 0; i < this.keys.length; i++) {
      var k = this.keys[i],
        el = document.createElement('div');
      el.className = 'skey' + (k.length > 1 ? ' wide' : '');
      el.textContent =
        k === 'space'
          ? tx('keySpace')
          : k === 'del'
            ? tx('keyDelete')
            : k === 'clear'
              ? tx('keyClear')
              : k === 'ok'
                ? 'OK'
                : k;
      host.appendChild(el);
      this.keyEls.push(el);
    }
    $('txPhone').style.display = opt.url ? '' : 'none';
    $('txQr').innerHTML = '';
    $('txPhoneText').textContent = opt.url ? tx('phoneScan') : '';
    $('txSuggest').innerHTML = '';
    $('txSuggestTitle').style.display = 'none';
    $('txPanel').style.display = 'block';
    if (opt.url) this.startPhone();
    if (opt.suggest)
      xhrJson(
        '/app/channels/suggested',
        function (j) {
          if (self.open) self.showSuggestions((j && j.lists) || []);
        },
        20000
      );
    this.paint();
  },
  /* the phone page lives only while this panel is open; it is asked every two seconds */
  startPhone: function () {
    var self = this;
    postJson(
      '/app/phone/start',
      {},
      function (j) {
        if (!self.open) return;
        if (!j || !j.ok) return ($('txPhoneText').textContent = tx('phoneUnavailable'));
        $('txQr').innerHTML = j.svg;
        $('txPhoneUrl').textContent = j.url;
        self.pollPhone();
      },
      8000
    );
  },
  pollPhone: function () {
    var self = this;
    this.pollT = setTimeout(function () {
      xhrJson(
        '/app/phone/poll',
        function (j) {
          if (!self.open) return;
          if (j && j.value) {
            $('txBox').value = j.value;
            return self.submit();
          }
          if (j && j.waiting) self.pollPhone();
        },
        5000
      );
    }, 2000);
  },
  showSuggestions: function (list) {
    this.suggestions = list;
    var host = $('txSuggest');
    host.innerHTML = '';
    this.sugEls = [];
    for (var i = 0; i < list.length; i++) {
      var el = document.createElement('div');
      el.className = 'schip';
      el.textContent = list[i].name;
      host.appendChild(el);
      this.sugEls.push(el);
    }
    $('txSuggestTitle').textContent = tx('suggestedLists');
    $('txSuggestTitle').style.display = list.length ? '' : 'none';
  },
  press: function (k) {
    var box = $('txBox');
    if (k === 'ok') return this.submit();
    if (k === 'del') box.value = box.value.slice(0, -1);
    else if (k === 'clear') box.value = '';
    else box.value += k === 'space' ? ' ' : k;
  },
  submit: function () {
    var value = String($('txBox').value || '').trim(),
      done = this.done;
    if (!value) return;
    this.close();
    done(value);
  },
  close: function () {
    this.open = false;
    if (this.pollT) clearTimeout(this.pollT);
    this.pollT = null;
    if (this.opt && this.opt.url) postJson('/app/phone/stop', {}, function () {}, 4000);
    $('txBox').blur();
    $('txPanel').style.display = 'none';
  },
  paint: function () {
    $('txBox').className = this.zone === 'box' ? 'f' : '';
    setF(this.keyEls, this.zone === 'keys' ? this.keyIdx : -1);
    setF(this.sugEls, this.zone === 'suggest' ? this.sugIdx : -1);
  },
  /* the keys sit 12 to a row */
  key: function (k) {
    var cols = 12,
      n = this.keyEls.length;
    if (this.zone === 'box') {
      if (k === 13) return $('txBox').focus();
      if (k === 40) this.zone = 'keys';
    } else if (this.zone === 'suggest') {
      if (k === 37) this.sugIdx = Math.max(0, this.sugIdx - 1);
      else if (k === 39) this.sugIdx = Math.min(this.sugEls.length - 1, this.sugIdx + 1);
      else if (k === 38) this.zone = 'keys';
      else if (k === 13) {
        $('txBox').value = this.suggestions[this.sugIdx].url;
        return this.submit();
      }
    } else if (k >= 65 && k <= 90) this.press(String.fromCharCode(k + 32));
    else if (k >= 48 && k <= 57) this.press(String(k - 48));
    else if (k === 8) this.press('del');
    else if (k === 13) this.press(this.keys[this.keyIdx]);
    else if (k === 37) this.keyIdx = Math.max(0, this.keyIdx - 1);
    else if (k === 39) this.keyIdx = Math.min(n - 1, this.keyIdx + 1);
    else if (k === 38) {
      if (this.keyIdx < cols) this.zone = 'box';
      else this.keyIdx -= cols;
    } else if (k === 40) {
      if (this.keyIdx + cols < n) this.keyIdx += cols;
      else if (this.sugEls.length) this.zone = 'suggest';
    }
    this.paint();
  }
};
/* the system keyboard on the field: OK sends, Back returns to the app's keys */
on($('txBox'), 'keydown', function (e) {
  if (e.keyCode !== 13 && !isRemoteBack(e.keyCode)) return;
  e.preventDefault();
  e.stopPropagation();
  $('txBox').blur();
  if (e.keyCode === 13) return textPanel.submit();
  textPanel.zone = 'keys';
  textPanel.paint();
});
/* an M3U list's address: the server reads it and keeps it for Channels */
function askM3uList(after) {
  textPanel.show({
    title: tx('m3uAdd'),
    hint: tx('m3uAddress'),
    url: true,
    suggest: true,
    done: function (url) {
      toast(tx('saving'));
      postJson(
        '/app/channels/lists',
        { url: url },
        function (j) {
          toast((j && j.message) || tx('m3uFailed'));
          if (after) after(j && j.ok);
        },
        90000
      );
    }
  });
}
// Addons screen.
/* ================= ADDONS =================
   The account's addons, with three buttons on top: the store, adding one by its address, and
   syncing. OK twice on an installed addon removes it. The store shows the community addons not
   installed yet, most popular first, as cards three to a row with a small picture and the whole
   description; one that needs setting up shows a QR code for the phone instead. Changes are made
   on the account (server/addon-store.js), so they show up on the person's other devices too. */
var STORE_TYPES = ['all', 'streams', 'channels', 'subtitles', 'catalogs'];
var addonPanel = {
  idx: 0,
  els: [],
  list: [],
  armed: -1,
  inStore: false,
  enter: function () {
    this.inStore = false;
    this.draw();
    animIn($('aWrap'));
    if (!addons().length) this.syncNow(true);
  },
  /* the three buttons, then the installed addons */
  draw: function () {
    $('aStore').textContent = tx('addonStore');
    $('aAdd').textContent = tx('addAddon');
    $('aSync').textContent = tx('syncAddons');
    $('aTitle').textContent = this.inStore ? tx('addonStore') : 'Addons';
    $('aHelp').textContent = tx('addonsHint');
    $('aBtns').style.display = this.inStore ? 'none' : '';
    $('aClip').style.display = this.inStore ? 'none' : '';
    $('aStoreWrap').style.display = this.inStore ? 'block' : 'none';
    if (this.inStore) return addonStore.draw();
    this.els = [$('aStore'), $('aAdd'), $('aSync')];
    this.idx = Math.min(this.idx, 2);
    this.armed = -1;
    this.list = addons();
    var host = $('aInner');
    host.innerHTML = '';
    for (var i = 0; i < this.list.length; i++) {
      var m = this.list[i].manifest || {},
        d = document.createElement('div'),
        n = document.createElement('div'),
        info = document.createElement('div');
      d.className = 'addon';
      n.className = 'an';
      n.textContent = m.name || m.id || 'Addon';
      info.className = 'ai';
      info.textContent = [m.id || '', m.version || '', (m.types || []).join(' · ')]
        .join('   ')
        .replace(/\s+/g, ' ');
      d.appendChild(n);
      d.appendChild(info);
      host.appendChild(d);
      this.els.push(d);
    }
    if (!this.list.length) {
      var empty = document.createElement('div');
      empty.className = 'stmsg';
      empty.textContent = tx('noAddons');
      host.appendChild(empty);
    }
    this.paint();
  },
  focusTop: function () {
    topNav.active = false;
    this.idx = 0;
    if (this.inStore) addonStore.paint();
    else this.paint();
    topNav.paint();
  },
  paint: function () {
    if (this.inStore) return addonStore.paint();
    setF(this.els, topNav.active ? -1 : this.idx);
    var y = 0;
    if (this.idx > 6) {
      var el = this.els[this.idx];
      if (el) y = Math.max(0, el.offsetTop - 220);
    }
    $('aInner').style.transform = 'translateY(-' + y + 'px)';
    $('aInner').style.webkitTransform = 'translateY(-' + y + 'px)';
  },
  syncNow: function (quiet) {
    var self = this;
    if (!quiet) toast(tx('syncing'));
    syncAddons(function (changed) {
      if (!quiet) toast(changed ? tx('addonsUpdated') : tx('addonsCurrent'));
      if (!self.inStore) self.draw();
      invalidateBoards();
    });
  },
  /* on the account; the addons are synced again after it */
  change: function (url, remove, done) {
    var self = this;
    if (!stremioAddonsAllowed()) return toast(tx('addonsProfileLocked'));
    toast(tx('saving'));
    postJson(
      '/addons/change',
      { authKey: authKey(), url: url, remove: !!remove },
      function (j) {
        if (!j || !j.ok) return toast(tx('addonNotChanged'));
        toast(tx(remove ? 'addonRemoved' : 'addonInstalled'));
        if (done) done();
        self.syncNow(true);
      },
      30000
    );
  },
  /* the address typed, or pasted from the phone (text-panel.js) */
  askAddress: function () {
    var self = this;
    textPanel.show({
      title: tx('addAddon'),
      hint: tx('addonUrlHint'),
      url: true,
      done: function (url) {
        self.change(url);
      }
    });
  },
  activate: function (i) {
    if (this.inStore) return addonStore.activate();
    if (i === 0) {
      this.inStore = true;
      this.draw();
      return addonStore.open();
    }
    if (i === 1) return this.askAddress();
    if (i === 2) return this.syncNow();
    var ad = this.list[i - 3];
    if (!ad) return;
    /* removing asks for a second OK */
    if (this.armed !== i) {
      this.armed = i;
      return toast(tx('removeAddonConfirm'));
    }
    this.change(ad.transportUrl, true);
  },
  back: function () {
    if (qrPanel.open) return qrPanel.close(), true;
    if (!this.inStore) return false;
    this.inStore = false;
    this.draw();
    return true;
  },
  key: function (k) {
    if (qrPanel.open) return qrPanel.close(), true;
    if (this.inStore) return addonStore.key(k);
    var top = this.idx < 3;
    if (k === 40)
      this.idx = top ? Math.min(this.els.length - 1, 3) : Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 38) {
      if (this.idx > 3) this.idx--;
      else if (this.idx >= 3) this.idx = 0;
    } else if (k === 39 && top) this.idx = Math.min(2, this.idx + 1);
    else if (k === 37) {
      if (top && this.idx > 0) this.idx--;
      else topNav.focus();
    } else if (k === 13) return this.activate(this.idx), true;
    this.armed = this.armed === this.idx ? this.armed : -1;
    this.paint();
    return true;
  }
};

/* ---------- the store: chips for the kinds, then cards three to a row ---------- */
var addonStore = {
  type: 'all',
  zone: 'grid',
  chipIdx: 0,
  idx: 0,
  items: [],
  more: false,
  loading: false,
  gen: 0,
  open: function () {
    this.type = 'all';
    this.chipIdx = 0;
    this.load(false);
  },
  /* the installed addons are left out: the server is told which */
  load: function (next) {
    var self = this,
      gen = ++this.gen;
    if (!next) {
      this.items = [];
      this.idx = 0;
      this.zone = 'grid';
    }
    this.loading = true;
    var ids = [],
      have = addons();
    for (var i = 0; i < have.length; i++)
      if (have[i].manifest && have[i].manifest.id) ids.push(have[i].manifest.id);
    this.draw();
    xhrJson(
      '/addons/store?type=' +
        this.type +
        '&skip=' +
        this.items.length +
        '&installed=' +
        encodeURIComponent(ids.join(',')),
      function (j) {
        if (gen !== self.gen) return;
        self.loading = false;
        self.items = self.items.concat((j && j.addons) || []);
        self.more = !!(j && j.more);
        self.draw();
      },
      30000
    );
  },
  picture: function (a) {
    if (a.background) return { src: '/app/img?w=480&u=' + encodeURIComponent(a.background), cover: true };
    if (a.logo) return { src: '/app/img?w=240&u=' + encodeURIComponent(a.logo), cover: false };
    return { src: '/logo.png', cover: false };
  },
  draw: function () {
    var chips = '';
    for (var c = 0; c < STORE_TYPES.length; c++)
      chips += '<span class="schip">' + esc(tx('store_' + STORE_TYPES[c])) + '</span>';
    $('aChips').innerHTML = chips;
    var html = '';
    for (var i = 0; i < this.items.length; i++) {
      var a = this.items[i],
        pic = this.picture(a);
      html +=
        '<div class="scard"><div class="simg' +
        (pic.cover ? ' cover' : '') +
        '"><img src="' +
        esc(pic.src) +
        "\" onerror=\"this.onerror=null;this.src='/logo.png';this.parentNode.className='simg'\"></div>" +
        '<div class="sbody"><div class="sname">' +
        esc(a.name) +
        '</div><div class="smeta">' +
        esc([a.version ? 'v' + a.version : '', (a.types || []).join(' · ')].join('   ')) +
        '</div><div class="sdesc">' +
        esc(a.description || '') +
        '</div><div class="sbtn">' +
        esc(tx(a.configure ? 'storeConfigure' : 'installAddon')) +
        '</div></div></div>';
    }
    if (!this.items.length)
      html = this.loading ? skeletonStore() : '<div class="stmsg">' + esc(tx('storeUnavailable')) + '</div>';
    $('aGrid').innerHTML = html;
    this.paint();
  },
  paint: function () {
    var off = topNav.active;
    setF($('aChips').children, !off && this.zone === 'chips' ? this.chipIdx : -1);
    var chips = $('aChips').children;
    for (var c = 0; c < chips.length; c++) if (STORE_TYPES[c] === this.type) chips[c].className += ' on';
    var cards = $('aGrid').getElementsByClassName('scard');
    setF(cards, !off && this.zone === 'grid' && this.items.length ? this.idx : -1);
    /* the focused row in view */
    var first = cards[this.idx - (this.idx % 3)],
      y = first ? first.offsetTop - cards[0].offsetTop : 0;
    $('aGrid').style.transform = 'translateY(-' + y + 'px)';
    $('aGrid').style.webkitTransform = 'translateY(-' + y + 'px)';
    if (this.more && !this.loading && this.idx >= this.items.length - 6) this.load(true);
  },
  activate: function () {
    if (this.zone === 'chips') {
      this.type = STORE_TYPES[this.chipIdx];
      return this.load(false);
    }
    var a = this.items[this.idx],
      self = this;
    if (!a) return;
    if (a.configure) return qrPanel.show(a.name, tx('storeConfigureHint'), a.configure);
    addonPanel.change(a.url, false, function () {
      self.items.splice(self.idx, 1);
      self.idx = Math.min(self.idx, self.items.length - 1);
      self.draw();
    });
  },
  key: function (k) {
    if (k === 13) return this.activate(), true;
    if (this.zone === 'chips') {
      if (k === 37) {
        if (this.chipIdx > 0) this.chipIdx--;
        else topNav.focus();
      } else if (k === 39) this.chipIdx = Math.min(STORE_TYPES.length - 1, this.chipIdx + 1);
      else if (k === 40 && this.items.length) this.zone = 'grid';
    } else if (k === 39) this.idx = Math.min(this.items.length - 1, this.idx + 1);
    else if (k === 37) {
      if (this.idx % 3) this.idx--;
      else topNav.focus();
    } else if (k === 40) this.idx = Math.min(this.items.length - 1, this.idx + 3);
    else if (k === 38) {
      if (this.idx >= 3) this.idx -= 3;
      else this.zone = 'chips';
    }
    this.paint();
    return true;
  }
};

/* a QR code for the phone (an addon's set-up page), closed by any key */
var qrPanel = {
  open: false,
  show: function (title, hint, url) {
    var self = this;
    xhrJson(
      '/addons/qr?u=' + encodeURIComponent(url),
      function (j) {
        if (!j || !j.svg) return toast(tx('addonNotChanged'));
        $('qrTitle').textContent = title;
        $('qrHint').textContent = hint;
        $('qrCode').innerHTML = j.svg;
        $('qrUrl').textContent = url;
        $('qrPanel').style.display = 'block';
        self.open = true;
      },
      8000
    );
  },
  close: function () {
    this.open = false;
    $('qrPanel').style.display = 'none';
  }
};
// Channels: live channels as IPTV apps show them, the categories on the left and the focused
// category's channels on the right, with what is on now. The server sends the categories first
// and the channels a page at a time (server/app-channels.js); only the rows in view are built, so
// a list of tens of thousands of channels costs the same as a small one.
var channelsView = {
  zone: 'cats',
  cats: [],
  catIdx: 0,
  catTop: 0,
  list: [],
  chIdx: 0,
  chTop: 0,
  more: false,
  loading: false,
  query: '',
  gen: 0,
  badLogos: {},
  enter: function () {
    var self = this;
    this.zone = 'cats';
    this.list = [];
    $('tvTitle').textContent = tx('navChannels');
    $('tvMsg').textContent = '';
    showSkeleton($('tvList'), skeletonChannels());
    xhrJson(
      '/app/channels',
      function (j) {
        if (SCR !== 'tv') return;
        j = j || {};
        var cats = [{ id: 'search', title: tx('channelSearch') }];
        if (j.recent && j.recent.length)
          cats.push({ id: 'recent', title: tx('channelRecent'), count: j.recent.length });
        cats = cats.concat(j.groups || []);
        cats.push({ id: 'add', title: tx('m3uAdd') });
        self.cats = cats;
        var last = lsRaw('tvLastCat', ''),
          any = cats.length > 2,
          at = 1; /* the first category after Search, unless another was chosen before */
        for (var i = 0; i < cats.length; i++) if (cats[i].id === last) at = i;
        self.catIdx = any ? at : cats.length - 1;
        if (!any) $('tvMsg').textContent = j.empty || '';
        $('tvList').innerHTML = '';
        self.paintCats();
        self.choose(false);
      },
      60000
    );
    this.paintCats();
  },
  focusTop: function () {
    topNav.active = false;
    this.zone = 'cats';
    this.paintCats();
    this.paintList();
    topNav.paint();
  },
  /* the channels of the focused category, from the first page (or the next one) */
  choose: function (next) {
    var cat = this.cats[this.catIdx],
      self = this;
    if (!cat || cat.id === 'add' || (cat.id === 'search' && !cat.q)) return;
    if (!next) {
      this.list = [];
      this.chIdx = 0;
      this.chTop = 0;
      this.more = false;
      lsRawSet('tvLastCat', cat.id);
    }
    var gen = ++this.gen;
    this.loading = true;
    this.paintList();
    xhrJson(
      '/app/channels/group?id=' +
        encodeURIComponent(cat.id) +
        '&skip=' +
        this.list.length +
        (cat.q ? '&q=' + encodeURIComponent(cat.q) : ''),
      function (j) {
        if (gen !== self.gen) return;
        self.loading = false;
        self.list = self.list.concat((j && j.channels) || []);
        self.more = !!(j && j.more);
        self.paintList();
      },
      60000
    );
  },
  search: function () {
    var self = this;
    textPanel.show({
      title: tx('channelSearch'),
      done: function (q) {
        /* the results take the search's place in the list */
        self.cats[0] = { id: 'search', title: tx('channelSearch') + ': ' + q, q: q };
        self.catIdx = 0;
        self.paintCats();
        self.choose(false);
        self.zone = 'list';
      }
    });
  },
  rowsIn: function (host, height) {
    return Math.max(4, Math.floor(host.clientHeight / height) || 8);
  },
  paintCats: function () {
    var host = $('tvCats'),
      rows = this.rowsIn(host, host.firstChild ? host.firstChild.offsetHeight + 8 : 74),
      html = '';
    if (this.catIdx < this.catTop) this.catTop = this.catIdx;
    if (this.catIdx >= this.catTop + rows) this.catTop = this.catIdx - rows + 1;
    for (var i = this.catTop; i < Math.min(this.cats.length, this.catTop + rows); i++) {
      var c = this.cats[i],
        f = i === this.catIdx;
      html +=
        '<div class="tvcat' +
        (f ? (this.zone === 'cats' && !topNav.active ? ' f' : ' on') : '') +
        (c.id === 'add' || c.id === 'search' ? ' act' : '') +
        '"><span>' +
        esc(c.title) +
        '</span>' +
        (c.count > 0 ? '<b>' + c.count + '</b>' : '') +
        '</div>';
    }
    host.innerHTML = html;
  },
  logo: function (u) {
    if (!u || this.badLogos[u]) return '';
    return '/app/img?w=120&u=' + encodeURIComponent(u);
  },
  paintList: function () {
    var host = $('tvList'),
      rows = this.rowsIn(host, host.firstChild ? host.firstChild.offsetHeight + 10 : 112),
      html = '',
      now = Date.now();
    if (this.chIdx < this.chTop) this.chTop = this.chIdx;
    if (this.chIdx >= this.chTop + rows) this.chTop = this.chIdx - rows + 1;
    for (var i = this.chTop; i < Math.min(this.list.length, this.chTop + rows); i++) {
      var ch = this.list[i],
        logo = this.logo(ch.logo),
        pct =
          ch.start && ch.end
            ? Math.max(0, Math.min(100, ((now - ch.start) / (ch.end - ch.start)) * 100))
            : -1;
      html +=
        '<div class="tvch' +
        (i === this.chIdx && this.zone === 'list' && !topNav.active ? ' f' : '') +
        '"><div class="tvlogo">' +
        (logo
          ? '<img src="' + esc(logo) + '" data-u="' + esc(ch.logo) + '">'
          : esc((ch.name || '?').charAt(0))) +
        '</div><div class="tvtext"><div class="tvname">' +
        esc(ch.name) +
        '</div>' +
        (ch.now ? '<div class="tvnow">' + esc(ch.now) + '</div>' : '') +
        (pct >= 0 ? '<div class="tvbar"><i style="width:' + pct + '%"></i></div>' : '') +
        (ch.next ? '<div class="tvnext">' + esc(tx('channelNext', ch.next)) + '</div>' : '') +
        '</div></div>';
    }
    if (!this.list.length)
      html = this.loading ? skeletonChannels() : '<div class="tvempty">' + esc(tx('noChannels')) + '</div>';
    host.innerHTML = html;
    /* a logo that does not load is not asked for again */
    var self = this,
      imgs = host.getElementsByTagName('img');
    for (var m = 0; m < imgs.length; m++)
      imgs[m].onerror = function () {
        self.badLogos[this.getAttribute('data-u')] = 1;
        this.parentNode.textContent = '';
      };
    /* the next page comes before the end is reached */
    if (this.more && !this.loading && this.chIdx >= this.list.length - 10) this.choose(true);
  },
  activate: function () {
    var cat = this.cats[this.catIdx],
      self = this;
    if (this.zone === 'cats') {
      if (cat.id === 'search' && !this.list.length) return this.search();
      if (cat.id === 'search' && this.zone === 'cats' && cat.q && !this.list.length) return this.search();
      if (cat.id === 'add')
        return askM3uList(function (ok) {
          if (ok) self.enter();
        });
      if (this.list.length) this.zone = 'list';
      this.paintCats();
      return this.paintList();
    }
    var ch = this.list[this.chIdx];
    if (ch) playChannel(ch, 'beta#tv');
  },
  back: function () {
    if (this.zone !== 'list') return false;
    this.zone = 'cats';
    this.paintCats();
    this.paintList();
    return true;
  },
  key: function (k) {
    if (k === 13) return this.activate();
    if (this.zone === 'cats') {
      var before = this.catIdx;
      if (k === 40) this.catIdx = Math.min(this.cats.length - 1, this.catIdx + 1);
      else if (k === 38) this.catIdx = Math.max(0, this.catIdx - 1);
      else if (k === 39 && this.list.length) this.zone = 'list';
      else if (k === 37) return topNav.focus();
      if (before !== this.catIdx) {
        var self = this;
        /* the channels follow the focus after a short pause, so scrolling stays light */
        clearTimeout(this.chooseT);
        this.chooseT = setTimeout(function () {
          self.choose(false);
        }, 250);
      }
    } else {
      if (k === 40) this.chIdx = Math.min(this.list.length - 1, this.chIdx + 1);
      else if (k === 38) this.chIdx = Math.max(0, this.chIdx - 1);
      else if (k === 37) this.zone = 'cats';
    }
    this.paintCats();
    this.paintList();
  }
};
// A Nuvio Collections folder as Nuvio's apps open it: its cover on top, a tab per source (and
// "All" first, mixing them, when the folder asks for it) over a poster grid that keeps loading.
// A folder set to rows opens as rows instead (boards.js fold).
var folderPage = {
  view: null,
  tabs: [],
  tabIdx: 0,
  zone: 'grid',
  idx: 0,
  els: [],
  cols: 6,
  gen: 0,
  enter: function (folder) {
    var v = folderView(folder);
    this.view = v;
    this.tabs = [];
    if (v.all) this.tabs.push({ title: tx('folderAll'), all: true });
    for (var i = 0; i < v.sources.length; i++)
      this.tabs.push({ source: v.sources[i], title: v.sources[i].title });
    for (var t = 0; t < this.tabs.length; t++) {
      this.tabs[t].items = [];
      this.tabs[t].skip = 0;
      this.tabs[t].ended = false;
    }
    this.tabIdx = 0;
    this.zone = 'grid';
    this.idx = 0;
    $('fdTitle').textContent = v.title;
    var cover = $('fdCover');
    cover.style.display = v.cover ? '' : 'none';
    if (v.cover) cover.src = '/app/img?w=1280&u=' + encodeURIComponent(v.cover);
    $('scrFolder').className = 'scr on' + (v.cover ? ' covered' : '');
    this.drawTabs();
    this.load();
  },
  drawTabs: function () {
    var html = '';
    for (var i = 0; i < this.tabs.length; i++)
      html += '<span class="schip">' + esc(this.tabs[i].title) + '</span>';
    $('fdTabs').innerHTML = html;
  },
  /* the next page of the tab in view; "All" takes the first page of each source, in turn */
  load: function () {
    var tab = this.tabs[this.tabIdx],
      self = this,
      gen = ++this.gen;
    if (!tab || tab.loading || tab.ended) return this.render();
    if (tab.source && tab.source.unavailable) {
      tab.ended = true;
      return this.render();
    }
    tab.loading = true;
    this.render();
    if (!tab.all)
      return xhrJson(discoverPageUrl(tab.source, tab.source.genre, tab.skip), function (j) {
        tab.loading = false;
        var metas = (j && j.metas) || [];
        tab.items = tab.items.concat(metas);
        tab.skip += metas.length;
        tab.ended = !metas.length;
        if (gen === self.gen) self.render();
      });
    var sources = [];
    for (var s = 0; s < this.tabs.length; s++)
      if (this.tabs[s].source && !this.tabs[s].source.unavailable) sources.push(this.tabs[s].source);
    var pages = new Array(sources.length),
      left = sources.length;
    sources.forEach(function (src, si) {
      xhrJson(discoverPageUrl(src, src.genre, 0), function (j) {
        pages[si] = (j && j.metas) || [];
        if (--left) return;
        var seen = {},
          mixed = [];
        for (var row = 0; row < 100; row++)
          for (var p = 0; p < pages.length; p++) {
            var m = pages[p][row];
            if (m && !seen[m.type + ':' + m.id]) {
              seen[m.type + ':' + m.id] = 1;
              mixed.push(m);
            }
          }
        tab.items = mixed;
        tab.loading = false;
        tab.ended = true;
        if (gen === self.gen) self.render();
      });
    });
  },
  render: function () {
    var tab = this.tabs[this.tabIdx] || { items: [] },
      host = $('fdGrid');
    host.innerHTML = '';
    this.els = [];
    for (var i = 0; i < tab.items.length; i++) {
      var c = makeCard(tab.items[i], false, true, false);
      host.appendChild(c);
      this.els.push(c);
    }
    if (!tab.items.length && tab.loading) showSkeleton(host, skeletonGrid());
    else if (!tab.items.length)
      host.innerHTML =
        '<div class="stmsg">' +
        esc(
          tab.source && tab.source.unavailable
            ? tab.source.missing
              ? tx('folderAddonMissing', tab.source.title)
              : tx('folderSourceUnavailable')
            : tx('nothingFound')
        ) +
        '</div>';
    this.idx = Math.min(this.idx, Math.max(0, tab.items.length - 1));
    this.paint();
  },
  focusTop: function () {
    topNav.active = false;
    this.paint();
    topNav.paint();
  },
  paint: function () {
    var off = topNav.active;
    setF($('fdTabs').children, !off && this.zone === 'tabs' ? this.tabIdx : -1);
    var tabs = $('fdTabs').children;
    for (var t = 0; t < tabs.length; t++) if (t === this.tabIdx) tabs[t].className += ' on';
    setF(this.els, !off && this.zone === 'grid' ? this.idx : -1);
    var small = (document.documentElement.clientHeight || 1080) <= 800,
      step = small ? 192 : 288,
      rowH = (small ? 288 : 420) + titleUnderExtra((this.tabs[this.tabIdx] || { items: [] }).items[0]);
    this.cols = Math.max(3, Math.floor((($('fdGridClip').clientWidth || contentWidth()) - 14) / step));
    var row = Math.floor(this.idx / this.cols);
    /* only the rows near the focus load their posters */
    for (var i = 0; i < this.els.length; i++) {
      var imgs = this.els[i].getElementsByTagName('img'),
        near = Math.abs(Math.floor(i / this.cols) - row) <= 1;
      for (var z = 0; z < imgs.length; z++) if (near && imgs[z]._full) imgs[z].src = imgs[z]._full;
    }
    var y = row > 0 ? row * rowH : 0;
    $('fdGrid').style.transform = 'translateY(-' + y + 'px)';
    $('fdGrid').style.webkitTransform = 'translateY(-' + y + 'px)';
    var tab = this.tabs[this.tabIdx];
    if (tab && !tab.ended && !tab.loading && this.idx >= tab.items.length - this.cols * 2) this.load();
  },
  focusedItem: function () {
    var tab = this.tabs[this.tabIdx];
    return tab && this.zone === 'grid' ? tab.items[this.idx] || null : null;
  },
  key: function (k) {
    var tab = this.tabs[this.tabIdx] || { items: [] };
    if (k === 13) {
      if (this.zone === 'tabs') {
        this.zone = 'grid';
        return this.paint();
      }
      var it = tab.items[this.idx];
      if (it) openItem(it);
      return;
    }
    if (this.zone === 'tabs') {
      var before = this.tabIdx;
      if (k === 37) {
        if (this.tabIdx > 0) this.tabIdx--;
        else return topNav.focus();
      } else if (k === 39) this.tabIdx = Math.min(this.tabs.length - 1, this.tabIdx + 1);
      else if (k === 40 && tab.items.length) this.zone = 'grid';
      if (before !== this.tabIdx) {
        this.idx = 0;
        return this.load();
      }
    } else if (k === 39) this.idx = Math.min(tab.items.length - 1, this.idx + 1);
    else if (k === 37) {
      if (this.idx % this.cols) this.idx--;
      else return topNav.focus();
    } else if (k === 40) this.idx = Math.min(tab.items.length - 1, this.idx + this.cols);
    else if (k === 38) {
      if (this.idx >= this.cols) this.idx -= this.cols;
      else this.zone = 'tabs';
    }
    this.paint();
  }
};
// Settings and account screen.
/* ================= SETTINGS + ACCOUNT ================= */
/* Settings in two columns, as the big streaming apps lay them out: the groups on the left and
   the options of the chosen group on the right. Moving through the groups shows their options
   at once; Right or OK goes into them and Left comes back. */
var settings = {
  idx: 0,
  els: [],
  defs: [],
  cats: [],
  catEls: [],
  catIdx: 0,
  zone: 'cats',
  editing: false,
  editOriginal: null,
  enter: function (preserveEdit) {
    if (!preserveEdit) {
      this.editing = false;
      this.editOriginal = null;
    }
    var u = user() || {};
    $('setAcct').getElementsByClassName('em')[0].textContent = u.email || tx('connectedAccount');
    var prem = tx(isNuvioAccount() ? 'nuvioAccountLabel' : 'freeAccount');
    if (u.premium_expire && String(u.premium_expire).indexOf('000') !== 0) {
      var d = new Date(u.premium_expire);
      if (d.getTime() > Date.now()) prem = tx('premiumUntil', d.toLocaleDateString());
    }
    $('setAcct').getElementsByClassName('pl')[0].textContent = prem;
    var oldCats = this.cats;
    this.cats = settingsCategories();
    var keepCat = preserveEdit && oldCats.length ? oldCats[this.catIdx].id : '',
      keepKey = preserveEdit && this.fdefs && this.fdefs[this.idx] ? this.fdefs[this.idx].k : '';
    var catHost = $('setCats');
    catHost.innerHTML = '';
    this.catEls = [];
    for (var c = 0; c < this.cats.length; c++) {
      var el = document.createElement('div');
      el.className = 'setcat' + (this.cats[c].id === 'logout' ? ' out' : '');
      el.textContent = this.cats[c].name;
      if (this.cats[c].id === keepCat) this.catIdx = c;
      catHost.appendChild(el);
      this.catEls.push(el);
    }
    if (!preserveEdit) {
      this.catIdx = 0;
      this.zone = 'cats';
    }
    this.catIdx = Math.min(this.catIdx, this.cats.length - 1);
    this.showCat();
    for (var f = 0; f < this.fdefs.length; f++) if (this.fdefs[f].k === keepKey) this.idx = f;
    this.paint();
    this.showServerAddress();
    animIn($('setWrap'));
  },
  /* the options of the chosen group, as cards; the account card heads the Account group */
  showCat: function () {
    var cat = this.cats[this.catIdx],
      host = $('setItems');
    host.innerHTML = '';
    this.els = [];
    this.fdefs = [];
    this.idx = 0;
    $('setAcct').style.display = cat.id === 'account' || cat.id === 'logout' ? '' : 'none';
    $('setWrap').className = cat.id === 'subtitleLook' ? 'preview' : '';
    this.paintPreview();
    var hd = document.createElement('div');
    hd.className = 'setgrp';
    hd.textContent = cat.name;
    host.appendChild(hd);
    for (var i = 0; i < cat.items.length; i++) {
      var def = cat.items[i],
        d = document.createElement('div'),
        l = document.createElement('div'),
        v = document.createElement('div');
      d.className =
        'set' + (def.action ? ' act' : '') + (def.info ? ' info' : '') + (def.k === '__logout' ? ' out' : '');
      l.className = 'lb';
      l.textContent = def.lb;
      d.appendChild(l);
      v.className = 'vl';
      d.appendChild(v);
      host.appendChild(d);
      this.els.push(d);
      this.fdefs.push(def);
      this.paintValue(i);
    }
    this.paintServerAddress();
    this.paint();
  },
  /* a line of subtitles as the player draws it with what is chosen, above the options of its look */
  paintPreview: function () {
    if (this.cats[this.catIdx].id !== 'subtitleLook') return;
    var line = $('setPreview').getElementsByTagName('span')[0],
      size = parseInt(lsRaw('subtitleSize', '2'), 10);
    line.style.cssText = subtitleCss({
      size: subSizeOf(SIZEPCT[size] ? size : 2),
      color: lsRaw('subsColor', '#ffffff'),
      opacity: lsRaw('subsOpacity', '1'),
      outline: lsRaw('subsOutlineColor', '#000000'),
      outlineWidth: SUB_OUTLINES[lsRaw('subsOutlineWidth', 'normal')]
        ? lsRaw('subsOutlineWidth', 'normal')
        : 'normal',
      shadow: lsRaw('subsShadow', 'false') === 'true',
      background: parseFloat(lsRaw('subsBgStyle', '0')) || 0
    });
    line.textContent = tx('subtitlePreview');
    /* the box stands for the bottom of the screen, where Position moves the line */
    line.parentNode.style.bottom = lsRaw('subsBottom', '8') * 1.5 + '%';
  },
  /* an option that shows or hides others changed: the group again, with the focus where it was */
  redrawCat: function () {
    var idx = this.idx;
    this.cats = settingsCategories();
    this.showCat();
    this.idx = Math.min(idx, this.els.length - 1);
    this.paint();
  },
  /* a switch for on and off, otherwise the chosen value */
  paintValue: function (i) {
    var def = this.fdefs[i],
      v = this.els[i] && this.els[i].getElementsByClassName('vl')[0];
    if (!v || def.action) return;
    if (isSwitch(def)) {
      v.className = 'vl sw' + (lsRaw(def.k, def.d) === 'true' ? ' on' : '');
      v.textContent = '';
    } else v.textContent = this.valLabel(def);
  },
  /* Account from the profile item of the side menu */
  openCategory: function (id) {
    for (var c = 0; c < this.cats.length; c++)
      if (this.cats[c].id === id) {
        this.catIdx = c;
        this.showCat();
        this.zone = 'items';
        topNav.active = false;
        topNav.paint();
        this.paint();
      }
  },
  /* OK on an option: an action runs, a switch flips, anything else starts editing */
  activate: function () {
    var def = this.fdefs[this.idx];
    if (!def) return;
    if (def.action) {
      if (def.k === '__sync') this.syncNow();
      else if (def.k === '__reload') this.reloadNow();
      else this.runAction(def.k);
    } else if (isSwitch(def)) {
      if (!this.cycle(def, 1)) this.paintValue(this.idx);
    } else this.startEdit();
  },
  /* the value of the address row comes from the local server */
  serverAddress: '',
  showServerAddress: function () {
    var self = this;
    xhrJson(
      '/serverconfig',
      function (j) {
        self.serverAddress = (j && j.address) || '';
        self.paintServerAddress();
      },
      3000
    );
  },
  paintServerAddress: function () {
    if (!this.fdefs) return;
    for (var i = 0; i < this.fdefs.length; i++)
      if (this.fdefs[i].k === '__server')
        this.els[i].getElementsByClassName('vl')[0].textContent =
          this.serverAddress.replace(/^https?:\/\//, '') || tx('serverHere');
  },
  syncNow: function () {
    toast(tx('syncing'));
    pullLib(function () {
      invalidateBoards();
    });
    syncAddons(function (changed) {
      toast(changed ? tx('addonsUpdated') : tx('addonsCurrent'));
      if (changed) buildHomeRows(true);
    });
  },
  reloadNow: function () {
    manualRecover();
  },
  /* actions that are not Sync or Reload; the destructive one asks for a second OK */
  runAction: function (k) {
    if (k === '__server') {
      var self = this;
      serverPanel.show(this.serverAddress, function (address) {
        self.serverAddress = address;
        self.paintServerAddress();
      });
    } else if (k === '__diag') this.showDiag();
    else if (k === '__support') this.showSupport();
    else if (k === '__profile') openProfile();
    else if (k === '__rows') rowsPanel.show();
    else if (k === '__m3u') askM3uList();
    else if (k === '__m3uLists') listsPanel.show();
    else if (k === '__logout') this.logout();
    else if (k === '__clearSearches') {
      clearRecentSearches();
      toast(tx('searchesCleared'));
    } else if (k === '__speed') {
      toast(tx('testingConnection'), 12000);
      xhrJson(
        '/speedtest',
        function (j) {
          if (!j || j.latencyMs == null) return toast(tx('connectionFailed', (j && j.error) || '—'), 6000);
          var line = tx('connectionLatency', j.latencyMs);
          if (j.mbps != null) line += '  ·  ' + tx('connectionSpeed', j.mbps, j.host);
          toast(line, 9000);
        },
        20000
      );
    } else if (k === '__clearCache') {
      xhrJson(
        '/clearcache',
        function (j) {
          if (!j) toast(tx('diagUnavailable'));
          else if (j.running) toast(tx('cacheInUse'));
          else toast(j.mb ? tx('cacheCleared', j.mb) : tx('nothingToClear'));
        },
        8000
      );
    } else if (k === '__showNew') {
      var hiddenCount = hiddenNewEpisodes().length;
      showHiddenNewEpisodes();
      toast(hiddenCount ? tx('newEpisodesShown', hiddenCount) : tx('nothingToClear'));
    } else if (k === '__clearCw') {
      if (!this.confirming(k)) return;
      var n = clearContinueWatching();
      toast(n ? tx('cwCleared', n) : tx('nothingToClear'));
    }
  },
  /* true on the second OK within 4 s; the first one turns the value into a prompt */
  confirming: function (k) {
    var row = this.els[this.idx],
      vl = row && row.getElementsByClassName('vl')[0];
    if (this.confirmKey === k && Date.now() < this.confirmUntil) {
      this.confirmKey = '';
      if (vl) vl.textContent = '';
      return true;
    }
    this.confirmKey = k;
    this.confirmUntil = Date.now() + 4000;
    if (vl) {
      vl.textContent = tx('confirmAgain');
      setTimeout(function () {
        vl.textContent = '';
      }, 4000);
    }
    return false;
  },
  /* the diagnostics panel opens under its row; OK again or Back closes it */
  closeDiag: function () {
    var box = $('setDiag');
    if (!box) return false;
    box.parentNode.removeChild(box);
    return true;
  },
  /* the support page as a QR code for the phone, with its address, under its row */
  showSupport: function () {
    if (this.closeDiag()) return;
    var row = this.els[this.idx],
      box = document.createElement('div');
    box.id = 'setDiag';
    box.className = 'setdiag support';
    box.innerHTML = '<img src="/support-qr.svg" alt=""><div><p></p><b>buymeacoffee.com/Alexesmm</b></div>';
    box.getElementsByTagName('p')[0].textContent = tx('supportText');
    row.parentNode.insertBefore(box, row.nextSibling);
  },
  /* Numbers to compare before and after a change, read on the television itself. */
  showDiag: function () {
    if (this.closeDiag()) return;
    var row = this.els[this.idx],
      box = document.createElement('div');
    box.id = 'setDiag';
    box.className = 'setdiag';
    row.parentNode.insertBefore(box, row.nextSibling);
    box.textContent = tx('diagLoading');
    var heap =
        window.performance && performance.memory
          ? Math.round(performance.memory.usedJSHeapSize / 1048576)
          : '—',
      home = window.__SC_HOME_LOAD_MS__ ? (window.__SC_HOME_LOAD_MS__ / 1000).toFixed(1) : '—',
      shown = window.__SC_VISIBLE_MS__ ? (window.__SC_VISIBLE_MS__ / 1000).toFixed(1) : '—';
    xhrJson(
      '/diag',
      function (j) {
        if (!j || !j.server) {
          box.textContent = tx('diagUnavailable');
          return;
        }
        var lines = [
          tx('diagServer', j.server.rssMb, j.server.heapMb, j.uptimeMin),
          tx('diagTv', j.system.availableMb, j.system.totalMb, j.load),
          j.disk ? tx('diagDisk', j.disk.freeMb, j.disk.totalMb) : '',
          tx('diagStreaming', diagStreamingState(j)),
          j.nativeProbe ? 'Native code: ' + j.nativeProbe : '',
          tx('diagInterface', heap, shown, home),
          tx('diagPeak', j.peakRssMb, j.minAvailableMb),
          smoothnessLine()
        ];
        var events = j.events || [];
        lines.push(events.length ? tx('diagRecent') : tx('diagNoProblems'));
        for (var ev = 0; ev < events.length && ev < 5; ev++) lines.push(diagEventLine(events[ev]));
        box.textContent = '';
        for (var i = 0; i < lines.length; i++) {
          if (!lines[i]) continue;
          var line = document.createElement('div');
          line.textContent = lines[i];
          box.appendChild(line);
        }
      },
      5000
    );
  },
  valLabel: function (def) {
    return settingValueLabel(def) + '  ›';
  },
  cycle: function (def, dir) {
    var cur = lsRaw(def.k, def.d),
      ci = 0;
    for (var i = 0; i < def.opts.length; i++) if (def.opts[i][0] === cur) ci = i;
    ci = (ci + dir + def.opts.length) % def.opts.length;
    storeSetting(def, def.opts[ci][0]);
    if (def.k === 'uiTextSize') applyTextSize();
    if (def.k === 'uiLook') lookChosen();
    this.paintPreview();
    if (def.k === 'enableDefaultAudioTrack') {
      this.redrawCat();
      return true;
    }
    if (def.k === 'uiMode' || def.k === UI_LANG_KEY) {
      if (def.k === UI_LANG_KEY) setUILanguage(def.opts[ci][0]);
      this.enter(true);
      return true;
    }
    /* the server chooses where torrents go */
    if (def.k === 'torrentsOnUsb')
      xhrJson('/torrentplace?usb=' + (def.opts[ci][0] === 'true' ? '1' : '0'), function () {}, 5000);
    return false;
  },
  startEdit: function () {
    var def = this.fdefs[this.idx];
    if (!def || def.action) return;
    this.editing = true;
    this.editOriginal = { k: def.k, v: lsRaw(def.k, def.d) };
    this.paint();
  },
  finishEdit: function () {
    this.editing = false;
    this.editOriginal = null;
    this.paint();
  },
  cancelEdit: function () {
    if (!this.editing) return;
    var old = this.editOriginal,
      idx = this.idx;
    this.editing = false;
    this.editOriginal = null;
    if (old) {
      lsRawSet(old.k, old.v);
      if (old.k === UI_LANG_KEY) {
        setUILanguage(old.v);
        this.enter(true);
      } else this.paintValue(idx);
      this.paintPreview();
    }
    this.paint();
  },
  logout: function () {
    toast(tx('signingOut'));
    signOut();
    setTimeout(function () {
      location.reload();
    }, 400);
  },
  focusTop: function () {
    this.editing = false;
    this.editOriginal = null;
    this.zone = 'cats';
    this.paint();
  },
  paint: function () {
    var onCats = !topNav.active && this.zone === 'cats';
    for (var g = 0; g < this.catEls.length; g++)
      this.catEls[g].className =
        'setcat' +
        (this.cats[g].id === 'logout' ? ' out' : '') +
        (g === this.catIdx ? (onCats ? ' f' : ' cur') : '');
    setF(this.els, topNav.active || this.zone !== 'items' ? -1 : this.idx);
    for (var c = 0; c < this.els.length; c++)
      this.els[c].className =
        this.els[c].className.replace(/ ?\bediting\b/, '') +
        (this.editing && c === this.idx ? ' editing' : '');
    if ($('setHint')) $('setHint').textContent = tx(this.editing ? 'settingsEditing' : 'settingsHint');
    var el = this.els[this.idx],
      y = 0,
      /* the focus stops at this height of the screen, whatever its resolution */
      stop = Math.round($('setPane').clientHeight * 0.63);
    if (this.zone === 'items' && el && el.offsetTop > stop) y = el.offsetTop - stop;
    $('setInner').style.transform = 'translateY(-' + y + 'px)';
    $('setInner').style.webkitTransform = 'translateY(-' + y + 'px)';
  },
  key: function (k) {
    var def = this.fdefs[this.idx];
    if (this.editing) {
      if ((k === 37 || k === 39) && def && !def.action) {
        if (!this.cycle(def, k === 39 ? 1 : -1)) this.paintValue(this.idx);
      } else if (k === 13) this.finishEdit();
      this.paint();
      return true;
    }
    if (this.zone === 'cats') {
      if (k === 40 || k === 38) {
        var next = Math.max(0, Math.min(this.cats.length - 1, this.catIdx + (k === 40 ? 1 : -1)));
        if (next !== this.catIdx) {
          this.catIdx = next;
          this.showCat();
        }
      } else if (k === 37) {
        topNav.focus();
        return true;
      } else if (k === 39 || k === 13) this.zone = 'items';
      this.paint();
      return true;
    }
    if (k === 40) this.idx = Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 38) {
      if (this.idx > 0) this.idx--;
    } else if (k === 37) this.zone = 'cats';
    else if (k === 13 && def) {
      this.activate();
      return true;
    }
    this.paint();
    return true;
  }
};
window.__SC_PAINT_SUBTITLE_PREVIEW__ = function () {
  settings.paintPreview();
};
// Typing the streaming server address with the remote.
/* Letters, digits and what an address needs, ten to a row; below them delete, clear, back
   to the server on this TV, and test and save. The number keys of the remote type too. */
var SERVER_KEYS = '1234567890abcdefghijklmnopqrstuvwxyz.:-/'.split('');
var serverPanel = {
  open: false,
  busy: false,
  text: '',
  idx: 0,
  els: [],
  actions: ['serverDelete', 'serverClear', 'serverUseTv', 'serverSave'],
  done: null,
  show: function (current, done) {
    this.open = true;
    this.busy = false;
    this.text = String(current || '').replace(/^http:\/\//, '');
    this.done = done;
    this.idx = 0;
    this.build();
    $('serverPanel').style.display = 'block';
    this.status(tx('serverHint'));
    this.paint();
  },
  build: function () {
    var host = $('srvKeys'),
      self = this;
    host.innerHTML = '';
    this.els = [];
    $('srvTitle').textContent = tx('serverTitle');
    function add(label, wide) {
      var b = document.createElement('div');
      b.className = 'srvkey' + (wide ? ' srvact' : '');
      b.textContent = label;
      host.appendChild(b);
      self.els.push(b);
    }
    for (var i = 0; i < SERVER_KEYS.length; i++) add(SERVER_KEYS[i], false);
    for (var a = 0; a < this.actions.length; a++) add(tx(this.actions[a]), true);
  },
  status: function (text) {
    $('srvStatus').textContent = text;
  },
  paint: function () {
    /* a long address keeps its end in view, where the typing happens */
    $('srvValue').textContent = this.text.length > 40 ? '…' + this.text.slice(-39) : this.text || ' ';
    setF(this.els, this.idx);
  },
  close: function () {
    this.open = false;
    $('serverPanel').style.display = 'none';
  },
  press: function (i) {
    if (this.busy) return;
    if (i < SERVER_KEYS.length) {
      this.type(SERVER_KEYS[i]);
    } else {
      var action = this.actions[i - SERVER_KEYS.length];
      if (action === 'serverDelete') this.text = this.text.slice(0, -1);
      else if (action === 'serverClear') this.text = '';
      else if (action === 'serverUseTv') this.submit('');
      else if (action === 'serverSave') this.submit(this.text);
    }
    this.paint();
  },
  type: function (ch) {
    if (this.busy || this.text.length >= 120) return;
    this.text += ch;
    this.status(tx('serverHint'));
  },
  submit: function (address) {
    var self = this;
    this.busy = true;
    this.status(tx('serverTesting'));
    postJson(
      '/serverconfig',
      { address: address },
      function (j) {
        self.busy = false;
        if (!self.open) return;
        if (j && j.ok) {
          self.close();
          toast(j.address ? tx('serverSaved') : tx('serverLocal'));
          if (self.done) self.done(j.address);
          return;
        }
        var why = j && j.err;
        self.status(
          tx(why === 'invalid' ? 'serverInvalid' : why === 'disk' ? 'serverDisk' : 'serverUnreachable')
        );
      },
      10000
    );
  },
  /* rows of ten over a row of four wider keys */
  key: function (k) {
    var n = SERVER_KEYS.length,
      i = this.idx;
    if (k >= 48 && k <= 57) {
      this.type(String(k - 48));
    } else if (k === 13) {
      this.press(i);
      return;
    } else if (k === 37) {
      if (i < n ? i % 10 > 0 : i > n) this.idx = i - 1;
    } else if (k === 39) {
      if (i < n ? i % 10 < 9 : i < n + this.actions.length - 1) this.idx = i + 1;
    } else if (k === 38) {
      if (i >= n) this.idx = n - 10 + Math.floor(((i - n) * 10) / this.actions.length);
      else if (i >= 10) this.idx = i - 10;
    } else if (k === 40) {
      if (i < n - 10) this.idx = i + 10;
      else if (i < n) this.idx = n + Math.floor(((i - (n - 10)) * this.actions.length) / 10);
    }
    this.paint();
  }
};
window.__SC_SERVER_PANEL__ = serverPanel;
// Login screen: QR pairing and email sign-in.
/* ================= LOGIN (standalone: QR + email) ================= */
var login = {
  zone: 'email',
  poll: null,
  started: false,
  polling: false,
  suspended: false,
  qrCode: '',
  pollGen: 0,
  statusKey: 'generatingCode',
  /* which account: 'stremio', or 'nuvio' (experimental, nuvio-account.js on the server) */
  provider: 'stremio',
  enter: function () {
    var self = this,
      email = $('lgEmail'),
      pass = $('lgPass'),
      lang = $('lgLang');
    if (lang && !lang._wired) {
      lang._wired = true;
      on(
        lang,
        'click',
        function () {
          self.chooseLanguage();
        },
        false
      );
    }
    var prov = $('lgProv');
    if (prov && !prov._wired) {
      prov._wired = true;
      on(
        prov,
        'click',
        function (e) {
          var spans = prov.getElementsByTagName('span');
          self.setProvider(e && e.target === spans[1] ? 'nuvio' : 'stremio');
        },
        false
      );
    }
    if (email && !email._wired) {
      email._wired = true;
      var wire = function (el, next) {
        if (!el) return;
        on(
          el,
          'keydown',
          function (e) {
            if (e.keyCode === 13 || e.keyCode === 40 || e.keyCode === 65376) {
              e.preventDefault();
              e.stopPropagation();
              el.blur();
              self.zone = next;
              self.paint();
            } else if (isRemoteBack(e.keyCode) || e.keyCode === 65385) {
              e.preventDefault();
              e.stopPropagation();
              el.blur();
              self.paint();
            }
          },
          true
        );
      };
      wire(email, 'pass');
      wire(pass, 'btn');
    }
    this.paint();
    this.setStatus(this.statusKey);
    /* chosen at the first start of 4.0 (setup.js): the form opens on Nuvio */
    if (lsRaw('loginProvider', '') === 'nuvio') {
      lsRawSet('loginProvider', '');
      this.provider = 'stremio';
      this.setProvider('nuvio');
      return;
    }
    this.startQr();
  },
  setStatus: function (key) {
    this.statusKey = key;
    var el = $('lgStat');
    if (el) {
      el.textContent = tx(key);
      el.className =
        key === 'generatingCode' ||
        key === 'waitingPhone' ||
        key === 'signingIn' ||
        key === 'accountConnected'
          ? 'loading'
          : '';
    }
  },
  /* the list of languages; the screen is drawn again in the one chosen */
  chooseLanguage: function () {
    var self = this;
    languagePanel.show(function () {
      self.setStatus(self.statusKey);
      self.paint();
    });
  },
  startQr: function () {
    if (this.qrCode) {
      this.schedulePoll(this.pollGen);
      return;
    }
    if (this.started) return;
    this.started = true;
    this.suspended = false;
    var self = this,
      gen = ++this.pollGen;
    /* Nuvio: the local server asks Nuvio for a code and draws its QR (nuvio-account.js, qr.js) */
    if (this.provider === 'nuvio')
      return xhrJson(
        '/nuvioqr',
        function (j) {
          if (self.pollGen !== gen) return;
          if (!j || !j.id) {
            self.started = false;
            self.setStatus('qrUnavailable');
            return;
          }
          self.qrCode = j.id;
          self.qrEvery = j.interval * 1000;
          $('lgQrImg').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(j.qr);
          $('lgCode').textContent = j.code;
          self.setStatus('waitingPhone');
          self.schedulePoll(gen);
        },
        20000
      );
    xhrJson('https://link.stremio.com/api/create', function (j) {
      if (self.pollGen !== gen) return;
      if (!j || !j.code) {
        self.started = false;
        self.setStatus('qrUnavailable');
        self.explainNoConnection(gen);
        return;
      }
      self.qrCode = j.code;
      $('lgQrImg').src = j.qrcode;
      $('lgCode').textContent = j.code;
      self.setStatus('waitingPhone');
      self.schedulePoll(gen);
    });
  },
  /* the QR code or sign-in got no answer: when Stremio is unreachable, say so and how to fix it */
  explainNoConnection: function (gen) {
    var self = this;
    checkConnection(function (code) {
      if (!code || gen !== self.pollGen || SCR !== 'login') return;
      self.setStatus('noConnectionShort');
      $('lgErr').textContent = tx('noConnection', code);
    });
  },
  schedulePoll: function (gen) {
    var self = this;
    if (this.suspended || !this.qrCode || this.poll || this.polling || gen !== this.pollGen) return;
    this.poll = setTimeout(
      function () {
        self.poll = null;
        self.pollOnce(gen);
      },
      this.provider === 'nuvio' ? this.qrEvery || 3000 : 2500
    );
  },
  pollOnce: function (gen) {
    if (this.suspended || this.polling || gen !== this.pollGen || !this.qrCode) return;
    this.polling = true;
    var self = this;
    if (this.provider === 'nuvio')
      return xhrJson(
        '/nuvioqrpoll?id=' + encodeURIComponent(this.qrCode),
        function (r) {
          if (gen !== self.pollGen) return;
          self.polling = false;
          if (r && r.result && r.result.authKey) return self.finish(r.result.authKey, r.result.user);
          /* a code that ran out is replaced by a new one */
          if (r && (r.status === 'expired' || r.status === 'used' || r.status === 'cancelled')) {
            self.stopQr();
            return self.startQr();
          }
          self.schedulePoll(gen);
        },
        20000
      );
    xhrJson(
      'https://link.stremio.com/api/read?code=' + encodeURIComponent(this.qrCode),
      function (r) {
        if (gen !== self.pollGen) return;
        self.polling = false;
        var ak = r && r.result && (r.result.authKey || r.result.auth_key);
        if (ak) {
          self.finish(ak);
          return;
        }
        self.schedulePoll(gen);
      },
      10000
    );
  },
  suspendQr: function () {
    this.suspended = true;
    if (this.poll) {
      clearTimeout(this.poll);
      this.poll = null;
    }
  },
  resumeQr: function () {
    this.suspended = false;
    if (this.qrCode) this.schedulePoll(this.pollGen);
    else this.startQr();
  },
  stopQr: function () {
    if (this.poll) {
      clearTimeout(this.poll);
      this.poll = null;
    }
    this.polling = false;
    this.started = false;
    this.qrCode = '';
    this.pollGen++;
  },
  /* the QR code and the form follow the account chosen */
  setProvider: function (provider) {
    if (provider === this.provider) return;
    this.provider = provider;
    this.stopQr();
    $('lgQrImg').removeAttribute('src');
    $('lgCode').textContent = '';
    this.setStatus('generatingCode');
    this.startQr();
    $('lgErr').textContent = '';
    this.paint();
  },
  doEmail: function () {
    var email = $('lgEmail'),
      pass = $('lgPass');
    if (!email || !pass) {
      $('lgErr').textContent = tx('usePhoneCode');
      return;
    }
    var em = email.value,
      pw = pass.value;
    if (!em || !pw) {
      $('lgErr').textContent = tx('enterCredentials');
      return;
    }
    $('lgErr').textContent = '';
    toast(tx('signingIn'));
    var self = this;
    var body = { email: em, password: pw };
    if (this.provider === 'nuvio') body.provider = 'nuvio';
    postJson(API + '/api/login', body, function (r) {
      var res = r && r.result;
      if (!res || !res.authKey) {
        $('lgErr').textContent = (r && r.error && r.error.message) || tx('signInFailed');
        if (!r) self.explainNoConnection(self.pollGen);
        return;
      }
      self.finish(res.authKey, res.user);
    });
  },
  finish: function (ak, user) {
    this.stopQr();
    this.setStatus('accountConnected');
    completeSignIn(ak, user, function (nuvio) {
      /* a Nuvio account first asks whose profile this is */
      if (nuvio) profilePanel.show(ak, reloadWithProfile);
      else location.reload();
    });
  },
  paint: function () {
    var email = $('lgEmail'),
      pass = $('lgPass'),
      button = $('lgBtn'),
      lang = $('lgLang');
    if (lang) lang.className = this.zone === 'lang' ? 'f' : '';
    var prov = $('lgProv');
    if (prov) {
      prov.className = this.zone === 'prov' ? 'f' : '';
      prov.innerHTML =
        '<span class="' +
        (this.provider === 'stremio' ? 'on' : '') +
        '">Stremio</span><span class="' +
        (this.provider === 'nuvio' ? 'on' : '') +
        '">' +
        esc(tx('providerNuvio')) +
        '</span>';
    }
    if (email) email.className = 'lgin' + (this.zone === 'email' ? ' f' : '');
    if (pass) pass.className = 'lgin' + (this.zone === 'pass' ? ' f' : '');
    if (button) button.className = this.zone === 'btn' ? 'f' : '';
  },
  key: function (k) {
    if (this.zone === 'lang') {
      if (k === 13) this.chooseLanguage();
      else if (k === 40) {
        this.zone = 'prov';
        this.paint();
      }
      return true;
    }
    if (this.zone === 'prov') {
      if (k === 37) this.setProvider('stremio');
      else if (k === 39) this.setProvider('nuvio');
      else if (k === 13) this.setProvider(this.provider === 'nuvio' ? 'stremio' : 'nuvio');
      else if (k === 40 || k === 38) {
        this.zone = k === 40 ? 'email' : 'lang';
        this.paint();
      }
      return true;
    }
    if (k === 40) {
      this.zone = this.zone === 'email' ? 'pass' : this.zone === 'pass' ? 'btn' : 'btn';
      this.paint();
    } else if (k === 38) {
      this.zone = this.zone === 'btn' ? 'pass' : this.zone === 'pass' ? 'email' : 'prov';
      this.paint();
    } else if (k === 13) {
      if (this.zone === 'email') {
        var email = $('lgEmail');
        if (email && email.focus) email.focus();
      } else if (this.zone === 'pass') {
        var pass = $('lgPass');
        if (pass && pass.focus) pass.focus();
      } else this.doEmail();
    }
    return true;
  }
};
// Idle tracking and LG Magic Remote pointer navigation.
/* ================= keys / back / idle ================= */
var lastIn = Date.now();
function idleTouch() {
  lastIn = Date.now();
  if (bodyHas('idle') || bodyHas('trailer')) {
    bodyRemove('idle');
    bodyRemove('trailer');
    stopIdleTrailer();
  }
}
function pointerIndex(target, list) {
  for (var n = target; n && n !== document.body; n = n.parentNode) {
    for (var i = 0; i < list.length; i++) if (list[i] === n) return i;
  }
  return -1;
}
function pointerBoard(target, board, activate) {
  if (!board) return false;
  for (var r = 0; r < board.rows.length; r++) {
    var row = board.rows[r],
      i = pointerIndex(target, row.cardEls || []);
    if (i < 0) continue;
    board.rowIdx = r;
    board.top = false;
    row.col = i;
    board.paint();
    board.hero();
    if (activate && row.items[i]) openItem(row.items[i]);
    return true;
  }
  return false;
}
function pointerUI(target, activate) {
  var i;
  if (serverPanel.open) {
    i = pointerIndex(target, serverPanel.els);
    if (i >= 0) {
      serverPanel.idx = i;
      serverPanel.paint();
      if (activate) serverPanel.press(i);
    }
    return true;
  }
  if (languagePanel.open) {
    i = pointerIndex(target, languagePanel.els);
    if (i >= 0) {
      languagePanel.idx = i;
      setF(languagePanel.els, i);
      if (activate) languagePanel.choose(i);
    }
    return true;
  }
  if (profilePanel.open) {
    if (profilePanel.mode === 'pin') {
      i = pointerIndex(target, profilePanel.pinEls);
      if (i >= 0 && i !== PIN_EMPTY) {
        profilePanel.pinKey = i;
        profilePanel.paint();
        if (activate) profilePanel.pinPress(i);
      }
      return true;
    }
    i = profilePanel.mode === 'pick' ? pointerIndex(target, profilePanel.els) : -1;
    if (i >= 0) {
      profilePanel.zone = 'row';
      profilePanel.idx = i;
      profilePanel.paint();
      if (activate) profilePanel.choose(i);
    }
    return true;
  }
  if (setupPanel.open) {
    i = pointerIndex(target, setupPanel.els);
    if (i >= 0) {
      setupPanel.idx = i;
      setF(setupPanel.els, i);
      if (activate) setupPanel.choose(i);
    }
    return true;
  }
  if (episodeJump.open) {
    i = pointerIndex(target, episodeJump.els);
    if (i >= 0) {
      episodeJump.idx = i;
      episodeJump.paint();
      if (activate) episodeJump.press(i);
    }
    return true;
  }
  if (cwMenu.open) {
    i = pointerIndex(target, cwMenu.els);
    if (i < 0) return false;
    cwMenu.idx = i;
    cwMenu.paint();
    if (activate && cwMenu.acts[i]) cwMenu.acts[i]();
    return true;
  }
  if (streamsUI.open) {
    if (pointerIndex(target, [$('stBest')]) === 0) {
      streamsUI.zone = 'best';
      streamsUI.paint();
      if (activate) streamsUI.chooseBest();
      return true;
    }
    if (target && target.id === 'stLang') {
      streamsUI.zone = 'lang';
      streamsUI.paint();
      if (activate) streamsUI.chooseLang();
      return true;
    }
    i = pointerIndex(target, streamsUI.chipEls);
    if (i >= 0) {
      streamsUI.zone = 'chips';
      streamsUI.chipIdx = i;
      streamsUI.paint();
      if (activate) {
        streamsUI.filter = streamsUI.chips[i];
        streamsUI.refilter();
      }
      return true;
    }
    i = pointerIndex(target, streamsUI.addonEls);
    if (i >= 0) {
      streamsUI.zone = 'addons';
      streamsUI.addonIdx = i;
      if (activate) {
        streamsUI.addonFilter = streamsUI.addons[i];
        streamsUI.refilter();
      } else streamsUI.paint();
      return true;
    }
    i = pointerIndex(target, streamsUI.els);
    if (i < 0) return false;
    streamsUI.zone = 'list';
    streamsUI.idx = i;
    streamsUI.moved = true;
    streamsUI.paint();
    if (activate) streamsUI.choose();
    return true;
  }
  i = pointerIndex(target, chips);
  if (i >= 0) {
    if (activate) topNav.chooseSection(i);
    else {
      topNav.idx = i;
      topNav.active = true;
      topNav.paint();
    }
    return true;
  }
  /* something of the screen pointed at takes the focus from the side menu, which closes */
  var menuOpen = topNav.active;
  topNav.active = false;
  var hit = pointerScreen(target, activate);
  if (!hit) topNav.active = menuOpen;
  else if (menuOpen) topNav.paint();
  return hit;
}
function pointerScreen(target, activate) {
  var i, r, row, def;
  if (SCR === 'login') {
    if (target === $('lgBtn') || target.parentNode === $('lgBtn')) {
      login.zone = 'btn';
      login.paint();
      if (activate) login.doEmail();
      return true;
    }
    return false;
  }
  if (BOARD_SCR[SCR] && pointerBoard(target, curBoard(), activate)) return true;
  if (SCR === 'disc') {
    i = pointerIndex(target, disc.optionEls);
    if (i >= 0) {
      disc.zone = 'filters';
      disc.optionIdx = i;
      disc.paint();
      if (activate) disc.selectFilter();
      return true;
    }
    i = pointerIndex(target, disc.filterEls);
    if (i >= 0) {
      disc.zone = 'filters';
      disc.filterIdx = i;
      disc.paint();
      if (activate) {
        if (disc.filterOpen) disc.closeFilter();
        else disc.openFilter();
      }
      return true;
    }
    i = pointerIndex(target, disc.els);
    if (i >= 0) {
      /* the cards on screen start at the window's first title */
      i += disc.base || 0;
      disc.zone = 'grid';
      disc.idx = i;
      disc.paint();
      if (activate && disc.items[i]) openItem(disc.items[i]);
      return true;
    }
  }
  if (SCR === 'sim') {
    i = pointerIndex(target, similar.els);
    if (i >= 0) {
      similar.idx = i;
      similar.paint();
      if (activate && similar.items[i])
        goScr('detail', {
          type: similar.items[i].type,
          id: similar.items[i].id,
          vid: null,
          preview: similar.items[i]
        });
      return true;
    }
  }
  if (SCR === 'detail') {
    i = pointerIndex(target, detail.btnEls);
    if (i >= 0) {
      detail.zone = 'btns';
      detail.btnIdx = i;
      detail.paint();
      if (activate && detail.btnActs[i]) detail.btnActs[i]();
      return true;
    }
    i = pointerIndex(target, detail.seasonEls);
    if (i >= 0) {
      detail.zone = 'seasons';
      detail.seasonControlIdx = i;
      detail.paint();
      if (activate && detail.seasonActs[i]) {
        detail.seasonActs[i]();
        detail.paint();
      }
      return true;
    }
    i = pointerIndex(target, detail.epEls);
    if (i >= 0) {
      detail.zone = 'eps';
      detail.epIdx = i;
      detail.paint();
      if (activate && detail.eps[i]) detail.openStreams(detail.eps[i].id);
      return true;
    }
  }
  if (SCR === 'search') {
    i = pointerIndex(target, search.keyEls);
    if (i >= 0) {
      search.zone = 'keys';
      search.keyIdx = i;
      if (activate) search.press(SEARCH_KEYS[i]);
      search.paint();
      return true;
    }
    i = pointerIndex(target, search.recentEls);
    if (i >= 0) {
      search.zone = 'recent';
      search.recentIdx = i;
      search.paint();
      if (activate) search.runRecent(i);
      return true;
    }
    for (r = 0; r < search.rows.length; r++) {
      row = search.rows[r];
      i = pointerIndex(target, row.cardEls || []);
      if (i >= 0) {
        search.zone = 'rows';
        search.rowIdx = r;
        row.col = i;
        search.paint();
        if (activate && row.items[i]) openItem(row.items[i]);
        return true;
      }
    }
  }
  if (SCR === 'addons') {
    i = pointerIndex(target, addonPanel.els);
    if (i >= 0) {
      addonPanel.idx = i;
      addonPanel.paint();
      if (activate) addonPanel.activate(i);
      return true;
    }
  }
  if (SCR === 'set' && !settings.editing) {
    i = pointerIndex(target, settings.catEls);
    if (i >= 0) {
      if (i !== settings.catIdx) {
        settings.catIdx = i;
        settings.showCat();
      }
      settings.zone = 'cats';
      settings.paint();
      return true;
    }
  }
  if (SCR === 'set') {
    i = pointerIndex(target, settings.els);
    if (i >= 0) {
      if (!settings.editing || settings.idx === i) {
        settings.idx = i;
        settings.zone = 'items';
        settings.paint();
      }
      if (activate) {
        def = settings.fdefs[i];
        if (!settings.editing) settings.activate();
        else if (settings.idx === i) {
          if (!settings.cycle(def, 1)) settings.paintValue(i);
          settings.paint();
        }
      }
      return true;
    }
  }
  return false;
}
var pointerHoverTimer = null,
  pointerHoverTarget = null;
/* Settings can turn the Magic Remote pointer off: a light touch of the remote then moves nothing */
function pointerOff() {
  return lsRaw('pointer', 'on') === 'off';
}
function queuePointerHover(target) {
  pointerHoverTarget = target;
  if (pointerHoverTimer) clearTimeout(pointerHoverTimer);
  pointerHoverTimer = setTimeout(function () {
    var next = pointerHoverTarget;
    pointerHoverTimer = null;
    pointerHoverTarget = null;
    if (next) pointerUI(next, false);
  }, 140);
}
/* moving the Magic Remote means someone is there: the screensaver waits again, or ends */
on(
  document,
  'mousemove',
  function () {
    idleTouch();
    if (saverOn()) hideSaver();
  },
  false
);
on(
  document,
  'mouseover',
  function (e) {
    if (!pointerOff() && !movedByWheel(e)) queuePointerHover(e.target);
  },
  false
);
on(
  document,
  'click',
  function (e) {
    if (pointerHoverTimer) {
      clearTimeout(pointerHoverTimer);
      pointerHoverTimer = null;
    }
    pointerHoverTarget = null;
    /* a click while the screensaver shows only ends it, like a key */
    if (pointerOff() || saverOn()) {
      hideSaver();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    idleTouch();
    if (pointerUI(e.target, true)) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  false
);
wheelToKeys(function () {
  return !pointerOff();
});
/* idle trailer: after 10s the UI melts away; the focused title's trailer plays
   muted (no subs) behind the artwork, and once it's actually rolling the whole
   foreground fades to 0. 360p to stay easy on RAM; any key kills it instantly. */
// Muted background trailer shown after the remote has been idle.
var bgv = null;
function stopIdleTrailer() {
  if (!bgv) return;
  var el = bgv;
  bgv = null;
  try {
    el.pause();
    el.removeAttribute('src');
    el.load();
  } catch (e) {}
  if (el.parentNode) el.parentNode.removeChild(el);
}
function idleMeta(cb) {
  if (SCR === 'detail' && detail.meta) {
    cb(detail.meta);
    return;
  }
  if (SCR === 'disc') {
    var dit = disc.focusedItem();
    if (dit) {
      getMeta(dit.type, dit.id, cb);
      return;
    }
  }
  var b = curBoard();
  if (b) {
    var it = b.focusedItem();
    if (it) {
      getMeta(it.type, it.id, cb);
      return;
    }
  }
  cb(null);
}
function startIdleTrailer() {
  if (bgv) return;
  if (!HAS_MEDIA_TOOLS || lsRaw('bgTrailer', 'false') !== 'true' || uiLook() === 'light')
    return; /* Off by default on the low-memory 2019 TV */
  idleMeta(function (m) {
    if (!m) return;
    var t = trailerIdOf(m);
    if (!t) return;
    xhrJson(
      '/yt?v=' + encodeURIComponent(t) + '&lq=1',
      function (j) {
        if (!j || !j.url || !bodyHas('idle') || bgv) return;
        var el = document.createElement('video');
        el.id = 'bgv';
        el.autoplay = true;
        /* Keep previews unobtrusive and cheap; the user can still open a full trailer. */
        el.muted = true;
        el.volume = 0;
        /* once playing, fade the foreground fully away (adds the .trailer class) */
        on(el, 'playing', function () {
          if (bgv === el) {
            el.className = 'on';
            if (bodyHas('idle')) bodyAdd('trailer');
          }
        });
        on(el, 'ended', function () {
          if (bgv === el) stopIdleTrailer();
        });
        on(el, 'error', function () {
          if (bgv === el) stopIdleTrailer();
        });
        el.src = j.url;
        var shade = $('bgshade');
        shade.parentNode.insertBefore(el, shade);
        bgv = el;
      },
      14000
    );
  });
}
setInterval(function () {
  var browsing = SCR === 'home' || SCR === 'detail' || SCR === 'disc' || SCR === 'lib';
  var idle =
    Date.now() - lastIn > 12000 &&
    browsing &&
    !streamsUI.open &&
    !cwMenu.open &&
    document.activeElement !== $('sBox') &&
    $('boot').style.display === 'none';
  var has = bodyHas('idle');
  if (idle && !has) {
    bodyAdd('idle');
    startIdleTrailer();
  } else if (!idle && has) {
    bodyRemove('idle');
    bodyRemove('trailer');
    stopIdleTrailer();
  }
}, 1000);
/* the item under the cursor on whatever screen is showing (null if none) */
// The featured titles at the top of Home, as on the big streaming apps: Home opens on them, a
// large hero with the title, its genres, the synopsis, a "See details" button and dots saying
// which one is shown. They are the first titles of Home's first catalog; one passes every 8 s
// while the remote is left alone, Left and Right change it, OK opens it, Down goes to the rows.
// Nothing new is drawn: the hero and the background are the ones the rows already use, and the
// rows only slide down. Off in the light look; on the TVs the profile treats as small the
// titles change only by hand.
var FEATURED_EVERY_MS = 8000,
  FEATURED_MAX = 8,
  featured = { items: null, gen: -1, at: 0, shownAt: 0 };
function featuredItems() {
  if (featured.gen === home._loadGen && featured.items) return featured.items;
  /* the first catalog that has titles, in Home's order: Continue watching and My list are not
     featured, and a catalog still loading is waited for until Home is filled (board-loaders.js) */
  var found = [];
  for (var r = 0; r < home.rows.length && !found.length; r++) {
    var row = home.rows[r];
    if (!row.catalog || row.wide) continue;
    if (!row.answered) {
      if (!homeFilled) break;
      continue;
    }
    var titles = row.items.filter(function (it) {
      return it.id && !it.more;
    });
    if (titles.length > 2) found = titles.slice(0, FEATURED_MAX);
  }
  /* kept once found, so the titles do not change under the viewer when more rows arrive */
  if (found.length) {
    featured.items = found;
    featured.gen = home._loadGen;
    if (featured.at >= found.length) featured.at = 0;
  }
  return found;
}
/* whether the focus is on the featured titles: Home's top, outside the light look, with titles */
function featuredShown() {
  return home.top && SCR === 'home' && uiLook() !== 'light' && featuredItems().length > 2;
}
/* Home is on screen before its first catalog: the featured titles (in the light look, the first row)
   keep their place in grey, so the focus and the rows do not move when they come. Any key but Left
   takes the focus to what there is already. */
function homeWaiting() {
  if (!home.top || SCR !== 'home' || homeFilled) return false;
  for (var r = 0; r < home.rows.length; r++) {
    var row = home.rows[r],
      ready = home.rowReady(row);
    if (ready && uiLook() === 'light') return false;
    if (!row.catalog) continue;
    if (!row.answered) return true;
    if (ready && row.items.length > 2) return false;
  }
  return false;
}
function featuredItem() {
  return featuredItems()[featured.at] || null;
}
function paintFeatured() {
  var on = featuredShown(),
    waiting = homeWaiting();
  if (on || (waiting && uiLook() !== 'light')) bodyAdd('featured');
  else bodyRemove('featured');
  if (waiting) bodyAdd('heroload');
  /* the grey title leaves when the real one is drawn (board.js heroApply), or there is none */ else if (
    home.heroItem ||
    SCR !== 'home' ||
    !home.focusedItem()
  )
    bodyRemove('heroload');
  var host = $('heroDots');
  host.innerHTML = '';
  if (!on) return;
  $('heroBtn').textContent = tx('seeDetails');
  var items = featuredItems();
  for (var i = 0; i < items.length; i++) {
    var dot = document.createElement('span');
    if (i === featured.at) dot.className = 'on';
    host.appendChild(dot);
  }
}
/* the hero shows the featured title, and the ones on each side are fetched meanwhile, so Left,
   Right and the next one by itself find their picture ready (the local server keeps them) */
function warmFeatured(it) {
  if (!it) return;
  prewarm(bgMid(it, true));
  if (isImdb(it.id)) prewarm('https://images.metahub.space/logo/medium/' + it.id + '/img');
}
function showFeatured() {
  featured.shownAt = Date.now();
  paintFeatured();
  home.heroApply(featuredItem());
  var items = featuredItems(),
    n = items.length;
  warmFeatured(items[(featured.at + 1) % n]);
  warmFeatured(items[(featured.at + n - 1) % n]);
}
function moveFeatured(dir) {
  var n = featuredItems().length;
  featured.at = (featured.at + dir + n) % n;
  showFeatured();
}
/* keys while the focus is on the featured titles */
function featuredKey(k) {
  if (k === 39) moveFeatured(1);
  else if (k === 37) {
    if (featured.at === 0) topNav.focus();
    else moveFeatured(-1);
  } else if (k === 40) {
    home.top = false;
    /* the first row with titles, not the one that happened to be ready first while they loaded */
    home.rowIdx = 0;
    home.paint();
    home.hero();
  } else if (k === 13) {
    var it = featuredItem();
    if (it) openItem(it);
  }
  return true;
}
setInterval(function () {
  if (
    !featuredShown() ||
    topNav.active ||
    bgv ||
    TV_PROFILE.lowMemory ||
    streamsUI.open ||
    cwMenu.open ||
    Date.now() - Math.max(lastIn, featured.shownAt) < FEATURED_EVERY_MS
  )
    return;
  moveFeatured(1);
}, 1000);
on($('heroBtn'), 'click', function () {
  if (featuredShown()) featuredKey(13);
});
// The screensaver: after some minutes without a key on the menus (Settings), the backdrops of what
// the viewer watches drift slowly behind their names and a clock, which also keeps an OLED panel
// from holding still pictures. Any key brings the app back, and only does that (input/keys.js).
var saver = { el: null, items: [], at: 0, layer: 0, timer: null };
var SAVER_SLIDE_MS = 12000;
function saverOn() {
  return !!saver.el;
}
function saverClock() {
  var d = new Date(),
    m = d.getMinutes();
  return d.getHours() + ':' + (m < 10 ? '0' : '') + m;
}
function nextSaverSlide() {
  var it = saver.items[saver.at++ % saver.items.length],
    layers = saver.el.getElementsByClassName('svl'),
    show = layers[saver.layer],
    hide = layers[1 - saver.layer];
  saver.layer = 1 - saver.layer;
  show.className = 'svl';
  show.style.backgroundImage = 'url("' + it.background + '")';
  /* on the next frame, so the drift starts from the beginning */
  setTimeout(function () {
    show.className = 'svl on';
    hide.className = 'svl';
  }, 50);
  $('svName').textContent = it.name;
  $('svClock').textContent = saverClock();
}
function showSaver() {
  var items = screensaverItems();
  if (!items.length) return;
  var el = document.createElement('div');
  el.id = 'saver';
  el.innerHTML =
    '<div class="svl"></div><div class="svl"></div><div class="svs"></div><div id="svName"></div><div id="svClock"></div>';
  document.body.appendChild(el);
  saver.el = el;
  saver.items = items;
  saver.at = Math.floor(Math.random() * items.length);
  nextSaverSlide();
  saver.timer = setInterval(nextSaverSlide, SAVER_SLIDE_MS);
}
function hideSaver() {
  clearInterval(saver.timer);
  if (saver.el && saver.el.parentNode) saver.el.parentNode.removeChild(saver.el);
  saver.el = null;
}
setInterval(function () {
  var minutes = screensaverMinutes();
  if (saver.el || !minutes || Date.now() - lastIn < minutes * 60000) return;
  if ($('boot').style.display !== 'none') return;
  stopIdleTrailer();
  showSaver();
}, 15000);
// Remote key dispatch, long-press OK and the Back button.
function currentFocusedItem() {
  if (topNav.active) return null;
  var b = curBoard();
  if (b) return b.focusedItem();
  if (SCR === 'disc' && disc.zone === 'grid' && !disc.filterOpen) return disc.focusedItem();
  if (SCR === 'sim') return similar.items[similar.idx] || null;
  /* the season button of a series page (not its arrows or Go to episode), to mark all its
     episodes */
  var seasonButton =
    SCR === 'detail' && detail.zone === 'seasons' && detail.seasonEls[detail.seasonControlIdx];
  if (
    seasonButton &&
    /selector/.test(seasonButton.className) &&
    detail.type === 'series' &&
    detail.episodeMode !== 'continuous'
  ) {
    var se = detail.seasons && detail.seasons[detail.seasonIdx];
    if (!se || !se.eps || !se.eps.length) return null;
    /* a long season comes in parts (seasonParts): the mark is for all of it */
    var vids = [],
      all = true;
    detail.seasons.forEach(function (part) {
      if (part.n !== se.n) return;
      part.eps.forEach(function (v) {
        vids.push(v.id);
        if (!detail.watchedMap[v.id]) all = false;
      });
    });
    return {
      season: true,
      type: 'series',
      id: detail.id,
      name: (detail.meta && detail.meta.name) || '',
      seasonN: se.n,
      vids: vids,
      watched: all
    };
  }
  /* the focused episode of a series page, for its watched toggle */
  if (SCR === 'detail' && detail.type === 'series' && detail.zone === 'eps') {
    var ep = detail.currentEpisode();
    return ep
      ? {
          episode: true,
          type: 'series',
          id: detail.id,
          videoId: ep.id,
          name: ep.name || ep.title || (detail.meta && detail.meta.name) || '',
          watched: !!detail.watchedMap[ep.id]
        }
      : null;
  }
  if (SCR === 'search' && search.zone === 'rows') {
    var row = search.rows[search.rowIdx];
    return row ? row.items[row.col] || null : null;
  }
  return null;
}
/* long-press OK on ANY card opens the side menu; a short tap does its normal action.
   webOS repeats keydown while held, so we act on keyup (short) or after 2 repeats (menu). */
var okHold = { down: false, rep: 0, menu: false, item: null },
  menuGuard = false;
window.__SC_PHASE__('M3');
on(
  document,
  'keydown',
  function (e) {
    var k = e.keyCode;
    idleTouch();
    noteKey();
    /* a key while the screensaver shows only ends it */
    if (saverOn()) {
      e.preventDefault();
      e.stopPropagation();
      hideSaver();
      return;
    }
    var a = document.activeElement;
    if (a === $('sBox') || a === $('lgEmail') || a === $('lgPass') || a === $('pfEdName') || a === $('txBox'))
      return; /* typing: inputs manage themselves */
    if (serverPanel.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) serverPanel.close();
      else serverPanel.key(k);
      return;
    }
    if (textPanel.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) textPanel.close();
      else textPanel.key(k);
      return;
    }
    if (listsPanel.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) listsPanel.close();
      else listsPanel.key(k);
      return;
    }
    if (rowsPanel.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) rowsPanel.close();
      else rowsPanel.key(k);
      return;
    }
    if (languagePanel.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) languagePanel.close();
      else languagePanel.key(k);
      return;
    }
    if (profilePanel.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) profilePanel.back();
      else profilePanel.key(k);
      return;
    }
    if (setupPanel.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) setupPanel.close();
      else setupPanel.key(k);
      return;
    }
    if (episodeJump.open) {
      e.preventDefault();
      e.stopPropagation();
      if (isBackKey(k)) episodeJump.close();
      else episodeJump.key(k);
      return;
    }
    if (isBackKey(k)) {
      e.preventDefault();
      e.stopPropagation();
      if (SCR === 'disc' && disc.closeFilter()) return;
      if (SCR === 'addons' && addonPanel.back()) return;
      if (SCR === 'tv' && channelsView.back()) return;
      history.back();
      return;
    }
    if (k !== 37 && k !== 38 && k !== 39 && k !== 40 && k !== 13) return;
    e.preventDefault();
    /* while the OK that OPENED the menu is still held, swallow its repeats so it can't
     instantly fire the first menu item; released OK (keyup) clears the guard */
    if (cwMenu.open) {
      if (k === 13 && menuGuard) return;
      cwMenu.key(k);
      return;
    }
    if (streamsUI.open) {
      streamsUI.key(k);
      return;
    }
    if (topNav.active) {
      topNav.key(k);
      return;
    }
    if (k === 13) {
      var fi = currentFocusedItem();
      /* See all, Collections folders and live channels open at once: they have no title menu */
      if (fi && !fi.more && !fi.folder && !isLiveType(fi.type)) {
        if (!okHold.down) {
          okHold.down = true;
          okHold.rep = 0;
          okHold.menu = false;
          okHold.item = fi;
        } else {
          okHold.rep++;
          if (okHold.rep >= 2 && !okHold.menu) {
            okHold.menu = true;
            menuGuard = true;
            cwMenu.show(okHold.item);
          }
        }
        return;
      }
    }
    if (SCR === 'home') home.key(k);
    else if (SCR === 'detail') detail.key(k);
    else if (SCR === 'disc') disc.key(k);
    else if (SCR === 'search') search.key(k);
    else if (SCR === 'lib' || SCR === 'cal') curBoard().key(k);
    else if (SCR === 'tv') channelsView.key(k);
    else if (SCR === 'folder') folderPage.key(k);
    else if (SCR === 'fold') fold.key(k);
    else if (SCR === 'addons') addonPanel.key(k);
    else if (SCR === 'set') settings.key(k);
    else if (SCR === 'login') login.key(k);
    else if (SCR === 'sim') similar.key(k);
  },
  true
);
on(
  document,
  'keyup',
  function (e) {
    if (e.keyCode !== 13) return;
    menuGuard = false;
    var h = okHold;
    okHold = { down: false, rep: 0, menu: false, item: null };
    if (h.down && !h.menu && h.item) {
      /* short press = the card's normal action */
      if (h.item.episode || h.item.season) detail.key(13);
      else if (SCR === 'sim')
        goScr('detail', { type: h.item.type, id: h.item.id, vid: null, preview: h.item });
      else openItem(h.item);
    }
  },
  true
);
try {
  history.pushState({ tv: 1 }, '');
} catch (e) {}
on(window, 'popstate', function () {
  try {
    history.pushState({ tv: 1 }, '');
  } catch (e) {}
  goBackScr();
});

window.__SC_PHASE__('M4');
// App visibility changes (Quick Start+ resume).
/* QuickStart+ can leave the webview alive while webOS stops its local service.
   Verify and recover the service only when the app becomes visible again. */
(function () {
  var prop = '',
    event = '',
    hiddenAt = 0;
  if ('hidden' in document) {
    prop = 'hidden';
    event = 'visibilitychange';
  } else if ('webkitHidden' in document) {
    prop = 'webkitHidden';
    event = 'webkitvisibilitychange';
  }
  if (!event) return;
  on(
    document,
    event,
    function () {
      if (document[prop]) {
        hiddenAt = Date.now();
        try {
          stopIdleTrailer();
        } catch (e) {}
        if (SCR === 'login') login.suspendQr();
        clientDiag('app_hidden', {});
      } else if (hiddenAt) {
        clientDiag('app_visible', { awaySec: Math.max(0, ((Date.now() - hiddenAt) / 1000) | 0) });
        hiddenAt = 0;
        if (SCR === 'login') login.resumeQr();
        setTimeout(runtimeRecover, 120);
      }
    },
    true
  );
})();
/* Diagnostics tells which screen the app ended on, and how little memory was left (server/routes.js) */
keepRunRecord(
  function () {
    return SCR;
  },
  function (where) {
    clientDiag('app_ended', { where: where });
  }
);
// Startup: choose login or Home, restore deep links and start the silent syncs.
/* ================= boot ================= */
/* back from the player the rows are those kept on the TV; the others come in after */
var HOME_BACK_WAIT_MS = 1200;
/* The native app keeps its data in its own local server and takes this interface's (account,
   library, settings; not the caches) on its first start (server/app-runtime.js takeOver). They
   are handed to this app's server only when they changed, and at most once a day. */
var HANDOVER_EVERY_MS = 24 * 3600 * 1000;
function handOverToNative() {
  var kept = {},
    keys = storageKeys();
  for (var i = 0; i < keys.length; i++)
    if (keys[i].indexOf('beta_') !== 0 && keys[i] !== 'handedOver') kept[keys[i]] = lsRaw(keys[i], '');
  var text = JSON.stringify(kept),
    sum = stableHash(text),
    last = lsJson('handedOver') || {};
  if (last.sum === sum || Date.now() - (last.at || 0) < HANDOVER_EVERY_MS) return;
  postJson(
    '/app/migrate',
    kept,
    function (j) {
      if (j && j.ok) lsSet('handedOver', { sum: sum, at: Date.now() });
    },
    8000
  );
}
function boot() {
  try {
    window.__SC_PHASE__('B0');
    handOverToNative();
    pruneCaches();
    if (TV_PROFILE.lowMemory) bodyAdd('lowmem');
    applyLook();
    applyTextSize();
    /* 4.0 keeps accounts differently: every TV signs in again once, on its first start of this
       version, and never again after it */
    if (!lsRaw('signedInFor40', '')) {
      lsRawSet('signedInFor40', '1');
      if (user() || authKey()) return settings.logout();
    }
    if (!user()) {
      window.__SC_PHASE__('L0');
      showScr('login');
      login.enter();
      window.__SC_BOOT_DONE__ = true;
      window.__SC_PHASE__('READY');
      $('boot').style.display = 'none';
      return;
    }
    /* a Nuvio account, or a Stremio account with profiles, says who is watching before Home is built */
    if (isNuvioAccount() || hasStremioProfiles()) startProfiles(startHome);
    else startHome();
  } catch (error) {
    window.__SC_BOOT_ERROR__((error && error.message) || String(error), 'BOOT');
  }
}
/* A profile with no library on this TV (new here, or with nothing saved) opens Home at once too, and
   Continue Watching and My list come in when the account answers. */
function startHome() {
  if (allLib().length) return showHome(false);
  showHome(true);
  pullLib(function () {
    if (!allLib().length) return;
    invalidateBoards();
    if (SCR === 'home') home.rebuild();
  });
}
/* Back from the player: the title page is uncovered with its text and its picture in place (the
   same picture is on the cover), or as it is after `left` looks, about a second */
function revealTitle(reveal, left) {
  if (!left || (detail.meta && $('bg').className === 'on')) return reveal();
  setTimeout(function () {
    revealTitle(reveal, left - 1);
  }, 70);
}
function showHome(libraryPulled) {
  try {
    var h = location.hash || '';
    var m = h.match(/^#detail\/([^\/]+)\/([^\/]+)(?:\/(.+))?$/);
    var ms = h.match(/^#sim\/([^\/]+)\/([^\/]+)$/);
    /* the player leaves a flag when it hands back to the interface */
    var fromPlayer = false;
    try {
      fromPlayer = sessionStorage.getItem('tvBack') === '1';
      sessionStorage.removeItem('tvBack');
    } catch (e) {}
    showScr('home');
    home.enter();
    if (m) {
      goScr('detail', {
        type: m[1],
        id: m[2],
        vid: m[3] ? decodeURIComponent(m[3]) : null,
        restored: fromPlayer
      });
    } else if (ms) {
      goScr('sim', { type: ms[1], id: ms[2] });
    } else if (h === '#tv') goScr('tv');
    try {
      history.replaceState(history.state, '', appUrl('/beta'));
    } catch (e) {}
    var revealed = false;
    var reveal = function () {
      if (revealed) return;
      revealed = true;
      window.__SC_BOOT_DONE__ = true;
      window.__SC_PHASE__('READY');
      hideCover();
      setupPanel.maybeShow();
      /* shown by Settings > Diagnostics: from opening this page to Home on screen */
      try {
        window.__SC_VISIBLE_MS__ = Date.now() - performance.timing.navigationStart;
      } catch (e) {}
    };
    /* Home appears at once, with the rows kept on the TV or their places in grey (skeleton.js); back
       from the player its rows come in under the title's picture */
    if (window.__SC_FROM_PLAYER__ && m) revealTitle(reveal, 14);
    else if (window.__SC_FROM_PLAYER__ && !homeFilled) {
      onHomeFilled = reveal;
      setTimeout(reveal, HOME_BACK_WAIT_MS);
    } else reveal();
    /* silent account syncs: library (Continue Watching / watched) + addon collection */
    if (!libraryPulled)
      setTimeout(function () {
        pullLib(function () {
          invalidateBoards();
          if (SCR === 'home' || SCR === 'lib') refreshCurBoard();
        });
      }, 700);
    setTimeout(dropLiveFromLibrary, 1500);
    setTimeout(function () {
      syncAddons(function (changed) {
        syncCollections(function (collectionsChanged) {
          if (changed) toast(tx('addonsUpdated'));
          if (changed || collectionsChanged) buildHomeRows(true);
        });
      });
    }, 900);
    /* new episodes of followed series, at most once a day; shown on the next Home build */
    setTimeout(function () {
      checkNewEpisodes(function (changed) {
        if (changed) home.built = false;
        /* the episodes still to air, for the Upcoming row of the next Home build */
        calendarEpisodes(function () {
          if (upcomingItems().length) home.built = false;
        });
      });
    }, 8000);
    /* the last start stopped before Home or login: say where, for a report */
    var lastPhase = window.__SC_LAST_PHASE__;
    if (lastPhase && lastPhase !== 'READY' && !window.__SC_BOOT_FAILED__)
      setTimeout(function () {
        toast(tx('lastStartStopped', lastPhase), 8000);
      }, 2500);
    /* what this version brought, once after updating; then a newer version, once per version */
    setTimeout(function () {
      xhrJson(
        '/update',
        function (answer) {
          var current = answer && answer.current,
            seen = lsRaw('versionSeen', ''),
            told = false;
          if (current && current !== seen) {
            lsRawSet('versionSeen', current);
            told = seen && SCR !== 'login' && !setupPanel.open;
            if (told) toast(tx('whatsNew', current), 9000);
          }
          var version = answer && answer.version;
          if (!version) return;
          /* the Update item in the side menu stays until it is installed */
          pendingUpdate = answer;
          bodyAdd('hasupdate');
          if (told || lsRaw('updateShown', '') === version || SCR === 'login') return;
          lsRawSet('updateShown', version);
          toast(tx('updateAvailable', version), 8000);
        },
        8000
      );
    }, 12000);
    /* the long-press menu has no visible entry point: explain it once, on Home */
    setTimeout(function () {
      if (lsRaw('holdOkHintShown', '') || SCR !== 'home' || streamsUI.open || cwMenu.open) return;
      lsRawSet('holdOkHintShown', '1');
      toast(tx('holdOkHint'), 6000);
    }, 4000);
  } catch (error) {
    window.__SC_BOOT_ERROR__((error && error.message) || String(error), 'BOOT');
  }
}
/* This script is the last parser-blocking element in body, so every UI node already
   exists. Boot synchronously: old webOS WebAppManager builds can miss a late
   DOMContentLoaded listener after navigating from the packaged bootstrap to localhost. */
window.__SC_PHASE__('B_CALL');
boot();
})();
}catch(error){window.__SC_BOOT_ERROR__(error&&error.message||String(error),'TOP');}
