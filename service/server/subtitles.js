// Subtitles: external files turned into cues, and text tracks read out of the video with FFmpeg.

var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var spawn = require('child_process').spawn;
var zlib = require('zlib');
var { DIR, FFMPEG } = require('./config');
var { remoteAddress } = require('./server-address');
var { fetchUrl, sendJson } = require('./http-util');
var { localProxy } = require('./proxy');
var { NICE, lowerPriority } = require('./priority');
var { probeStreams } = require('./probe');

/* ISO 639 codes as tracks name their language */
var LANGUAGE_NAMES = {};
[
  ['English', 'eng'],
  ['Spanish', 'spa'],
  ['French', 'fre fra'],
  ['German', 'ger deu'],
  ['Italian', 'ita'],
  ['Portuguese', 'por'],
  ['Russian', 'rus'],
  ['Arabic', 'ara'],
  ['Dutch', 'dut nld'],
  ['Polish', 'pol'],
  ['Turkish', 'tur'],
  ['Swedish', 'swe'],
  ['Romanian', 'rum ron'],
  ['Greek', 'gre'],
  ['Hebrew', 'heb'],
  ['Hindi', 'hin'],
  ['Korean', 'kor'],
  ['Japanese', 'jpn'],
  ['Chinese', 'chi zho'],
  ['Czech', 'cze'],
  ['Danish', 'dan'],
  ['Finnish', 'fin'],
  ['Norwegian', 'nor'],
  ['Hungarian', 'hun'],
  ['Bulgarian', 'bul'],
  ['Ukrainian', 'ukr'],
  ['Serbian', 'srp'],
  ['Croatian', 'hrv'],
  ['Slovak', 'slo'],
  ['Slovenian', 'slv'],
  ['Spanish (LA)', 'spl'],
  ['Portuguese (BR)', 'pob']
].forEach(function (entry) {
  entry[1].split(' ').forEach(function (code) {
    LANGUAGE_NAMES[code] = entry[0];
  });
});

function langName(code) {
  return LANGUAGE_NAMES[code] || (code ? code.toUpperCase() : 'Unknown');
}

/* ---------- from a subtitle file to cues ---------- */
var TIMING = /(?:(\d+):)?(\d+):(\d+)[,.](\d+)\s*-->\s*(?:(\d+):)?(\d+):(\d+)[,.](\d+)/;

function seconds(hours, minutes, secs, millis) {
  return (Number(hours) || 0) * 3600 + Number(minutes) * 60 + Number(secs) + Number(millis) / 1000;
}

/* formatting tags and styling go: the player draws plain lines */
function plainText(text) {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\s+$/, '');
}

/* SRT or WebVTT; WebVTT may leave out the hours. */
function parseSrt(source) {
  var cues = [];
  source
    .replace(/\r/g, '')
    .split(/\n\n+/)
    .forEach(function (block) {
      var lines = block.split('\n');
      var at = -1;
      lines.some(function (line, i) {
        if (line.indexOf('-->') < 0) return false;
        at = i;
        return true;
      });
      var time = at >= 0 && TIMING.exec(lines[at]);
      if (!time) return;
      var text = plainText(lines.slice(at + 1).join('\n'));
      if (text)
        cues.push({
          s: seconds(time[1], time[2], time[3], time[4]),
          e: seconds(time[5], time[6], time[7], time[8]),
          t: text
        });
    });
  return cues;
}

