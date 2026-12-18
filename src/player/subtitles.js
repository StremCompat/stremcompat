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
/* the size steps of Settings > Subtitles, which the player's Bigger and Smaller move along and keep */
var SIZEPCT = [72, 80, 100, 120, 140, 160, 180];
/* the usual size is Nuvio's TV app's: about 5.3% of the screen's height (57 px at 1080, 38 at 720);
   the outline is 3.5% of the size */
var SUB_SCREEN_RATIO = 0.053;
var subSizeStep = parseInt(lsGet('subtitleSize', '2'), 10);
if (!(subSizeStep >= 0 && subSizeStep < SIZEPCT.length)) subSizeStep = 2;
function subSizeOf(step) {
  return Math.round(((window.innerHeight || 1080) * SUB_SCREEN_RATIO * SIZEPCT[step]) / 100);
}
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
/* The choices the player's Style menu goes through, the same ones as Settings > Subtitles
   (settings-defs.js): colours, background strengths and outline widths (a share of the size). */
var SUB_COLORS = ['#ffffff', '#ffe600', '#00e5ff', '#7cf29c', '#d9d9d9'],
  SUB_BACKGROUNDS = ['0', '.3', '.6', '1'],
  SUB_OUTLINES = { thin: 0.022, normal: 0.035, thick: 0.055 },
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
  return addonsFor(list, 'subtitles', TYPE, VID);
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
    x.send(JSON.stringify({ ref: decodeURIComponent(ref), type: TYPE, vid: VID, addons: subtitleAddons() }));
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
        setEmbSub(embN);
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
/* As Nuvio's TV app draws them by default: regular letters with a solid outline all around in the
   outline colour (a 2 px stroke at the usual size), no shadow and no box. A stroke needs paint-order,
   which old TV browsers lack, so the outline is the line drawn at sixteen points around itself. */
var OUTLINE_POINTS = 16;
function subOutlineShadow(color) {
  var r = Math.max(1, subSize * SUB_OUTLINES[subOutlineWidth]),
    sh = [];
  for (var i = 0; i < OUTLINE_POINTS; i++) {
    var a = (i / OUTLINE_POINTS) * 2 * Math.PI;
    sh.push((Math.cos(a) * r).toFixed(2) + 'px ' + (Math.sin(a) * r).toFixed(2) + 'px 0 ' + color);
  }
  return sh.join(',');
}
function subStyle() {
  var bg = subBgOp > 0 ? 'background:rgba(0,0,0,' + subBgOp + ');padding:2px 16px;border-radius:8px;' : '';
  return (
    'font-size:' +
    subSize +
    'px;color:' +
    subColor +
    ';opacity:' +
    subOpacity +
    ';text-shadow:' +
    subOutlineShadow(subOutline) +
    /* a soft shadow under the outline, when asked for */
    (subShadow ? ',0 3px 6px rgba(0,0,0,.75)' : '') +
    ';' +
    bg
  );
}
/* Cues can arrive out of order (an extraction restarted from 0 appends earlier lines),
   so the first matching cue is found by a full scan. The scan also records when the
   set of active cues next changes, and the result is reused until then: one scan per
   subtitle boundary instead of one per timeupdate. */
var cueMemo = { list: null, len: 0, from: 0, until: -1, txt: '', look: null };
function cueText(t) {
  var m = cueMemo;
  if (m.list === cues && m.len === cues.length && t >= m.from && t < m.until) return m.txt;
  var txt = '',
    look = null,
    found = false,
    until = Infinity;
  for (var i = 0; i < cues.length; i++) {
    var c = cues[i];
    if (t >= c.s && t <= c.e) {
      if (!found) {
        found = true;
        txt = c.t;
        look = c.l || null;
      }
      if (c.e < until) until = c.e;
    } else if (c.s > t && c.s < until) until = c.s;
  }
  m.list = cues;
  m.len = cues.length;
  m.from = t;
  m.until = until;
  m.txt = txt;
  m.look = look;
  return txt;
}
/* ASS styling, when Settings asks for it: where the line sits, italic, bold and colour */
var ASS_STYLE = lsGet('assStyle', 'false') === 'true';
function lookStyle(look) {
  if (!ASS_STYLE || !look) return '';
  return (
    (look.i ? 'font-style:italic;' : '') +
    (look.b ? 'font-weight:700;' : '') +
    (look.c ? 'color:' + look.c + ';' : '')
  );
}
/* 7, 8 and 9 are the top row of the numpad, 4, 5 and 6 the middle; 1 and 7 lean left, 3 and 9 right */
function placeSub(look) {
  var a = (ASS_STYLE && look && look.a) || 2,
    row = a >= 7 ? 'top' : a >= 4 ? 'middle' : 'bottom';
  subEl.style.top = row === 'top' ? '6%' : row === 'middle' ? '45%' : '';
  subEl.style.bottom = row === 'bottom' ? subBottom + '%' : 'auto';
  subEl.style.textAlign = a % 3 === 1 ? 'left' : a % 3 === 0 ? 'right' : 'center';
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
  var txt = '';
  if (cues && cues.length) txt = cueText(v.currentTime - subDelay);
  if (txt && NO_SDH) txt = withoutSdh(txt);
  if (subEl._t !== txt) {
    subEl._t = txt;
    subEl.textContent = '';
    var look = txt ? cueMemo.look : null;
    if (ASS_STYLE) placeSub(look);
    if (txt) {
      var sp = document.createElement('span');
      sp.style.cssText = subStyle() + 'white-space:pre-line;' + lookStyle(look);
      sp.textContent = txt;
      subEl.appendChild(sp);
    }
  }
}
