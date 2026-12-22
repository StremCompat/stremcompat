// What differs between TV platforms, Samsung Tizen here. src/platform/lg has the same functions.
/* programs other than the TV's own service runtime cannot run on Tizen, so no FFmpeg or FFprobe */
var HAS_MEDIA_TOOLS = false;
/* The pages are files inside the package, with <base> pointing every request at the local
   server: a path that leaves for another page has to name its file. */
var APP_ROOT = String(location.href)
  .replace(/[?#].*$/, '')
  .replace(/[^\/]*$/, '');
function appUrl(path) {
  var p = String(path)
    .replace(/^https?:\/\/[^\/]+/, '')
    .replace(/^\/+/, '');
  if (p.indexOf('play') === 0) return APP_ROOT + 'player.html' + p.slice(4);
  if (p.indexOf('beta') === 0) return APP_ROOT + 'index.html' + p.slice(4);
  return path;
}
function isRemoteBack(k) {
  return k === 10009 || k === 27;
}
function isBackKey(k) {
  return isRemoteBack(k) || k === 8;
}
/* platforms/tizen/service-start.js, inlined on every page before this script */
function startService(serviceId, cb) {
  tizenStartService(serviceId, cb);
}
/* Only Back, the arrows and OK reach a page by default. */
(function () {
  try {
    var keys = tizen.tvinputdevice.getSupportedKeys();
    for (var i = 0; i < keys.length; i++)
      if (/^(ColorF|Media|\d$)/.test(keys[i].name)) tizen.tvinputdevice.registerKey(keys[i].name);
  } catch (e) {}
})();
/* The service leaves by itself when nothing has asked it anything for a while, so the app
   leaves nothing running after it closes. A video playing from a link asks nothing. */
setInterval(function () {
  try {
    var x = new XMLHttpRequest();
    x.open('GET', '/health?alive=' + Date.now(), true);
    x.send();
  } catch (e) {}
}, 30000);
// Player side of the Tizen platform: the TV's own player, behind what the player code expects
// of a <video> element. Unlike <video>, AVPlay plays MKV and lists the file's audio and
// subtitle tracks without FFmpeg.
function createVideo() {
  var A = window.webapis.avplay,
    listeners = {},
    src = '',
    opened = false,
    ready = false,
    paused = true,
    ended = false,
    error = null,
    buffering = false,
    wantPlay = true,
    durationMs = 0,
    positionMs = 0,
    startAtMs = -1,
    seeking = false,
    nextSeekMs = -1,
    audio = [],
    pendingAudio = -1,
    onText = null,
    hiddenAtMs = -1,
    video;
  function emit(name) {
    var list = (listeners[name] || []).slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i].call(video);
      } catch (e) {}
    }
  }
  function close() {
    if (!opened) return;
    opened = false;
    ready = false;
    try {
      A.stop();
    } catch (e) {}
    try {
      A.close();
    } catch (e) {}
  }
  /* the player hands over each line with the markup of the file */
  function plainLine(text) {
    return String(text || '')
      .replace(/<br\s*\/?>|\\[nN]/gi, '\n')
      .replace(/<[^>]+>|\{\\[^}]*\}/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }
  function trackInfo(type) {
    var out = [],
      all = [];
    try {
      all = A.getTotalTrackInfo() || [];
    } catch (e) {}
    for (var i = 0; i < all.length; i++) {
      if (all[i].type !== type) continue;
      var extra = {};
      try {
        extra = JSON.parse(all[i].extra_info);
      } catch (e) {}
      out.push({ index: all[i].index, language: extra.language || extra.track_lang || '' });
    }
    return out;
  }
  function selectedAudio() {
    try {
      var current = A.getCurrentStreamInfo() || [];
      for (var i = 0; i < current.length; i++) if (current[i].type === 'AUDIO') return current[i].index;
    } catch (e) {}
    return -1;
  }
  /* Tizen 3 does not change the audio track while paused: it waits for the next play. */
  function chooseAudio(index) {
    if (paused) {
      pendingAudio = index;
      return;
    }
    try {
      A.setSelectTrack('AUDIO', index);
    } catch (e) {}
  }
  function audioTrack(info, on) {
    var track = { label: '', language: info.language };
    Object.defineProperty(track, 'enabled', {
      get: function () {
        return on;
      },
      set: function (value) {
        var changed = value && !on;
        on = !!value;
        if (changed) chooseAudio(info.index);
      }
    });
    return track;
  }
  function readTracks() {
    var infos = trackInfo('AUDIO'),
      current = selectedAudio();
    audio = [];
    for (var i = 0; i < infos.length; i++)
      audio.push(audioTrack(infos[i], current >= 0 ? infos[i].index === current : i === 0));
  }
  function fail(code, message) {
    error = { code: code, message: String(message || '') };
    paused = true;
    emit('error');
  }
  function start() {
    if (!ready || !paused) return;
    try {
      A.play();
    } catch (e) {
      return fail(3, e && e.message);
    }
    paused = false;
    ended = false;
    if (pendingAudio >= 0) {
      chooseAudio(pendingAudio);
      pendingAudio = -1;
    }
    emit('play');
    if (!buffering) emit('playing');
  }
  function seekTo(ms) {
    if (seeking) {
      nextSeekMs = ms;
      return;
    }
    seeking = true;
    positionMs = ms;
    function done() {
      seeking = false;
      if (nextSeekMs >= 0) {
        var next = nextSeekMs;
        nextSeekMs = -1;
        return seekTo(next);
      }
      emit('seeked');
      emit('canplay');
      if (!paused && !buffering) emit('playing');
    }
    emit('seeking');
    try {
      A.seekTo(ms, done, done);
    } catch (e) {
      done();
    }
  }
  var player = {
    onbufferingstart: function () {
      buffering = true;
      emit('waiting');
    },
    onbufferingprogress: function () {},
    onbufferingcomplete: function () {
      buffering = false;
      emit('canplay');
      if (!paused) emit('playing');
    },
    oncurrentplaytime: function (ms) {
      if (seeking) return;
      positionMs = parseInt(ms, 10) || 0;
      emit('timeupdate');
    },
    onstreamcompleted: function () {
      close();
      ended = true;
      paused = true;
      emit('pause');
      emit('ended');
    },
    onerror: function (kind) {
      fail(4, kind);
    },
    onevent: function () {},
    onsubtitlechange: function (duration, text) {
      if (onText) onText(parseInt(duration, 10) || 3000, plainLine(text));
    }
  };
  function open() {
    close();
    ended = false;
    error = null;
    buffering = false;
    durationMs = 0;
    audio = [];
    if (!src) return;
    opened = true;
    try {
      A.open(src);
      A.setListener(player);
      A.setDisplayRect(0, 0, 1920, 1080);
      A.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
      A.prepareAsync(
        function () {
          ready = true;
          try {
            durationMs = A.getDuration() || 0;
          } catch (e) {}
          readTracks();
          if (startAtMs >= 0) {
            positionMs = startAtMs;
            try {
              A.seekTo(startAtMs);
            } catch (e) {}
            startAtMs = -1;
          }
          emit('loadedmetadata');
          emit('loadeddata');
          emit('canplay');
          /* after the events: a resume position set by them is in place before the first frame */
          setTimeout(function () {
            if (wantPlay) start();
          }, 0);
        },
        function (e) {
          fail(4, e && e.message);
        }
      );
    } catch (e) {
      fail(4, e && e.message);
    }
  }
  video = {
    addEventListener: function (name, fn) {
      (listeners[name] = listeners[name] || []).push(fn);
    },
    removeEventListener: function (name, fn) {
      var list = listeners[name] || [],
        at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    play: function () {
      wantPlay = true;
      if (ended) {
        positionMs = 0;
        open();
      } else start();
    },
    pause: function () {
      wantPlay = false;
      if (!ready || paused) {
        paused = true;
        return;
      }
      try {
        A.pause();
      } catch (e) {}
      paused = true;
      emit('pause');
    },
    load: function () {},
    removeAttribute: function (name) {
      if (name !== 'src') return;
      src = '';
      close();
    },
    /* the file's text tracks for the subtitle menu, once the player has read the file */
    textTrackList: function () {
      if (!ready) return null;
      var infos = trackInfo('TEXT'),
        out = [];
      for (var i = 0; i < infos.length; i++)
        out.push({
          n: infos[i].index,
          ti: infos[i].index,
          name: infos[i].language
        });
      return out;
    },
    /* n < 0 turns them off; each line then reaches cb(milliseconds, text) */
    selectTextTrack: function (n, cb) {
      onText = n >= 0 ? cb : null;
      try {
        A.setSilentSubtitle(n < 0);
      } catch (e) {}
      if (n < 0) return;
      try {
        A.setSelectTrack('TEXT', n);
      } catch (e) {}
    }
  };
  Object.defineProperties(video, {
    src: {
      get: function () {
        return src;
      },
      set: function (u) {
        src = String(u || '');
        wantPlay = true;
        paused = true;
        open();
      }
    },
    currentTime: {
      get: function () {
        return positionMs / 1000;
      },
      set: function (sec) {
        var ms = Math.max(0, Math.round(sec * 1000));
        if (!ready) {
          startAtMs = ms;
          positionMs = ms;
        } else seekTo(ms);
      }
    },
    duration: {
      get: function () {
        return durationMs ? durationMs / 1000 : NaN;
      }
    },
    paused: {
      get: function () {
        return paused;
      }
    },
    ended: {
      get: function () {
        return ended;
      }
    },
    error: {
      get: function () {
        return error;
      }
    },
    readyState: {
      get: function () {
        return !ready ? 0 : buffering ? 2 : 4;
      }
    },
    networkState: {
      get: function () {
        return src ? 2 : 0;
      }
    },
    audioTracks: {
      get: function () {
        return audio;
      }
    },
    textTracks: {
      get: function () {
        return [];
      }
    }
  });
  /* Hidden, the TV takes the decoder back: let it go, and return paused at the same place. */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (!opened) return;
      hiddenAtMs = positionMs;
      close();
    } else if (hiddenAtMs >= 0 && src && !opened) {
      startAtMs = hiddenAtMs;
      hiddenAtMs = -1;
      wantPlay = false;
      paused = true;
      open();
    }
  });
  /* without this the sound carries on over the next page */
  window.addEventListener('pagehide', close);
  window.addEventListener('beforeunload', close);
  return video;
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
    findingSimilar: 'Finding similar titles…',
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
    findingSimilar: 'Buscando títulos parecidos…',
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
// Player strings from the shared table, and the season/episode line.
/* The player strings in the current language, completed from English. */
function playerText() {
  var base = UI_TEXT['en-US'].player,
    cur = (UI_TEXT[UI_LANG] && UI_TEXT[UI_LANG].player) || {},
    out = {};
  for (var k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = cur[k] || base[k];
  return out;
}
var P = playerText();
var SE =
  SEASON && EPISODE
    ? tx('season', SEASON) + ' · ' + tx('episode', EPISODE) + (EPTITLE ? '  ·  ' + EPTITLE : '')
    : '';
// Element references, XHR helper, loading artwork and the startup watchdog.
var v = createVideo(),
  bar = document.getElementById('bar'),
  fill = document.getElementById('fill'),
  timeEl = document.getElementById('time'),
  menu = document.getElementById('menu'),
  subEl = document.getElementById('sub'),
  load = document.getElementById('load'),
  lname = document.getElementById('lname');
document.getElementById('title').textContent = TITLE;
document.getElementById('pvLbl').textContent = P.paused;
document.getElementById('npL').textContent = P.nextEpisode;
document.getElementById('npB').textContent = P.playNext;
document.getElementById('npH').textContent = P.dismissHint;
document.getElementById('b_next').textContent = P.nextEpisode;
[
  ['b_media', P.audioSubs],
  ['b_ep', P.episodes],
  ['b_src', P.sources],
  ['b_set', P.settings]
].forEach(function (b) {
  document.getElementById(b[0]).getElementsByTagName('span')[0].textContent = b[1];
});
function xhr(u, cb) {
  try {
    var x = new XMLHttpRequest();
    x.open('GET', u, true);
    x.onreadystatechange = function () {
      if (x.readyState === 4) {
        var j = null;
        try {
          j = JSON.parse(x.responseText);
        } catch (e) {}
        cb(j);
      }
    };
    x.send();
  } catch (e) {
    cb(null);
  }
}
function setArt(host, u) {
  if (!host) return;
  host.textContent = '';
  if (!u) return;
  var im = document.createElement('img');
  im.src = u;
  host.appendChild(im);
}
// ---- loading art is embedded server-side (no flash): show logo+backdrop now ----
if (BG) load.style.backgroundImage = 'url("' + BG + '")';
/* the interface opens under the same picture, however this page is left (ui/opening.js) */
try {
  sessionStorage.setItem('coverArt', '1' + BG);
} catch (e) {}
var bufArt = document.getElementById('bufart');
if (LOGO) {
  setArt(document.getElementById('tlogo'), LOGO);
  setArt(lname, LOGO);
  setArt(bufArt, LOGO);
} else {
  lname.textContent = TITLE;
  bufArt.textContent = TITLE;
}
if (SE) {
  document.getElementById('tse').textContent = SE;
}
var mediaUsable = false,
  startupRetry = 0,
  startupResetting = false,
  startupWatch = null;
var IS_TORRENT = /:11470\/[0-9a-f]{40}\//i.test(URL);
/* a torrent can take over a minute to find its peers, and starting over would not help it */
var STARTUP_LIMIT_MS = IS_TORRENT ? 45000 : 18000;
function armStartupWatch() {
  if (startupWatch) clearTimeout(startupWatch);
  startupWatch = setTimeout(function () {
    if (!mediaUsable && !retryStartup('timeout') && ID && BACK.indexOf('beta#detail/') === 0)
      showSourceFailed();
  }, STARTUP_LIMIT_MS);
}
function mediaReady() {
  mediaUsable = true;
  startupResetting = false;
  hideSourceFailed();
  if (startupWatch) {
    clearTimeout(startupWatch);
    startupWatch = null;
  }
}
/* lets go of the video: the TV's decoder and the connection to the source */
function unloadVideo() {
  try {
    v.pause();
    v.removeAttribute('src');
    v.load();
  } catch (e) {}
}
/* leaving this video for good: the server stops its previews and subtitle reading, and a torrent goes
   after a short grace (streaming-server.js), so a stalled one does not keep the TV's memory while
   another source plays (webos#19). then() runs once the server has the message (a page change would
   cancel it), or after 400 ms at the latest. */
function releaseVideo(then) {
  var done = false;
  function next() {
    if (done) return;
    done = true;
    if (then) then();
  }
  xhr('/release', next);
  setTimeout(next, 400);
}
function retryStartup(reason) {
  if (mediaUsable || startupRetry >= 1 || startupResetting) return false;
  startupRetry++;
  startupResetting = true;
  diag('media_start_retry', { reason: reason });
  showToast(P.retrying);
  unloadVideo();
  setTimeout(function () {
    startupResetting = false;
    try {
      v.src = URL;
      v.load();
      var rp = v.play();
      if (rp && rp.catch) rp.catch(function () {});
    } catch (e) {}
    armStartupWatch();
  }, 650);
  return true;
}
v.addEventListener('loadedmetadata', mediaReady);
v.addEventListener('playing', mediaReady);
v.src = URL;
armStartupWatch();
// Resume, Continue Watching progress, account library sync and binge-to-next.
// ---- resume + Continue Watching (shared with the interface via same-origin localStorage) ----
// The interface keeps watch progress as lib_<first4 of user._id>_<id> items with state.timeOffset
// (ms). We read it to resume and write it so Continue Watching updates after our bare player.
function libPrefix() {
  try {
    var u = JSON.parse(localStorage.getItem('user') || 'null');
    if (u && u._id) return 'lib_' + u._id.slice(0, 4) + '_';
  } catch (e) {}
  for (var i = 0; i < localStorage.length; i++) {
    var k = localStorage.key(i);
    if (k.indexOf('lib_') === 0) {
      var j = k.indexOf('_', 4);
      if (j > 0) return k.slice(0, j + 1);
    }
  }
  return 'lib_local_';
}
// one shared account library (lib_<hash>_): progress/watched is pushed to api.strem.io
var LIBKEY = libPrefix() + ID;
/* Settings > Do not save history: nothing about this session is kept, here or in the account.
   An earlier position is still offered, because it was saved before. */
var NO_HISTORY = lsGet('noHistory', 'false') === 'true';
// POST helper + push the library item to the account (same datastorePut Stremio uses)
/* done (optional) runs once the request finished, failed or took longer than 2 s */
function xpost(u, body, done) {
  var called = false;
  function finish() {
    if (called) return;
    called = true;
    if (done) done();
  }
  setTimeout(finish, 2000);
  try {
    if (u.indexOf('https://api.strem.io/api/') === 0)
      u = '/stremioapi?path=' + encodeURIComponent(u.slice('https://api.strem.io'.length));
    var x = new XMLHttpRequest();
    x.open('POST', u, true);
    x.setRequestHeader('Content-Type', 'application/json');
    x.onreadystatechange = function () {
      if (x.readyState === 4) finish();
    };
    x.send(JSON.stringify(body));
  } catch (e) {
    finish();
  }
}
function authKeyLS() {
  try {
    return JSON.parse(localStorage.getItem('authKey') || 'null');
  } catch (e) {
    return null;
  }
}
var lastPush = 0;
function pushLib(force, done) {
  var ak = authKeyLS(),
    it = readLib(),
    n = Date.now();
  if (NO_HISTORY || !ak || !it || !it._id || (!force && n - lastPush < 60000)) {
    if (done) done();
    return;
  }
  lastPush = n;
  xpost(
    'https://api.strem.io/api/datastorePut',
    { authKey: ak, collection: 'libraryItem', changes: [it] },
    done
  );
}
// remember exactly which stream we played so Continue Watching can resume it directly
try {
  if (ID && !NO_HISTORY && !LIVE) localStorage.setItem('tvstream_' + ID + '_' + (VID || ID), location.search);
} catch (e) {}
// if the name/poster never came back from the server (Cinemeta was slow), fetch it now so
// the Continue Watching entry isn't left blank
if ((!TITLE || !POSTER) && TYPE && ID && !LIVE) {
  xhr('/meta?type=' + encodeURIComponent(TYPE) + '&id=' + encodeURIComponent(ID), function (j) {
    if (j) {
      if (!TITLE) {
        TITLE = j.name || '';
        try {
          document.getElementById('title').textContent = TITLE;
        } catch (e) {}
      }
      if (!POSTER) POSTER = j.poster || '';
    }
  });
}
function readLib() {
  try {
    return JSON.parse(localStorage.getItem(LIBKEY) || 'null');
  } catch (e) {
    return null;
  }
}
// NOTE removed:true on auto-created items -> they power Continue Watching (cwItems ignores
// removed) but are kept OUT of the Library grid. Only an explicit + Library flips removed:false.
// Stremio auto-watch semantics: removed:false + temp:true (shows in Library + Continue
// Watching and syncs everywhere). An explicit + Library later flips temp:false.
function saveProgress() {
  if (NO_HISTORY || LIVE || !v.duration || !ID || sessionDone) return;
  var now = new Date().toISOString();
  var it = readLib();
  if (!it || !it.state) {
    it = {
      state: {},
      _id: ID,
      removed: false,
      temp: true,
      _ctime: now,
      name: TITLE,
      type: TYPE,
      poster: POSTER || '',
      posterShape: 'poster',
      background: BG || '',
      logo: LOGO || '',
      year: ''
    };
  } else {
    if (!it.name && TITLE) it.name = TITLE;
    if (!it.poster && POSTER) it.poster = POSTER;
    if (!it.type && TYPE) it.type = TYPE;
    if (!it.posterShape) it.posterShape = 'poster';
  }
  var s = it.state,
    vid = VID || ID,
    pos = Math.round(v.currentTime * 1000);
  /* as stremio-core: time watched counts real playback of this video only (a seek is not
     watching), and starts again when another episode takes over the item */
  if (s.video_id !== vid) {
    s.video_id = vid;
    s.timeWatched = 0;
    s.flaggedWatched = 0;
    lastPos = -1;
  }
  var step = lastPos >= 0 ? pos - lastPos : 0;
  lastPos = pos;
  if (step > 0 && step <= 15000) {
    s.timeWatched = (s.timeWatched || 0) + step;
    s.overallTimeWatched = (s.overallTimeWatched || 0) + step;
  }
  s.timeOffset = pos;
  s.duration = Math.round(v.duration * 1000);
  s.lastWatched = now;
  if (s.timeWatched == null) s.timeWatched = 0;
  if (s.overallTimeWatched == null) s.overallTimeWatched = 0;
  if (s.timesWatched == null) s.timesWatched = 0;
  if (s.flaggedWatched == null) s.flaggedWatched = 0;
  if (s.season == null) s.season = 0;
  if (s.episode == null) s.episode = 0;
  if (!s.watchedEpisodes) s.watchedEpisodes = [];
  if (s.noNotif == null) s.noNotif = false;
  if (s.watched == null) s.watched = '';
  it.state = s;
  it._mtime = now;
  if (it.removed == null) it.removed = false;
  if (it.temp == null) it.temp = true;
  /* Stremio apps list an item in Continue Watching only when it is in the library or
     temporary: a title removed from the library and watched again must become temporary */
  if (it.removed && !it.temp) it.temp = true;
  try {
    localStorage.setItem(LIBKEY, JSON.stringify(it));
  } catch (e) {}
  if (s.timeWatched > s.duration * WATCHED_THRESHOLD && !s.flaggedWatched) markWatchedLocal();
}
/* watched once 70 % was really played, as stremio-core (markWatchedLocal) */
var WATCHED_THRESHOLD = 0.7;
/* last saved position, to tell playback from seeks (saveProgress) */
var lastPos = -1,
  sessionDone = false;
/* playing again after the end resumes saving this video (finishSession) */
v.addEventListener('play', function () {
  sessionDone = false;
});
v.addEventListener('seeking', function () {
  lastPos = -1;
});
var didResume = false;
/* After an automatic resume, OK starts over for as long as the hint is on screen;
   any other toast replaces the hint and withdraws the offer. */
var RESTART_WINDOW = 8000,
  restartUntil = 0;
function restartOffered() {
  if (Date.now() >= restartUntil) return false;
  restartUntil = 0;
  try {
    v.currentTime = 0;
  } catch (e) {}
  showToast(P.fromStart);
  return true;
}
function tryResume() {
  if (didResume) return;
  didResume = true;
  var it = readLib();
  if (it && it.state && it.state.video_id === (VID || ID) && it.state.timeOffset > 5000) {
    var sec = it.state.timeOffset / 1000;
    if (!it.state.duration || sec < it.state.duration / 1000 - 30) {
      try {
        v.currentTime = sec;
        showToast(P.resuming + fmt(sec) + '  ·  ' + P.restartHint, RESTART_WINDOW);
        restartUntil = Date.now() + RESTART_WINDOW;
      } catch (e) {}
    }
  }
}
v.addEventListener('loadeddata', tryResume);
v.addEventListener('canplay', tryResume);
/* said once, unless the resume hint is using the same place */
var noHistoryShown = !NO_HISTORY;
v.addEventListener('playing', function () {
  if (noHistoryShown) return;
  noHistoryShown = true;
  if (Date.now() >= restartUntil) showToast(P.noHistoryOn);
});
setInterval(function () {
  if (!v.paused) {
    saveProgress();
    pushLib(false);
  }
}, 10000);
v.addEventListener('pause', function () {
  if (subHolding) return;
  saveProgress();
  pushLib(true);
});
/* once this episode is finished, Continue Watching offers the next one (account.js);
   kept for items saved by older versions, the account item now points at it itself */
function rememberUpNext() {
  if (!ID || !VID || !NEXTVID) return;
  try {
    localStorage.setItem('tvnext_' + ID + '_' + VID, NEXTVID);
  } catch (e) {}
}
/* Watched like the official apps once 70 % was really watched: the watched flag, one more
   time watched and, for an episode, its bit in state.watched so every Stremio app shows
   it; state.watchedEpisodes keeps the local mark until the field comes back. */
function markWatchedLocal() {
  var it = readLib();
  if (!it || !it.state) return;
  var s = it.state,
    wv = VID || ID;
  if (s.video_id !== wv || s.flaggedWatched) return;
  s.flaggedWatched = 1;
  s.timesWatched = (s.timesWatched || 0) + 1;
  if (!s.watchedEpisodes) s.watchedEpisodes = [];
  if (s.watchedEpisodes.indexOf(wv) < 0) s.watchedEpisodes.push(wv);
  it._mtime = new Date().toISOString();
  try {
    localStorage.setItem(LIBKEY, JSON.stringify(it));
  } catch (e) {}
  pushLib(true);
  if (TYPE !== 'series' || !VID) return;
  xhr(
    '/watchedset?id=' +
      encodeURIComponent(ID) +
      '&vid=' +
      encodeURIComponent(VID) +
      '&f=' +
      encodeURIComponent(s.watched || ''),
    function (j) {
      var cur = readLib();
      if (!j || !j.watched || !cur || !cur.state) return;
      cur.state.watched = j.watched;
      cur._mtime = new Date().toISOString();
      try {
        localStorage.setItem(LIBKEY, JSON.stringify(cur));
      } catch (e) {}
      pushLib(true);
    }
  );
}
/* Leaving after the credits started (90 %), as stremio-core: the position goes back to the
   start and a series moves on to its next episode, which Continue Watching then offers on
   every device. `toNext` (the Next button) moves on even before the credits. */
function finishSession(toNext) {
  if (NO_HISTORY || LIVE || !v.duration) return;
  saveProgress();
  var it = readLib();
  if (!it || !it.state || it.state.video_id !== (VID || ID)) return;
  var s = it.state;
  if (!toNext && !watchFinished(s.timeOffset, s.duration)) return;
  rememberUpNext();
  s.timeOffset = 0;
  if (TYPE === 'series' && NEXTVID) {
    s.video_id = NEXTVID;
    s.timeOffset = 1;
    s.timeWatched = 0;
    s.flaggedWatched = 0;
    var at = episodeOfId(NEXTVID);
    if (at) {
      s.season = at.season;
      s.episode = at.episode;
    }
  }
  sessionDone = true;
  it._mtime = new Date().toISOString();
  try {
    localStorage.setItem(LIBKEY, JSON.stringify(it));
  } catch (e) {}
}
// binge: when the episode ends, count down to the next one (up-next.js)
var endHandled = false;
function onVideoEnd() {
  if (endHandled || LIVE) return;
  endHandled = true;
  finishSession(false);
  pushLib(true);
  var binge = lsGet('bingeWatch', 'true') !== 'false' && lsGet('enableNextVideo', 'true') !== 'false';
  if (binge && NEXTHREF && !npDismissed) startAutoNext();
}
v.addEventListener('ended', onVideoEnd);
/* Some streams stop a moment before their stated length and the TV never reports the end:
   a video that stays still in its last second and a half has ended. */
var END_STALL_MS = 4000,
  endStillAt = -1,
  endStillSince = 0;
setInterval(function () {
  var left = v.duration ? v.duration - v.currentTime : Infinity;
  if (left > 5) endHandled = false;
  if (left > 1.5 || v.paused || v.currentTime !== endStillAt) {
    endStillAt = v.currentTime;
    endStillSince = Date.now();
    return;
  }
  if (Date.now() - endStillSince >= END_STALL_MS) onVideoEnd();
}, 1000);
// Subtitle and audio preferences, external and embedded subtitle tracks and the overlay.
// ---- external subtitles (English first) ----
var extSubs = [],
  cues = null,
  subSize = 0,
  subColor = '#fff',
  subOutline = '#000000',
  subBgOp = 0,
  curSub = 'off',
  subDelay = 0,
  subView = 'root';
// ---- pull the interface Settings (same-origin localStorage) so they drive OUR player ----
function lsGet(k, d) {
  try {
    var v = localStorage.getItem(k);
    return v == null ? d : v;
  } catch (e) {
    return d;
  }
}
var subSizeStep = parseInt(lsGet('subtitleSize', '2'), 10);
if (!(subSizeStep >= 0 && subSizeStep < SIZEPCT.length)) subSizeStep = 2;
subSize = subSizeOf(subSizeStep);
/* one step bigger (1) or smaller (-1), kept as the Settings size */
function stepSubSize(by) {
  subSizeStep = Math.max(0, Math.min(SIZEPCT.length - 1, subSizeStep + by));
  subSize = subSizeOf(subSizeStep);
  keepSetting('subtitleSize', subSizeStep);
  tvTrackSize();
}
/* a track the TV draws itself (v.tvTrackOn) has five sizes: the two smallest of Settings share
   its smallest, the two biggest its biggest */
function tvTrackSize() {
  if (v.tvTrackOn) v.tvTextSize(Math.max(0, Math.min(4, subSizeStep - 1)));
}
subColor = lsGet('subsColor', '#ffffff');
subOutline = lsGet('subsOutlineColor', '#000000');
subBgOp = parseFloat(lsGet('subsBgStyle', '0')) || 0;
/* The choices the player's Style menu goes through, the same ones as Settings
   (settings-defs.js): colours, background strengths and outline widths. */
var SUB_COLORS = ['#ffffff', '#ffe600', '#00e5ff', '#7cf29c', '#d9d9d9'],
  SUB_BACKGROUNDS = ['0', '.3', '.6', '1'],
  SUB_OUTLINE_ORDER = ['thin', 'normal', 'thick'];
var subOutlineWidth = SUB_OUTLINES[lsGet('subsOutlineWidth', 'normal')]
    ? lsGet('subsOutlineWidth', 'normal')
    : 'normal',
  subShadow = lsGet('subsShadow', 'false') === 'true',
  /* Settings: lines for the hard of hearing without their [sounds], (noises) and SPEAKER: */
  NO_SDH = lsGet('subsNoSdh', 'false') === 'true';
/* the next of a list of choices, from the one in use (or the first) */
function nextChoice(list, now) {
  var at = list.indexOf(String(now).toLowerCase());
  return list[(at + 1) % list.length];
}
/* how far from the bottom of the screen, in percent, and how solid (the player's Style menu) */
var subBottom = parseInt(lsGet('subsBottom', '8'), 10) || 8,
  subOpacity = parseFloat(lsGet('subsOpacity', '1')) || 1;
subEl.style.bottom = subBottom + '%';
var SEEKSTEP = parseInt(lsGet('seekStep', '10'), 10) || 10;
var EMBMODE = lsGet('embSubsMode', 'server');
// "server"=our ffmpeg extraction, "native"=the TV's own player draws the track (LG), else TV textTracks
var PREVIEW_ON = HAS_MEDIA_TOOLS && lsGet('scrubPreview', 'false') === 'true';
// the interface language's subtitles when the setting was NEVER configured; a stored "" = user chose Off
var rawSub = lsGet('subsLang', null);
if (rawSub == null) rawSub = lsGet('subtitles', null);
var WANTSUB = (rawSub == null ? defaultMediaLanguage() : rawSub).toLowerCase();
var WANTSUB2 = lsGet('subsLang2', '');
var AUDIO_AUTO = lsGet('enableDefaultAudioTrack', 'false') === 'true';
var WANTAUD = AUDIO_AUTO ? (lsGet('defaultAudioTrack', defaultMediaLanguage()) || '').toLowerCase() : '';
var WANTAUD2 = AUDIO_AUTO ? lsGet('defaultAudioTrack2', '') : '';
/* TVs and addons name a language in two or three letters, sometimes with a region */
var LANG_CODES = {
  pt: 'por',
  pob: 'por',
  en: 'eng',
  es: 'spa',
  fr: 'fre',
  fra: 'fre',
  it: 'ita',
  de: 'ger',
  deu: 'ger',
  ar: 'ara',
  ru: 'rus',
  tr: 'tur',
  pl: 'pol',
  nl: 'dut',
  nld: 'dut',
  sv: 'swe',
  he: 'heb',
  hi: 'hin',
  ja: 'jpn',
  ko: 'kor',
  zh: 'chi',
  zho: 'chi',
  spl: 'spa',
  ro: 'rum',
  ron: 'rum',
  el: 'gre',
  ell: 'gre',
  cs: 'cze',
  ces: 'cze',
  da: 'dan',
  fi: 'fin',
  no: 'nor',
  nb: 'nor',
  nob: 'nor',
  hu: 'hun',
  bg: 'bul',
  uk: 'ukr',
  sr: 'srp',
  hr: 'hrv',
  sk: 'slo',
  slk: 'slo',
  sl: 'slv'
};
function languageCode(lang) {
  var base = (lang || '').toLowerCase().split(/[-_]/)[0];
  return LANG_CODES[base] || base;
}
function sameLanguage(a, b) {
  a = languageCode(a);
  return !!a && a === languageCode(b);
}
/* Portuguese of Brazil and of Portugal, and Latin American and European Spanish, are told apart for
   the subtitle lists and the first choice, from the code or the name the file or the addon gives
   ("pob", "pt-BR", "Portuguese (Brazil)"); everything else goes by language only. */
var BRAZILIAN = /^(pob|pb|pt[-_]?br|br)$|brazil|brasil/i,
  LATIN_AMERICAN = /^(spl|es[-_]?(419|la|mx|ar|co|cl|us))$|latin/i;
function subVariantKey(lang, name) {
  var code = languageCode(lang);
  if (code === 'por') return BRAZILIAN.test(lang || '') || BRAZILIAN.test(name || '') ? 'pob' : 'por';
  if (code === 'spa')
    return LATIN_AMERICAN.test(lang || '') || LATIN_AMERICAN.test(name || '') ? 'spl' : 'spa';
  return code;
}
/* the variant wanted for a language of Settings: its own when it names one, otherwise the interface's
   (Settings' "por" is Portuguese of Brazil with the interface in pt-BR, of Portugal in pt-PT) */
function wantedVariant(lang) {
  var l = String(lang || '').toLowerCase();
  if (!/^(por|spa)$/.test(languageCode(l)) || /^(pob|pt[-_]?(br|pt)|spl|es[-_]?(419|es|la|mx))$/.test(l))
    return subVariantKey(l);
  return sameLanguage(UI_LANG, l) ? subVariantKey(UI_LANG) : subVariantKey(l);
}
/* Choices remembered per title (the series, not the episode): the audio language, the
   subtitle language or Off, whether it was inside the file, and the subtitle delay. They
   win over the Settings defaults, so an anime watched in Japanese with Portuguese subtitles
   stays that way. */
var TITLE_PREF_KEY = 'tvtitle_' + ID;
var WANT_EMB = '',
  WANT_SUB_URL = '',
  WANT_SUB_SRC = '';
function titlePref() {
  try {
    return JSON.parse(localStorage.getItem(TITLE_PREF_KEY) || 'null') || {};
  } catch (e) {
    return {};
  }
}
function saveTitlePref(field, value) {
  var fields = {};
  fields[field] = value;
  saveTitlePrefs(fields);
}
function saveTitlePrefs(fields) {
  if (!ID || NO_HISTORY) return;
  var p = titlePref();
  for (var field in fields) p[field] = fields[field];
  try {
    localStorage.setItem(TITLE_PREF_KEY, JSON.stringify(p));
  } catch (e) {}
}
(function () {
  var p = titlePref();
  if (p.aud) WANTAUD = p.aud;
  if (p.sub) WANTSUB = p.sub === 'off' ? '' : p.sub;
  if (p.embLang) WANT_EMB = p.embLang;
  WANT_SUB_URL = p.subUrl || '';
  WANT_SUB_SRC = p.subSrc || '';
  if (typeof p.delay === 'number') subDelay = p.delay;
})();
var embTracks = null,
  embTracksLoading = false,
  embTracksLoaded = false,
  embErr = '',
  embTimeout = false,
  embN = -1,
  /* the chosen track's place among the text tracks, which the TV's own player counts by */
  embTi = null,
  embFirst = false,
  embFailed = false;
var autoSubDone = false;
/* Full subtitles before those for the hard of hearing, then forced ones, commentary last; with
   Settings' forced only, a forced one or none. From the file's marks (kind) or the name. */
var FORCED_ONLY = lsGet('forcedSubs', 'false') === 'true';
function subRank(s) {
  var n = String(s.name || '').toLowerCase();
  if (s.kind === 'commentary' || /comment/.test(n)) return 3;
  if (s.kind === 'forced' || /forced|signs/.test(n)) return 2;
  if (s.kind === 'sdh' || /\bsdh\b|hearing/.test(n)) return 1;
  return 0;
}
/* the wanted variant (Brazilian Portuguese for Brazil) first, then the fullest subtitle, then the
   one made for this video's release (fit, from the local server), which is the one in sync */
function bestOfLanguage(list, lang) {
  var best = null,
    want = wantedVariant(lang);
  function score(s) {
    return (subVariantKey(s.lang, s.name) === want ? 0 : 1000) + subRank(s) * 100 - Math.min(99, s.fit || 0);
  }
  for (var i = 0; list && i < list.length; i++) {
    var s = list[i];
    if (!sameLanguage(s.lang, lang) || (FORCED_ONLY && subRank(s) !== 2)) continue;
    if (!best || score(s) < score(best)) best = s;
  }
  return best;
}
function subOfLanguage(lang) {
  return bestOfLanguage(extSubs, lang);
}
/* The subtitle chosen for this title: the same one in this episode, or the same addon's in
   that language in another. */
function chosenSub() {
  var i,
    sameSource = [];
  for (i = 0; WANT_SUB_URL && i < extSubs.length; i++) if (extSubs[i].u === WANT_SUB_URL) return extSubs[i];
  /* the best of that addon's, so Brazilian Portuguese stays Brazilian ("Portuguese" comes first in the list) */
  for (i = 0; WANT_SUB_SRC && i < extSubs.length; i++)
    if (extSubs[i].src === WANT_SUB_SRC) sameSource.push(extSubs[i]);
  return bestOfLanguage(sameSource, WANTSUB);
}
function autoSub() {
  if (autoSubDone || curSub !== 'off' || !WANTSUB || WANT_EMB) return;
  var found = chosenSub() || subOfLanguage(WANTSUB) || subOfLanguage(WANTSUB2);
  if (!found) return;
  autoSubDone = true;
  setExtSub(found.u);
  showToast(P.subtitles + ': ' + found.name);
}
/* A subtitle from inside the file, chosen before for this title. Reading the tracks costs
   the TV some effort, so only the titles that need it do so, once the film is playing. */
function autoEmb() {
  if (!WANT_EMB) return;
  var want = WANT_EMB;
  WANT_EMB = '';
  if (curSub !== 'off') return;
  var track = bestOfLanguage(embTracks, want);
  if (track) {
    setEmbSub(track.n, track.ti);
    showToast(P.subtitles + ': ' + track.name);
    return;
  }
  autoSub();
}
v.addEventListener('playing', function () {
  if (WANT_EMB) ensureEmbTracks();
});
/* External subtitles from the account's subtitle addons (same-origin localStorage, as the
   interface keeps them), asked by the local server with this file's name and hash; with
   none installed the server asks the public OpenSubtitles addon. */
function subtitleAddons() {
  var list = [];
  try {
    list = JSON.parse(localStorage.getItem('addons') || '[]') || [];
  } catch (e) {}
  return addonsForVideo(list, 'subtitles', TYPE, VID, TWIN);
}
var extSubsLoading = false;
function loadExtSubs() {
  if (LIVE) return;
  extSubsLoading = true;
  var ref = (location.search.match(/[?&]ref=([^&]+)/) || [])[1] || '';
  try {
    var x = new XMLHttpRequest();
    x.open('POST', '/subs', true);
    x.setRequestHeader('Content-Type', 'application/json');
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      extSubsLoading = false;
      var j = null;
      try {
        j = JSON.parse(x.responseText);
      } catch (e) {}
      if (j && j.subtitles) {
        extSubs = j.subtitles;
        autoSub();
      }
    };
    x.send(
      JSON.stringify({
        ref: decodeURIComponent(ref),
        type: TYPE,
        vid: VID,
        twin: TWIN,
        addons: subtitleAddons()
      })
    );
  } catch (e) {
    extSubsLoading = false;
  }
}
if (TYPE && VID) loadExtSubs();
// honour the Settings default audio language: enable the matching embedded audio track
var autoAudDone = false;
function audioOfLanguage(ts, lang) {
  for (var i = 0; i < ts.length; i++) if (sameLanguage(ts[i].language, lang)) return i;
  return -1;
}
function autoAudio() {
  if (autoAudDone || !WANTAUD) return;
  try {
    var ts = v.audioTracks;
    if (!ts || !ts.length) return;
    var found = audioOfLanguage(ts, WANTAUD);
    if (found < 0) found = audioOfLanguage(ts, WANTAUD2);
    if (found < 0) return;
    autoAudDone = true;
    for (var j = 0; j < ts.length; j++) ts[j].enabled = j === found;
  } catch (e) {}
}
v.addEventListener('loadeddata', autoAudio);
v.addEventListener('canplay', autoAudio);
// On this CPU, ffprobe during startup makes the remote stutter. Probe only when
// the user actually opens the subtitle menu.
function ensureEmbTracks() {
  /* a player that decodes the file itself already knows its tracks */
  if (v.textTrackList) {
    embTracks = v.textTrackList();
    autoEmb();
    return;
  }
  if (embTracksLoaded || embTracksLoading) return;
  embTracksLoading = true;
  xhr('/subtitle-tracks?u=' + encodeURIComponent(URL), function (j) {
    embTracksLoading = false;
    embTracksLoaded = true;
    embTracks = (j && j.tracks) || [];
    embErr = (j && j.err) || '';
    embTimeout = !!(j && j.timeout);
    /* a failed read is asked again the next time the menu opens (or on Try again) */
    if (embErr || !j) embTracksLoaded = false;
    autoEmb();
  });
}
/* v.tvTrackOn: the TV is drawing a track of the file itself (video.tvTextTrack), so the player
   holds no lines */
