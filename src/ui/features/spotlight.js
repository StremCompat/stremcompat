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
