// Subtitle text turned into cues: SRT, WebVTT and ASS/SSA, with the look the file gives each line.
//
// A cue is { s, e, t, l, r }: start and end in seconds and its plain text. `l` is the look of the
// whole line, only when it has one: a (place, as the numpad: 2 is bottom centre), i, b, c (italic,
// bold, colour) and, for a line the file puts at a point of the picture (\pos), x and y as shares
// of the picture and z, the height of its letters. `r` holds the pieces of a line whose look
// changes on the way, [{ t, i, b, c }]; joined, they are `t`. Rotations, animations, karaoke and
// the file's own fonts are left out: the TVs' browsers are too slow for them.

var TIMING = /(?:(\d+):)?(\d+):(\d+)[,.](\d+)\s*-->\s*(?:(\d+):)?(\d+):(\d+)[,.](\d+)(.*)/;

function seconds(hours, minutes, secs, millis) {
  return (Number(hours) || 0) * 3600 + Number(minutes) * 60 + Number(secs) + Number(millis) / 1000;
}

/* A colour of the file as #rrggbb. Near white is no colour: it is what nearly every line has, and
   the viewer's own choice in Settings must win there. */
function colourOf(red, green, blue) {
  var light = [red, green, blue].every(function (part) {
    return parseInt(part, 16) >= 0xe0;
  });
  return light ? '' : ('#' + red + green + blue).toLowerCase();
}
/* An ASS colour, &HBBGGRR or &HAABBGGRR */
function assColour(value) {
  var m = /&H(?:[0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?![0-9a-f])/i.exec(String(value || ''));
  return m ? colourOf(m[3], m[2], m[1]) : '';
}
/* SSA, and \a in ASS, number the places another way: 1 to 3 at the bottom, 5 to 7 at the top and
   9 to 11 in the middle */
function legacyPlace(n) {
  return (n & 3 || 2) + (n & 4 ? 6 : n & 8 ? 3 : 0);
}

/* the commands of an override block that change what is drawn here */
var OVERRIDES =
  /\\(?:an([1-9])|a(\d+)|(?:pos|move)\(([^)]*)\)|i([01])|b(\d+)|1?c(?![a-z])(&H[0-9a-f]+&?)?|fs(\d+(?:\.\d+)?)|p(\d+)|r([^\\}]*)|(?:alpha|1a)&H([0-9a-f]{2})&?)/gi;
/* \t(...) animates commands, which would otherwise be taken for the line's own */
var ANIMATION = /\\t\((?:[^()]|\([^()]*\))*\)?/gi;
var MARKUP = /\{[^}]*\}|<[^>]+>/g;
/* a drawing (\p1) whose override block was lost on the way, as FFmpeg does turning ASS into SRT */
var DRAWING = /^\s*m\s+-?[\d.]+\s+-?[\d.]+\s[\smnlbspc\d.-]*$/;

/* The text of one line with its markup read: ASS overrides and the <i>, <b> and <font color> of SRT
   and WebVTT. style: the line's ASS style; sheet: the ASS file it is from ({ w, h, styles }).
   Null when nothing is left to show. */