/* An ASS colour, &HBBGGRR or &HAABBGGRR, as #rrggbb; '' when it is not one. */
function assColour(value) {
  var m = /&H([0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(value || ''));
  return m ? ('#' + m[4] + m[3] + m[2]).toLowerCase() : '';
}

/* The look a line keeps when the player is asked to show ASS styling (off by default): where it
   sits (numpad 1 to 9, 2 is bottom centre), italic, bold and colour, from its style and the
   overrides at the start of the line. Fonts, sizes and effects are left out: the TV's browser is
   too slow for them. Absent fields mean "as the player draws any subtitle". */
function assLook(style, overrides) {
  var look = {};
  var align = /\\an([1-9])/.exec(overrides),
    italic = /\\i([01])/.exec(overrides),
    bold = /\\b([01])/.exec(overrides),
    colour = /\\1?c(&H[0-9a-f]+&?)/i.exec(overrides);
  var a = align ? Number(align[1]) : style ? style.align : 2;
  if (a && a !== 2) look.a = a;
  if (italic ? italic[1] === '1' : style && style.italic) look.i = 1;
  if (bold ? bold[1] === '1' : style && style.bold) look.b = 1;
  var c = colour ? assColour(colour[1]) : style ? style.colour : '';
  if (c && c !== '#ffffff') look.c = c;
  return look;
}

/* ASS and SSA: "Dialogue: layer,0:00:01.50,0:00:03.00,style,name,0,0,0,,text" */
function parseAss(source) {
  var cues = [],
    styles = {},
    format = null;
  source
    .replace(/\r/g, '')
    .split('\n')
    .forEach(function (line) {
      var f = /^Format:\s*(.*)$/.exec(line);
      if (f && /Fontname/i.test(f[1]))
        format = f[1].split(',').map(function (x) {
          return x.trim().toLowerCase();
        });
      var st = /^Style:\s*(.*)$/.exec(line);
      if (st && format) {
        var parts = st[1].split(','),
          field = function (name) {
            var at = format.indexOf(name);
            return at >= 0 ? String(parts[at] || '').trim() : '';
          };
        /* SSA numbers its positions differently; only the bottom and top rows are read from it */
        var align = parseInt(field('alignment'), 10) || 2;
        styles[field('name')] = {
          align: align,
          italic: field('italic') === '-1' || field('italic') === '1',
          bold: field('bold') === '-1' || field('bold') === '1',
          colour: assColour(field('primarycolour'))
        };
      }
      var m =
        /^Dialogue:\s*[^,]*,(\d+):(\d+):(\d+)\.(\d+),(\d+):(\d+):(\d+)\.(\d+),([^,]*),(?:[^,]*,){5}(.*)$/.exec(
          line
        );
      if (!m) return;
      var text = plainText(m[10].replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' '));
      /* hundredths of a second */
      if (!text) return;
      var cue = {
        s: seconds(m[1], m[2], m[3], m[4] + '0'),
        e: seconds(m[5], m[6], m[7], m[8] + '0'),
        t: text
      };
      var look = assLook(styles[m[9].trim()], (/^(\{[^}]*\})+/.exec(m[10]) || [''])[0]);
      if (Object.keys(look).length) cue.l = look;
      cues.push(cue);
    });
  return cues.sort(function (a, b) {
    return a.s - b.s;
  });
}

function parseCues(text) {
  return /^\s*\[Script Info\]|^Dialogue:/m.test(text) ? parseAss(text) : parseSrt(text);
}

/* The upper half of the Windows code pages older subtitles are written in. Windows-1252 (Portuguese,
   Spanish, French...) is Latin-1 but for 0x80-0x9F, where its quotes, dashes and ellipsis are: read
   as Latin-1 they were control characters. Windows-1254 (Turkish) is 1252 with six letters changed;
   Windows-1251 is Cyrillic. Old Node has no decoder for them, so they are written out here. */
var CP1252_80 =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
var CP1254_LETTERS = {
  0xd0: '\u011e',
  0xdd: '\u0130',
  0xde: '\u015e',
  0xf0: '\u011f',
  0xfd: '\u0131',
  0xfe: '\u015f'
};
var CP1251_80 =
  '\u0402\u0403\u201a\u0453\u201e\u2026\u2020\u2021\u20ac\u2030\u0409\u2039\u040a\u040c\u040b\u040f' +
  '\u0452\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u0098\u2122\u0459\u203a\u045a\u045c\u045b\u045f' +
  '\u00a0\u040e\u045e\u0408\u00a4\u0490\u00a6\u00a7\u0401\u00a9\u0404\u00ab\u00ac\u00ad\u00ae\u0407' +
  '\u00b0\u00b1\u0406\u0456\u0491\u00b5\u00b6\u00b7\u0451\u2116\u0454\u00bb\u0458\u0405\u0455\u0457';
