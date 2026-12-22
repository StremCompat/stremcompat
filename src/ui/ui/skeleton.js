// Grey shapes in the place of what is still loading, so a screen opens with its layout and nothing
// moves when the answer comes. They appear after a moment (misc.css .skel), so a quick answer never
// flashes them, and one slow pulse of the whole group says the app is working: a single layer for
// the TV, where a shine crossing each card would be drawn again on every frame.
function skBar(width, height) {
  return '<div class="sk" style="width:' + width + ';height:' + height + 'em"></div>';
}
function skRepeat(n, html) {
  return new Array(n + 1).join(html);
}
function skGroup(html) {
  return '<div class="skel">' + html + '</div>';
}
/* put in a list that may have been left scrolled */
function showSkeleton(host, html) {
  host.innerHTML = html;
  host.style.transform = host.style.webkitTransform = '';
}
/* a grid of posters: Discover, folders, similar titles */
function skeletonGrid() {
  return skGroup(skRepeat(18, '<div class="card ph"></div>'));
}
/* rows of posters under their titles: the search results */
function skeletonRows() {
  return skGroup(
    skRepeat(
      2,
      '<div class="row in"><div class="rowtitle">' +
        skBar('7em', 1) +
        '</div><div class="cards">' +
        skRepeat(7, '<div class="card ph"></div>') +
        '</div></div>'
    )
  );
}
function skeletonSources() {
  return skGroup(
    skRepeat(
      5,
      '<div class="st"><div class="a">' +
        skBar('36%', 0.9) +
        skBar('62%', 0.8) +
        skBar('88%', 0.8) +
        '</div></div>'
    )
  );
}
function skeletonStore() {
  return skGroup(
    skRepeat(
      6,
      '<div class="scard ph"><div class="simg"></div><div class="sbody"><div class="sname">' +
        skBar('55%', 0.9) +
        skBar('80%', 0.7) +
        '</div></div></div>'
    )
  );
}
/* each line is a group of its own: the list measures its first child (channels.js rowsIn) */
function skeletonChannels() {
  return skRepeat(
    7,
    '<div class="tvch skel"><div class="tvlogo"></div><div class="tvtext"><div class="tvname">' +
      skBar('38%', 0.9) +
      skBar('60%', 0.6) +
      '</div></div></div>'
  );
}
/* the title page: what its card did not know yet */
function skeletonTitle(series, known) {
  if (!known.name) $('dTitle').innerHTML = skGroup(skBar('38%', 1.2));
  if (!known.description)
    $('dDesc').innerHTML = skGroup(skBar('96%', 0.8) + skBar('90%', 0.8) + skBar('58%', 0.8));
  $('dInfo').innerHTML = skGroup(skBar('44%', 0.8) + skBar('32%', 0.8));
  $('dBtns').innerHTML = skGroup(
    '<div class="btn sk main"></div>' + skRepeat(4, '<div class="btn sk ico"></div>')
  );
  $('dSeasons').style.display = $('dEps').style.display = series ? 'block' : 'none';
  if (!series) return;
  $('dSeasons').innerHTML = skGroup(
    '<span class="schip arrow">&nbsp;</span><span class="schip selector">&nbsp;</span>'
  );
  showSkeleton($('dEpsInner'), skGroup(skRepeat(4, '<div class="ep"><div class="th ph"></div></div>')));
}
/* A picture that arrives comes in over its grey card, once; the TVs with little memory show it at
   once. Images do not bubble their load, so it is heard on the way down. */
document.addEventListener(
  'load',
  function (e) {
    var im = e.target;
    if (!im || im.tagName !== 'IMG' || im._arrived || TV_PROFILE.lowMemory || im.src === BLANK_IMG) return;
    if (!/\b(card|fart|th)\b/.test((im.parentNode && im.parentNode.className) || '')) return;
    im._arrived = true;
    im.className += ' arrived';
  },
  true
);
