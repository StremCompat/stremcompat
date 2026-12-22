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