/* the code page a subtitle in this language was most likely written in, when it is not UTF-8 */
var CODE_PAGES = {
  ru: 1251,
  rus: 1251,
  uk: 1251,
  ukr: 1251,
  bg: 1251,
  bul: 1251,
  mk: 1251,
  mkd: 1251,
  mac: 1251,
  be: 1251,
  bel: 1251,
  tr: 1254,
  tur: 1254
};
function codePageText(buf, page) {
  var out = [];
  for (var i = 0; i < buf.length; i++) {
    var b = buf[i];
    if (b < 0x80) out.push(String.fromCharCode(b));
    else if (page === 1251)
      out.push(b >= 0xc0 ? String.fromCharCode(0x410 + b - 0xc0) : CP1251_80.charAt(b - 0x80));
    else if (page === 1254 && CP1254_LETTERS[b]) out.push(CP1254_LETTERS[b]);
    else out.push(b < 0xa0 ? CP1252_80.charAt(b - 0x80) : String.fromCharCode(b));
  }
  return out.join('');
}
/* UTF-16 as its byte order mark says, without the mark */
function utf16Text(buf, bigEndian) {
  var out = [];
  for (var i = 2; i + 1 < buf.length; i += 2)
    out.push(String.fromCharCode(bigEndian ? (buf[i] << 8) | buf[i + 1] : buf[i] | (buf[i + 1] << 8)));
  return out.join('');
}
/* Bytes as text: gzip is unpacked; UTF-16 is read by its byte order mark; what is not valid UTF-8
   is read in the code page of its language (lang, as the addon gave it). */
function subtitleText(buf, lang) {
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      buf = zlib.gunzipSync(buf);
    } catch (e) {}
  }
  if (buf.length > 1 && buf[0] === 0xff && buf[1] === 0xfe) return utf16Text(buf, false);
  if (buf.length > 1 && buf[0] === 0xfe && buf[1] === 0xff) return utf16Text(buf, true);
  var text = buf.toString('utf8');
  if (text.indexOf('\ufffd') < 0) return text.charAt(0) === '\ufeff' ? text.slice(1) : text;
  return codePageText(
    buf,
    CODE_PAGES[
      String(lang || '')
        .toLowerCase()
        .split(/[-_]/)[0]
    ] || 1252
  );
}

/* A streaming server on another computer converts any format, so it is asked first; the file
   itself is read when there is none, or when it did not answer. */
/* the subtitles read lately, kept: going back to an episode or choosing a subtitle again does
   not download it again */
var CUES_KEPT = 8;
var keptCues = {},
  keptOrder = [];
function keepCues(key, cues) {
  if (!cues.length) return;
  if (!keptCues[key]) keptOrder.push(key);
  keptCues[key] = cues;
  while (keptOrder.length > CUES_KEPT) delete keptCues[keptOrder.shift()];
}