function lineOf(raw, style, sheet) {
  var base = style || {},
    now = { i: !!base.italic, b: !!base.bold, c: base.colour || '' },
    outer = [],
    place = 0,
    point = null,
    size = base.size || 0,
    drawing = false,
    hidden = false,
    pieces = [];
  function text(part) {
    if (!part || drawing || hidden) return;
    var last = pieces[pieces.length - 1];
    if (last && last.i === now.i && last.b === now.b && last.c === now.c) last.t += part;
    else pieces.push({ t: part, i: now.i, b: now.b, c: now.c });
  }
  function overrides(block) {
    block.replace(ANIMATION, '').replace(OVERRIDES, function (all, an, a, at, i, b, c, fs, p, r, alpha) {
      if (an || a) place = place || (an ? Number(an) : legacyPlace(Number(a)));
      else if (at) point = point || at.split(',').slice(0, 2).map(Number);
      else if (i) now.i = i === '1';
      /* \b takes a weight too, 400 being regular */ else if (b) now.b = b === '1' || Number(b) > 500;
      else if (/^\\1?c/i.test(all)) now.c = c ? assColour(c) : base.colour || '';
      else if (fs) size = Number(fs) || size;
      else if (p) drawing = p !== '0';
      else if (alpha) hidden = alpha.toLowerCase() === 'ff';
      else {
        var to = (sheet && sheet.styles[(r || '').trim()]) || base;
        now = { i: !!to.italic, b: !!to.bold, c: to.colour || '' };
        size = to.size || size;
        hidden = false;
      }
      return '';
    });
  }
  function tag(markup) {
    var m = /^<\s*(\/?)\s*(i|b|font)\b([^>]*)>$/i.exec(markup);
    if (!m) return;
    if (m[1]) {
      now = outer.pop() || now;
      return;
    }
    outer.push(now);
    now = { i: now.i, b: now.b, c: now.c };
    var name = m[2].toLowerCase(),
      colour = /color\s*=\s*["']?#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/i.exec(m[3]);
    if (name === 'i') now.i = true;
    else if (name === 'b') now.b = true;
    else if (colour) now.c = colourOf(colour[1], colour[2], colour[3]);
  }
  var at = 0,
    m;
  MARKUP.lastIndex = 0;
  while ((m = MARKUP.exec(raw))) {
    text(raw.slice(at, m.index));
    if (m[0].charAt(0) === '{') overrides(m[0]);
    else tag(m[0]);
    at = m.index + m[0].length;
  }
  text(raw.slice(at));

  /* the end of the line without its spaces */
  while (pieces.length) {
    var last = pieces[pieces.length - 1];
    last.t = last.t.replace(/\s+$/, '');
    if (last.t) break;
    pieces.pop();
  }
  var line = {
    t: pieces
      .map(function (piece) {
        return piece.t;
      })
      .join('')
  };
  if (!line.t.trim() || DRAWING.test(line.t)) return null;

  var look = {};
  place = place || base.place || 2;
  if (point && sheet && sheet.w && sheet.h && isFinite(point[0]) && isFinite(point[1])) {
    look.x = Math.round((point[0] / sheet.w) * 1000) / 1000;
    look.y = Math.round((point[1] / sheet.h) * 1000) / 1000;
    /* put outside the picture, to be hidden */
    if (look.x < -0.1 || look.x > 1.1 || look.y < -0.1 || look.y > 1.1) return null;
    if (size) look.z = Math.round((size / sheet.h) * 1000) / 1000;
    look.a = place;
  } else if (place !== 2) look.a = place;
  if (pieces.length === 1) addLetters(look, pieces[0]);
  else
    line.r = pieces.map(function (piece) {
      return addLetters({ t: piece.t }, piece);
    });
  if (Object.keys(look).length) line.l = look;
  return line;
}
function addLetters(to, piece) {
  if (piece.i) to.i = 1;
  if (piece.b) to.b = 1;
  if (piece.c) to.c = piece.c;
  return to;
}

function addCue(cues, start, end, line) {
  if (!line || !(end > start)) return;
  line.s = start;
  line.e = end;
  cues.push(line);
}

/* SRT or WebVTT; WebVTT may leave out the hours, and puts a line at the top with line:0 or line:10% */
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
      var line = lineOf(lines.slice(at + 1).join('\n'));
      if (!line) return;
      var row = /\bline:(\d+)(?:\.\d+)?(%?)/.exec(time[9]);
      if (row && Number(row[1]) <= (row[2] ? 30 : 4)) {
        line.l = line.l || {};
        line.l.a = line.l.a || 8;
      }
      addCue(
        cues,
        seconds(time[1], time[2], time[3], time[4]),
        seconds(time[5], time[6], time[7], time[8]),
        line
      );
    });
  return cues;
}

/* ---------- ASS and SSA ---------- */

/* The part of an ASS file its lines depend on: the size its points are measured in and its styles.
   A video keeps it once, apart from the lines (FFprobe's extradata). */