function tvTrackOff() {
  if (!v.tvTrackOn) return;
  v.tvTrackOn = false;
  v.tvTextTrack(-1);
}
function setExtSub(u) {
  if (v.selectTextTrack) v.selectTextTrack(-1);
  tvTrackOff();
  curSub = 'ext:' + u;
  trackChosenAt = Date.now();
  embN = -1;
  cues = null;
  subEl.textContent = '';
  for (var i = 0; i < v.textTracks.length; i++) {
    try {
      v.textTracks[i].mode = 'disabled';
    } catch (e) {}
  }
  /* its language tells the server the code page of an old file that is not UTF-8 */
  var lang = '';
  for (var k = 0; k < extSubs.length; k++) if (extSubs[k].u === u) lang = extSubs[k].lang || '';
  xhr('/sub?u=' + encodeURIComponent(u) + '&lang=' + encodeURIComponent(lang), function (j) {
    if (curSub !== 'ext:' + u) return;
    cues = (j && j.cues) || [];
    if (!cues.length && nextExtSub(u)) return;
    releaseSubHold();
  });
}
/* A subtitle that did not download or came empty: the next best of the same language and variant
   takes its place, without opening the menu. */
var failedSubs = {};
function nextExtSub(u) {
  failedSubs[u] = true;
  var failed = null,
    others = [],
    i;
  for (i = 0; i < extSubs.length; i++) if (extSubs[i].u === u) failed = extSubs[i];
  if (!failed) return false;
  var variant = subVariantKey(failed.lang, failed.name);
  for (i = 0; i < extSubs.length; i++)
    if (!failedSubs[extSubs[i].u] && subVariantKey(extSubs[i].lang, extSubs[i].name) === variant)
      others.push(extSubs[i]);
  var next = bestOfLanguage(others, failed.lang);
  if (!next) return false;
  setExtSub(next.u);
  showToast(P.subtitles + ': ' + next.name);
  return true;
}
// embedded: the TV never exposes MKV sub cues to JS (textTracks empty), so the server
// demuxes them with ONE sequential ffmpeg read (~9x realtime) and we poll for new cues
// (append-only) rendered in OUR overlay; finished tracks are disk-cached server-side.
function embQS() {
  return (
    'u=' +
    encodeURIComponent(URL) +
    '&n=' +
    embN +
    '&id=' +
    encodeURIComponent(ID) +
    '&vid=' +
    encodeURIComponent(VID)
  );
}
var embPolling = false;
function pollEmbCues() {
  if (embN < 0 || embPolling) return;
  var want = embN;
  embPolling = true;
  xhr(
    '/subtitle-cues?' + embQS() + '&since=' + (cues ? cues.length : 0) + '&t=' + (v.currentTime | 0),
    function (j) {
      embPolling = false;
      if (want !== embN || !j) return;
      if (j.gone) {
        setEmbSub(embN, embTi);
        return;
      }
      // server restarted / job reaped -> re-kick
      if (j.cues && j.cues.length) {
        if (!cues) cues = [];
        for (var i = 0; i < j.cues.length; i++) cues.push(j.cues[i]);
        subEl._t = null;
        if (!embFirst) {
          embFirst = true;
          showToast(P.subtitlesReady);
          releaseSubHold();
        }
      }
      /* too slow, or not read at all: the TV's own player may still draw it */
      if (tooSlow(j) || (j.err && !cues.length && v.tvTextTrack && embTi != null)) return letTvDraw(want);
      if (j.err && !cues.length) {
        embFailed = true;
        showToast(P.subtitleFailed);
        releaseSubHold();
      }
      /* nothing more will come */
      if (j.final) embN = -1;
    }
  );
}
/* A file too heavy to read a second time while it plays (4K on most TVs) never gives its lines in
   time. On LG the TV's own player can draw the track instead: without the viewer's colours and
   delay, but there. True once the lines have been behind the film for TOO_SLOW_MS of playing. */
