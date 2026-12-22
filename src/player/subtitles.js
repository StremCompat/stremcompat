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
