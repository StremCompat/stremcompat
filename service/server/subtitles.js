// Subtitles: external files turned into cues, and text tracks read out of the video with FFmpeg.

var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var spawn = require('child_process').spawn;
var StringDecoder = require('string_decoder').StringDecoder;
var zlib = require('zlib');
var { DIR, FFMPEG, FFPROBE } = require('./config');
var { remoteAddress } = require('./server-address');
var { fetchUrl, sendJson } = require('./http-util');
var { localProxy } = require('./proxy');
var { assPacketCues, assSheet, dumpBytes, parseCues, parseSrt } = require('./cues');
var { NICE, lowerPriority } = require('./priority');
var { knownStreams, probeStreams } = require('./probe');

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
/* tracks kept before 4.9.0 (1) had lost their look: they are read again */
var STORED_VERSION = 2;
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
    fs.writeFileSync(storedPath(job.key), JSON.stringify({ v: STORED_VERSION, cues: inOrder }));
    trimStored();
  } catch (e) {}
}

function addCues(job, cues) {
  cues.forEach(function (cue) {
    /* How far the read has come, also over lines it already has: lines come in the order they
       start, so a long one (a sign, a watermark over the whole episode) says nothing of its end. */
    job.frontier = Math.max(job.frontier, cue.s);
    var seenKey = cue.s + '|' + cue.t + (cue.l && cue.l.x != null ? '|' + cue.l.x + ',' + cue.l.y : '');
    if (job.seen[seenKey]) return;
    job.seen[seenKey] = true;
    job.cues.push(cue);
  });
}

/* the tracks are named in the file's header: neither program need read on to work them out, which
   took about 2 s of each start on an LG UM7100 */
var QUICK = ['-probesize', '200000', '-analyzeduration', '0'];

/* The two ways a track is read. Any text track goes through FFmpeg, which writes it as SRT. Of an ASS
   track that keeps the colour, the italics and the side of the screen, but not where in the picture
   each sign goes, so FFprobe prints its lines as they are in the file (job.sheet, the styles, comes
   first). mark: what ends a piece that can be read. */
var AS_SRT = {
  program: FFMPEG,
  mark: '\n\n',
  options: function (job, startAt) {
    /* -copyts keeps the film's own timestamps: without it, what comes after -ss may count from the
       seek or from the start depending on the file, and the subtitles drift */
    return ['-nostdin']
      .concat(QUICK, startAt > 0 ? ['-ss', String(startAt)] : [], ['-i', localProxy(job.u)])
      .concat(['-copyts', '-map', '0:s:' + job.n, '-f', 'srt', 'pipe:1']);
  },
  cues: function (job, text) {
    return parseSrt(text);
  }
};
var AS_ASS = {
  program: FFPROBE,
  mark: '\n',
  options: function (job, startAt) {
    return ['-v', 'error']
      .concat(QUICK, ['-select_streams', 's:' + job.n], startAt > 0 ? ['-read_intervals', startAt + '%'] : [])
      .concat(['-show_entries', 'packet=pts_time,duration_time,data', '-show_data', '-of', 'compact'])
      .concat([localProxy(job.u)]);
  },
  cues: function (job, text) {
    return text.split('\n').reduce(function (all, row) {
      return all.concat(assPacketCues(row, job.sheet));
    }, []);
  }
};

function startWorker(job, program, options) {
  try {
    job.worker = spawn(program, options);
    lowerPriority(job.worker, NICE.SUBTITLES);
    return job.worker;
  } catch (e) {
    job.worker = null;
    return null;
  }
}

/* An ASS track's styles, kept in the file apart from its lines, then its lines. Without them (or if
   FFprobe does not run) the track is read as SRT, like any other. */
var SHEET_MAX_BYTES = 4 * 1024 * 1024;
function readSheet(job, startAt) {
  var out = '',
    worker = startWorker(
      job,
      FFPROBE,
      ['-v', 'error']
        .concat(QUICK, ['-select_streams', 's:' + job.n])
        .concat(['-show_entries', 'stream=extradata', '-show_data', '-of', 'compact', localProxy(job.u)])
    ),
    ended = false;
  function finish() {
    if (ended || !isCurrent(job, worker)) return;
    ended = true;
    var dump = /extradata=(.*)/.exec(out);
    if (dump) job.sheet = assSheet(dumpBytes(dump[1]));
    job.ass = !!job.sheet && Object.keys(job.sheet.styles).length > 0;
    /* the viewer may have moved while it was read */
    readFrom(job, Math.floor(firstUnread(job, Math.max(0, job.playhead - LEAD_IN_SECONDS))));
  }
  if (!worker) {
    job.ass = false;
    return readFrom(job, startAt);
  }
  job.startedAt = startAt;
  job.frontier = startAt;
  worker.stdout.on('data', function (chunk) {
    if (out.length < SHEET_MAX_BYTES) out += chunk.toString('utf8');
  });
  worker.stderr.on('data', function () {});
  worker.on('error', finish);
  worker.on('close', finish);
}

function readFrom(job, startAt) {
  if (job.ass && !job.sheet) return readSheet(job, startAt);
  var way = job.ass ? AS_ASS : AS_SRT,
    worker = startWorker(job, way.program, way.options(job, startAt)),
    /* a letter of more than one byte may be cut between two chunks */
    decoder = new StringDecoder('utf8');
  job.startedAt = startAt;
  job.frontier = startAt;
  job.pending = '';
  if (!worker) {
    job.done = true;
    job.err = 'spawn failed';
    return;
  }
  worker.stdout.on('data', function (chunk) {
    if (!isCurrent(job, worker)) return;
    job.pending += decoder.write(chunk);
    /* only pieces that have ended; the rest waits for the next chunk */
    var end = job.pending.lastIndexOf(way.mark);
    if (end < 0) return;
    addCues(job, way.cues(job, job.pending.slice(0, end)));
    job.pending = job.pending.slice(end + way.mark.length);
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
    addCues(job, way.cues(job, job.pending));
    job.pending = '';
    if (code === 0) return endRun(job, Infinity);
    job.worker = null;
    if (job.ass && !job.cues.length) {
      job.ass = false;
      return readFrom(job, startAt);
    }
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
    return stored && stored.v === STORED_VERSION && stored.cues.length ? stored.cues : null;
  } catch (e) {
    return null;
  }
}

/* whether the n-th subtitle track is ASS, as the track list the viewer chose it from said */
function isAssTrack(u, n) {
  var track = (knownStreams(u) || []).filter(function (stream) {
    return stream.codec_type === 'subtitle';
  })[n];
  return !!track && /^(ass|ssa)$/.test(track.codec_name || '');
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
  var n = parseInt(q.n || '0', 10) || 0;
  reading = {
    key: key,
    u: q.u,
    n: n,
    ass: isAssTrack(q.u, n),
    sheet: null,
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