var TOO_SLOW_MS = 15000,
  behindSince = 0,
  askingTv = false;
/* a track of signs only: minutes without a line are how it is, not a slow read */
function onlySigns() {
  return (embTracks || []).some(function (track) {
    return track.n === embN && subRank(track) === 2;
  });
}
function tooSlow(answer) {
  var t = v.currentTime,
    ready = answer.done || v.paused || !v.tvTextTrack || embTi == null || onlySigns();
  /* a sign or a watermark that lasts for minutes does not mean the lines after it were read */
  for (var i = cues ? cues.length - 1 : -1; i >= 0 && !ready; i--)
    ready = cues[i].s > t || (cues[i].e > t && cues[i].e - cues[i].s < 30);
  if (ready) behindSince = 0;
  else if (!behindSince) behindSince = Date.now();
  return !!behindSince && Date.now() - behindSince >= TOO_SLOW_MS;
}
function letTvDraw(n) {
  behindSince = 0;
  if (askingTv) return;
  askingTv = true;
  v.tvTextTrack(embTi, function (ok) {
    askingTv = false;
    if (curSub !== 'emb:' + n) {
      /* another subtitle was chosen meanwhile */
      if (ok && !v.tvTrackOn) v.tvTextTrack(-1);
      return;
    }
    /* refused: the lines of the server, late, are still better than none, and it is not asked again */
    if (!ok) {
      embTi = null;
      return;
    }
    v.tvTrackOn = true;
    tvTrackSize();
    embN = -1;
    embFirst = true;
    cues = [];
    subEl.textContent = '';
    subEl._t = null;
    showToast(P.tvDrawsSubs);
    releaseSubHold();
  });
}
// TRY NATIVE: the TV already decodes the MKV; ask its pipeline to render this text track
// (mode="showing"). Far better than demuxing over the network if the TV exposes the tracks.
/* Lines from the player itself arrive one at a time, with how long each one lasts. */
function setPlayerTextTrack(n) {
  curSub = 'emb:' + n;
  trackChosenAt = Date.now();
  embN = -1;
  cues = [];
  embFirst = true;
  embFailed = false;
  subEl.textContent = '';
  subEl._t = null;
  v.selectTextTrack(n, function (ms, text) {
    cues = text ? [{ s: 0, e: v.currentTime + ms / 1000, t: text }] : [];
    renderSub();
  });
}
function setEmbSub(n, ti) {
  if (v.selectTextTrack) return setPlayerTextTrack(n);
  tvTrackOff();
  curSub = 'emb:' + n;
  embTi = ti == null ? null : ti;
  behindSince = 0;
  trackChosenAt = Date.now();
  cues = [];
  embFirst = false;
  embFailed = false;
  subEl.textContent = '';
  if (EMBMODE !== 'native') return readEmbSub(n);
  /* Settings: "native". Nothing is polled (embN) while the TV is asked; the server reads the
     track as usual if neither the TV's player nor its text tracks take it */
  embN = -1;
  function textTrack() {
    try {
      for (var i = 0; i < v.textTracks.length; i++) v.textTracks[i].mode = 'disabled';
      var tt = v.textTracks[ti || 0];
      if (!tt) return false;
      tt.mode = 'showing';
      return true;
    } catch (e) {
      return false;
    }
  }
  function settle(drawnByTv) {
    if (curSub !== 'emb:' + n) return;
    v.tvTrackOn = drawnByTv;
    tvTrackSize();
    if (drawnByTv || textTrack()) {
      embFirst = true;
      showToast(P.nativeSubs);
      releaseSubHold();
      return;
    }
    showToast(P.noNative);
    readEmbSub(n);
  }
  /* the TV counts the text tracks only (ti): n also counts image subtitles, so a Blu-ray's
     PGS tracks listed first would point it at another track */
  if (v.tvTextTrack && ti != null) v.tvTextTrack(ti, settle);
  else settle(false);
}
/* the server reads the track out of the file and the player polls for its lines */
function readEmbSub(n) {
  embN = n;
  xhr('/subtitle-start?' + embQS() + '&t=' + (v.currentTime | 0), function (j) {
    if (embN !== n || !j) return;
    if (j.cues && j.cues.length) {
      cues = j.cues;
      subEl._t = null;
      embFirst = true;
      /* a track kept on storage is complete: nothing is being read, so there is nothing to poll */
      if (j.final) embN = -1;
      showToast(j.cached ? P.loaded : P.ready);
      releaseSubHold();
    } else if (j.started) {
      showToast(P.preparingSubs);
    } else if (j.err) {
      embFailed = true;
      showToast(P.noEmbedded);
      releaseSubHold();
    }
  });
}
/* While something the viewer asked for is still loading (the track list, the subtitle
   list, a chosen subtitle or audio track), the controls stay on screen instead of hiding
   after the usual few seconds (controls.js hideControls). The wait has a limit so a track
   that never loads cannot keep them up forever. */
var BUSY_LIMIT_MS = 45000,
  trackChosenAt = 0,
  audioChosenAt = 0;
function playerBusy() {
  var now = Date.now();
  if (mode === 'menu' && (embTracksLoading || extSubsLoading)) return true;
  /* the episodes and sources of the menu are still being asked: it stays until they come */
  if (mode === 'menu' && subView === 'sources' && sourcesLeft > 0) return true;
  if (mode === 'menu' && subView === 'episodes' && !seasonList) return true;
  if (now - trackChosenAt < BUSY_LIMIT_MS) {
    if (curSub.indexOf('ext:') === 0 && cues === null) return true;
    if (curSub.indexOf('emb:') === 0 && !embFirst && !embFailed) return true;
  }
  return now - audioChosenAt < 15000 && v.readyState < 3;
}
function subsOff() {
  if (v.selectTextTrack) v.selectTextTrack(-1);
  tvTrackOff();
  curSub = 'off';
  embN = -1;
  cues = null;
  subEl.textContent = '';
  releaseSubHold();
}
/* A subtitle chosen in the menu should start with the line being spoken, so playback waits
   for it, ten seconds at most, and carries on if it is late. Only a video that was playing
   is held, and any play or pause key takes over (setPlaying). */
var SUB_HOLD_LIMIT_MS = 10000,
  subHolding = false,
  subHoldLimit = null,
  subHoldPoll = null;