function assSheet(source) {
  var sheet = { w: 0, h: 0, styles: {} },
    fields = null,
    ssa = false;
  source
    .replace(/\r/g, '')
    .split('\n')
    .forEach(function (line) {
      var size = /^PlayRes([XY]):\s*(\d+)/i.exec(line);
      if (size) sheet[size[1].toUpperCase() === 'X' ? 'w' : 'h'] = Number(size[2]);
      if (/^\s*\[V4 Styles\]/i.test(line)) ssa = true;
      var format = /^Format:\s*(.*)$/.exec(line);
      if (format && /Fontname/i.test(format[1]))
        fields = format[1].split(',').map(function (name) {
          return name.trim().toLowerCase();
        });
      var style = /^Style:\s*(.*)$/.exec(line);
      if (!style || !fields) return;
      var values = style[1].split(',');
      function field(name) {
        var at = fields.indexOf(name);
        return at >= 0 ? String(values[at] || '').trim() : '';
      }
      var place = parseInt(field('alignment'), 10) || 2;
      sheet.styles[field('name')] = {
        place: ssa ? legacyPlace(place) : place,
        italic: /^-?1$/.test(field('italic')),
        bold: /^-?1$/.test(field('bold')),
        colour: assColour(field('primarycolour')),
        size: parseFloat(field('fontsize')) || 0
      };
    });
  /* what ASS says a file without them is measured in; with one of the two, the picture is 4:3 */
  if (!sheet.w && !sheet.h) {
    sheet.w = 384;
    sheet.h = 288;
  }
  if (!sheet.w) sheet.w = Math.round((sheet.h * 4) / 3);
  if (!sheet.h) sheet.h = Math.round((sheet.w * 3) / 4);
  return sheet;
}
function assLine(text, styleName, sheet) {
  return lineOf(
    text.replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, ' '),
    /* a style may be named with a star before it */
    sheet.styles[styleName.trim().replace(/^\*/, '')] || sheet.styles.Default,
    sheet
  );
}
/* "Dialogue: layer,0:00:01.50,0:00:03.00,style,name,0,0,0,,text", times in hundredths of a second */
var DIALOGUE =
  /^Dialogue:\s*[^,]*,\s*(\d+):(\d+):(\d+)\.(\d+)\s*,\s*(\d+):(\d+):(\d+)\.(\d+)\s*,([^,]*),(?:[^,]*,){5}(.*)$/;
function parseAss(source) {
  var cues = [],
    sheet = assSheet(source);
  source
    .replace(/\r/g, '')
    .split('\n')
    .forEach(function (row) {
      var m = DIALOGUE.exec(row);
      if (!m) return;
      addCue(
        cues,
        seconds(m[1], m[2], m[3], m[4] + '0'),
        seconds(m[5], m[6], m[7], m[8] + '0'),
        assLine(m[10], m[9], sheet)
      );
    });
  return cues.sort(function (a, b) {
    return a.s - b.s;
  });
}

function parseCues(text) {
  return /^\s*\[Script Info\]|^Dialogue:/m.test(text) ? parseAss(text) : parseSrt(text);
}

/* FFprobe prints bytes as a dump, 16 to a row, its line breaks written as \n:
   "\n00000000: 302c 302c 4465 ...  0,0,De..." */
function dumpBytes(dump) {
  var rows = [],
    offset = 0,
    at = 0;
  for (;;) {
    var mark = ('0000000' + offset.toString(16)).slice(-8) + ': ';
    at = dump.indexOf(mark, at);
    if (at < 0) break;
    at += mark.length;
    var hex = dump
      .slice(at, at + 40)
      .split('  ')[0]
      .replace(/ /g, '');
    if (!/^(?:[0-9a-f]{2})+$/.test(hex)) break;
    rows.push(hex);
    offset += 16;
  }
  return Buffer.from(rows.join(''), 'hex').toString('utf8');
}
/* One line of an ASS track as FFprobe prints its packet ("packet|pts_time=1.0|duration_time=2.0|
   data=<dump>"): inside a video a line is "order,layer,style,name,0,0,0,effect,text", its times
   being the packet's. */
function assPacketCues(row, sheet) {
  var cues = [],
    m = /pts_time=([\d.]+)\|duration_time=([\d.]+)\|data=(.*)$/.exec(row),
    line = m && /^[^,]*,[^,]*,([^,]*),(?:[^,]*,){5}([\s\S]*)$/.exec(dumpBytes(m[3]));
  if (line) addCue(cues, Number(m[1]), Number(m[1]) + Number(m[2]), assLine(line[2], line[1], sheet));
  return cues;
}

module.exports = {
  assPacketCues: assPacketCues,
  assSheet: assSheet,
  dumpBytes: dumpBytes,
  parseCues: parseCues,
  parseSrt: parseSrt
};
