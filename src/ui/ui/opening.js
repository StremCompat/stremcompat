// The cover over the interface: the icon while the app opens, and the title's picture on the way to
// the player and back. Interface and player are two pages; with the same picture at the end of one
// and at the start of the other (the inline script of index.html, player.css #load), the change
// between them does not show.
var COVER_FADE_MS = 260,
  /* a player page that never came: the interface is given back */
  COVER_LIMIT_MS = 12000,
  coverT = null;
/* the light look and the TVs that dropped their motion change at once */
function stillMotion() {
  return uiLook() === 'light' || TV_PROFILE.lowMemory || lsRaw('calmMotion', '') === '1';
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