function subtitleLoading() {
  if (curSub.indexOf('ext:') === 0) return cues === null;
  return curSub.indexOf('emb:') === 0 && !embFirst && !embFailed;
}
function holdForSubtitle() {
  if (subHolding || v.paused || v.ended || load.style.display !== 'none' || !subtitleLoading()) return;
  subHolding = true;
  try {
    v.pause();
  } catch (e) {}
  showToast(P.loadingSubtitle, SUB_HOLD_LIMIT_MS);
  subHoldLimit = setTimeout(function () {
    showToast(P.preparingSubs);
    releaseSubHold();
  }, SUB_HOLD_LIMIT_MS);
  /* a track already extracted answers at once: no need to wait for the slow poll */
  if (embN >= 0) subHoldPoll = setInterval(pollEmbCues, 1000);
}
function dropSubHold() {
  subHolding = false;
  clearTimeout(subHoldLimit);
  clearInterval(subHoldPoll);
}
function releaseSubHold() {
  if (!subHolding) return;
  dropSubHold();
  try {
    var r = v.play();
    if (r && r.catch) r.catch(function () {});
  } catch (e) {}
}
function audioName() {
  try {
    for (var i = 0; i < v.audioTracks.length; i++) {
      var a = v.audioTracks[i];
      if (a.enabled) return a.label || a.language || P.audio + ' ' + (i + 1);
    }
  } catch (e) {}
  return P.defaultAudio;
}
function subtitleName() {
  if (curSub === 'off') return P.off;
  if (curSub.indexOf('emb:') === 0) {
    var n = parseInt(curSub.slice(4), 10);
    if (embTracks)
      for (var i = 0; i < embTracks.length; i++)
        if (embTracks[i].n === n) return embTracks[i].name || P.embedded + ' ' + (i + 1);
    return P.embedded;
  }
  if (curSub.indexOf('ext:') === 0) {
    var u = curSub.slice(4);
    for (var j = 0; j < extSubs.length; j++)
      if (extSubs[j].u === u) return extSubs[j].name || extSubs[j].lang || P.external;
    return P.external;
  }
  return P.off;
}
function selectedLabel(label, on) {
  return label + (on ? ' — ' + P.selected : '');
}
function eh(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function subStyle(size) {
  return subtitleCss({
    size: size,
    color: subColor,
    opacity: subOpacity,
    outline: subOutline,
    outlineWidth: subOutlineWidth,
    shadow: subShadow,
    background: subBgOp
  });
}
/* ---- which lines show now ----
   Several lines may be spoken or shown at once: two people, or a sign while someone talks. Cues can
   arrive out of order (an extraction restarted from 0 appends earlier lines), so they are found by a
   full scan, which also records when the set next changes; until then it is reused: one scan per
   subtitle boundary instead of one per timeupdate. */
var cueMemo = { list: null, len: 0, from: 0, until: -1, now: [] };
function cuesAt(t) {
  var m = cueMemo;
  if (m.list === cues && m.len === cues.length && t >= m.from && t < m.until) return m.now;
  var now = [],
    until = Infinity;
  for (var i = 0; i < cues.length; i++) {
    var c = cues[i];
    if (t >= c.s && t < c.e) {
      now.push(c);
      if (c.e < until) until = c.e;
    } else if (c.s > t && c.s < until) until = c.s;
  }
  m.list = cues;
  m.len = cues.length;
  m.from = t;
  m.until = until;
  m.now = showable(now);
  return m.now;
}
/* where a line goes, as the numpad (2 is bottom centre), and whether at a point of the picture */
function cuePlace(c) {
  return (ASS_STYLE && c.l && c.l.a) || 2;
}
function atPoint(c) {
  return ASS_STYLE && !!c.l && c.l.x != null;
}
/* What a TV can show and someone can read of the lines of one moment: not the same text twice in one
   place (typesetters put a sign over its own shadow), nor a line that runs a blink into the next one,
   and a few at most in each place. */
var OVERRUN_SECONDS = 0.25,
  LINES_PER_PLACE = 3,
  SIGNS_AT_ONCE = 8;
function showable(now) {
  if (now.length < 2) return now;
  var seen = {},
    count = {},
    out = [],
    i;
  /* the last to start first, those that start together as the file has them: they are the ones kept */
  var order = now.map(function (c, at) {
    return { c: c, at: at };
  });
  order.sort(function (a, b) {
    return b.c.s - a.c.s || a.at - b.at;
  });
  for (i = 0; i < order.length; i++) {
    var c = order[i].c,
      point = atPoint(c),
      place = point ? 'point' : cuePlace(c),
      id = c.t + '|' + (point ? c.l.x.toFixed(2) + ',' + c.l.y.toFixed(2) : place);
    if (seen[id]) continue;
    seen[id] = true;
    /* order[i - 1] started after it, or with it */
    var overrun = false;
    for (var j = 0; j < i && !point && !overrun; j++) {
      var later = order[j].c;
      overrun =
        later.s > c.s && !atPoint(later) && cuePlace(later) === place && c.e - later.s < OVERRUN_SECONDS;
    }
    if (overrun) continue;
    count[place] = (count[place] || 0) + 1;
    if (count[place] <= (point ? SIGNS_AT_ONCE : LINES_PER_PLACE)) out.push(c);
  }
  return out;
}

/* ---- how a line looks ----
   The look the file gives a line (server/cues.js), unless Settings turns it off: its place, italic,
   bold and colour, of the whole line or of pieces of it. */
var ASS_STYLE = lsGet('assStyle', 'true') === 'true';
function lookStyle(look) {
  if (!ASS_STYLE || !look) return '';
  return (
    (look.i ? 'font-style:italic;' : '') +
    (look.b ? 'font-weight:700;' : '') +
    (look.c ? 'color:' + look.c + ';' : '')
  );
}
/* the part of the screen the picture covers, inside its black bars */
function pictureBox() {
  var w = window.innerWidth || 1920,
    h = window.innerHeight || 1080,
    vw = v.videoWidth || 0,
    vh = v.videoHeight || 0;
  if (!vw || !vh) return { x: 0, y: 0, w: w, h: h };
  var fit = v.style && v.style.objectFit === 'cover' ? Math.max : Math.min,
    scale = fit(w / vw, h / vh);
  return { x: (w - vw * scale) / 2, y: (h - vh * scale) / 2, w: vw * scale, h: vh * scale };
}
/* A sign keeps the size the file gives it, so it fits where it was put, within what can be read and
   what does not cover the film. ASS measures a letter with the space around it. */
var ASS_LETTER = 0.8;
function signSize(look, box) {
  if (!look.z) return subSize;
  return Math.round(Math.max(subSize * 0.5, Math.min(subSize * 1.5, look.z * box.h * ASS_LETTER)));
}
function lineEl(c, text, size) {
  var line = document.createElement('span');
  line.style.cssText = subStyle(size || subSize) + 'white-space:pre-line;' + lookStyle(c.l);
  /* a line that lost its sounds or speakers no longer matches its pieces */
  if (!ASS_STYLE || !c.r || text !== c.t) {
    line.textContent = text;
    return line;
  }
  for (var i = 0; i < c.r.length; i++) {
    /* not a span: player.css draws those as lines */
    var piece = document.createElement('i');
    piece.style.cssText = 'font-style:normal;' + lookStyle(c.r[i]);
    piece.textContent = c.r[i].t;
    line.appendChild(piece);
  }
  return line;
}
/* The box of one place of the screen. Bottom centre is #sub itself, where every plain subtitle is;
   7, 8 and 9 are the top row, 4, 5 and 6 the middle; 1, 4 and 7 lean left, 3, 6 and 9 right. */
function placeEl(a) {
  if (a === 2) return subEl;
  var el = document.createElement('div'),
    middle = 'translateY(-50%)';
  el.style.cssText =
    'position:fixed;left:6%;right:6%;text-align:' +
    (a % 3 === 1 ? 'left' : a % 3 === 0 ? 'right' : 'center') +
    ';' +
    (a >= 7
      ? 'top:6%'
      : a >= 4
        ? 'top:50%;-webkit-transform:' + middle + ';transform:' + middle
        : 'bottom:' + subBottom + '%');
  subEl.appendChild(el);
  return el;
}
/* a line at a point of the picture: its place says which corner or side of the line is there */
function drawSign(c, text, box) {
  var el = document.createElement('div'),
    a = c.l.a,
    shift =
      'translate(' +
      (a % 3 === 1 ? '0' : a % 3 === 0 ? '-100%' : '-50%') +
      ',' +
      (a >= 7 ? '0' : a >= 4 ? '-50%' : '-100%') +
      ')';
  el.style.cssText =
    'position:fixed;white-space:nowrap;left:' +
    Math.round(box.x + c.l.x * box.w) +
    'px;top:' +
    Math.round(box.y + c.l.y * box.h) +
    'px;text-align:' +
    (a % 3 === 1 ? 'left' : a % 3 === 0 ? 'right' : 'center') +
    ';-webkit-transform:' +
    shift +
    ';transform:' +
    shift;
  var line = lineEl(c, text, signSize(c.l, box));
  line.style.whiteSpace = 'pre';
  el.appendChild(line);
  subEl.appendChild(el);
}
/* A style or the delay changed in the menu: the line on screen now shows it at once. Waiting for the
   next time update left it as it was until the next line when paused, and on the TVs whose own
   player hands the lines over one by one. */
function restyleSub() {
  subEl._t = null;
  renderSub();
}
/* [music], (laughs), speaker names in capitals and the lines left empty by them */
function withoutSdh(text) {
  return String(text)
    .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
    .replace(/^\s*-?\s*[A-Z\u00c0-\u00dc][A-Z\u00c0-\u00dc0-9 .'-]{1,24}:\s*/gm, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/^[\s-]*$\n?/gm, '')
    .replace(/\s+$/, '');
}
function renderSub() {
  if (curSub === 'off') return;
  var now = cues && cues.length ? cuesAt(v.currentTime - subDelay) : [],
    lines = [],
    key = '',
    i;
  for (i = 0; i < now.length; i++) {
    var text = NO_SDH ? withoutSdh(now[i].t) : now[i].t;
    if (!text) continue;
    lines.push({ c: now[i], t: text });
    key +=
      text + '|' + cuePlace(now[i]) + (atPoint(now[i]) ? '@' + now[i].l.x + ',' + now[i].l.y : '') + '\n';
  }
  if (subEl._t === key) return;
  subEl._t = key;
  subEl.textContent = '';
  var places = {},
    box = null;
  for (i = 0; i < lines.length; i++) {
    var c = lines[i].c,
      a = cuePlace(c);
    if (atPoint(c)) {
      box = box || pictureBox();
      drawSign(c, lines[i].t, box);
      continue;
    }
    /* The line that was there first keeps its place next to the edge. They come newest first, which is
       already their order at the bottom of the screen; at the top a newer one goes under the older. */
    var place = places[a] || (places[a] = { el: placeEl(a), rows: [] }),
      row = document.createElement('div'),
      before = null;
    row.appendChild(lineEl(c, lines[i].t));
    for (var r = 0; a >= 7 && r < place.rows.length && !before; r++)
      if (place.rows[r].s > c.s) before = place.rows[r].el;
    place.el.insertBefore(row, before);
    place.rows.push({ el: row, s: c.s });
  }
}
// Control bar, buffering state, toasts, diagnostics and local service recovery.
function updatePP() {
  var b = document.getElementById('b_pp');
  b.innerHTML = v.paused ? '<i class=ic-play></i>' : '<i class=ic-pause></i>';
}
v.addEventListener('play', updatePP);
v.addEventListener('pause', updatePP);
if (NEXTVID) {
  document.getElementById('b_next').style.display = '';
}
var btns = [];
(function () {
  var ids = ['b_media', 'b_ep', 'b_src', 'b_rw', 'b_pp', 'b_ff', 'b_next', 'b_set'];
  for (var i = 0; i < ids.length; i++) {
    var el = document.getElementById(ids[i]);
    if (el && el.style.display !== 'none') {
      el._base = el.className;
      btns.push(el);
    }
  }
})();
/* a button this video has no use for (the episodes of a film) leaves the bar */
function dropButton(id) {
  var el = document.getElementById(id),
    at = btns.indexOf(el);
  el.style.display = 'none';
  if (at < 0) return;
  btns.splice(at, 1);
  if (bIdx > at) bIdx--;
}
/* the button the focus starts on and comes back to: play and pause */
function playButtonIndex() {
  return btns.indexOf(document.getElementById('b_pp'));
}
/* what the next episode's source should match (matchingNextSource) */
function nextSourcePref() {
  return {
    at: Date.now(),
    addon: ADDON,
    quality: QUALITY,
    compat: COMPAT,
    text: SNAME,
    binge: BINGE,
    langs: streamLanguages({ name: SNAME })
  };
}
/* kept for the title page of the episode being opened: the next one, unless another is named */
function rememberNextSource(vid) {
  vid = vid || NEXTVID;
  if (!ID || !vid) return;
  try {
    localStorage.setItem('tvnextpref_' + ID + '_' + vid, JSON.stringify(nextSourcePref()));
  } catch (e) {}
}
function forgetNextSource(vid) {
  try {
    localStorage.removeItem('tvnextpref_' + ID + '_' + (vid || NEXTVID));
  } catch (e) {}
}
var nextStarting = false;
function nextEp() {
  if (!NEXTHREF || nextStarting) return;
  nextStarting = true;
  try {
    finishSession(true);
    rememberNextSource();
    openNextDirect();
  } catch (e) {
    location.replace(appUrl(NEXTHREF));
  }
}
var mode = 'video',
  bIdx = playButtonIndex(),
  mIdx = 0,
  menuItems = [],
  hideT = null;
function fmt(s) {
  s = Math.max(0, s | 0);
  var h = (s / 3600) | 0,
    m = ((s % 3600) / 60) | 0,
    x = s % 60;
  function p(n) {
    return (n < 10 ? '0' : '') + n;
  }
  return (h ? h + ':' + p(m) : m) + ':' + p(x);
}
/* The bar's length must not change while the time counts. The TV browsers do not apply
   fixed-width digits, so once per video the time box gets the width of its longest form
   (every digit replaced by the widest one), and the text sits at its right edge. */
var timeWidthFor = 0;
function lockTimeWidth() {
  if (!v.duration || timeWidthFor === v.duration) return;
  timeWidthFor = v.duration;
  var full = fmt(v.duration),
    widest = 0;
  timeEl.style.minWidth = '';
  for (var d = 0; d < 10; d++) {
    var t = full.replace(/\d/g, String(d));
    timeEl.innerHTML = t + ' / ' + t + '<span class=trem>-' + t + '</span>';
    widest = Math.max(widest, timeEl.offsetWidth);
  }
  if (widest) timeEl.style.minWidth = widest + 2 + 'px';
  else timeWidthFor = 0; // measured while hidden: try again next time
}
/* elapsed / total, then the time left */
function paintTime(at) {
  /* a live channel has no length: the bar says so instead */
  if (LIVE) {
    timeEl.innerHTML = '<span class=live>' + tx('liveLabel') + '</span>';
    return;
  }
  lockTimeWidth();
  timeEl.innerHTML =
    fmt(at) + ' / ' + fmt(v.duration) + '<span class=trem>-' + fmt(Math.max(0, v.duration - at)) + '</span>';
}
/* The bar is hidden most of the time; timeupdate only repaints it while it is visible. */
function paintProgress() {
  if (LIVE) {
    fill.style.width = '100%';
    knob.style.left = '100%';
    return paintTime(0);
  }
  if (!v.duration || seekTarget >= 0) return;
  var pct = (v.currentTime / v.duration) * 100;
  fill.style.width = pct + '%';
  knob.style.left = pct + '%';
  paintTime(v.currentTime);
}
function showBar() {
  /* the file's details, chapters included, once the controls are brought up after the start,
     so FFprobe never competes with the first seconds of the film */
  if (v.currentTime > 15) ensureTechProbe();
  if (bar.className !== 'show') paintProgress();
  bar.className = 'show';
  if (hideT) clearTimeout(hideT);
  hideT = setTimeout(hideControls, mode === 'menu' ? 8000 : 5000);
}
/* After a few seconds without a key or the pointer, everything goes away and only the
   video stays: the bar, a focused button and the settings menu alike. The focus returns
   to the video, so the next key brings the controls back. */
function hideControls() {
  if (seekTarget >= 0 || playerBusy()) {
    showBar();
    return;
  }
  if (mode === 'menu') menu.className = '';
  mode = 'video';
  paintBtns();
  bar.className = '';
}
/* the name above the focused button sits centred on it, moved in only where it would leave the screen */
var LABEL_EDGE = 16;
function placeLabel(btn) {
  var label = btn && btn.getElementsByTagName && btn.getElementsByTagName('span')[0];
  if (!label || !label.getBoundingClientRect) return;
  label.style.marginLeft = '';
  var r = label.getBoundingClientRect(),
    right = window.innerWidth - LABEL_EDGE;
  if (r.left < LABEL_EDGE) label.style.marginLeft = LABEL_EDGE - r.left + 'px';
  else if (r.right > right) label.style.marginLeft = right - r.right + 'px';
}
function paintBtns() {
  for (var i = 0; i < btns.length; i++)
    btns[i].className = btns[i]._base + (mode === 'controls' && i === bIdx ? ' f' : '');
  if (mode === 'controls') placeLabel(btns[bIdx]);
  if (seekBar) seekBar.className = (seekTarget >= 0 ? 'seeking' : '') + (mode === 'seek' ? ' f' : '');
}
function hideLoad() {
  load.style.display = 'none';
}
v.addEventListener('playing', hideLoad);
v.addEventListener('loadeddata', function () {
  setTimeout(hideLoad, 300);
});
/* A source that will not play: offer the next one instead of a dead end. The interface
   reads tvretry_* on the title page and plays the next source in its list, skipping this one. */
var failShown = false;
function showSourceFailed() {
  if (failShown) return;
  failShown = true;
  document.getElementById('failT').textContent = P.sourceFailed;
  document.getElementById('failS').textContent = (ADDON ? ADDON + '  ·  ' : '') + (QUALITY || '');
  document.getElementById('failB').textContent = P.tryAnother;
  document.getElementById('failH').textContent = P.failHint;
  document.getElementById('fail').className = 'show';
}
/* the source answered after all, so the film is what stays on screen */
function hideSourceFailed() {
  if (!failShown) return;
  failShown = false;
  document.getElementById('fail').className = '';
}
function tryAnotherSource() {
  var at = Date.now(),
    failedKey = 'tvfailed_' + ID + '_' + (VID || ID);
  try {
    /* every source that failed in the last minutes, so the next try never goes back to one of them */
    var kept = JSON.parse(localStorage.getItem(failedKey) || 'null'),
      failed = kept && at - kept.at < 10 * 60 * 1000 ? kept.sources : [];
    failed.push({ addon: ADDON, text: SNAME });
    localStorage.setItem(failedKey, JSON.stringify({ at: at, sources: failed }));
    localStorage.setItem(
      'tvretry_' + ID + '_' + (VID || ID),
      JSON.stringify({ at: at, addon: ADDON, text: SNAME })
    );
  } catch (e) {}
  unloadVideo();
  releaseVideo(function () {
    location.replace(appUrl('/' + (BACK || 'beta')));
  });
}
/* A film that was playing and lost its link opens again where it was, once, before another
   source is offered: the engine's link for a torrent ends after a long pause (the address on
   :11470 leads to a new one), and a direct link drops when the connection does. */
var reopenedAt = 0;
function reopenSource() {
  if (!mediaUsable || Date.now() - reopenedAt < 60000) return false;
  reopenedAt = Date.now();
  var at = v.currentTime;
  diag('media_reopen', { at: Math.round(at) });
  showToast(P.retrying);
  function back() {
    v.removeEventListener('loadedmetadata', back);
    v.currentTime = at;
    var playing = v.play();
    if (playing && playing.catch) playing.catch(function () {});
  }
  v.addEventListener('loadedmetadata', back);
  v.src = URL;
  v.load();
  return true;
}
v.addEventListener('error', function () {
  if (retryStartup('error') || reopenSource()) return;
  lname.textContent = P.playbackError;
  if (ID && BACK.indexOf('beta#detail/') === 0) showSourceFailed();
  diag('media_error', {
    code: v.error ? v.error.code : 0,
    ready: v.readyState,
    network: v.networkState,
    compat: COMPAT,
    addon: ADDON,
    quality: QUALITY
  });
});
// buffering: dim the frozen frame and breathe the art (the same look as initial load)
var bufEl = document.getElementById('buf');
function showBuf() {
  if (load.style.display === 'none' && !v.paused) {
    bufEl.style.display = '-webkit-flex';
    bufEl.style.display = 'flex';
  }
}
function hideBuf() {
  bufEl.style.display = 'none';
}
// a pause fires "waiting"/"stalled" on this TV too; only treat it as buffering while playing
v.addEventListener('waiting', showBuf);
v.addEventListener('stalled', showBuf);
v.addEventListener('playing', hideBuf);
v.addEventListener('canplay', hideBuf);
v.addEventListener('seeked', hideBuf);
v.addEventListener('pause', hideBuf);
v.addEventListener('timeupdate', function () {
  if (seekTarget < 0 && !v.paused) hideBuf();
  if (bar.className === 'show') paintProgress();
  renderSub();
});
// poll on a TIMER, not timeupdate: cues keep arriving while paused / after playback ends
setInterval(function () {
  if (embN >= 0) pollEmbCues();
}, 4000);
function setPlaying(play) {
  dropSubHold();
  try {
    if (play) {
      var result = v.play();
      if (result && result.catch)
        result.catch(function () {
          diag('play_rejected', {});
          showToast(P.couldNotResume);
        });
    } else v.pause();
    setTimeout(updatePP, 0);
  } catch (e) {
    diag('play_toggle_error', {});
    showToast(P.controlUnavailable);
  }
  showBar();
}
function tog() {
  setPlaying(!!(v.paused || v.ended));
}
var seekEl = document.getElementById('seekind'),
  knob = document.getElementById('knob'),
  seekBar = document.getElementById('seek'),
  seekHideT = null,
  seekTarget = -1,
  seekTimer = null;
var toastEl = document.getElementById('toast'),
  toastT = null;
function showToast(m, ms) {
  if (!toastEl) return;
  restartUntil = 0;
  toastEl.textContent = m;
  toastEl.style.opacity = '1';
  if (toastT) clearTimeout(toastT);
  toastT = setTimeout(function () {
    toastEl.style.opacity = '0';
  }, ms || 3200);
}
function diag(ev, data) {
  try {
    var q = [
      'ev=' + encodeURIComponent(ev),
      'ready=' + v.readyState,
      'network=' + v.networkState,
      't=' + (v.currentTime | 0)
    ];
    data = data || {};
    for (var k in data)
      if (Object.prototype.hasOwnProperty.call(data, k) && data[k] != null)
        q.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(data[k]).slice(0, 160)));
    var im = new Image();
    im.src = 'http://127.0.0.1:' + APP_PORT + '/log?' + q.join('&') + '&_=' + Date.now();
  } catch (e) {}
}
function health(cb) {
  var done = false;
  function end(ok) {
    if (done) return;
    done = true;
    cb(ok);
  }
  try {
    var x = new XMLHttpRequest();
    x.open('GET', 'http://127.0.0.1:' + APP_PORT + '/health?player=' + Date.now(), true);
    x.onreadystatechange = function () {
      if (x.readyState === 4) end(x.status >= 200 && x.status < 300);
    };
    x.timeout = 900;
    x.ontimeout = function () {
      end(false);
    };
    x.onerror = function () {
      end(false);
    };
    x.send();
    setTimeout(function () {
      end(false);
    }, 1100);
  } catch (e) {
    end(false);
  }
}
function startRuntime(cb) {
  startService(SERVICE_ID, cb);
}
var wasPlayingBeforeHide = false,
  resumeRecovering = false;
function recoverPlayerRuntime() {
  if (resumeRecovering) return;
  resumeRecovering = true;
  health(function (up) {
    if (up) {
      resumeRecovering = false;
      showToast(P.inactive);
      diag('player_resume_ok', {});
      return;
    }
    showToast(P.restoring);
    diag('player_resume_restart', {});
    startRuntime(function () {
      var tries = 0;
      function check() {
        health(function (ok) {
          if (ok) {
            diag('player_resume_recovered', { tries: tries });
            location.replace(appUrl('http://127.0.0.1:' + APP_PORT + '/' + (BACK || 'beta')));
            return;
          }
          tries++;
          if (tries < 20) {
            setTimeout(check, 500);
            return;
          }
          resumeRecovering = false;
          showToast(P.restoreFailed);
          diag('player_resume_failed', { tries: tries });
        });
      }
      check();
    });
  });
}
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
  document.addEventListener(
    event,
    function () {
      if (document[prop]) {
        hiddenAt = Date.now();
        wasPlayingBeforeHide = !v.paused;
        try {
          saveProgress();
          if (wasPlayingBeforeHide) v.pause();
          else pushLib(true);
        } catch (e) {}
        diag('player_hidden', { playing: wasPlayingBeforeHide ? 1 : 0 });
      } else if (hiddenAt) {
        diag('player_visible', { awaySec: Math.max(0, ((Date.now() - hiddenAt) / 1000) | 0) });
        hiddenAt = 0;
        setTimeout(recoverPlayerRuntime, 120);
      }
    },
    true
  );
})();
// Accumulated seeking, exit and the Back history entry.
// seeks accumulate while you keep pressing (+10, +20, ...) and only commit ~0.5s after
// you stop, so the bar/knob glide to the target and we buffer once instead of every press.
function fmtDelta(d) {
  var a = Math.abs(d),
    s = d >= 0 ? '+' : '-';
  if (a >= 60) {
    var m = (a / 60) | 0,
      x = a % 60;
    return s + m + 'm' + (x ? ' ' + x + 's' : '');
  }
  return s + a + 's';
}
/* Presses add up from the position at the FIRST press (seekBase), so 3 presses of 10 s
   read +30s even though the video kept playing meanwhile; the time that played until the
   jump happens is added back in commitSeek, so the jump is exactly the setting. Number
   keys and pointer clicks aim at an absolute time instead (seekAbs). */
