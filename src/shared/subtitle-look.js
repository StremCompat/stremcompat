// How subtitles look, shared by the player and by the preview in Settings.
/* the size steps of Settings, which the player's Bigger and Smaller move along and keep */
var SIZEPCT = [72, 80, 100, 120, 140, 160, 180];
/* the usual size is Nuvio's TV app's: about 5.3% of the screen's height (57 px at 1080, 38 at 720) */
var SUB_SCREEN_RATIO = 0.053;
function subSizeOf(step) {
  return Math.round(((window.innerHeight || 1080) * SUB_SCREEN_RATIO * SIZEPCT[step]) / 100);
}
/* outline widths, as a share of the size */
var SUB_OUTLINES = { thin: 0.022, normal: 0.035, thick: 0.055 };
/* As Nuvio's TV app draws them by default: regular letters with a solid outline all around, no
   shadow and no box. A stroke needs paint-order, which old TV browsers lack, so the outline is the
   line drawn at sixteen points around itself. */
var OUTLINE_POINTS = 16;
function subOutlineShadow(color, width) {
  var r = Math.max(1, width),
    sh = [];
  for (var i = 0; i < OUTLINE_POINTS; i++) {
    var a = (i / OUTLINE_POINTS) * 2 * Math.PI;
    sh.push((Math.cos(a) * r).toFixed(2) + 'px ' + (Math.sin(a) * r).toFixed(2) + 'px 0 ' + color);
  }
  return sh.join(',');
}
/* look: size (px), color, opacity, outline (colour), outlineWidth (a name of SUB_OUTLINES), shadow
   and background (how solid, 0 for none) */
function subtitleCss(look) {
  return (
    'font-size:' +
    look.size +
    'px;color:' +
    look.color +
    ';opacity:' +
    look.opacity +
    ';text-shadow:' +
    subOutlineShadow(look.outline, look.size * SUB_OUTLINES[look.outlineWidth]) +
    /* a soft shadow under the outline, when asked for */
    (look.shadow ? ',0 3px 6px rgba(0,0,0,.75)' : '') +
    ';' +
    (look.background > 0
      ? 'background:rgba(0,0,0,' + look.background + ');padding:2px 16px;border-radius:8px;'
      : '')
  );
}