function subtitleCues(u, cb, lang) {
  if (!/^https?:\/\//i.test(u)) return cb([]);
  var key = u + '|' + (lang || '');
  if (keptCues[key]) return cb(keptCues[key]);
  function done(cues) {
    keepCues(key, cues);
    cb(cues);
  }
  function readFile() {
    fetchUrl(u, function (buf) {
      done(buf ? parseCues(subtitleText(buf, lang)) : []);
    });
  }
  if (!remoteAddress()) return readFile();
  fetchUrl(remoteAddress() + '/subtitles.vtt?from=' + encodeURIComponent(u), function (buf) {
    var cues = buf ? parseSrt(buf.toString('utf8')) : [];
    if (cues.length) done(cues);
    else readFile();
  });
}

/* ---------- the text tracks inside a video ---------- */
var IMAGE_CODECS = ['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub', 'dvb_teletext'];

/* n is FFmpeg's 0:s:n, counting every subtitle track; ti counts only text tracks, as the TV's
   textTracks does. A probe that ran out of time says so, so the player can offer to try again. */
/* what a track in the file is for, from its marks (FFprobe's disposition) and its title: full
   subtitles, for the hard of hearing (sdh), only the foreign lines and signs (forced), or a
   commentary */
function subtitleKind(stream) {
  var d = stream.disposition || {},
    title = String((stream.tags && stream.tags.title) || '').toLowerCase();
  if (d.comment || /comment/.test(title)) return 'commentary';
  if (d.forced || /forced|signs/.test(title)) return 'forced';
  if (d.hearing_impaired || /\bsdh\b|hearing/.test(title)) return 'sdh';
  return 'full';
}

function embTracks(u, res) {
  if (!u) return sendJson(res, { tracks: [] });
  probeStreams(u, function (probe) {
    if (probe.err) return sendJson(res, { tracks: [], err: probe.err, timeout: !!probe.timedOut });
    var tracks = [];
    probe.streams
      .filter(function (stream) {
        return stream.codec_type === 'subtitle';
      })
      .forEach(function (stream, n) {
        if (IMAGE_CODECS.indexOf(stream.codec_name || '') >= 0) return;
        var tags = stream.tags || {};
        var lang = (tags.language || '').toLowerCase();
        var name = langName(lang);
        tracks.push({
          n: n,
          ti: tracks.length,
          lang: lang,
          name: tags.title ? name + ' — ' + tags.title : name,
          kind: subtitleKind(stream)
        });
      });
    sendJson(res, { tracks: tracks, err: '' });
  });
}

/* ---------- reading a track out, while the film plays ----------
   Asking for small windows made FFmpeg seek over the network each time, and they came back cut
   short. One FFmpeg reading from the playhead to the end is about 9 times faster than the film
   on these TVs, so that is what runs: the player polls for what is new, and a track read from
   the very start is kept on storage so a file only has to be read once. */
var STORED_FOLDER = path.join(DIR, 'subcache');
var STORED_MAX_FILES = 40;
var STORED_MAX_BYTES = 24 * 1024 * 1024;
var LEAD_IN_SECONDS = 5; /* a 4K file reads hardly faster than it plays: a longer lead takes minutes to make up */
var FAR_AHEAD_SECONDS = 300;
/* FFmpeg failing this many times at one second (a torrent without peers, a damaged part) is not
   started there again until the viewer needs another second: each start costs a weak TV dearly */
var FAILURES_AT_ONE_POINT = 2;
var SKIP_SECONDS = 30; /* more than this between two polls (4 s apart) is the viewer skipping */
var SOON_SECONDS = 60; /* an unread part this close ahead of the viewer is read next */
var ABANDONED_AFTER_MS = 90000;

try {
  fs.mkdirSync(STORED_FOLDER);
} catch (e) {}

function trackKey(q) {
  /* a torrent's address ends in its file number: what tells two releases apart is the hash */
  var torrent = /\/([0-9a-f]{40})\/(\d+)/i.exec(String(q.u || ''));
  var fileName = torrent
    ? torrent[1].toLowerCase() + '/' + torrent[2]
    : String(q.u || '')
        .split('/')
        .pop()
        .slice(0, 48);
  return crypto
    .createHash('sha1')
    .update([q.id || '', q.vid || '', q.n || 0, fileName].join('|'))
    .digest('hex');
}

function storedPath(key) {
  return path.join(STORED_FOLDER, key + '.json');
}

function trimStored() {
  try {
    var files = fs.readdirSync(STORED_FOLDER).map(function (name) {
      var info = fs.statSync(path.join(STORED_FOLDER, name));
      return { name: name, size: info.size || 0, at: info.mtime.getTime() };
    });
    files.sort(function (a, b) {
      return a.at - b.at;
    });
    var total = files.reduce(function (sum, file) {
      return sum + file.size;
    }, 0);
    while (files.length && (files.length > STORED_MAX_FILES || total > STORED_MAX_BYTES)) {
      var oldest = files.shift();
      fs.unlinkSync(path.join(STORED_FOLDER, oldest.name));
      total -= oldest.size;
    }
  } catch (e) {}
}

/* one at a time: the TV has little memory */
var reading = null;

function stopWorker(job) {
  try {
    if (job.worker) job.worker.kill('SIGKILL');
  } catch (e) {}
}

function isCurrent(job, worker) {
  return reading === job && job.worker === worker;
}

/* ---------- what has been read ----------
   job.read holds the stretches already read, as [from, to] in seconds, in order and apart; `to` is
   Infinity when the read reached the end of the file. One FFmpeg reads at a time: from where the
   viewer is to the end, then the parts before, and it only moves when the viewer goes to a part
   that is not read yet. Going back into a read part needs nothing, and once everything is read
   the track is whole: every jump finds its lines and the file never has to be read again. */
function keepStretch(job, from, to) {
  if (!(to > from)) return;
  var all = job.read.concat([[from, to]]).sort(function (a, b) {
    return a[0] - b[0];
  });
  job.read = [];
  all.forEach(function (stretch) {
    var last = job.read[job.read.length - 1];
    if (last && stretch[0] <= last[1]) last[1] = Math.max(last[1], stretch[1]);
    else job.read.push([stretch[0], stretch[1]]);
  });
}

/* the first second from `t` on that no finished stretch has; Infinity when all the rest is read */
function firstUnread(job, t) {
  job.read.forEach(function (stretch) {
    if (stretch[0] <= t && t < stretch[1]) t = stretch[1];
  });
  return t;
}

/* the read under way ends at `to`: what the viewer needs next is read, then what is left before */
function endRun(job, to) {
  keepStretch(job, job.startedAt, to);
  job.worker = null;
  var next = firstUnread(job, Math.max(0, job.playhead - LEAD_IN_SECONDS));
  if (next === Infinity) next = firstUnread(job, 0);
  if (next !== Infinity) return readFrom(job, Math.floor(next));
  job.done = true;
  job.whole = true;
  if (!job.cues.length) return;
  try {
    var inOrder = job.cues.slice().sort(function (a, b) {
      return a.s - b.s;
    });
    fs.writeFileSync(storedPath(job.key), JSON.stringify({ v: 1, cues: inOrder }));
    trimStored();
  } catch (e) {}
}

function addCues(job, text) {
  parseSrt(text).forEach(function (cue) {
    /* how far the read has come, also over lines it already has */
    job.frontier = Math.max(job.frontier, cue.e);
    var seenKey = cue.s + '|' + cue.t;
    if (job.seen[seenKey]) return;
    job.seen[seenKey] = true;
    job.cues.push(cue);
  });
}

function readFrom(job, startAt) {
  job.startedAt = startAt;
  job.frontier = startAt;
  job.pending = '';
  /* -copyts keeps the film's own timestamps: without it, what comes after -ss may count from the
     seek or from the start depending on the file, and the subtitles drift */
  /* the tracks are named in the file's header: FFmpeg need not read on to work them out, which
     took about 2 s of each start on an LG UM7100 */
  var quick = ['-nostdin', '-probesize', '200000', '-analyzeduration', '0'];
  var options = (startAt > 0 ? quick.concat(['-ss', String(startAt)]) : quick).concat([
    '-i',
    localProxy(job.u),
    '-copyts',
    '-map',
    '0:s:' + job.n,
    '-f',
    'srt',
    'pipe:1'
  ]);
  var worker;
  try {
    worker = spawn(FFMPEG, options);
    lowerPriority(worker, NICE.SUBTITLES);
  } catch (e) {
    job.done = true;
    job.err = 'spawn failed';
    return;
  }
  job.worker = worker;
  worker.stdout.on('data', function (chunk) {
    if (!isCurrent(job, worker)) return;
    job.pending += chunk.toString('utf8');
    /* only blocks that have ended; the rest waits for the next chunk */
    var end = job.pending.lastIndexOf('\n\n');
    if (end < 0) return;
    addCues(job, job.pending.slice(0, end));
    job.pending = job.pending.slice(end + 2);
    /* it has reached a part that is already read */
    var known = firstUnread(job, job.frontier);
    if (known > job.frontier) {
      stopWorker(job);
      endRun(job, known);
    }
  });
  worker.stderr.on('data', function () {});
  worker.on('error', function () {
    if (!isCurrent(job, worker)) return;
    job.done = true;
    job.err = 'ffmpeg error';
  });
  worker.on('close', function (code) {
    if (!isCurrent(job, worker)) return;
    addCues(job, job.pending);
    job.pending = '';
    if (code === 0) return endRun(job, Infinity);
    job.worker = null;
    keepStretch(job, job.startedAt, job.frontier);
    var at = Math.floor(firstUnread(job, job.startedAt));
    job.failures = job.failedAt === at ? job.failures + 1 : 1;
    job.failedAt = at;
    job.done = true;
    if (!job.cues.length) job.err = 'ffmpeg failed';
  });
}

function readStored(key) {
  try {
    var stored = JSON.parse(fs.readFileSync(storedPath(key), 'utf8'));
    return stored && stored.cues && stored.cues.length ? stored.cues : null;
  } catch (e) {
    return null;
  }
}

function embStart(q, res) {
  if (!q.u) return sendJson(res, { err: 'no url' });
  var key = trackKey(q);
  var stored = readStored(key);
  if (stored) return sendJson(res, { cached: true, done: true, final: true, cues: stored });
  if (reading && reading.key === key && !reading.err)
    return sendJson(res, { started: true, cues: reading.cues, done: reading.done });
  if (reading) stopWorker(reading);
  var playhead = Math.max(0, Math.floor(parseFloat(q.t || '0') || 0));
  var from = Math.max(0, playhead - LEAD_IN_SECONDS);
  reading = {
    key: key,
    u: q.u,
    n: parseInt(q.n || '0', 10) || 0,
    cues: [],
    seen: {},
    frontier: from,
    startedAt: from,
    done: false,
    err: '',
    polledAt: Date.now(),
    worker: null,
    pending: '',
    playhead: playhead,
    read: [],
    whole: false,
    failedAt: -1,
    failures: 0
  };
  readFrom(reading, from);
  sendJson(res, { started: true, cues: [], done: false });
}

function embCues(q, res) {
  var job = reading;
  if (!job || job.key !== trackKey(q)) return sendJson(res, { cues: [], done: true, gone: true });
  var playhead = parseFloat(q.t || '0') || 0;
  job.polledAt = Date.now();
  var skipped = playhead > job.playhead + SKIP_SECONDS;
  job.playhead = playhead;
  /* the first second the viewer will need that no finished stretch has. The read under way is
     left alone while it began before that second and has not fallen far behind it; otherwise,
     when that second is near, the read moves there (a silence looks like falling behind, hence
     FAR_AHEAD_SECONDS, unless the viewer has just skipped) */
  var want = firstUnread(job, Math.max(0, playhead - LEAD_IN_SECONDS));
  var onIt =
    !!job.worker && job.startedAt <= want && want <= job.frontier + (skipped ? 0 : FAR_AHEAD_SECONDS);
  var givenUp = job.failures >= FAILURES_AT_ONE_POINT && Math.floor(want) === job.failedAt;
  if (!job.whole && want !== Infinity && want - playhead < SOON_SECONDS && !onIt && !givenUp) {
    if (job.worker) {
      stopWorker(job);
      keepStretch(job, job.startedAt, job.frontier);
    }
    job.done = false;
    readFrom(job, Math.floor(want));
  }
  sendJson(res, {
    cues: job.cues.slice(parseInt(q.since || '0', 10) || 0),
    done: job.done,
    /* until the whole track is read, the viewer may still go to a part that is not */
    final: job.done && (!!job.err || job.whole),
    err: job.err
  });
}

/* the player left: the track it was reading is not wanted */
function stopReading() {
  if (!reading) return;
  stopWorker(reading);
  reading = null;
}

/* the player left without saying so */
setInterval(function () {
  if (!reading || Date.now() - reading.polledAt <= ABANDONED_AFTER_MS) return;
  stopWorker(reading);
  reading = null;
}, 30000).unref();

module.exports = {
  embCues: embCues,
  embStart: embStart,
  embTracks: embTracks,
  langName: langName,
  parseCues: parseCues,
  parseSrt: parseSrt,
  subtitleCues: subtitleCues,
  stopReading: stopReading,
  subtitleText: subtitleText
};