var seekBase = -1,
  seekAbs = false;
function showSeekInd() {
  var d = Math.round(seekTarget - (seekAbs || seekBase < 0 ? v.currentTime : seekBase));
  seekEl.textContent = fmtDelta(d);
  seekEl.style.opacity = '1';
  if (seekHideT) {
    clearTimeout(seekHideT);
    seekHideT = null;
  }
}
function paintSeek() {
  if (!v.duration) return;
  var pct = Math.max(0, Math.min(100, (seekTarget / v.duration) * 100));
  fill.style.width = pct + '%';
  knob.style.left = pct + '%';
  paintTime(seekTarget);
}
function commitSeek() {
  if (seekTarget < 0) return;
  var tgt = seekTarget;
  if (!seekAbs && seekBase >= 0) tgt = Math.max(0, Math.min(v.duration, tgt + (v.currentTime - seekBase)));
  seekTarget = -1;
  seekBase = -1;
  seekAbs = false;
  seekTimer = null;
  seekBar.className = mode === 'seek' ? 'f' : '';
  v.currentTime = tgt;
  showBuf();
  if (embN >= 0) {
    pollEmbCues();
  }
  if (seekHideT) clearTimeout(seekHideT);
  seekHideT = setTimeout(function () {
    seekEl.style.opacity = '0';
  }, 700);
}
function seek(d) {
  if (!v.duration || LIVE) return;
  if (seekTarget < 0) {
    seekBase = v.currentTime;
    seekAbs = false;
  }
  var base = seekTarget >= 0 ? seekTarget : v.currentTime;
  seekTarget = Math.max(0, Math.min(v.duration, base + d));
  seekBar.className = 'seeking' + (mode === 'seek' ? ' f' : '');
  showSeekInd();
  paintSeek();
  schedPreview();
  showBar();
  if (seekTimer) clearTimeout(seekTimer);
  seekTimer = setTimeout(commitSeek, 1200);
}
/* jump to an absolute time (number keys), committed like the other seeks */
function seekTo(t) {
  if (!v.duration || LIVE) return;
  if (seekTarget < 0) seekBase = v.currentTime;
  seekAbs = true;
  seek(t - (seekTarget >= 0 ? seekTarget : v.currentTime));
  seekAbs = true;
}
function activateButton() {
  var id = btns[bIdx] && btns[bIdx].id;
  menuAtLeft = !!btns[bIdx] && btns[bIdx].parentNode.id === 'lft';
  if (id === 'b_rw') seek(-SEEKSTEP);
  else if (id === 'b_pp') tog();
  else if (id === 'b_ff') seek(SEEKSTEP);
  else if (id === 'b_next') nextEp();
  else if (id === 'b_set') openMenu('root');
  else if (id === 'b_media') openMenu('media');
  else if (id === 'b_ep') openMenu('episodes');
  else if (id === 'b_src') openMenu('sources');
}
var exited = false;
function exit() {
  if (exited) return;
  exited = true;
  try {
    v.pause();
  } catch (e) {}
  /* the progress below still reads the video's time: it is let go only on leaving */
  releaseVideo();
  try {
    window.removeEventListener('popstate', onPop);
  } catch (e) {}
  // the title's picture over the video, the one the interface opens under (ui/opening.js), then a
  // flag so its title page does not open the sources again
  try {
    var cov = document.createElement('div');
    cov.id = 'gocov';
    if (BG) cov.style.backgroundImage = 'url("' + BG + '")';
    document.body.appendChild(cov);
  } catch (e) {}
  try {
    sessionStorage.setItem('tvBack', '1');
  } catch (e) {}
  /* The progress has to reach the account before the page changes, or other devices never
     see this session: leave when the push answers, or after 0.9 s at the latest. */
  var left = false;
  function leave() {
    if (left) return;
    left = true;
    leavePlayer();
    unloadVideo();
  }
  setTimeout(leave, 900);
  try {
    finishSession(false);
    saveProgress();
    pushLib(true, leave);
  } catch (e) {
    leave();
  }
}
function leavePlayer() {
  var st = null;
  try {
    st = history.state;
  } catch (e) {}
  try {
    new Image().src =
      '/log?ev=exit&hl=' + history.length + '&tv=' + (st && st.tv ? 1 : 0) + '&t=' + (v.currentTime | 0);
  } catch (e) {}
  // Adaptive: if our dummy is still the CURRENT entry (Back didn't pop it), drop dummy + /play
  // with go(-2); otherwise the Back already popped the dummy and /play is current, so replace it.
  // Either way /play is removed from history, so a second Back can't loop into the player.
  if (st && st.tv) {
    try {
      history.go(-2);
      return;
    } catch (e) {}
  }
  location.replace(appUrl('/' + (BACK || 'beta')));
}
function repush() {
  try {
    history.pushState({ tv: 1 }, '');
  } catch (e) {}
}
function goBack() {
  if (npShown) {
    dismissNp();
    repush();
  } else if (mode === 'menu') {
    menuBack();
    repush();
  } else if (mode === 'controls') {
    mode = 'video';
    paintBtns();
    repush();
  } else {
    exit();
  }
}
// What the settings menu offers beyond audio and subtitles: the season's episodes, chapters,
// the files of a torrent, the picture size and the speed.

/* what FFprobe read from the file, once asked (paused.js): chapters and the audio tracks */
var mediaInfo = null;

/* ---- audio tracks: the languages asked for first, each with what the file says about it ---- */
function audioOrder() {
  var first = [],
    rest = [];
  for (var i = 0; i < v.audioTracks.length; i++) {
    var lang = v.audioTracks[i].language;
    (sameLanguage(lang, WANTAUD) || sameLanguage(lang, WANTAUD2) ? first : rest).push(i);
  }
  return first.concat(rest);
}
function audioLabel(i) {
  var track = v.audioTracks[i],
    plain = track.label || track.language || P.audio + ' ' + (i + 1),
    known =
      mediaInfo &&
      mediaInfo.audios &&
      mediaInfo.audios.length === v.audioTracks.length &&
      mediaInfo.audios[i];
  if (!known) return plain;
  var parts = [known.lang || plain];
  if (known.title && known.title !== known.lang) parts.push(known.title);
  if (known.format) parts.push(known.format);
  return parts.join('  ·  ');
}

/* ---- subtitle languages: the ones asked for, the interface's and English come first ---- */
function wantedSubtitleLanguage(lang) {
  return (
    sameLanguage(lang, WANTSUB) ||
    sameLanguage(lang, WANTSUB2) ||
    sameLanguage(lang, defaultMediaLanguage()) ||
    sameLanguage(lang, 'eng')
  );
}

/* ---- picture: the whole image, or grown until it fills the screen ----
   The video stays the size of the screen and the picture is cropped inside it (object-fit): many
   LG TVs draw the video on a plane that never goes past the screen, so the earlier way, a box
   larger than the screen, changed nothing on them. */
/* Simple (Settings) leaves the technical rows out of the player's menu */
var SIMPLE = lsGet('uiMode', 'full') === 'simple';
var IS_VIDEO_ELEMENT = v.tagName === 'VIDEO',
  pictureMode = IS_VIDEO_ELEMENT ? lsGet('pictureMode', 'fit') : 'fit';
function applyPicture() {
  if (!IS_VIDEO_ELEMENT) return;
  v.style.objectFit = pictureMode === 'zoom' ? 'cover' : 'contain';
}
function togglePicture() {
  pictureMode = pictureMode === 'zoom' ? 'fit' : 'zoom';
  try {
    localStorage.setItem('pictureMode', pictureMode);
  } catch (e) {}
  applyPicture();
}
v.addEventListener('loadedmetadata', applyPicture);

/* ---- speed: offered until the TV shows it does not follow ---- */
var SPEEDS = [0.75, 1, 1.25, 1.5],
  speedRefused = false;
function canChangeSpeed() {
  return IS_VIDEO_ELEMENT && typeof v.playbackRate === 'number' && !speedRefused;
}
function speedLabel(rate) {
  return rate + '×';
}
function setSpeed(rate) {
  try {
    v.playbackRate = rate;
  } catch (e) {}
  setTimeout(function () {
    if (Math.abs(v.playbackRate - rate) < 0.01) return;
    speedRefused = true;
    showToast(P.speedRefused);
  }, 500);
}

/* ---- chapters ---- */
/* a thin mark on the time bar where each chapter starts */
function markChapters() {
  var seekBar = document.getElementById('seek'),
    duration = v.duration;
  if (!mediaInfo || !mediaInfo.chapters || !(duration > 0) || seekBar.getAttribute('data-marked')) return;
  seekBar.setAttribute('data-marked', '1');
  mediaInfo.chapters.forEach(function (mark) {
    if (!(mark.t > 1) || mark.t >= duration) return;
    var tick = document.createElement('div');
    tick.className = 'cmark';
    tick.style.left = (mark.t / duration) * 100 + '%';
    seekBar.appendChild(tick);
  });
  chapterSkips();
}
v.addEventListener('loadedmetadata', markChapters);
function currentChapter() {
  var list = (mediaInfo && mediaInfo.chapters) || [],
    at = -1;
  for (var i = 0; i < list.length; i++) if (list[i].t <= v.currentTime + 0.5) at = i;
  return at;
}

/* ---- the episodes of this season, opened from here with the source that matches this one ---- */
var CAN_LIST_EPISODES = TYPE === 'series' && !!ID && VID.indexOf(':') > 0 && BACK.indexOf('beta') === 0,
  seasonList = null,
  seasonListAsked = false;
if (!CAN_LIST_EPISODES) dropButton('b_ep');
function ensureSeasonList() {
  if (seasonListAsked) return;
  seasonListAsked = true;
  xhr('/episodes?id=' + encodeURIComponent(ID) + '&vid=' + encodeURIComponent(VID), function (j) {
    seasonList = (j && j.episodes) || [];
    if (mode === 'menu' && subView === 'episodes') reopen();
  });
}
function episodePage(vid) {
  return '/beta#detail/' + [TYPE, ID, vid].map(encodeURIComponent).join('/');
}
function goToEpisode(vid) {
  if (nextStarting) return;
  nextStarting = true;
  try {
    saveProgress();
    pushLib(true);
    rememberNextSource(vid);
    openEpisodeDirect(vid, episodePage(vid));
  } catch (e) {
    location.replace(appUrl(episodePage(vid)));
  }
}

/* ---- a torrent with several films or episodes: its other video files ---- */
var torrentFileList = null,
  torrentFilesAsked = false;
