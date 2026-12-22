// Whether the app ended without being closed: a TV short of memory ends it at once, and it opens
// again by itself or by the viewer's hand. While a page shows it keeps a record of where it is,
// which leaving the page or the app takes away; one found at the next start tells what happened.
var RUN_KEY = 'runningAt',
  RUN_BEAT_MS = 15000,
  /* an older record says little: the TV may have been unplugged */
  RUN_RECENT_MS = 120000;
/* where() names the screen; ended(where) is told about the last run, when it ended by itself */
function keepRunRecord(where, ended) {
  function read() {
    try {
      return JSON.parse(localStorage.getItem(RUN_KEY) || 'null');
    } catch (e) {
      return null;
    }
  }
  function beat() {
    if (document.hidden || document.webkitHidden) return;
    try {
      localStorage.setItem(RUN_KEY, JSON.stringify({ at: Date.now(), where: where() }));
    } catch (e) {}
  }
  function leave() {
    try {
      localStorage.removeItem(RUN_KEY);
    } catch (e) {}
  }
  function shownOrHidden() {
    if (document.hidden || document.webkitHidden) leave();
    else beat();
  }
  var last = read(),
    age = last ? Date.now() - last.at : -1;
  if (age >= 0 && age < RUN_RECENT_MS) ended(last.where);
  beat();
  setInterval(beat, RUN_BEAT_MS);
  window.addEventListener('pagehide', leave, false);
  document.addEventListener('visibilitychange', shownOrHidden, false);
  document.addEventListener('webkitvisibilitychange', shownOrHidden, false);
}
