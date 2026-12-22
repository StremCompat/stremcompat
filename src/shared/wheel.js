// The wheel of the Magic Remote (or of a mouse) moves through lists: a notch is a press of Up or Down.
var WHEEL_GAP_MS = 90,
  wheelLast = 0,
  /* where the pointer was at the last notch */
  wheelX = -1,
  wheelY = -1;
/* wanted(): whether the wheel does something now */
function wheelToKeys(wanted) {
  document.addEventListener(
    'wheel',
    function (e) {
      if (!wanted()) return;
      e.preventDefault();
      wheelX = e.clientX;
      wheelY = e.clientY;
      var now = Date.now();
      if (!e.deltaY || now - wheelLast < WHEEL_GAP_MS) return;
      wheelLast = now;
      var press = document.createEvent('Event');
      press.initEvent('keydown', true, true);
      press.keyCode = e.deltaY > 0 ? 40 : 38;
      document.dispatchEvent(press);
    },
    { passive: false }
  );
}
/* A list that moves under a pointer that stays still puts another item under it: that is not
   someone pointing at the item, and the focus stays where the wheel took it. */
function movedByWheel(e) {
  return e.clientX === wheelX && e.clientY === wheelY;
}