function ensureTorrentFiles() {
  if (torrentFilesAsked || !IS_TORRENT) return;
  torrentFilesAsked = true;
  xhr('/torrentfiles?u=' + encodeURIComponent(URL), function (j) {
    torrentFileList = (j && j.files) || [];
    if (torrentFileList.length > 1 && mode === 'menu' && subView === 'root') reopen();
  });
}
function fileSize(bytes) {
  return bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + ' GB' : Math.round(bytes / 1048576) + ' MB';
}
function playTorrentFile(index) {
  playHere({
    url: URL.replace(/(:11470\/[0-9a-f]{40}\/)\d+/i, '$1' + index),
    addon: ADDON,
    addonBase: ADDONBASE,
    name: SNAME,
    quality: QUALITY,
    compatLabels: COMPAT ? COMPAT.split(',') : []
  });
}

/* ---- another source of the same film or episode, from the place it was left ----
   The addons are asked as for the next episode (up-next.js); the new player resumes from the
   progress saved here, like any film taken up again. Each addon's sources show as they come: waiting
   for the slowest one left the list empty until the menu went away. */
var sourceList = null,
  sourcesLeft = 0,
  sourcesAsked = false,
  SOURCE_LIST_CAP = 40;
function ensureSources() {
  if (sourcesAsked) return;
  sourcesAsked = true;
  var ads = nextEpisodeAddons();
  sourcesLeft = ads.length;
  if (!sourcesLeft) sourceList = [];
  ads.forEach(function (ad) {
    nextSources(ad, VID || ID, function (j) {
      var st = (j && j.streams) || [];
      sourcesLeft--;
      if (!sourceList) sourceList = [];
      for (var k = 0; k < st.length && sourceList.length < SOURCE_LIST_CAP; k++) {
        var item = sourceItem(st[k], ad.name, ad.base);
        if (item) sourceList.push(item);
      }
      if (mode === 'menu' && subView === 'sources') reopen();
    });
  });
}
function sourceRowText(s) {
  var name = String(s.title || s.name || '').split('\n')[0];
  return [s.quality, s.addon, name].filter(Boolean).join('  ·  ');
}
function playOtherSource(s) {
  saveProgress();
  pushLib(true);
  playHere(s);
}
/* this title's player again, with another source */
function playHere(source) {
  source.meta = { name: TITLE, logo: LOGO, background: BG, poster: POSTER };
  postStreamRef(source, function (ref) {
    if (!ref) return showToast(P.sourceFailed);
    location.replace(
      appUrl(
        '/play?ref=' +
          encodeURIComponent(ref) +
          '&type=' +
          encodeURIComponent(TYPE) +
          '&id=' +
          encodeURIComponent(ID) +
          '&vid=' +
          encodeURIComponent(VID) +
          '&back=' +
          encodeURIComponent(BACK)
      )
    );
  });
}
// Settings menu: audio, subtitles, embedded tracks and subtitle style.
// This TV delivers Back as a history pop. We keep ONE dummy entry: popstate closes the
// menu/controls (re-pushing to stay), or exits when nothing is open.
try {
  history.pushState({ tv: 1 }, '');
} catch (e) {}
function onPop() {
  goBack();
}
window.addEventListener('popstate', onPop);
// ---- menus (subtitles = Off + languages, each with the file's own and every addon's; audio = embedded) ----
/* ---- subtitles: languages, then the file's own and each addon's, then an addon's subtitles ----
   Every subtitle, inside the file or from an addon, is an entry with its language; entries of the
   same language (pt, por and pob alike) form one row. */
var subLang = '',
  subLangFrom = 'subsroot',
  subAddon = '',
  embReopenArmed = false;
/* Brazilian and European Portuguese (and Latin American and European Spanish) are rows of their own */
function subKey(e) {
  return subVariantKey(e.lang, (e.emb || e.ext).name) || '?';
}
function subEntries() {
  var list = [],
    i;
  for (i = 0; embTracks && i < embTracks.length; i++)
    list.push({ emb: embTracks[i], lang: embTracks[i].lang });
  for (i = 0; i < extSubs.length; i++) list.push({ ext: extSubs[i], lang: extSubs[i].lang });
  return list;
}
/* the language's name as the server wrote it, without a track's own title ("Portuguese — Forced") */
function entryLanguageName(e) {
  return String((e.emb || e.ext).name || e.lang || '').split(' — ')[0];
}
/* the subtitle language asked for first (its wanted variant, then the other), then the second one,
   then the rest as they came */
var SUB_RANKS = 5;
function subLanguageRank(e) {
  var key = subKey(e);
  if (key === wantedVariant(WANTSUB)) return 0;
  if (sameLanguage(e.lang, WANTSUB)) return 1;
  if (key === wantedVariant(WANTSUB2)) return 2;
  if (sameLanguage(e.lang, WANTSUB2)) return 3;
  return 4;
}
function subLanguages() {
  var entries = subEntries(),
    byKey = {},
    found = [];
  for (var i = 0; i < entries.length; i++) {
    var key = subKey(entries[i]);
    if (!byKey[key]) {
      byKey[key] = {
        key: key,
        name: entryLanguageName(entries[i]),
        wanted: wantedSubtitleLanguage(entries[i].lang),
        rank: subLanguageRank(entries[i]),
        subs: []
      };
      found.push(byKey[key]);
    }
    byKey[key].subs.push(entries[i]);
  }
  var out = [];
  for (var rank = 0; rank < SUB_RANKS; rank++)
    for (var j = 0; j < found.length; j++) if (found[j].rank === rank) out.push(found[j]);
  out.anyWanted = false;
  for (var w = 0; w < out.length; w++) if (out[w].wanted) out.anyWanted = true;
  return out;
}
function subLanguage(key) {
  var langs = subLanguages();
  for (var i = 0; i < langs.length; i++) if (langs[i].key === key) return langs[i];
  return null;
}
/* inside one language: each of the file's own tracks first, then one group per addon */
function subAddons(lang) {
  var groups = [],
    bySrc = {};
  for (var i = 0; i < lang.subs.length; i++) {
    var e = lang.subs[i];
    if (e.emb) {
      var title = String(e.emb.name || '').split(' — ')[1];
      groups.push({ src: 'emb:' + e.emb.n, label: P.embedded + (title ? '  ·  ' + title : ''), subs: [e] });
      continue;
    }
    var src = e.ext.src || P.external;
    if (!bySrc[src]) {
      bySrc[src] = { src: src, label: src, subs: [] };
      groups.push(bySrc[src]);
    }
    bySrc[src].subs.push(e);
  }
  return groups;
}
/* the menu row that picks this subtitle (chooseMenu) */
function subChoice(e) {
  if (e.emb)
    return { k: 'emb', idx: e.emb.n, ti: e.emb.ti, lang: e.emb.lang, on: curSub === 'emb:' + e.emb.n };
  return { k: 'ext', u: e.ext.u, lang: e.ext.lang, src: e.ext.src, on: curSub === 'ext:' + e.ext.u };
}
function subRowName(e, at) {
  return (e.ext ? e.ext.name : e.emb.name) + ' ' + (at + 1);
}
function currentSubKey() {
  var entries = subEntries();
  for (var i = 0; i < entries.length; i++) if (subChoice(entries[i]).on) return subKey(entries[i]);
  return '';
}
/* the languages come from two lists read apart: the menu opens again once both are in */
function reopenWhenTracksCome() {
  if (embReopenArmed) return;
  embReopenArmed = true;
  var iv = setInterval(function () {
    if (embTracksLoading || extSubsLoading) return;
    clearInterval(iv);
    embReopenArmed = false;
    if (mode === 'menu' && (subView === 'subsroot' || subView === 'submore')) reopen();
  }, 400);
}
/* The delay moves the lines the player holds: an addon's, or those the server reads out of the
   file. Not the tracks a TV's own player draws as it plays (Samsung, Android TV, LG's "TV native"). */
function canDelaySub() {
  if (curSub.indexOf('ext:') === 0) return true;
  return curSub.indexOf('emb:') === 0 && !v.selectTextTrack && !v.tvTrackOn;
}
/* the names of the Style menu's colours (SUB_COLORS) and when Sync by ear heard its line (-1: not yet) */
var SUB_COLOR_NAMES = [P.white, P.yellow, P.cyan, P.green, P.lightGray],
  heardAt = -1;
/* the lists of the buttons on the left open on the left, next to them */
var menuAtLeft = false;
function choiceRow(label, on, tail) {
  return '<div class="mi' + (on ? ' on' : '') + '">' + eh(selectedLabel(label, on)) + (tail || '') + '</div>';
}
function openMenu(view) {
  subView = view;
  menuItems = [];
  var html = '';
  if (view === 'subsroot' || view === 'submore') ensureEmbTracks();
  if (view === 'root' || view === 'media' || view === 'audio') ensureTechProbe();
  if (view === 'root') ensureTorrentFiles();
  if (view === 'episodes') ensureSeasonList();
  if (view === 'sources') ensureSources();
  /* each button of the bar opens its own list: audio and subtitles, episodes, sources, and the
     settings with what is left */
  if (view === 'media') {
    html += '<div class=mh>' + P.audioSubs + '</div>';
    html += '<div class=mi>' + P.audio + ': ' + eh(audioName()) + ' \u203a</div>';
    menuItems.push({ k: 'go', to: 'audio' });
    html += '<div class=mi>' + P.subtitles + ': ' + eh(subtitleName()) + ' \u203a</div>';
    menuItems.push({ k: 'go', to: 'subsroot' });
  } else if (view === 'root') {
    html += '<div class=mh>' + P.settings + '</div>';
    if (mediaInfo && mediaInfo.chapters) {
      html += '<div class=mi>' + P.chapters + ' \u203a</div>';
      menuItems.push({ k: 'go', to: 'chapters' });
    }
    if (!SIMPLE && torrentFileList && torrentFileList.length > 1) {
      html += '<div class=mi>' + P.files + ' \u203a</div>';
      menuItems.push({ k: 'go', to: 'files' });
    }
    if (!SIMPLE && IS_VIDEO_ELEMENT) {
      html +=
        '<div class=mi>' +
        P.picture +
        ': ' +
        (pictureMode === 'zoom' ? P.pictureZoom : P.pictureFit) +
        '</div>';
      menuItems.push({ k: 'picture' });
    }
    if (!SIMPLE && canChangeSpeed()) {
      html += '<div class=mi>' + P.speed + ': ' + speedLabel(v.playbackRate) + ' \u203a</div>';
      menuItems.push({ k: 'go', to: 'speed' });
    }
    if (!menuItems.length) html += '<div class=mi style="opacity:.5">' + P.none + '</div>';
  } else if (view === 'episodes') {
    html += '<div class=mh>' + P.episodes + '</div>';
    if (!seasonList) html += '<div class=mi style="opacity:.5">' + P.readingTracks + '</div>';
    else if (!seasonList.length) html += '<div class=mi style="opacity:.5">' + P.none + '</div>';
    for (var se = 0; seasonList && se < seasonList.length; se++) {
      var here = seasonList[se].id === VID;
      html += choiceRow(
        tx('episode', seasonList[se].episode) + (seasonList[se].name ? '  ·  ' + seasonList[se].name : ''),
        here
      );
      menuItems.push({ k: 'episode', vid: seasonList[se].id, on: here });
    }
  } else if (view === 'chapters') {
    html += '<div class=mh>' + P.chapters + '</div>';
    var nowIn = currentChapter();
    for (var ch = 0; ch < mediaInfo.chapters.length; ch++) {
      var mark = mediaInfo.chapters[ch];
      html += choiceRow(fmt(mark.t) + (mark.name ? '  ·  ' + mark.name : ''), ch === nowIn);
      menuItems.push({ k: 'chapter', t: mark.t, on: ch === nowIn });
    }
  } else if (view === 'sources') {
    html += '<div class=mh>' + P.sources + '</div>';
    for (var so = 0; sourceList && so < sourceList.length; so++) {
      var here = sourceList[so].url === URL;
      html += choiceRow(sourceRowText(sourceList[so]), here);
      menuItems.push({ k: 'source', at: so, on: here });
    }
    if (sourcesLeft > 0) html += '<div class=mi style="opacity:.5">' + P.readingTracks + '</div>';
    else if (!sourceList || !sourceList.length)
      html += '<div class=mi style="opacity:.5">' + P.none + '</div>';
  } else if (view === 'files') {
    html += '<div class=mh>' + P.files + '</div>';
    for (var tf = 0; tf < torrentFileList.length; tf++) {
      var file = torrentFileList[tf];
      html += choiceRow(file.name + '  ·  ' + fileSize(file.size), file.playing);
      menuItems.push({ k: 'file', index: file.index, on: file.playing });
    }
  } else if (view === 'speed') {
    html += '<div class=mh>' + P.speed + '</div>';
    for (var sp = 0; sp < SPEEDS.length; sp++) {
      var inUse = Math.abs(v.playbackRate - SPEEDS[sp]) < 0.01;
      html += choiceRow(speedLabel(SPEEDS[sp]), inUse);
      menuItems.push({ k: 'speed', rate: SPEEDS[sp], on: inUse });
    }
  } else if (view === 'audio') {
    html += '<div class=mh>' + P.audio + '</div>';
    try {
      var order = audioOrder();
      for (var a = 0; a < order.length; a++) {
        var at = v.audioTracks[order[a]];
        html += choiceRow(audioLabel(order[a]), at.enabled);
        menuItems.push({ k: 'aud', idx: order[a], on: at.enabled });
      }
    } catch (e) {}
    if (!menuItems.length) html += '<div class=mi style="opacity:.5">' + P.none + '</div>';
  } else if (view === 'subsroot' || view === 'submore') {
    /* the languages of every subtitle, inside the file and from the addons alike; the ones asked
       for come first and the others wait under "More languages" */
    var more = view === 'submore';
    html += '<div class=mh>' + P.subtitles + ': ' + eh(subtitleName()) + '</div>';
    if (!more) {
      html += choiceRow(P.off, curSub === 'off');
      menuItems.push({ k: 'off', on: curSub === 'off' });
    }
    var langs = subLanguages(),
      curKey = currentSubKey(),
      others = 0,
      otherInUse = false;
    for (var g = 0; g < langs.length; g++) {
      var lg = langs[g],
        lgOn = lg.key === curKey;
      if (langs.anyWanted && lg.wanted === more) {
        others++;
        if (lgOn) otherInUse = true;
        continue;
      }
      /* a language with one subtitle is that subtitle */
      if (lg.subs.length === 1) {
        html += choiceRow(lg.name, lgOn);
        menuItems.push(subChoice(lg.subs[0]));
      } else {
        html += choiceRow(lg.name + '  ·  ' + lg.subs.length, lgOn, ' ›');
        menuItems.push({ k: 'sublang', key: lg.key, on: lgOn });
      }
    }
    if (!more && others) {
      html += choiceRow(P.moreLanguages, otherInUse, ' ›');
      menuItems.push({ k: 'go', to: 'submore', on: otherInUse });
    }
    if (embTracksLoading || embTracks === null || extSubsLoading) {
      html += '<div class=mi style="opacity:.5">' + P.readingTracks + '</div>';
      reopenWhenTracksCome();
    } else if (embErr) {
      html +=
        '<div class=mi style="opacity:.6;white-space:normal;font-size:22px">' +
        eh(P.embedded + ': ' + (embTimeout ? P.tracksStillLoading : embErr)) +
        '</div>';
      html += '<div class=mi>' + P.tryAgain + '</div>';
      menuItems.push({ k: 'embretry' });
    } else if (!langs.length) html += '<div class=mi style="opacity:.5">' + P.none + '</div>';
    if (!more) {
      html += '<div class=mi>' + P.style + ' ›</div>';
      menuItems.push({ k: 'go', to: 'style' });
      if (canDelaySub()) {
        html += '<div class=mi>' + P.delay + ' ›</div>';
        menuItems.push({ k: 'go', to: 'delay' });
      }
    }
  } else if (view === 'sublang') {
    /* one language: the file's own subtitles first, then each addon; an addon with several opens them */
    var lang = subLanguage(subLang);
    html += '<div class=mh>' + eh(lang ? lang.name : '') + '</div>';
    var addons = lang ? subAddons(lang) : [];
    for (var ad = 0; ad < addons.length; ad++) {
      var group = addons[ad],
        groupOn = false;
      for (var gs = 0; gs < group.subs.length; gs++) if (subChoice(group.subs[gs]).on) groupOn = true;
      if (group.subs.length === 1) {
        html += choiceRow(group.label, groupOn);
        menuItems.push(subChoice(group.subs[0]));
      } else {
        html += choiceRow(group.label + '  ·  ' + group.subs.length, groupOn, ' ›');
        menuItems.push({ k: 'subaddon', src: group.src, on: groupOn });
      }
    }
  } else if (view === 'subaddon') {
    var lang2 = subLanguage(subLang),
      list = [];
    var groups = lang2 ? subAddons(lang2) : [];
    for (var ga = 0; ga < groups.length; ga++) if (groups[ga].src === subAddon) list = groups[ga].subs;
    html += '<div class=mh>' + eh((lang2 ? lang2.name + '  ·  ' : '') + subAddon) + '</div>';
    for (var sa = 0; sa < list.length; sa++) {
      var item = subChoice(list[sa]);
      html += choiceRow(subRowName(list[sa], sa), item.on);
      menuItems.push(item);
    }
  } else if (view === 'style') {
    html += '<div class=mh>' + P.style + '</div>';
    html += '<div class=mi>' + P.bigger + '</div>';
    menuItems.push({ k: 'size+' });
    html += '<div class=mi>' + P.smaller + '</div>';
    menuItems.push({ k: 'size-' });
    html +=
      '<div class=mi>' +
      P.colour +
      ': ' +
      SUB_COLOR_NAMES[SUB_COLORS.indexOf(subColor.toLowerCase())] +
      '</div>';
    menuItems.push({ k: 'color' });
    html +=
      '<div class=mi>' +
      P.background +
      ': ' +
      (subBgOp > 0 ? Math.round(subBgOp * 100) + '%' : P.off) +
      '</div>';
    menuItems.push({ k: 'bg' });
    html += '<div class=mi>' + P.higher + '</div>';
    menuItems.push({ k: 'pos+' });
    html += '<div class=mi>' + P.lower + '</div>';
    menuItems.push({ k: 'pos-' });
    html += '<div class=mi>' + P.opacity + ': ' + Math.round(subOpacity * 100) + '%</div>';
    menuItems.push({ k: 'opacity' });
    html += '<div class=mi>' + P.outlineWidth + ': ' + P[subOutlineWidth] + '</div>';
    menuItems.push({ k: 'outline' });
    html += '<div class=mi>' + P.shadow + ': ' + (subShadow ? P.on : P.off) + '</div>';
    menuItems.push({ k: 'shadow' });
  } else if (view === 'delay') {
    html += '<div class=mh>' + P.delay + ': ' + (subDelay > 0 ? '+' : '') + subDelay.toFixed(1) + 's</div>';
    html += '<div class=mi>' + P.later + '</div>';
    menuItems.push({ k: 'd+' });
    html += '<div class=mi>' + P.earlier + '</div>';
    menuItems.push({ k: 'd-' });
    html += '<div class=mi>' + P.reset + '</div>';
    menuItems.push({ k: 'd0' });
    html += '<div class=mi>' + (heardAt < 0 ? P.syncByEar : P.syncNowSee) + '</div>';
    menuItems.push({ k: 'ear' });
  }
  menu.innerHTML = html;
  menu.className = menuAtLeft ? 'show atleft' : 'show';
  mode = 'menu';
  /* the list opens on what is in use, not on its first row */
  mIdx = 0;
  for (var r = menuItems.length - 1; r >= 0; r--) if (menuItems[r].on) mIdx = r;
  paintMenu();
}
function paintMenu() {
  var els = menu.querySelectorAll('.mi');
  for (var i = 0; i < els.length; i++)
    els[i].className = 'mi' + (/\bon\b/.test(els[i].className) ? ' on' : '') + (i === mIdx ? ' f' : '');
  if (els[mIdx]) els[mIdx].scrollIntoView(false);
}
function reopen() {
  var keep = mIdx;
  openMenu(subView);
  mIdx = keep;
  paintMenu();
}
function menuBack() {
  if (subView === 'style' || subView === 'delay' || subView === 'submore') openMenu('subsroot');
  else if (subView === 'sublang') openMenu(subLangFrom);
  else if (subView === 'subaddon') openMenu('sublang');
  else if (subView === 'audio' || subView === 'subsroot') openMenu('media');
  else if (subView === 'chapters' || subView === 'files' || subView === 'speed') openMenu('root');
  else {
    menu.className = '';
    mode = 'controls';
    paintBtns();
  }
}
function chooseMenu() {
  var it = menuItems[mIdx];
  if (!it) {
    menuBack();
    return;
  }
  if (it.k === 'go') {
    openMenu(it.to);
    return;
  }
  if (it.k === 'sublang') {
    subLang = it.key;
    subLangFrom = subView;
    openMenu('sublang');
    return;
  }
  if (it.k === 'subaddon') {
    subAddon = it.src;
    openMenu('subaddon');
    return;
  }
  if (it.k === 'embretry') {
    embTracks = null;
    embErr = '';
    ensureEmbTracks();
    reopen();
    return;
  }
  /* every style chosen here is kept as Settings keeps it, so the next video starts with it */
  if (it.k === 'size+' || it.k === 'size-') {
    stepSubSize(it.k === 'size+' ? 1 : -1);
    restyleSub();
    reopen();
    return;
  }
  if (it.k === 'color') {
    subColor = nextChoice(SUB_COLORS, subColor);
    keepSetting('subsColor', subColor);
    restyleSub();
    reopen();
    return;
  }
  if (it.k === 'bg') {
    var bg = nextChoice(SUB_BACKGROUNDS, String(subBgOp).replace(/^0\./, '.'));
    subBgOp = parseFloat(bg);
    /* written as Settings writes its choices */
    keepSetting('subsBgStyle', bg);
    restyleSub();
    reopen();
    return;
  }
  if (it.k === 'pos+' || it.k === 'pos-') {
    subBottom = Math.max(2, Math.min(42, subBottom + (it.k === 'pos+' ? 4 : -4)));
    subEl.style.bottom = subBottom + '%';
    keepSetting('subsBottom', subBottom);
    reopen();
    return;
  }
  if (it.k === 'opacity') {
    subOpacity = subOpacity <= 0.65 ? 1 : Math.round((subOpacity - 0.2) * 10) / 10;
    restyleSub();
    keepSetting('subsOpacity', subOpacity);
    reopen();
    return;
  }
  if (it.k === 'outline' || it.k === 'shadow') {
    if (it.k === 'outline')
      keepSetting('subsOutlineWidth', (subOutlineWidth = nextChoice(SUB_OUTLINE_ORDER, subOutlineWidth)));
    else keepSetting('subsShadow', (subShadow = !subShadow));
    restyleSub();
    reopen();
    return;
  }
  /* Sync by ear: OK when a line is heard, OK again when its subtitle shows; the subtitles move by
     the time between the two presses */
  if (it.k === 'ear') {
    if (heardAt < 0) heardAt = v.currentTime;
    else {
      subDelay = Math.round((subDelay - (v.currentTime - heardAt)) * 10) / 10;
      heardAt = -1;
      saveTitlePref('delay', subDelay);
      restyleSub();
    }
    reopen();
    return;
  }
  if (it.k === 'd+' || it.k === 'd-') {
    subDelay = Math.round((subDelay + (it.k === 'd+' ? 1 : -1) * delayStep()) * 10) / 10;
    saveTitlePref('delay', subDelay);
    restyleSub();
    reopen();
    return;
  }
  if (it.k === 'picture') {
    togglePicture();
    reopen();
    return;
  }
  if (it.k === 'speed') {
    setSpeed(it.rate);
    closeMenu();
    showToast(P.speed + ': ' + speedLabel(it.rate));
    return;
  }
  if (it.k === 'chapter') {
    closeMenu();
    seekTo(it.t);
    return;
  }
  if (it.k === 'source') {
    closeMenu();
    if (!it.on) playOtherSource(sourceList[it.at]);
    return;
  }
  if (it.k === 'episode' || it.k === 'file') {
    closeMenu();
    if (it.on) return;
    if (it.k === 'episode') goToEpisode(it.vid);
    else playTorrentFile(it.index);
    return;
  }
  if (it.k === 'd0') {
    subDelay = 0;
    saveTitlePref('delay', 0);
    restyleSub();
    reopen();
    return;
  }
  if (it.k === 'off') {
    subsOff();
    saveTitlePrefs({ sub: 'off', subUrl: '', subSrc: '', embLang: '' });
  } else if (it.k === 'ext') {
    setExtSub(it.u);
    saveTitlePrefs({ sub: it.lang, subUrl: it.u, subSrc: it.src || '', embLang: '' });
  } else if (it.k === 'emb') {
    setEmbSub(it.idx, it.ti);
    if (it.lang) saveTitlePrefs({ sub: it.lang, subUrl: '', subSrc: '', embLang: it.lang });
  } else if (it.k === 'aud') {
    try {
      for (var j = 0; j < v.audioTracks.length; j++) v.audioTracks[j].enabled = j === it.idx;
      audioChosenAt = Date.now();
      var al = (v.audioTracks[it.idx] && v.audioTracks[it.idx].language) || '';
      if (al) saveTitlePref('aud', al.toLowerCase());
    } catch (e) {}
  }
  var chosen = it.k === 'aud' ? P.audio + ': ' + audioName() : P.subtitles + ': ' + subtitleName();
  closeMenu();
  showToast(chosen);
  if (it.k === 'ext' || it.k === 'emb') holdForSubtitle();
}
function keepSetting(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch (e) {}
}
/* a tenth of a second per press; held down, the presses come fast and each one counts for five */
var delayPressedAt = 0,
  delayPresses = 0;
