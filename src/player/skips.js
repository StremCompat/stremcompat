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