function delayStep() {
  var now = Date.now();
  delayPresses = now - delayPressedAt < 350 ? delayPresses + 1 : 0;
  delayPressedAt = now;
  return delayPresses >= 5 ? 0.5 : 0.1;
}
function closeMenu() {
  menu.className = '';
  mode = 'controls';
  paintBtns();
  showBar();
}
// Paused vignette: title and technical badges.
// ---- paused vignette: title + tech badges (ffprobe via /probe, stream-name text as instant fallback) ----
var pv = document.getElementById('pv');
// title = the cover-art LOGO image when we have one (Netflix-style), else clean text; no S/E up here
(function () {
  var pt = document.getElementById('pvTitle');
  if (LOGO) setArt(pt, LOGO);
  else pt.textContent = TITLE;
})();
function fillBadges(j) {
  var host = document.getElementById('pvBadges');
  host.innerHTML = '';
  function ab(t, cls) {
    if (!t) return;
    var d = document.createElement('div');
    d.className = 'bdg' + (cls ? ' ' + cls : '');
    d.textContent = t;
    host.appendChild(d);
  }
  if (CERT) ab(CERT, 'cert');
  var sn = SNAME.toLowerCase();
  var rs =
    (j && j.res) ||
    (sn.indexOf('2160') >= 0 || sn.indexOf('4k') >= 0
      ? '4K'
      : sn.indexOf('1080') >= 0
        ? '1080p'
        : sn.indexOf('720') >= 0
          ? '720p'
          : '');
  ab(rs);
  var hd = (j && j.hdr) || '';
  if (!hd) {
    if (/dolby.?vision|\bdv\b|dovi/.test(sn)) hd = 'Dolby Vision';
    else if (sn.indexOf('hdr10+') >= 0) hd = 'HDR10+';
    else if (sn.indexOf('hdr') >= 0) hd = 'HDR';
  }
  ab(hd);
  var au = '';
  if (sn.indexOf('atmos') >= 0) au = 'Dolby Atmos';
  if (!au && j && j.audio) au = j.audio;
  if (!au) {
    if (/ddp|dd\+|eac3|e-ac-3/.test(sn)) au = 'Dolby Digital+';
    else if (/\bac3\b|dolby.?digital/.test(sn)) au = 'Dolby Digital';
    else if (sn.indexOf('dts') >= 0) au = 'DTS';
  }
  ab(au);
  if (j && j.vcodec) ab(j.vcodec);
  if (j && j.size) ab(j.size);
}
fillBadges(null);
var techProbed = false;
function ensureTechProbe() {
  if (techProbed || !HAS_MEDIA_TOOLS) return;
  techProbed = true;
  xhr('/probe?u=' + encodeURIComponent(URL), function (j) {
    if (!j) return;
    mediaInfo = j;
    fillBadges(j);
    markChapters();
    if (mode === 'menu' && (subView === 'root' || subView === 'audio')) reopen();
  });
}
/* A paused picture left alone for five minutes goes dark, subtitle included, so a still image
   does not mark an OLED screen. Any key brings it back (keys.js). */
var PAUSE_DIM_MS = 5 * 60 * 1000,
  pauseDimT = null;
function wakePaused() {
  if (pauseDimT) clearTimeout(pauseDimT);
  pauseDimT = null;
  if (pv.className === 'show dim') pv.className = 'show';
  subEl.style.visibility = '';
  if (!v.paused) return;
  pauseDimT = setTimeout(function () {
    pauseDimT = null;
    if (!v.paused) return;
    pv.className = 'show dim';
    subEl.style.visibility = 'hidden';
  }, PAUSE_DIM_MS);
}
var pvT = null;
v.addEventListener('pause', function () {
  if (subHolding) return;
  ensureTechProbe();
  wakePaused();
  if (pvT) clearTimeout(pvT);
  pvT = setTimeout(function () {
    if (v.paused && mode !== 'menu' && load.style.display === 'none') pv.className = 'show';
  }, 350);
});
v.addEventListener('play', function () {
  if (pvT) clearTimeout(pvT);
  pv.className = '';
  wakePaused();
});
// Skip the opening and the recap, as on the big streaming apps: a button at the bottom right while
// one is playing, and OK jumps past it. A film's end credits get one too, and when a scene comes
// after the credits the button goes to it instead of the end. The times come from community
// databases (server/skips.js) and from chapters named like them. Where an episode's end credits
// begin, the next-episode card shows up (up-next.js), never over a scene after them.
var skipSegments = [],
  skipShown = null,
  skipAsked = false,
  skipEl = document.getElementById('skip');
var SKIP_CHAPTERS = [
  [/^(intro|opening|op|abertura|ouverture|vorspann|apertura|sigla)\b/i, 'intro'],
  [/^(recap|previously|résumé|resumo|anteriormente|rückblick|riassunto)\b/i, 'recap'],
  [/^(credits|end credits|ending|ed|créditos|crédits|abspann|titoli di coda)\b/i, 'outro'],
  [/(post|mid|after)[\s-]?credits?|p[óo]s[\s-]?cr[ée]ditos|cena p[óo]s/i, 'post']
];
/* more than this after the end credits is a scene after them, even when no database says so */
var POST_CREDITS_MIN_S = 5;
function addSkipSegments(list) {
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (s && s.end > s.start && !skipOfKind(s.kind)) skipSegments.push(s);
  }
}
function skipOfKind(kind) {
  for (var i = 0; i < skipSegments.length; i++) if (skipSegments[i].kind === kind) return skipSegments[i];
  return null;
}
/* asked once the video plays: the episode's or the film's times from the local server */
function askSkips() {
  var vid = VID || ID;
  if (skipAsked || !/^(tt\d+|kitsu:\d+:\d+)(:\d+:\d+)?$/.test(vid)) return;
  skipAsked = true;
  xhr('/skips?vid=' + encodeURIComponent(vid), function (j) {
    addSkipSegments((j && j.segments) || []);
  });
}
v.addEventListener('playing', askSkips);
/* the file's own chapters, once the probe has read them (options.js) */
function chapterSkips() {
  var list = (mediaInfo && mediaInfo.chapters) || [],
    found = [];
  for (var i = 0; i < list.length; i++) {
    var name = String(list[i].name || '').trim(),
      end = i + 1 < list.length ? list[i + 1].t : v.duration;
    for (var k = 0; k < SKIP_CHAPTERS.length; k++)
      if (SKIP_CHAPTERS[k][0].test(name) && end > list[i].t) {
        found.push({ kind: SKIP_CHAPTERS[k][1], start: list[i].t, end: end });
        break;
      }
  }
  addSkipSegments(found);
}
/* where the end credits begin, when known */
function creditsStart() {
  var outro = skipOfKind('outro');
  return outro ? outro.start : 0;
}
/* The scene after the end credits: a database's or a chapter's, else the video left after the
   credits when it is longer than POST_CREDITS_MIN_S. */
function postCredits() {
  var post = skipOfKind('post'),
    outro = skipOfKind('outro');
  if (post) return post;
  if (outro && v.duration && v.duration - outro.end > POST_CREDITS_MIN_S)
    return { kind: 'post', start: outro.end, end: v.duration };
  return null;
}
/* An opening or a recap; a film's end credits too (an episode's lead to the next-episode card),
   or any end credits followed by a scene, which the button then goes to. */
function activeSkip(t) {
  var post = postCredits();
  for (var i = 0; i < skipSegments.length; i++) {
    var s = skipSegments[i];
    if (s.kind === 'post' || t < s.start || t >= s.end - 1) continue;
    if (s.kind !== 'outro') return s;
    if (post) return { kind: 'topost', start: s.start, end: post.start };
    if (TYPE === 'movie') return s;
  }
  return null;
}
var SKIP_LABELS = {
  intro: 'skipIntro',
  recap: 'skipRecap',
  outro: 'skipCredits',
  topost: 'skipToPostCredits'
};
/* Settings > Skip intro and recap: a button OK presses (the default), by itself, or never */
var SKIP_MODE = lsGet('skipIntro', 'button');
function checkSkip() {
  var s = SKIP_MODE === 'off' ? null : activeSkip(v.currentTime);
  if (s === skipShown) return;
  skipShown = s;
  if (s && SKIP_MODE === 'auto') {
    skipNow();
    return;
  }
  skipEl.textContent = s ? P[SKIP_LABELS[s.kind]] : '';
  skipEl.className = s ? 'show' : '';
}
v.addEventListener('timeupdate', checkSkip);
/* OK while the button shows: past the opening, the recap or the credits; false when there is none */
function skipNow() {
  if (!skipShown) return false;
  try {
    v.currentTime = skipShown.end;
  } catch (e) {}
  skipShown = null;
  skipEl.className = '';
  return true;
}
skipEl.addEventListener('click', skipNow);
// End-of-title popup: next episode or something similar.
// ---- end-of-title popup (last 3 min): series -> next episode; movie -> "watch something similar" ----
var SIMHREF =
  BACK.indexOf('beta') === 0 && TYPE && ID && !NEXTHREF
    ? '/beta#sim/' + encodeURIComponent(TYPE) + '/' + encodeURIComponent(ID)
    : '';
var POPHREF = NEXTHREF || SIMHREF,
  isNextEp = !!NEXTHREF;
var np = document.getElementById('np'),
  npX = document.getElementById('npX'),
  npShown = false,
  npFocus = false,
  npDismissed = false;
function paintNp() {
  np.className = npShown ? 'show' + (npFocus ? ' f' : '') : '';
}
function dismissNp() {
  cancelAutoNext();
  npFocus = false;
  npShown = false;
  npDismissed = true;
  paintNp();
}
(function () {
  var L = document.getElementById('npL'),
    T = document.getElementById('npT'),
    B = document.getElementById('npB');
  if (isNextEp) {
    L.textContent = P.nextEpisode;
    B.textContent = P.playNext;
    if (NEXTTITLE) T.textContent = NEXTTITLE;
    else {
      var at = episodeOfId(NEXTVID);
      if (at) T.textContent = tx('cwEpisode', at.season, at.episode);
    }
    if (NEXTTHUMB) {
      var npi = document.getElementById('npI');
      npi.onload = function () {
        npi.style.display = 'block';
      };
      npi.src = NEXTTHUMB;
    }
  } else if (SIMHREF) {
    L.textContent = P.liked;
    T.textContent = P.similar;
    B.textContent = P.findSimilar;
  }
})();
function npGo() {
  cancelAutoNext();
  if (isNextEp) nextEp();
  else if (SIMHREF) {
    try {
      saveProgress();
    } catch (e) {}
    location.replace(appUrl(SIMHREF));
  }
}
function checkNp() {
  if (!POPHREF || npDismissed || !v.duration) return;
  /* from where the end credits begin when that is known, else in the last three minutes; never
     over a scene after the credits (skips.js), so it waits for that scene to end */
  var rem = v.duration - v.currentTime,
    credits = creditsStart(),
    post = postCredits(),
    due = post
      ? v.currentTime >= post.end - 1 || rem <= 2.5
      : credits
        ? v.currentTime >= credits
        : rem <= 180;
  if (due && rem > 2 && !npShown) {
    npShown = true;
    paintNp();
    prefetchNext();
  } else if (!due && npShown) {
    npShown = false;
    npFocus = false;
    paintNp();
  }
}
v.addEventListener('timeupdate', checkNp);
/* While the next-episode panel is up, ask the addons for that episode's sources: the answers
   are kept here for openNextDirect, and the local server has them cached
   (server/addon-cache.js) when the title page opens. */
var nextPrefetched = false,
  nextAnswers = {};
/* cb(json) once, now if the answer is already here; a failed request is asked again next time */
function nextSources(ad, vid, cb) {
  var u = streamUrl(ad, TYPE || 'series', vid),
    entry = nextAnswers[u];
  if (entry && entry.done) return cb(entry.json);
  if (entry) return entry.waiting.push(cb);
  entry = nextAnswers[u] = { done: false, json: null, waiting: [cb] };
  xhr('/addon?u=' + encodeURIComponent(u), function (j) {
    if (j && j.streams) {
      entry.done = true;
      entry.json = j;
    } else delete nextAnswers[u];
    entry.waiting.splice(0).forEach(function (fn) {
      fn(j);
    });
  });
}
function prefetchNext() {
  if (nextPrefetched || !isNextEp || !NEXTVID) return;
  nextPrefetched = true;
  var ads = nextEpisodeAddons();
  for (var i = 0; i < ads.length; i++) nextSources(ads[i], NEXTVID, function () {});
}
/* the addons that answer for the next episode, without the local streaming server's own */
function nextEpisodeAddons() {
  var list = [],
    out = [];
  try {
    list = JSON.parse(localStorage.getItem('addons') || '[]');
  } catch (e) {}
  var ads = addonsFor(list, 'stream', TYPE || 'series');
  for (var i = 0; i < ads.length; i++)
    if (!/^https?:\/\/(?:127\.0\.0\.1|localhost):11470(?:\/|$)/i.test(ads[i].base)) out.push(ads[i]);
  return out;
}
/* The next episode starts from here, with the source that matches this one: no title page,
   no list. Anything that goes wrong (no answer in time, no matching source) falls back to
   the title page, which still holds the preference and offers the list. Addons that search
   several sites take up to half a minute, and the title page would wait for them just the same. */
var NEXT_DIRECT_LIMIT_MS = 30000;
function coverForNext() {
  try {
    v.pause();
  } catch (e) {}
  if (startupWatch) clearTimeout(startupWatch);
  mode = 'video';
  menu.className = '';
  bar.className = '';
  npShown = false;
  npFocus = false;
  paintNp();
  subEl.textContent = '';
  load.style.display = '';
  showToast(P.nextLoading, NEXT_DIRECT_LIMIT_MS);
}
function openNextDirect() {
  openEpisodeDirect(NEXTVID, NEXTHREF);
}
/* the same for any episode (options.js): `page` is its title page, where a failure ends */
function openEpisodeDirect(vid, page) {
  var ended = false,
    items = [],
    ads = [],
    all = nextEpisodeAddons(),
    limit;
  /* Back while waiting (seek.js exit) already left for the previous screen */
  function giveUp() {
    if (ended || exited) return;
    ended = true;
    location.replace(appUrl(page));
  }
  function play(source) {
    source.meta = { name: TITLE, logo: LOGO, background: BG, poster: POSTER };
    postStreamRef(source, function (ref) {
      if (ended || exited) return;
      if (!ref) return giveUp();
      ended = true;
      clearTimeout(limit);
      forgetNextSource(vid);
      location.replace(
        appUrl(
          '/play?ref=' +
            encodeURIComponent(ref) +
            '&type=' +
            encodeURIComponent(TYPE) +
            '&id=' +
            encodeURIComponent(ID) +
            '&vid=' +
            encodeURIComponent(vid) +
            '&back=' +
            encodeURIComponent('beta#detail/' + TYPE + '/' + ID + '/' + vid)
        )
      );
    });
  }
  /* only the addon that gave this source can give its match */
  for (var i = 0; i < all.length; i++)
    if (ADDONBASE ? all[i].base === ADDONBASE : all[i].name === ADDON) ads.push(all[i]);
  if (!ads.length) return giveUp();
  coverForNext();
  limit = setTimeout(giveUp, NEXT_DIRECT_LIMIT_MS);
  var pending = ads.length,
    pref = nextSourcePref();
  for (var a = 0; a < ads.length; a++)
    nextSources(ads[a], vid, function (j) {
      var st = (j && j.streams) || [];
      for (var k = 0; k < st.length; k++) {
        var item = sourceItem(st[k], ADDON, ADDONBASE);
        if (item) items.push(item);
      }
      pending--;
      if (pending > 0 || ended) return;
      var match = matchingNextSource(items, pref);
      if (match) play(match);
      else giveUp();
    });
}
function postStreamRef(source, cb) {
  try {
    var x = new XMLHttpRequest();
    x.open('POST', '/streamref', true);
    x.setRequestHeader('Content-Type', 'application/json');
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      var j = null;
      try {
        j = JSON.parse(x.responseText);
      } catch (e) {}
      cb(j && j.ref);
    };
    x.send(JSON.stringify(streamRefBody(source)));
  } catch (e) {
    cb('');
  }
}
/* When an episode ends the next one starts after a countdown: OK starts it now, Back
   cancels it. After three episodes in a row with nobody touching the remote it asks
   whether anyone is still watching instead of carrying on alone. */
var AUTO_NEXT_SECONDS = 10,
  AUTO_NEXT_LIMIT = 3,
  autoNextT = null;
function autoNextCount() {
  return parseInt(lsGet('bingeAutoCount', '0'), 10) || 0;
}
function setAutoNextCount(n) {
  try {
    localStorage.setItem('bingeAutoCount', String(n));
  } catch (e) {}
}
/* any key pressed in the player means someone is there */
function viewerActive() {
  if (autoNextCount()) setAutoNextCount(0);
}
function startAutoNext() {
  var L = document.getElementById('npL'),
    B = document.getElementById('npB'),
    H = document.getElementById('npH');
  npShown = true;
  npFocus = true;
  showBar();
  if (autoNextCount() >= AUTO_NEXT_LIMIT) {
    L.textContent = P.stillWatching;
    B.textContent = P.keepWatching;
    paintNp();
    return;
  }
  var left = AUTO_NEXT_SECONDS;
  H.textContent = P.countdownHint;
  function tick() {
    if (left <= 0) {
      autoNextT = null;
      setAutoNextCount(autoNextCount() + 1);
      nextEp();
      return;
    }
    B.textContent = P.playNextIn.replace('{0}', left);
    left--;
    autoNextT = setTimeout(tick, 1000);
  }
  tick();
  paintNp();
}
function cancelAutoNext() {
  if (!autoNextT) return;
  clearTimeout(autoNextT);
  autoNextT = null;
  document.getElementById('npB').textContent = P.playNext;
  document.getElementById('npH').textContent = P.dismissHint;
}
// Scrub previews and pointer input.
// ---- scrub previews: /frame grabs one small jpeg at the seek target (debounced) ----
// Centered Netflix-style preview: shimmer while a frame loads, keep the LAST frame instead of
// flashing black, and only re-fetch per 10s bucket. spvi loads async; on load it reveals.
var spv = document.getElementById('spv'),
  spvImg = document.getElementById('spvi'),
  spvTime = document.getElementById('spvT'),
  spvT = null,
  spvLast = -1;
spvImg.addEventListener('load', function () {
  if (spvImg.naturalWidth > 0) {
    spvImg.style.opacity = '1';
    spv.className = '';
  }
});
// kick background sprite extraction ~4s after playback starts (once, when duration is known)
var spriteKicked = false;
function kickSprite() {
  if (!PREVIEW_ON || spriteKicked || !v.duration || v.duration === Infinity) return;
  spriteKicked = true;
  xhr('/previews?u=' + encodeURIComponent(URL) + '&dur=' + Math.floor(v.duration), function () {});
}
function schedPreview() {
  if (!v.duration) return;
  if (!PREVIEW_ON) {
    spv.style.display = 'none';
    return;
  }
  // Settings: Scrubbing previews Off
  kickSprite();
  spv.style.display = 'block';
  spvTime.textContent = fmt(seekTarget) + '  /  ' + fmt(v.duration);
  // /frame snaps to the nearest already-extracted sprite -> returns instantly (or 204 if that
  // region isn't baked yet, in which case the shimmer/last frame stays)
  var b = seekTarget | 0;
  b = b - (b % 5);
  if (b === spvLast) return;
  spvLast = b;
  if (spvImg.naturalWidth === 0) spv.className = 'load';
  var im = new Image();
  im.onload = function () {
    spvImg.src = im.src;
    spv.className = '';
  };
  im.onerror = function () {};
  im.src = '/preview-frame?u=' + encodeURIComponent(URL) + '&t=' + b;
}
function hidePreview() {
  spv.style.display = 'none';
  spv.className = '';
  if (spvT) {
    clearTimeout(spvT);
    spvT = null;
  }
}
v.addEventListener('seeked', hidePreview);
v.addEventListener('playing', hidePreview);
function hitIndex(target, list) {
  for (var n = target; n && n !== document.body; n = n.parentNode) {
    for (var i = 0; i < list.length; i++) if (list[i] === n) return i;
  }
  return -1;
}
function hitNode(target, node) {
  for (var n = target; n && n !== document.body; n = n.parentNode) if (n === node) return true;
  return false;
}
/* outside the menus Up and Down are the player's own controls, which the wheel leaves alone */
wheelToKeys(function () {
  return mode === 'menu';
});
document.addEventListener('mouseover', function (e) {
  if (movedByWheel(e)) return;
  var i;
  if (mode === 'menu') {
    var mis = menu.querySelectorAll('.mi');
    i = hitIndex(e.target, mis);
    if (i >= 0 && i < menuItems.length) {
      mIdx = i;
      paintMenu();
    }
    return;
  }
  i = hitIndex(e.target, btns);
  if (i >= 0) {
    mode = 'controls';
    bIdx = i;
    paintBtns();
    showBar();
    return;
  }
  if (hitNode(e.target, seekBar)) {
    mode = 'seek';
    paintBtns();
    showBar();
  } else if (npShown && hitNode(e.target, np) && !hitNode(e.target, npX)) {
    npFocus = true;
    paintNp();
  }
});
document.addEventListener('click', function (e) {
  var i;
  if (mode === 'menu') {
    var mis = menu.querySelectorAll('.mi');
    i = hitIndex(e.target, mis);
    if (i >= 0 && i < menuItems.length) {
      mIdx = i;
      paintMenu();
      chooseMenu();
      e.preventDefault();
    }
    return;
  }
  i = hitIndex(e.target, btns);
  if (i >= 0) {
    mode = 'controls';
    bIdx = i;
    paintBtns();
    activateButton();
    e.preventDefault();
    return;
  }
  if (hitNode(e.target, seekBar) && v.duration) {
    var rect = seekBar.getBoundingClientRect(),
      ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    mode = 'seek';
    seekTarget = v.duration * ratio;
    seekAbs = true;
    paintSeek();
    commitSeek();
    paintBtns();
    showBar();
    e.preventDefault();
    return;
  }
  if (npShown && hitNode(e.target, npX)) {
    dismissNp();
    e.preventDefault();
    return;
  }
  if (npShown && hitNode(e.target, np)) {
    npFocus = true;
    paintNp();
    npGo();
    e.preventDefault();
    return;
  }
  if (e.target === v) {
    mode = 'controls';
    bIdx = playButtonIndex();
    paintBtns();
    showBar();
    e.preventDefault();
  }
});
// Remote key handling and the remote-debug hook.
keepRunRecord(
  function () {
    return 'player';
  },
  function () {}
);
// ---- key handling ----
document.addEventListener(
  'keydown',
  function (e) {
    var k = e.keyCode,
      key = e.key || '';
    viewerActive();
    wakePaused();
    if (k === 415 || key === 'MediaPlay') {
      setPlaying(true);
      e.preventDefault();
      return;
    }
    if (k === 19 || key === 'MediaPause') {
      setPlaying(false);
      e.preventDefault();
      return;
    }
    if (k === 179 || k === 10252 || key === 'MediaPlayPause') {
      tog();
      e.preventDefault();
      return;
    }
    if (isBackKey(k)) {
      e.preventDefault();
      e.stopPropagation();
      /* leaving now means the next episode was not wanted after all */
      if (nextStarting) forgetNextSource();
      history.back();
      return;
    }
    if (nextStarting) {
      e.preventDefault();
      return;
    }
    if (failShown) {
      if (k === 13) tryAnotherSource();
      e.preventDefault();
      return;
    }
    /* LG remote: red subtitles, green audio, yellow skips 85 s (an intro), blue settings;
       digits jump to 0-90 % of the video, as on YouTube */
    if (mode !== 'menu' && !npFocus) {
      var colour = { 403: 'subsroot', 404: 'audio', 406: 'root' }[k];
      if (colour) {
        menuAtLeft = false;
        openMenu(colour);
        e.preventDefault();
        return;
      }
      if (k === 405) {
        seek(85);
        e.preventDefault();
        return;
      }
      var digit = k >= 48 && k <= 57 ? k - 48 : k >= 96 && k <= 105 ? k - 96 : -1;
      if (digit >= 0 && v.duration) {
        seekTo((v.duration * digit) / 10);
        e.preventDefault();
        return;
      }
    }
    showBar();
    if (mode === 'menu') {
      if (k === 38) {
        mIdx = Math.max(0, mIdx - 1);
        paintMenu();
      } else if (k === 40) {
        mIdx = Math.min(menuItems.length - 1, mIdx + 1);
        paintMenu();
      } else if (k === 13) chooseMenu();
      e.preventDefault();
      return;
    }
    if (npFocus) {
      if (k === 13) {
        npGo();
      } else if (k === 38) {
        npFocus = false;
        paintNp();
        mode = 'controls';
        paintBtns();
      } else if (k === 40 || k === 37 || k === 39) {
        dismissNp();
      }
      e.preventDefault();
      return;
    }
    if (mode === 'controls') {
      if (k === 37) {
        bIdx = Math.max(0, bIdx - 1);
        paintBtns();
      } else if (k === 39) {
        bIdx = Math.min(btns.length - 1, bIdx + 1);
        paintBtns();
      } else if (k === 38) {
        mode = 'seek';
        paintBtns();
      } else if (k === 40) {
        mode = 'video';
        paintBtns();
      } else if (k === 13) activateButton();
      e.preventDefault();
      return;
    }
    if (mode === 'seek') {
      if (k === 37) seek(-SEEKSTEP);
      else if (k === 39) seek(SEEKSTEP);
      else if (k === 40) {
        mode = 'controls';
        paintBtns();
      } else if (k === 38) {
        mode = 'video';
        paintBtns();
      } else if (k === 13 && seekTarget >= 0) commitSeek();
      e.preventDefault();
      return;
    }
    if (k === 38) {
      if (npShown) {
        npFocus = true;
        paintNp();
      } else {
        mode = 'controls';
        if (bIdx < 0) bIdx = playButtonIndex();
        paintBtns();
      }
      e.preventDefault();
      return;
    }
    if (k === 40) {
      mode = 'seek';
      paintBtns();
      e.preventDefault();
      return;
    }
    if (k === 13) {
      if (!skipNow() && !restartOffered()) tog();
      e.preventDefault();
    } else if (k === 37) {
      seek(-SEEKSTEP);
      e.preventDefault();
    } else if (k === 39) {
      seek(SEEKSTEP);
      e.preventDefault();
    }
  },
  true
);
showBar();
// remote-debug hook: lets the CDP inspector read player state / drive sub selection
window.__tv = {
  st: function () {
    return {
      cur: curSub,
      subtitle: subtitleName(),
      audio: audioName(),
      mode: mode,
      button: btns[bIdx] && btns[bIdx].id,
      embN: embN,
      cues: cues ? cues.length : null,
      cf: cues && cues[0] ? cues[0].s : null,
      cl: cues && cues.length ? cues[cues.length - 1].e : null,
      t: v.currentTime,
      paused: v.paused,
      dur: v.duration,
      tracks: embTracks
    };
  },
  emb: function (n) {
    setEmbSub(n);
  },
  ext: function (u) {
    setExtSub(u);
  },
  off: function () {
    subsOff();
  },
  next: function () {
    nextEp();
  }
};
